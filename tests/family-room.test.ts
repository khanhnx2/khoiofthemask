import test from 'node:test';
import assert from 'node:assert/strict';
import {
    CHAT_HISTORY, CHAT_MAX_LENGTH, CallInfo, CLOSE_BAD_PIN, CLOSE_KICKED, MemberId, RACE_COUNTDOWN_MS, SavedRoom, RoomConn, RoomCore, ServerMessage, parsePins, rankRace,
} from '../assets/scripts/logic/family-room';

// Test-only PINs; the real ones live only in the server's secret store.
const PINS: Record<string, MemberId> = { '111111': 'bo', '222222': 'khoi', '333333': 'nguyen' };

class FakeConn implements RoomConn {
    member: MemberId | null = null;
    call: CallInfo | null = null;
    ready = false;
    away = false;
    inbox: ServerMessage[] = [];
    closed: number | null = null;
    send(msg: ServerMessage): void { this.inbox.push(msg); }
    close(code: number): void { this.closed = code; }
    last<T extends ServerMessage['t']>(t: T): Extract<ServerMessage, { t: T }> | undefined {
        return [...this.inbox].reverse().find((m) => m.t === t) as Extract<ServerMessage, { t: T }> | undefined;
    }
}

/** A room with video calls available, unless `calls` is false. */
function room(calls = true) {
    const conns: FakeConn[] = [];
    let t = 1000;
    const core = new RoomCore(PINS, () => conns.filter((c) => c.closed === null), async () => [{ urls: 'stun:x' }], () => t, () => 0.5,
        null, null, calls);
    const connect = async (pin: string) => {
        const c = new FakeConn();
        conns.push(c);
        await core.onMessage(c, JSON.stringify({ t: 'hello', pin }));
        return c;
    };
    const say = (c: FakeConn, msg: object) => core.onMessage(c, JSON.stringify(msg));
    return { core, connect, say, tick: (ms: number) => { t += ms; } };
}

test('a correct PIN logs in as that member, a wrong one is turned away', async () => {
    const r = room();
    const dad = await r.connect('111111');
    assert.equal(dad.member, 'bo');
    const welcome = dad.last('welcome');
    assert.ok(welcome && welcome.you === 'bo' && welcome.iceServers.length === 1);
    const stranger = await r.connect('999999');
    assert.equal(stranger.member, null);
    assert.equal(stranger.closed, CLOSE_BAD_PIN);
    assert.ok(stranger.last('bad-pin'));
});

test('logging in again elsewhere logs the older connection out', async () => {
    const r = room();
    const phone = await r.connect('222222');
    const khoiMembers = await r.connect('333333');
    const tablet = await r.connect('222222');
    assert.ok(phone.last('kicked'));
    assert.equal(phone.closed, CLOSE_KICKED);
    assert.equal(phone.member, null);
    assert.equal(tablet.member, 'khoi');
    // The others still see Khôi online exactly once.
    assert.deepEqual(khoiMembers.last('members')?.members.map((m) => m.id), ['khoi', 'nguyen']);
});

test('who is in the video call, and with which SFU tracks, is shared with everyone', async () => {
    const r = room();
    const dad = await r.connect('111111');
    const khoi = await r.connect('222222');
    assert.equal(dad.last('welcome')?.calls, true);
    const call = { session: 'sess-1', tracks: ['audio', 'video'] };
    await r.say(dad, { t: 'call', call });
    assert.deepEqual(khoi.last('members')?.members, [
        { id: 'bo', call, ready: false, racing: false }, { id: 'khoi', call: null, ready: false, racing: false },
    ]);
    await r.say(dad, { t: 'call', call: null });
    assert.equal(khoi.last('members')?.members[0].call, null, 'left the call');

    // Bad call details count as not being in the call.
    for (const bad of [{ session: 'a b', tracks: ['audio'] }, { session: 's', tracks: [] }, { session: 's', tracks: ['<x>'] }, 'x']) {
        await r.say(dad, { t: 'call', call: bad });
        assert.equal(khoi.last('members')?.members[0].call, null, JSON.stringify(bad));
    }

    // Leaving the room ends the call too.
    await r.say(dad, { t: 'call', call });
    r.core.onClose(dad);
    assert.deepEqual(khoi.last('members')?.members.map((m) => m.id), ['khoi']);
});

