/**
 * The family room: who is online, voice chat signalling and 3-player races.
 * Shared by the Cloudflare server (which runs RoomCore) and the game (which speaks
 * the same messages). Pure TypeScript: no Cloudflare, browser or cc imports.
 */

/** Room members are the playable heroes. */
export type MemberId = 'bo' | 'khoi' | 'nguyen';
export const MEMBERS: readonly MemberId[] = ['bo', 'khoi', 'nguyen'];

/** Seconds of countdown between "race!" and the start, so everyone starts together. */
export const RACE_COUNTDOWN_MS = 4000;
/** A race that nobody finishes in this time ends anyway. */
export const RACE_MAX_MS = 6 * 60 * 1000;

export interface RaceInfo {
    id: number;
    level: number;
    seed: number;
    /** Milliseconds from when the client receives this message until the start. */
    startsIn: number;
    players: MemberId[];
}

export interface RaceResult {
    won: boolean;
    /** Seconds from the start to the exit (or to the end of the run). */
    time: number;
    stars: number;
}

export interface MemberState {
    id: MemberId;
    voice: boolean;
}

export type ClientMessage =
    | { t: 'hello'; pin: string }
    | { t: 'voice'; on: boolean }
    | { t: 'signal'; to: MemberId; data: unknown }
    | { t: 'race-start'; level: number }
    | { t: 'pos'; x: number; y: number }
    | { t: 'race-result'; id: number; result: RaceResult };

export type ServerMessage =
    | { t: 'welcome'; you: MemberId; members: MemberState[]; iceServers: unknown[] }
    | { t: 'members'; members: MemberState[] }
    | { t: 'bad-pin' }
    | { t: 'kicked' }
    | { t: 'signal'; from: MemberId; data: unknown }
    | { t: 'race'; race: RaceInfo }
    | { t: 'pos'; from: MemberId; x: number; y: number }
    | { t: 'race-result'; from: MemberId; result: RaceResult }
    | { t: 'race-over'; id: number; results: Partial<Record<MemberId, RaceResult>> };

/** Close codes the client reacts to. */
export const CLOSE_BAD_PIN = 4001;
export const CLOSE_KICKED = 4002;

/** One open connection, as the room sees it. */
export interface RoomConn {
    member: MemberId | null;
    voice: boolean;
    send(msg: ServerMessage): void;
    close(code: number, reason: string): void;
}

interface Race {
    id: number;
    level: number;
    seed: number;
    players: MemberId[];
    results: Partial<Record<MemberId, RaceResult>>;
    startedAt: number;
}

/**
 * Room rules:
 * - a connection joins by sending the PIN of one member;
 * - one connection per member: a newer login takes over and the older one is logged out;
 * - signalling and race positions are relayed between members;
 * - a race includes everyone online when it starts and ends when all of them report a result.
 */
export class RoomCore {
    private race: Race | null = null;
    private nextRaceId = 1;

    constructor(
        private readonly pins: Readonly<Record<string, MemberId>>,
        private readonly conns: () => RoomConn[],
        private readonly iceServers: () => Promise<unknown[]>,
        private readonly now: () => number = Date.now,
        private readonly random: () => number = Math.random,
    ) {}

    /** Members with a logged-in connection, in a fixed order. */
    members(): MemberState[] {
        const online = this.conns().filter((c) => c.member);
        return MEMBERS.filter((id) => online.some((c) => c.member === id))
            .map((id) => ({ id, voice: online.some((c) => c.member === id && c.voice) }));
    }

    private find(member: MemberId): RoomConn | undefined {
        return this.conns().find((c) => c.member === member);
    }

    private broadcast(msg: ServerMessage, except?: RoomConn): void {
        for (const c of this.conns()) if (c.member && c !== except) c.send(msg);
    }

