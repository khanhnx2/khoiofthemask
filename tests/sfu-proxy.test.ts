import test from 'node:test';
import assert from 'node:assert/strict';
import { MemberId } from '../assets/scripts/logic/family-room';
import { PIN_HEADER, proxySfu, sfuRoute } from '../server/src/sfu-proxy';

// Test-only values; the real ones live only in the server's secret store.
const PINS: Record<string, MemberId> = { '111111': 'bo' };
const APP = { appId: 'app-123', token: 'test-token' };
const CORS = { 'Access-Control-Allow-Origin': 'https://game.example' };

test('only the SFU calls a video call needs are allowed, each with its own method', () => {
    assert.ok(sfuRoute('sessions/new', 'POST'));
    assert.ok(sfuRoute('sessions/abc-1/tracks/new', 'POST'));
    assert.ok(sfuRoute('sessions/abc-1/renegotiate', 'PUT'));
    assert.ok(sfuRoute('sessions/abc-1/tracks/close', 'PUT'));
    assert.ok(!sfuRoute('sessions/new', 'GET'));
    assert.ok(!sfuRoute('sessions/abc-1/tracks/new', 'PUT'));
    assert.ok(!sfuRoute('sessions/abc-1', 'GET'), 'no session details');
    assert.ok(!sfuRoute('sessions/../../other', 'POST'));
    assert.ok(!sfuRoute('apps/x/sessions/new', 'POST'));
});

/** Run proxySfu with fetch replaced by a recorder. */
async function run(path: string, init: RequestInit & { pin?: string }) {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: string, req: RequestInit) => {
        calls.push({ url, init: req });
        return new Response('{"sessionId":"s1"}', { status: 201, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;
    try {
        const headers: Record<string, string> = init.pin ? { [PIN_HEADER]: init.pin } : {};
        const res = await proxySfu(new Request(`https://room.example/sfu/${path}`, { ...init, headers }), path, APP, PINS, CORS);
        return { res, calls };
    } finally {
        globalThis.fetch = real;
    }
}

test('a member call is forwarded to the SFU app with the secret, and the answer comes back', async () => {
    const { res, calls } = await run('sessions/new', { method: 'POST', pin: '111111' });
    assert.equal(res.status, 201);
    assert.equal(await res.text(), '{"sessionId":"s1"}');
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), 'https://game.example');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://rtc.live.cloudflare.com/v1/apps/app-123/sessions/new');
    assert.equal((calls[0].init.headers as Record<string, string>).Authorization, 'Bearer test-token');
});

test('a wrong PIN or an unknown call never reaches the SFU', async () => {
    const stranger = await run('sessions/new', { method: 'POST', pin: '999999' });
    assert.equal(stranger.res.status, 401);
    assert.equal(stranger.calls.length, 0);
    const odd = await run('sessions/s1', { method: 'POST', pin: '111111' });
    assert.equal(odd.res.status, 404);
    assert.equal(odd.calls.length, 0);
});