test('a race needs two ready members, then counts down 10 s with them', async () => {
    const r = room();
    const dad = await r.connect('111111');
    const khoi = await r.connect('222222');
    const nguyen = await r.connect('333333');
    await r.say(khoi, { t: 'ready', on: true });
    assert.equal(khoi.last('race'), undefined, 'one ready member is not enough');
    assert.equal(dad.last('members')?.members.find((m) => m.id === 'khoi')?.ready, true);

    // Un-ready and ready again still needs a second member.
    await r.say(khoi, { t: 'ready', on: false });
    await r.say(khoi, { t: 'ready', on: true });
    await r.say(dad, { t: 'ready', on: true });
    const race = dad.last('race')?.race;
    assert.ok(race);
    assert.equal(race.startsIn, RACE_COUNTDOWN_MS);
    assert.deepEqual(race.players, ['bo', 'khoi']);
    assert.equal(khoi.last('race')?.race.seed, race.seed, 'everyone gets the same endless cave');
    assert.equal(nguyen.last('race'), undefined, 'not ready: not in the race');
    assert.deepEqual(nguyen.last('members')?.members.map((m) => m.ready), [false, false, false], 'ready flags reset');
});

test('getting ready during the countdown joins the race, too late waits for the next', async () => {
    const r = room();
    const dad = await r.connect('111111');
    const khoi = await r.connect('222222');
    const nguyen = await r.connect('333333');
    await r.say(dad, { t: 'ready', on: true });
    await r.say(khoi, { t: 'ready', on: true });
    r.tick(4000);
    await r.say(nguyen, { t: 'ready', on: true });
    const joined = nguyen.last('race')?.race;
    assert.ok(joined);
    assert.equal(joined.startsIn, RACE_COUNTDOWN_MS - 4000, 'starts at the same moment as the others');
    assert.deepEqual(dad.last('race')?.race.players, ['bo', 'khoi', 'nguyen'], 'the others learn about the new player');

    const r2 = room();
    const a = await r2.connect('111111');
    const b = await r2.connect('222222');
    const c = await r2.connect('333333');
    await r2.say(a, { t: 'ready', on: true });
    await r2.say(b, { t: 'ready', on: true });
    const first = a.last('race')!.race;
    r2.tick(RACE_COUNTDOWN_MS - 1000);
    await r2.say(c, { t: 'ready', on: true });
    assert.equal(c.last('race'), undefined, 'too close to the start');
    assert.equal(a.last('members')?.members.find((m) => m.id === 'nguyen')?.ready, true, 'stays ready');
    // When the race ends, Nguyên plus one more ready member start the next one.
    await r2.say(a, { t: 'race-result', id: first.id, result: { height: 10, score: 50, time: 20, left: false } });
    await r2.say(b, { t: 'race-result', id: first.id, result: { height: 12, score: 60, time: 25, left: false } });
    await r2.say(a, { t: 'ready', on: true });
    assert.deepEqual(c.last('race')?.race.players, ['bo', 'nguyen']);
});

test('a race ends when all of its players report, dropouts count as leaving', async () => {
    const r = room();
    const dad = await r.connect('111111');
    const khoi = await r.connect('222222');
    const nguyen = await r.connect('333333');
    for (const c of [dad, khoi, nguyen]) await r.say(c, { t: 'ready', on: true });
    const race = dad.last('race')!.race;
    assert.deepEqual(race.players, ['bo', 'khoi', 'nguyen']);

    // Ready again while racing does nothing.
    const races = dad.inbox.filter((m) => m.t === 'race').length;
    await r.say(dad, { t: 'ready', on: true });
    assert.equal(dad.inbox.filter((m) => m.t === 'race').length, races);
    assert.equal(dad.ready, false);

    await r.say(dad, { t: 'pos', x: 4, y: 9 });
    assert.deepEqual(khoi.last('pos'), { t: 'pos', from: 'bo', x: 4, y: 9 });
    assert.equal(dad.last('pos'), undefined, 'no echo to the sender');

    await r.say(dad, { t: 'race-result', id: race.id, result: { height: 87, score: 900, time: 61.5, left: false } });
    await r.say(khoi, { t: 'race-result', id: race.id, result: { height: 142, score: 1500, time: 95.2, left: false } });
    assert.equal(nguyen.last('race-over'), undefined);
    nguyen.closed = 1000; // Nguyên drops out: counts as leaving the race
    r.core.onClose(nguyen);
    const over = dad.last('race-over');
    assert.ok(over);
    assert.equal(over.results.nguyen?.left, true);
    assert.deepEqual(rankRace(over.results).map((e) => e.id), ['khoi', 'bo', 'nguyen']);
});