    async onMessage(conn: RoomConn, raw: string): Promise<void> {
        let msg: ClientMessage;
        try {
            msg = JSON.parse(raw) as ClientMessage;
        } catch {
            return;
        }
        if (msg.t === 'hello') {
            await this.hello(conn, String(msg.pin ?? ''));
            return;
        }
        const me = conn.member;
        if (!me) return; // everything else needs a login
        switch (msg.t) {
            case 'voice':
                conn.voice = !!msg.on;
                this.broadcast({ t: 'members', members: this.members() });
                break;
            case 'signal': {
                const to = this.find(msg.to);
                if (to && to !== conn) to.send({ t: 'signal', from: me, data: msg.data });
                break;
            }
            case 'race-start':
                this.startRace(Math.max(0, Math.floor(Number(msg.level) || 0)));
                break;
            case 'pos':
                if (this.race && this.race.players.includes(me)) {
                    this.broadcast({ t: 'pos', from: me, x: Number(msg.x), y: Number(msg.y) }, conn);
                }
                break;
            case 'race-result':
                this.addResult(me, msg.id, msg.result);
                break;
            default:
                break;
        }
    }

    private async hello(conn: RoomConn, pin: string): Promise<void> {
        const member = this.pins[pin];
        if (!member) {
            conn.send({ t: 'bad-pin' });
            conn.close(CLOSE_BAD_PIN, 'bad pin');
            return;
        }
        // The newest login wins: log out the member's older connection.
        const old = this.find(member);
        if (old && old !== conn) {
            old.member = null;
            old.voice = false;
            old.send({ t: 'kicked' });
            old.close(CLOSE_KICKED, 'logged in elsewhere');
        }
        conn.member = member;
        conn.voice = false;
        conn.send({ t: 'welcome', you: member, members: this.members(), iceServers: await this.iceServers() });
        this.broadcast({ t: 'members', members: this.members() }, conn);
        // Someone dropping out of a race (by being logged out) counts as not finishing.
        if (old && this.race?.players.includes(member) && !this.race.results[member]) {
            this.addResult(member, this.race.id, { won: false, time: 0, stars: 0 });
        }
    }

    onClose(conn: RoomConn): void {
        const me = conn.member;
        conn.member = null;
        conn.voice = false;
        if (!me) return;
        this.broadcast({ t: 'members', members: this.members() });
        if (this.race?.players.includes(me) && !this.race.results[me]) {
            this.addResult(me, this.race.id, { won: false, time: 0, stars: 0 });
        }
    }

    private startRace(level: number): void {
        if (this.race && this.now() - this.race.startedAt < RACE_MAX_MS) return; // one race at a time
        const players = this.members().map((m) => m.id);
        if (players.length === 0) return;
        this.race = {
            id: this.nextRaceId++,
            level,
            seed: Math.floor(this.random() * 1e9),
            players,
            results: {},
            startedAt: this.now(),
        };
        const { id, seed } = this.race;
        this.broadcast({ t: 'race', race: { id, level, seed, startsIn: RACE_COUNTDOWN_MS, players } });
    }

    private addResult(member: MemberId, id: number, result: RaceResult): void {
        const race = this.race;
        if (!race || race.id !== id || !race.players.includes(member) || race.results[member]) return;
        const clean: RaceResult = {
            won: !!result?.won, time: Math.max(0, Number(result?.time) || 0), stars: Math.max(0, Math.min(3, Number(result?.stars) || 0)),
        };
        race.results[member] = clean;
        this.broadcast({ t: 'race-result', from: member, result: clean });
        if (race.players.every((p) => race.results[p])) {
            this.broadcast({ t: 'race-over', id: race.id, results: race.results });
            this.race = null;
        }
    }
}

/** Race ranking: finishers by time, then everyone who did not reach the exit. */
export function rankRace(results: Partial<Record<MemberId, RaceResult>>): Array<{ id: MemberId; result: RaceResult }> {
    return MEMBERS.filter((id) => results[id])
        .map((id) => ({ id, result: results[id]! }))
        .sort((a, b) => {
            if (a.result.won !== b.result.won) return a.result.won ? -1 : 1;
            return a.result.won ? a.result.time - b.result.time : b.result.time - a.result.time;
        });
}

/** Parse the PINS secret: a JSON object mapping each PIN to a member id. */
export function parsePins(json: string | undefined): Record<string, MemberId> {
    const out: Record<string, MemberId> = {};
    if (!json) return out;
    const raw = JSON.parse(json) as Record<string, string>;
    for (const [pin, id] of Object.entries(raw)) {
        if ((MEMBERS as readonly string[]).includes(id)) out[pin] = id as MemberId;
    }
    return out;
}
