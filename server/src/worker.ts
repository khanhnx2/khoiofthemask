/**
 * Cloudflare Worker for the family room (video call, chat and 3-player races).
 *
 * GET /room   (WebSocket upgrade) → the single "family" Durable Object, which runs RoomCore.
 * /sfu/<path> → the few Cloudflare Realtime SFU calls a video call needs (members only, by PIN).
 * Secrets (set with `npx wrangler secret put <NAME>`; never committed):
 *   PINS                       JSON object mapping each 6-digit PIN to a member id ("bo" | "khoi" | "nguyen")
 *   REALTIME_SFU_APP_ID        Realtime SFU app id     (optional; without both there are no video calls)
 *   REALTIME_SFU_BEARER_TOKEN  Realtime SFU app secret (optional)
 *   TURN_KEY_ID                Cloudflare Realtime TURN key id    (optional; without it only STUN is used)
 *   TURN_KEY_API_TOKEN         Cloudflare Realtime TURN key token (optional)
 *   VAPID_JWK                  P-256 private key (JWK) that signs notifications (optional; without it
 *                              there are no notifications). Make it with: node scripts/make-vapid-key.mjs
 */
import { DurableObject } from 'cloudflare:workers';
import {
    CALLS_ENABLED, CallInfo, MemberId, RoomConn, RoomCore, RoomPush, SavedRoom, ServerMessage, parsePins,
} from '../../assets/scripts/logic/family-room';
import { PIN_HEADER, SfuApp, proxySfu } from './sfu-proxy';
import { Vapid, loadVapid, sendPush, vapidPublicKey } from './web-push';

export interface Env {
    ROOM: DurableObjectNamespace<FamilyRoom>;
    PINS?: string;
    REALTIME_SFU_APP_ID?: string;
    REALTIME_SFU_BEARER_TOKEN?: string;
    TURN_KEY_ID?: string;
    TURN_KEY_API_TOKEN?: string;
    VAPID_JWK?: string;
    /** Comma-separated origins allowed to connect (the game's site). */
    ALLOWED_ORIGINS?: string;
}

const STUN_ONLY = [{ urls: 'stun:stun.cloudflare.com:3478' }];
/** TURN credentials are fetched once and reused for this long (they are issued for 24 h). */
const ICE_CACHE_MS = 12 * 60 * 60 * 1000;
/** Storage key of the room's race state (kept while the object sleeps). */
const ROOM_KEY = 'room';
/** Who sends the notifications, for the push services: the game's site. */
const PUSH_SUBJECT = 'https://khanhnx2.github.io/khoiofthemask/';

/** The SFU app, when calls are switched on and both of its secrets are set. */
function sfuApp(env: Env): SfuApp | null {
    if (!CALLS_ENABLED || !env.REALTIME_SFU_APP_ID || !env.REALTIME_SFU_BEARER_TOKEN) return null;
    return { appId: env.REALTIME_SFU_APP_ID, token: env.REALTIME_SFU_BEARER_TOKEN };
}