test('everyone sees who is racing, so a late arrival knows to wait', async () => {
    const r = room();
    const dad = await r.connect('111111');
    const khoi = await r.connect('222222');
    await r.say(dad, { t: 'ready', on: true });
    await r.say(khoi, { t: 'ready', on: true });
    const race = dad.last('race')!.race;
    r.tick(RACE_COUNTDOWN_MS + 5000);
    const nguyen = await r.connect('333333');
    const racing = () => nguyen.last('members')?.members.filter((m) => m.racing).map((m) => m.id);
    assert.deepEqual(nguyen.last('welcome')?.members.filter((m) => m.racing).map((m) => m.id), ['bo', 'khoi']);
    await r.say(nguyen, { t: 'ready', on: true });
    assert.equal(nguyen.last('race'), undefined, 'the race already started: wait for the next one');

    await r.say(dad, { t: 'race-result', id: race.id, result: { height: 5, score: 10, time: 15, left: false } });
    assert.deepEqual(racing(), ['khoi'], 'Bố is out');
    await r.say(khoi, { t: 'race-result', id: race.id, result: { height: 9, score: 30, time: 19, left: false } });
    assert.deepEqual(racing(), [], 'the race is over');
});

test('a race survives the server going to sleep during the countdown', async () => {
    let saved: SavedRoom | undefined;
    const store = { load: () => saved && structuredClone(saved), save: (room: SavedRoom) => { saved = structuredClone(room); } };
    const conns: FakeConn[] = [];
    const make = () => new RoomCore(PINS, () => conns, async () => [], () => 1000, () => 0.5, store);
    let core = make();
    const join = async (pin: string) => {
        const c = new FakeConn();
        conns.push(c);
        await core.onMessage(c, JSON.stringify({ t: 'hello', pin }));
        return c;
    };
    const dad = await join('111111');
    const khoi = await join('222222');
    await core.onMessage(dad, JSON.stringify({ t: 'ready', on: true }));
    await core.onMessage(khoi, JSON.stringify({ t: 'ready', on: true }));
    const race = dad.last('race')!.race;

    core = make(); // woken up again: a brand-new object, same sockets
    await core.onMessage(khoi, JSON.stringify({ t: 'pos', x: 3, y: 20 }));
    assert.deepEqual(dad.last('pos'), { t: 'pos', from: 'khoi', x: 3, y: 20 }, 'positions still relayed');
    await core.onMessage(dad, JSON.stringify({ t: 'race-result', id: race.id, result: { height: 4, score: 8, time: 9, left: false } }));
    await core.onMessage(khoi, JSON.stringify({ t: 'race-result', id: race.id, result: { height: 19, score: 50, time: 30, left: false } }));
    assert.ok(dad.last('race-over'), 'results still counted');
    assert.equal(saved?.race, null);
    assert.equal(saved?.nextRaceId, race.id + 1);
});

test('chat lines reach everyone, are cleaned up, and the latest are kept for later logins', async () => {
    const r = room();
    const dad = await r.connect('111111');
    const khoi = await r.connect('222222');
    await r.say(dad, { t: 'chat', text: '  Chào cả nhà!  ' });
    assert.deepEqual(khoi.last('chat')?.line, { from: 'bo', text: 'Chào cả nhà!', at: 1000 });
    assert.ok(dad.last('chat'), 'the sender sees their own line too');
    await r.say(khoi, { t: 'chat', text: '   ' });
    assert.equal(dad.inbox.filter((m) => m.t === 'chat').length, 1, 'blank lines are dropped');
    await r.say(khoi, { t: 'chat', text: 'x'.repeat(CHAT_MAX_LENGTH + 50) });
    assert.equal(dad.last('chat')?.line.text.length, CHAT_MAX_LENGTH);
    for (let i = 0; i < CHAT_HISTORY; i++) await r.say(khoi, { t: 'chat', text: `#${i}` });

    const nguyen = await r.connect('333333');
    const history = nguyen.last('welcome')!.chat;
    assert.equal(history.length, CHAT_HISTORY);
    assert.equal(history[history.length - 1].text, `#${CHAT_HISTORY - 1}`);

    const stranger = new FakeConn();
    await r.core.onMessage(stranger, JSON.stringify({ t: 'chat', text: 'spam' }));
    assert.notEqual(dad.last('chat')?.line.text, 'spam', 'only members can chat');
});

