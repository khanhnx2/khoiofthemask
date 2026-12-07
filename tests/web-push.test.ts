import test from 'node:test';
import assert from 'node:assert/strict';
import { b64url, encryptPush, fromB64url, loadVapid, vapidHeader } from '../server/src/web-push';

const enc = new TextEncoder();

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array> {
    const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
    return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

/** A browser's side of a subscription: its ECDH key pair and auth secret. */
async function browser() {
    const keys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
    const publicRaw = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey));
    const auth = crypto.getRandomValues(new Uint8Array(16));
    const sub = { endpoint: 'https://push.example.com/send/abc', keys: { p256dh: b64url(publicRaw), auth: b64url(auth) } };
    return { keys, publicRaw, auth, sub };
}

/** Decrypt an aes128gcm push body the way a browser does (RFC 8188 header, RFC 8291 keys). */
async function decrypt(body: Uint8Array, ua: Awaited<ReturnType<typeof browser>>): Promise<string> {
    const salt = body.slice(0, 16);
    const rs = new DataView(body.buffer, body.byteOffset).getUint32(16);
    const idLen = body[20];
    const asPublic = body.slice(21, 21 + idLen);
    const cipher = body.slice(21 + idLen);
    assert.ok(cipher.length <= rs);
    const asKey = await crypto.subtle.importKey('raw', asPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey }, ua.keys.privateKey, 256));
    const info = new Uint8Array([...enc.encode('WebPush: info\0'), ...ua.publicRaw, ...asPublic]);
    const ikm = await hkdf(ua.auth, ecdh, info, 32);
    const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
    const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
    const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
    const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, aes, cipher));
    assert.equal(plain[plain.length - 1], 2, 'single record ends with the last-record delimiter');
    return new TextDecoder().decode(plain.slice(0, -1));
}

async function vapidJwk(): Promise<string> {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
    return JSON.stringify(await crypto.subtle.exportKey('jwk', pair.privateKey));
}

test('a push message decrypts on the browser side to the same text', async () => {
    const ua = await browser();
    const text = JSON.stringify({ title: 'Khôi nhắn', body: 'Bố ơi, đua không? 🏁' });
    const body = await encryptPush(ua.sub, enc.encode(text));
    assert.equal(await decrypt(body, ua), text);
});

test('every push uses a fresh salt and server key', async () => {
    const ua = await browser();
    const a = await encryptPush(ua.sub, enc.encode('x'));
    const b = await encryptPush(ua.sub, enc.encode('x'));
    assert.notDeepEqual(a.slice(0, 86), b.slice(0, 86));
});

test('the VAPID header carries a valid ES256 token for the push service origin', async () => {
    const jwk = await vapidJwk();
    const vapid = await loadVapid(jwk, 'https://example.com/game/');
    const header = await vapidHeader(vapid, 'https://fcm.googleapis.com/fcm/send/xyz', 1000);
    const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header);
    assert.ok(m, header);
    const [, head, claims, sig, k] = m;
    assert.equal(k, vapid.publicKey);
    assert.equal(fromB64url(k).length, 65);
    assert.deepEqual(JSON.parse(new TextDecoder().decode(fromB64url(head))), { typ: 'JWT', alg: 'ES256' });
    assert.deepEqual(JSON.parse(new TextDecoder().decode(fromB64url(claims))), {
        aud: 'https://fcm.googleapis.com', exp: 1000 + 12 * 3600, sub: 'https://example.com/game/',
    });
    const pub = await crypto.subtle.importKey('raw', fromB64url(k), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, fromB64url(sig), enc.encode(`${head}.${claims}`)));
});

test('a key that is not a P-256 private key is refused', async () => {
    const jwk = JSON.parse(await vapidJwk()) as JsonWebKey;
    delete jwk.d;
    await assert.rejects(loadVapid(JSON.stringify(jwk), 'https://example.com/'));
});
