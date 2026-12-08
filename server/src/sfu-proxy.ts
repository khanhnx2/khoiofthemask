/**
 * The game's way to the Cloudflare Realtime SFU. The SFU app secret has to stay on the server, so
 * the game calls /sfu/<path> here with its member PIN, and this forwards the few SFU calls a video
 * call needs to https://rtc.live.cloudflare.com/v1/apps/<app id>/<path>.
 */
import type { MemberId } from '../../assets/scripts/logic/family-room';

export interface SfuApp {
    appId: string;
    /** The SFU app secret (Bearer token). */
    token: string;
}

const SFU_BASE = 'https://rtc.live.cloudflare.com/v1/apps';
/** Biggest request forwarded (SDP offers and answers are a few KB). */
const MAX_BODY = 64 * 1024;
export const PIN_HEADER = 'X-Family-Pin';

/** The SFU calls the game may make, by path, with the method each one uses. */
export function sfuRoute(path: string, method: string): boolean {
    if (path === 'sessions/new') return method === 'POST';
    const m = /^sessions\/[\w-]{1,100}\/(tracks\/new|renegotiate|tracks\/close)$/.exec(path);
    if (!m) return false;
    return method === (m[1] === 'tracks/new' ? 'POST' : 'PUT');
}

/** Forward one SFU call for a logged-in member; everything else is refused. */
export async function proxySfu(
    request: Request, path: string, app: SfuApp, pins: Readonly<Record<string, MemberId>>, headers: Record<string, string>,
): Promise<Response> {
    const reply = (status: number, text: string) => new Response(text, { status, headers });
    if (!pins[request.headers.get(PIN_HEADER) ?? '']) return reply(401, 'bad pin');
    if (!sfuRoute(path, request.method)) return reply(404, 'unknown SFU call');
    const body = await request.text();
    if (body.length > MAX_BODY) return reply(413, 'too large');
    const res = await fetch(`${SFU_BASE}/${app.appId}/${path}`, {
        method: request.method,
        headers: { Authorization: `Bearer ${app.token}`, 'Content-Type': 'application/json' },
        body: body || undefined,
    });
    return new Response(await res.text(), {
        status: res.status,
        headers: { ...headers, 'Content-Type': res.headers.get('Content-Type') ?? 'application/json' },
    });
}