test('the race ranking puts the highest climb first and dropouts last', () => {
    const run = (height: number, score: number, left = false) => ({ height, score, time: 10, left });
    const ranked = rankRace({ bo: run(50, 400), khoi: run(0, 0, true), nguyen: run(50, 650) });
    assert.deepEqual(ranked.map((e) => e.id), ['nguyen', 'bo', 'khoi']);
});

test('the PINS secret is parsed and unknown member ids are dropped', () => {
    assert.deepEqual(parsePins('{"1":"bo","2":"khoi","3":"mallory"}'), { 1: 'bo', 2: 'khoi' });
    assert.deepEqual(parsePins(undefined), {});
});

// ---------------------------------------------------------------- notifications

const SUB = (n: number) => ({ endpoint: `https://push.example.com/${n}`, keys: { p256dh: `p${n}`, auth: `a${n}` } });

/** A room with a recording push sender; `gone` endpoints answer as dropped subscriptions. */
function pushRoom(gone: string[] = []) {
    const sent: Array<{ to: string; title: string; body: string; tag: string }> = [];
    const conns: FakeConn[] = [];
    let t = 1000;
    let saved: SavedRoom | undefined;
    const core = new RoomCore(PINS, () => conns.filter((c) => c.closed === null), async () => [], () => t, () => 0.5,
        { load: () => saved, save: (s) => { saved = s; } },
        {
            key: 'PUBLIC-KEY',
            send: async (sub, note) => {
                sent.push({ to: sub.endpoint, ...note });
                return gone.includes(sub.endpoint) ? 'gone' : 'ok';
            },
        });
    const connect = async (pin: string) => {
        const c = new FakeConn();
        conns.push(c);
        await core.onMessage(c, JSON.stringify({ t: 'hello', pin }));
        return c;
    };
    const say = (c: FakeConn, msg: object) => core.onMessage(c, JSON.stringify(msg));
    const leave = (c: FakeConn) => { c.closed = 1000; core.onClose(c); };
    return { sent, connect, say, leave, saved: () => saved, tick: (ms: number) => { t += ms; } };
}

test('the welcome carries the notification key', async () => {
    const r = pushRoom();
    const dad = await r.connect('111111');
    assert.equal(dad.last('welcome')?.pushKey, 'PUBLIC-KEY');
    const plain = await room().connect('111111');
    assert.equal(plain.last('welcome')?.pushKey, null, 'no sender configured: no notifications');
});

test('a chat line notifies members who left the game, not the sender or those playing', async () => {
    const r = pushRoom();
    const dad = await r.connect('111111');
    await r.say(dad, { t: 'push', sub: SUB(1), on: true });
    const nguyen = await r.connect('333333');
    await r.say(nguyen, { t: 'push', sub: SUB(3), on: true });
    r.leave(dad);
    const khoi = await r.connect('222222');
    await r.say(khoi, { t: 'push', sub: SUB(2), on: true });

    await r.say(khoi, { t: 'chat', text: 'Bố ơi đua không?' });
    assert.deepEqual(r.sent, [{ to: SUB(1).endpoint, title: 'Khôi nhắn', body: 'Bố ơi đua không?', tag: 'chat' }]);

    // Nguyên puts the game in the background: now she is notified too.
    await r.say(nguyen, { t: 'away', on: true });
    await r.say(khoi, { t: 'chat', text: 'Nguyên ơi' });
    assert.deepEqual(r.sent.slice(1).map((s) => s.to), [SUB(1).endpoint, SUB(3).endpoint]);
});

test('getting ready calls absent members to the waiting room, at most once a minute each', async () => {
    const r = pushRoom();
    const dad = await r.connect('111111');
    await r.say(dad, { t: 'push', sub: SUB(1), on: true });
    r.leave(dad);
    const khoi = await r.connect('222222');
    await r.say(khoi, { t: 'ready', on: true });
    assert.deepEqual(r.sent, [{ to: SUB(1).endpoint, title: 'Phòng chờ', body: 'Khôi đang ở phòng chờ. Vào đua nào!', tag: 'waiting' }]);
    await r.say(khoi, { t: 'ready', on: false });
    await r.say(khoi, { t: 'ready', on: true });
    assert.equal(r.sent.length, 1, 'in and out again right away: no second call');
    r.tick(61000);
    await r.say(khoi, { t: 'ready', on: false });
    await r.say(khoi, { t: 'ready', on: true });
    assert.equal(r.sent.length, 2);
});

