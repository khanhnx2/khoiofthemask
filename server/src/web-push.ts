/**
 * Web Push sender built on WebCrypto only (runs in Cloudflare Workers and in Node tests):
 * - VAPID (RFC 8292): an ES256 JWT that proves the push comes from this server;
 * - message encryption (RFC 8291, "aes128gcm" content coding from RFC 8188), so the push
 *   service only ever sees ciphertext.
 */
import type { PushSub } from '../../assets/scripts/logic/family-room';

export interface Vapid {
    privateKey: CryptoKey;
    /** Uncompressed P-256 public key, base64url: the browser's applicationServerKey. */
    publicKey: string;
    /** Contact for push services: a mailto: or https: URL. */
    subject: string;
}

/** What happened to one push: delivered, the subscription is gone for good, or a passing error. */
export type PushOutcome = 'ok' | 'gone' | 'error';

/** One encrypted record holds the whole message: 4096 bytes is the push services' limit. */
const RECORD_SIZE = 4096;
const JWT_LIFETIME_S = 12 * 60 * 60;
const enc = new TextEncoder();

export function b64url(bytes: Uint8Array): string {
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromB64url(text: string): Uint8Array {
    const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function concat(...parts: Uint8Array[]): Uint8Array {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
}

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array> {
    const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
    return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

function parseVapidJwk(jwkJson: string): Required<Pick<JsonWebKey, 'x' | 'y' | 'd'>> {
    const jwk = JSON.parse(jwkJson) as JsonWebKey;
    if (jwk.kty !== 'EC' || jwk.crv !== 'P-256' || !jwk.d || !jwk.x || !jwk.y) throw new Error('VAPID_JWK is not a P-256 private key');
    return { x: jwk.x, y: jwk.y, d: jwk.d };
}

/** The browsers' applicationServerKey for a VAPID private JWK (the VAPID_JWK secret). */
export function vapidPublicKey(jwkJson: string): string {
    const { x, y } = parseVapidJwk(jwkJson);
    return b64url(concat(new Uint8Array([4]), fromB64url(x), fromB64url(y)));
}

/** Load the server's VAPID key from its private JWK. */
export async function loadVapid(jwkJson: string, subject: string): Promise<Vapid> {
    const { x, y, d } = parseVapidJwk(jwkJson);
    const privateKey = await crypto.subtle.importKey(
        'jwk', { kty: 'EC', crv: 'P-256', x, y, d }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'],
    );
    return { privateKey, publicKey: vapidPublicKey(jwkJson), subject };
}

/** The Authorization header value for one push service (the JWT audience is its origin). */
export async function vapidHeader(vapid: Vapid, endpoint: string, nowS = Math.floor(Date.now() / 1000)): Promise<string> {
    const part = (v: unknown) => b64url(enc.encode(JSON.stringify(v)));
    const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({
        aud: new URL(endpoint).origin, exp: nowS + JWT_LIFETIME_S, sub: vapid.subject,
    })}`;
    // WebCrypto ECDSA signatures are already the raw r||s form that JWS ES256 uses.
    const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, vapid.privateKey, enc.encode(unsigned)));
    return `vapid t=${unsigned}.${b64url(sig)}, k=${vapid.publicKey}`;
}

/**
 * Encrypt a message for one subscription (RFC 8291). `salt` and `serverKeys` are only passed
 * by tests; every real message gets fresh ones.
 */
export async function encryptPush(
    sub: PushSub, message: Uint8Array, salt = crypto.getRandomValues(new Uint8Array(16)), serverKeys?: CryptoKeyPair,
): Promise<Uint8Array> {
    const uaPublic = fromB64url(sub.keys.p256dh);
    const authSecret = fromB64url(sub.keys.auth);
    const keys = serverKeys ?? await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
    const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey) as ArrayBuffer);
    const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    // Kept in a variable: the Workers types spell the `public` field differently from the runtime.
    const ecdh = { name: 'ECDH', public: uaKey };
    const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits(ecdh, keys.privateKey, 256));

    const ikm = await hkdf(authSecret, ecdhSecret, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
    const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
    const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);

    // A single, last record: the message, then the 0x02 delimiter, no padding.
    const plain = concat(message, new Uint8Array([2]));
    if (plain.length + 16 > RECORD_SIZE) throw new Error('push message too long');
    const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
    const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, plain));

    const header = new Uint8Array(16 + 4 + 1 + asPublic.length);
    header.set(salt, 0);
    new DataView(header.buffer).setUint32(16, RECORD_SIZE);
    header[20] = asPublic.length;
    header.set(asPublic, 21);
    return concat(header, cipher);
}

/** Send one push. Gone subscriptions (404/410) should be forgotten by the caller. */
export async function sendPush(vapid: Vapid, sub: PushSub, payload: unknown, ttlS = 24 * 60 * 60): Promise<PushOutcome> {
    try {
        const body = await encryptPush(sub, enc.encode(JSON.stringify(payload)));
        const res = await fetch(sub.endpoint, {
            method: 'POST',
            headers: {
                Authorization: await vapidHeader(vapid, sub.endpoint),
                TTL: String(ttlS),
                Urgency: 'high',
                'Content-Encoding': 'aes128gcm',
                'Content-Type': 'application/octet-stream',
            },
            body,
        });
        if (res.status === 404 || res.status === 410) return 'gone';
        return res.ok ? 'ok' : 'error';
    } catch {
        return 'error';
    }
}
