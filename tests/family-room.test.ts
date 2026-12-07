import test from 'node:test';
import assert from 'node:assert/strict';
import {
    CLOSE_BAD_PIN, CLOSE_KICKED, MemberId, RoomConn, RoomCore, ServerMessage, parsePins, rankRace,
} from '../assets/scripts/logic/family-room';

// Test-only PINs; the real ones live only in the server's secret store.
const PINS: Record<string, MemberId> = { '111111': 'bo', '222222': 'khoi', '333333': 'nguyen' };

class FakeConn implements RoomConn {
    member: MemberId | null = null;
    voice = false;
    inbox: ServerMessage[] = [];
    closed: number | null = null;
    send(msg: ServerMessage): void { this.inbox.push(msg); }
    close(code: number): void { this.closed = code; }
    last<T extends ServerMessage['t']>(t: T): Extract<ServerMessage, { t: T }> | undefined {
        return [...this.inbox].reverse().find((m) => m.t === t) as Extract<ServerMessage, { t: T }> | undefined;
    }
}

function room() {
    const conns: FakeConn[] = [];
    let t = 1000;
    const core = new RoomCore(PINS, () => conns.filter((c) => c.closed === null), async () => [{ urls: 'stun:x' }], () => t, () => 0.5);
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

test('signals reach only the member they are addressed to, and only after login', async () => {
    const r = room();
    const dad = await r.connect('111111');
    const khoi = await r.connect('222222');
    const nguyen = await r.connect('333333');
    await r.say(dad, { t: 'signal', to: 'khoi', data: { sdp: 'offer' } });
    assert.deepEqual(khoi.last('signal'), { t: 'signal', from: 'bo', data: { sdp: 'offer' } });
    assert.equal(nguyen.last('signal'), undefined);

    const anon = new FakeConn();
    await r.core.onMessage(anon, JSON.stringify({ t: 'signal', to: 'khoi', data: 'x' }));
    assert.equal(khoi.inbox.filter((m) => m.t === 'signal').length, 1, 'not logged in: nothing relayed');
});

test('the voice flag is shared with everyone', async () => {
    const r = room();
    const dad = await r.connect('111111');
    const khoi = await r.connect('222222');
    await r.say(dad, { t: 'voice', on: true });
    assert.deepEqual(khoi.last('members')?.members, [{ id: 'bo', voice: true }, { id: 'khoi', voice: false }]);
});

test('a race includes everyone online and ends when all of them report', async () => {
    const r = room();
    const dad = await r.connect('111111');
    const khoi = await r.connect('222222');
    const nguyen = await r.connect('333333');
    await r.say(khoi, { t: 'race-start', level: 41 });
    const race = nguyen.last('race')?.race;
    assert.ok(race);
    assert.equal(race.level, 41);
    assert.deepEqual(race.players, ['bo', 'khoi', 'nguyen']);
    assert.equal(dad.last('race')?.race.seed, race.seed, 'everyone gets the same seed');

    // A second start while racing is ignored.
    await r.say(dad, { t: 'race-start', level: 3 });
    assert.equal(dad.inbox.filter((m) => m.t === 'race').length, 1);

    await r.say(dad, { t: 'pos', x: 4, y: 9 });
    assert.deepEqual(khoi.last('pos'), { t: 'pos', from: 'bo', x: 4, y: 9 });
    assert.equal(dad.last('pos'), undefined, 'no echo to the sender');

    await r.say(dad, { t: 'race-result', id: race.id, result: { won: true, time: 31.5, stars: 2 } });
    await r.say(khoi, { t: 'race-result', id: race.id, result: { won: true, time: 28.1, stars: 3 } });
    assert.equal(nguyen.last('race-over'), undefined);
    nguyen.closed = 1000; // Nguyên drops out: counts as not finishing
    r.core.onClose(nguyen);
    const over = dad.last('race-over');
    assert.ok(over);
    assert.deepEqual(rankRace(over.results).map((e) => e.id), ['khoi', 'bo', 'nguyen']);
});

test('the PINS secret is parsed and unknown member ids are dropped', () => {
    assert.deepEqual(parsePins('{"1":"bo","2":"khoi","3":"mallory"}'), { 1: 'bo', 2: 'khoi' });
    assert.deepEqual(parsePins(undefined), {});
});