test('a race starting notifies absent members, not its players', async () => {
    const r = pushRoom();
    const nguyen = await r.connect('333333');
    await r.say(nguyen, { t: 'push', sub: SUB(3), on: true });
    r.leave(nguyen);
    const dad = await r.connect('111111');
    await r.say(dad, { t: 'push', sub: SUB(1), on: true });
    const khoi = await r.connect('222222');
    await r.say(dad, { t: 'ready', on: true });
    await r.say(khoi, { t: 'ready', on: true });
    const race = r.sent.filter((s) => s.tag === 'race');
    assert.deepEqual(race, [{ to: SUB(3).endpoint, title: 'Cuộc đua đang diễn ra', body: 'Bố, Khôi đang đua. Vào phòng để đua lượt sau nhé!', tag: 'race' }]);
    assert.ok(!r.sent.some((s) => s.to === SUB(1).endpoint), 'players are in the game');
});

test('subscriptions are kept, moved with the device, turned off, and dropped when gone', async () => {
    const r = pushRoom([SUB(9).endpoint]);
    const dad = await r.connect('111111');
    await r.say(dad, { t: 'push', sub: SUB(1), on: true });
    await r.say(dad, { t: 'push', sub: SUB(9), on: true });
    await r.say(dad, { t: 'push', sub: { endpoint: 'http://insecure.example/', keys: { p256dh: 'p', auth: 'a' } }, on: true });
    assert.deepEqual(r.saved()?.push?.bo?.map((s) => s.endpoint), [SUB(1).endpoint, SUB(9).endpoint]);

    // Khôi logs in on Dad's first device: it now belongs to Khôi.
    const khoi = await r.connect('222222');
    await r.say(khoi, { t: 'push', sub: SUB(1), on: true });
    assert.deepEqual(r.saved()?.push?.bo?.map((s) => s.endpoint), [SUB(9).endpoint]);
    assert.deepEqual(r.saved()?.push?.khoi?.map((s) => s.endpoint), [SUB(1).endpoint]);

    // A gone subscription is forgotten after the push service says so.
    r.leave(dad);
    await r.say(khoi, { t: 'chat', text: 'hi' });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(r.saved()?.push?.bo, []);

    await r.say(khoi, { t: 'push', sub: SUB(1), on: false });
    assert.deepEqual(r.saved()?.push?.khoi, []);
});

test('emotes go to the other players of the race only, and only known ones', async () => {
    const r = room();
    const dad = await r.connect('111111');
    const khoi = await r.connect('222222');
    const nguyen = await r.connect('333333');
    await r.say(dad, { t: 'emote', id: 'hello' });
    assert.equal(khoi.last('emote'), undefined, 'no race: nothing to react to');

    await r.say(dad, { t: 'ready', on: true });
    await r.say(khoi, { t: 'ready', on: true });
    r.tick(9000); // too late for Nguyên to join
    await r.say(nguyen, { t: 'ready', on: true });
    await r.say(dad, { t: 'emote', id: 'yahoo' });
    assert.deepEqual(khoi.last('emote'), { t: 'emote', from: 'bo', id: 'yahoo' });
    assert.equal(dad.last('emote'), undefined, 'not echoed to the sender');
    assert.equal(nguyen.last('emote'), undefined, 'not in this race');
    await r.say(nguyen, { t: 'emote', id: 'grr' });
    assert.equal(dad.last('emote'), undefined, 'outsiders cannot send either');
    await r.say(khoi, { t: 'emote', id: 'not-an-emote' });
    assert.equal(dad.last('emote'), undefined);
});

test('with video calls off, nobody joins the call and no relays are handed out', async () => {
    const r = room(false);
    const dad = await r.connect('111111');
    const khoi = await r.connect('222222');
    assert.equal(dad.last('welcome')?.calls, false);
    assert.deepEqual(dad.last('welcome')?.iceServers, []);
    await r.say(dad, { t: 'call', call: { session: 's', tracks: ['audio', 'video'] } });
    assert.equal(khoi.last('members')?.members.find((m) => m.id === 'bo')?.call, null);
});