export default {
    async fetch(request: Request, env: Env): Promise<Response> {
        const url = new URL(request.url);
        const origin = request.headers.get('Origin') ?? '';
        const allowed = (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
        const originOk = allowed.length === 0 || allowed.includes(origin);

        if (url.pathname.startsWith('/sfu/')) {
            // Called with fetch from the game's site: answer the browser's CORS checks.
            const cors: Record<string, string> = originOk ? {
                'Access-Control-Allow-Origin': origin || '*',
                'Access-Control-Allow-Methods': 'POST, PUT',
                'Access-Control-Allow-Headers': `Content-Type, ${PIN_HEADER}`,
                Vary: 'Origin',
            } : {};
            if (!originOk) return new Response('Forbidden', { status: 403 });
            if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
            const app = sfuApp(env);
            if (!app) return new Response('video calls are off', { status: 503, headers: cors });
            return proxySfu(request, url.pathname.slice('/sfu/'.length), app, parsePins(env.PINS), cors);
        }

        if (url.pathname !== '/room') return new Response('Khôi & Nguyên family room', { status: 200 });
        if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected WebSocket', { status: 426 });
        if (!originOk) return new Response('Forbidden', { status: 403 });
        const room = env.ROOM.get(env.ROOM.idFromName('family'));
        return room.fetch(request);
    },
};

interface Attachment {
    member: MemberId | null;
    call?: CallInfo | null;
    ready: boolean;
    away?: boolean;
}

/**
 * One room for the whole family. Uses hibernatable WebSockets: each socket's member and
 * call details live in its attachment, so they survive the object sleeping between messages.
 */
export class FamilyRoom extends DurableObject<Env> {
    private readonly core: RoomCore;
    private readonly wrappers = new WeakMap<WebSocket, RoomConn>();
    private ice: { servers: unknown[]; at: number } | null = null;

    constructor(ctx: DurableObjectState, env: Env) {
        super(ctx, env);
        this.core = new RoomCore(
            parsePins(env.PINS),
            () => this.ctx.getWebSockets().map((ws) => this.wrap(ws)),
            () => this.iceServers(),
            Date.now,
            Math.random,
            {
                load: () => ctx.storage.kv.get<SavedRoom>(ROOM_KEY),
                save: (room) => ctx.storage.kv.put(ROOM_KEY, room),
            },
            this.pusher(env.VAPID_JWK),
            sfuApp(env) !== null,
        );
    }

    private pusher(jwk: string | undefined): RoomPush | null {
        let key: string;
        try {
            if (!jwk) return null;
            key = vapidPublicKey(jwk);
        } catch {
            return null; // a broken key only turns notifications off, the room still works
        }
        let vapid: Promise<Vapid> | null = null;
        return {
            key,
            send: async (sub, note) => {
                vapid ??= loadVapid(jwk, PUSH_SUBJECT);
                return sendPush(await vapid, sub, note);
            },
        };
    }

    async fetch(): Promise<Response> {
        const pair = new WebSocketPair();
        const [client, server] = Object.values(pair);
        server.serializeAttachment({ member: null, call: null, ready: false } satisfies Attachment);
        this.ctx.acceptWebSocket(server);
        return new Response(null, { status: 101, webSocket: client });
    }

    async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
        if (typeof message !== 'string') return;
        await this.core.onMessage(this.wrap(ws), message);
    }

    async webSocketClose(ws: WebSocket): Promise<void> {
        this.core.onClose(this.wrap(ws));
    }

    async webSocketError(ws: WebSocket): Promise<void> {
        this.core.onClose(this.wrap(ws));
    }

    /** The same RoomConn object for the same socket, backed by the socket's attachment. */
    private wrap(ws: WebSocket): RoomConn {
        let conn = this.wrappers.get(ws);
        if (conn) return conn;
        const read = (): Attachment => (ws.deserializeAttachment() as Attachment | null) ?? { member: null, call: null, ready: false };
        const write = (patch: Partial<Attachment>) => ws.serializeAttachment({ ...read(), ...patch });
        conn = {
            get member() { return read().member; },
            set member(member: MemberId | null) { write({ member }); },
            get call() { return read().call ?? null; },
            set call(call: CallInfo | null) { write({ call }); },
            get ready() { return !!read().ready; },
            set ready(ready: boolean) { write({ ready }); },
            get away() { return !!read().away; },
            set away(away: boolean) { write({ away }); },
            send(msg: ServerMessage) {
                try { ws.send(JSON.stringify(msg)); } catch { /* socket already closing */ }
            },
            close(code: number, reason: string) {
                try { ws.close(code, reason); } catch { /* already closed */ }
            },
        };
        this.wrappers.set(ws, conn);
        return conn;
    }

    /** STUN plus short-lived Cloudflare TURN credentials when a TURN key is configured. */
    private async iceServers(): Promise<unknown[]> {
        const { TURN_KEY_ID: id, TURN_KEY_API_TOKEN: token } = this.env;
        if (!id || !token) return STUN_ONLY;
        if (this.ice && Date.now() - this.ice.at < ICE_CACHE_MS) return this.ice.servers;
        try {
            const res = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${id}/credentials/generate-ice-servers`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({ ttl: 86400 }),
            });
            if (!res.ok) return STUN_ONLY;
            const body = await res.json() as { iceServers?: unknown };
            const servers = Array.isArray(body.iceServers) ? body.iceServers : body.iceServers ? [body.iceServers] : STUN_ONLY;
            this.ice = { servers, at: Date.now() };
            return servers;
        } catch {
            return STUN_ONLY;
        }
    }
}
