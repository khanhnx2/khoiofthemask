/**
 * The family room: who is online, who is in the video call, chat and 3-player races.
 * Shared by the Cloudflare server (which runs RoomCore) and the game (which speaks
 * the same messages). Pure TypeScript: no Cloudflare, browser or cc imports.
 */
import { HEROES } from './save-data';

/** Room members are the playable heroes. */
export type MemberId = 'bo' | 'khoi' | 'nguyen';
export const MEMBERS: readonly MemberId[] = ['bo', 'khoi', 'nguyen'];

/**
 * Video call switch, for the server and the game. Off: no camera button, and the server refuses
 * calls (no SFU access, no TURN relays), which cost money. Calls also need the server's SFU app
 * secrets. Set to false (and deploy both) to turn calls off again.
 */
export const CALLS_ENABLED = true;

/**
 * Someone in the video call: the media goes through the Cloudflare Realtime SFU, so the room only
 * tells the others which SFU session holds that member's camera and microphone tracks.
 */
export interface CallInfo {
    session: string;
    /** Track names in that session (one audio, one video). */
    tracks: string[];
}

/** A race starts once this many members are ready. */
export const RACE_MIN_PLAYERS = 2;
/** Countdown between the race being set up and the start, so everyone starts together. */
export const RACE_COUNTDOWN_MS = 10000;
/** Someone who gets ready during the countdown still joins if at least this much is left. */
export const RACE_JOIN_MIN_MS = 2000;
/** An endless race still running after this long no longer blocks a new one. */
export const RACE_MAX_MS = 30 * 60 * 1000;

/** A race is an endless run on the same cave (same seed) for everyone. */
export interface RaceInfo {
    id: number;
    seed: number;
    /** Milliseconds from when the client receives this message until the start. */
    startsIn: number;
    players: MemberId[];
}

export interface RaceResult {
    /** Metres climbed before the run ended. */
    height: number;
    score: number;
    /** Seconds survived. */
    time: number;
    /** True when the player dropped out (closed the game or was logged out). */
    left: boolean;
}

/** The result recorded for someone who drops out of a race. */
const LEFT_RESULT: RaceResult = { height: 0, score: 0, time: 0, left: true };

export interface MemberState {
    id: MemberId;
    /** In the video call (null: not). */
    call: CallInfo | null;
    /** Pressed "ready" and waiting for a race. */
    ready: boolean;
    /** In the race going on now (countdown included) and not out yet. */
    racing: boolean;
}

/** One line of the family chat. */
export interface ChatLine {
    from: MemberId;
    text: string;
    /** Server time, ms. */
    at: number;
}

/** Lines kept and sent to whoever logs in. */
export const CHAT_HISTORY = 50;
/** Longest chat line, in characters. */
export const CHAT_MAX_LENGTH = 200;

/** Quick reactions racers send each other during a race. */
export const EMOTES = [
    { id: 'ok', icon: '👌', text: 'OK' },
    { id: 'hello', icon: '👋', text: 'Hello' },
    { id: 'yahoo', icon: '🎉', text: 'Yahoo!' },
    { id: 'grr', icon: '😠', text: 'Grừ!' },
    { id: 'scare', icon: '😱', text: 'Sợ quá!' },
    { id: 'haha', icon: '😂', text: 'Haha' },
    { id: 'go', icon: '💪', text: 'Cố lên!' },
    { id: 'wow', icon: '😮', text: 'Wow!' },
] as const;
export type EmoteId = typeof EMOTES[number]['id'];

/** A device's push subscription, as the browser's PushSubscription.toJSON() gives it. */
export interface PushSub {
    endpoint: string;
    keys: { p256dh: string; auth: string };
}

/** A notification for members who are not in the game. */
export interface PushNote {
    title: string;
    body: string;
    /** Notifications with the same tag replace each other on the device. */
    tag: 'chat' | 'race' | 'waiting';
}

/** How the room sends notifications (the server's Web Push sender). */
export interface RoomPush {
    /** Public key the browsers subscribe with. */
    key: string;
    send(sub: PushSub, note: PushNote): Promise<'ok' | 'gone' | 'error'>;
}

/** Devices kept per member (phone, tablet, computer...). */
export const PUSH_DEVICES = 4;
/** Someone going in and out of the waiting room notifies the others at most this often. */
export const WAITING_NOTE_MS = 60 * 1000;

export type ClientMessage =
    | { t: 'hello'; pin: string }
    /** Joined the video call with these SFU tracks, or left it (null). */
    | { t: 'call'; call: CallInfo | null }
    | { t: 'ready'; on: boolean }
    | { t: 'pos'; x: number; y: number }
    | { t: 'race-result'; id: number; result: RaceResult }
    | { t: 'chat'; text: string }
    | { t: 'emote'; id: EmoteId }
    /** Turn notifications on or off for this device. */
    | { t: 'push'; sub: PushSub; on: boolean }
    /** The game went to the background (or came back): notifications reach it while away. */
    | { t: 'away'; on: boolean };

export type ServerMessage =
    | {
        t: 'welcome'; you: MemberId; members: MemberState[]; iceServers: unknown[]; chat: ChatLine[]; pushKey: string | null;
        /** Video calls are available (switched on and the server has an SFU app). */
        calls: boolean;
    }
    | { t: 'members'; members: MemberState[] }
    | { t: 'bad-pin' }
    | { t: 'kicked' }
    | { t: 'race'; race: RaceInfo }
    | { t: 'pos'; from: MemberId; x: number; y: number }
    | { t: 'race-result'; from: MemberId; result: RaceResult }
    | { t: 'race-over'; id: number; results: Partial<Record<MemberId, RaceResult>> }
    | { t: 'chat'; line: ChatLine }
    | { t: 'emote'; from: MemberId; id: EmoteId };

/** Close codes the client reacts to. */
export const CLOSE_BAD_PIN = 4001;
export const CLOSE_KICKED = 4002;

/** One open connection, as the room sees it. */
export interface RoomConn {
    member: MemberId | null;
    call: CallInfo | null;
    ready: boolean;
    /** The game is in the background: the member gets notifications as if they were gone. */
    away: boolean;
    send(msg: ServerMessage): void;
    close(code: number, reason: string): void;
}

export interface Race {
    id: number;
    seed: number;
    players: MemberId[];
    results: Partial<Record<MemberId, RaceResult>>;
    startedAt: number;
    startsAt: number;
}

/** What has to outlive the server object going to sleep between messages. */
export interface SavedRoom {
    race: Race | null;
    nextRaceId: number;
    chat?: ChatLine[];
    push?: Partial<Record<MemberId, PushSub[]>>;
}

export interface RoomStore {
    load(): SavedRoom | undefined;
    save(room: SavedRoom): void;
}

/**
 * Room rules:
 * - a connection joins by sending the PIN of one member;
 * - one connection per member: a newer login takes over and the older one is logged out;
 * - members in the video call tell the room their SFU tracks, and everyone sees who is in it;
 * - race positions are relayed between members; chat lines go to everyone and the
 *   latest ones are kept for whoever logs in later;
 * - once at least two members are ready, a race counts down and starts with them; anyone who
 *   gets ready during the countdown joins it; it ends when all of its players report a result;
 * - members who are not in the game (or have it in the background) get a notification on the
 *   devices they turned them on for: a chat line, someone in the waiting room, a race starting.
 */
export class RoomCore {
    private race: Race | null = null;
    private nextRaceId = 1;
    private chat: ChatLine[] = [];
    private subs: Partial<Record<MemberId, PushSub[]>> = {};
    /** When each member last set off a waiting-room notification. */
    private readonly waitingNoted = new Map<MemberId, number>();

    constructor(
        private readonly pins: Readonly<Record<string, MemberId>>,
        private readonly conns: () => RoomConn[],
        private readonly iceServers: () => Promise<unknown[]>,
        private readonly now: () => number = Date.now,
        private readonly random: () => number = Math.random,
        private readonly store: RoomStore | null = null,
        private readonly push: RoomPush | null = null,
        /** Video calls are available: switched on and the server has an SFU app. */
        private readonly calls: boolean = false,
    ) {
        // The server may sleep during a countdown or a long race: pick up the race where it was.
        const saved = store?.load();
        if (saved) {
            this.race = saved.race;
            this.nextRaceId = saved.nextRaceId;
            this.chat = saved.chat ?? [];
            this.subs = saved.push ?? {};
        }
    }

    private persist(): void {
        this.store?.save({ race: this.race, nextRaceId: this.nextRaceId, chat: this.chat, push: this.subs });
    }

    /** Members with a logged-in connection, in a fixed order. */
    members(): MemberState[] {
        const online = this.conns().filter((c) => c.member);
        return MEMBERS.flatMap((id) => {
            const c = online.find((o) => o.member === id);
            return c ? [{ id, call: c.call, ready: c.ready, racing: this.racing(id) }] : [];
        });
    }

    private find(member: MemberId): RoomConn | undefined {
        return this.conns().find((c) => c.member === member);
    }

    private broadcast(msg: ServerMessage, except?: RoomConn): void {
        for (const c of this.conns()) if (c.member && c !== except) c.send(msg);
    }

    private broadcastMembers(): void {
        this.broadcast({ t: 'members', members: this.members() });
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
            case 'call':
                // Calls off: nobody counts as in the call, so no game pulls anyone's tracks.
                conn.call = this.calls ? cleanCall(msg.call) : null;
                this.broadcastMembers();
                break;
            case 'ready':
                // Already in a race that has not ended for them: nothing to get ready for.
                conn.ready = !!msg.on && !this.racing(me);
                this.broadcastMembers();
                this.tryStartRace();
                // Still waiting (no race took them in): call the others to the waiting room.
                if (conn.ready && !this.liveRace()) this.noteWaiting(me);
                break;
            case 'pos':
                if (this.race && this.race.players.includes(me)) {
                    this.broadcast({ t: 'pos', from: me, x: Number(msg.x), y: Number(msg.y) }, conn);
                }
                break;
            case 'race-result':
                this.addResult(me, msg.id, msg.result);
                break;
            case 'emote': {
                // Between the players of the race going on (those already out may still react).
                const race = this.liveRace();
                if (!race || !race.players.includes(me) || !EMOTES.some((e) => e.id === msg.id)) break;
                for (const c of this.conns()) {
                    if (c !== conn && c.member && race.players.includes(c.member)) c.send({ t: 'emote', from: me, id: msg.id });
                }
                break;
            }
            case 'chat': {
                const text = String(msg.text ?? '').trim().slice(0, CHAT_MAX_LENGTH);
                if (!text) break;
                const line: ChatLine = { from: me, text, at: this.now() };
                this.chat = [...this.chat, line].slice(-CHAT_HISTORY);
                this.persist();
                this.broadcast({ t: 'chat', line });
                this.notify({ title: `${memberName(me)} nhắn`, body: text, tag: 'chat' }, [me]);
                break;
            }
            case 'push': {
                const sub = cleanSub(msg.sub);
                if (!sub) break;
                // A device belongs to whoever logged in on it last.
                for (const id of MEMBERS) this.dropSub(id, sub.endpoint);
                if (msg.on) this.subs[me] = [...(this.subs[me] ?? []), sub].slice(-PUSH_DEVICES);
                this.persist();
                break;
            }
            case 'away':
                conn.away = !!msg.on;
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
            old.call = null;
            old.ready = false;
            old.send({ t: 'kicked' });
            old.close(CLOSE_KICKED, 'logged in elsewhere');
        }
        conn.member = member;
        conn.call = null;
        conn.ready = false;
        conn.away = false;
        conn.send({
            t: 'welcome', you: member, members: this.members(), iceServers: this.calls ? await this.iceServers() : [], chat: this.chat,
            pushKey: this.push?.key ?? null, calls: this.calls,
        });
        this.broadcast({ t: 'members', members: this.members() }, conn);
        // Someone dropping out of a race (by being logged out) counts as leaving it.
        if (old && this.racing(member)) this.addResult(member, this.race!.id, LEFT_RESULT);
    }

    onClose(conn: RoomConn): void {
        const me = conn.member;
        conn.member = null;
        conn.call = null;
        conn.ready = false;
        if (!me) return;
        this.broadcastMembers();
        if (this.racing(me)) this.addResult(me, this.race!.id, LEFT_RESULT);
    }

    /** The current race, unless it has run so long that it no longer blocks a new one. */
    private liveRace(): Race | null {
        return this.race && this.now() - this.race.startedAt < RACE_MAX_MS ? this.race : null;
    }

    /** In the current race and not finished yet. */
    private racing(member: MemberId): boolean {
        const race = this.liveRace();
        return !!race && race.players.includes(member) && !race.results[member];
    }

    /** Start a race once enough members are ready, or add late arrivals during its countdown. */
    private tryStartRace(): void {
        const ready = this.conns().filter((c) => c.member && c.ready);
        const race = this.liveRace();
        if (race) {
            if (race.startsAt - this.now() < RACE_JOIN_MIN_MS) return;
            const joining = ready.filter((c) => !race.players.includes(c.member!));
            if (joining.length === 0) return;
            const ids = [...race.players, ...joining.map((c) => c.member!)];
            race.players = MEMBERS.filter((id) => ids.includes(id));
        } else {
            if (ready.length < RACE_MIN_PLAYERS) return;
            const ids = ready.map((c) => c.member!);
            const now = this.now();
            this.race = {
                id: this.nextRaceId++,
                seed: Math.floor(this.random() * 1e9),
                players: MEMBERS.filter((id) => ids.includes(id)),
                results: {},
                startedAt: now,
                startsAt: now + RACE_COUNTDOWN_MS,
            };
            const names = this.race.players.map(memberName).join(', ');
            this.notify({ title: 'Cuộc đua đang diễn ra', body: `${names} đang đua. Vào phòng để đua lượt sau nhé!`, tag: 'race' },
                this.race.players);
        }
        for (const c of ready) c.ready = false;
        this.persist();
        this.sendRace();
        this.broadcastMembers();
    }

    /** Tell every player about the race (again, when someone joins the countdown). */
    private sendRace(): void {
        const race = this.race!;
        const info: RaceInfo = {
            id: race.id, seed: race.seed, startsIn: Math.max(0, race.startsAt - this.now()), players: race.players,
        };
        for (const c of this.conns()) if (c.member && race.players.includes(c.member)) c.send({ t: 'race', race: info });
    }

    private addResult(member: MemberId, id: number, result: RaceResult): void {
        const race = this.race;
        if (!race || race.id !== id || !race.players.includes(member) || race.results[member]) return;
        const num = (v: unknown) => Math.max(0, Number(v) || 0);
        const clean: RaceResult = {
            height: num(result?.height), score: num(result?.score), time: num(result?.time), left: !!result?.left,
        };
        race.results[member] = clean;
        this.broadcast({ t: 'race-result', from: member, result: clean });
        if (race.players.every((p) => race.results[p])) {
            this.broadcast({ t: 'race-over', id: race.id, results: race.results });
            this.race = null;
        }
        this.persist();
        this.broadcastMembers(); // who is still racing changed
        if (!this.race) this.tryStartRace(); // others may have got ready meanwhile
    }

    private noteWaiting(member: MemberId): void {
        const last = this.waitingNoted.get(member);
        if (last !== undefined && this.now() - last < WAITING_NOTE_MS) return;
        this.waitingNoted.set(member, this.now());
        this.notify({ title: 'Phòng chờ', body: `${memberName(member)} đang ở phòng chờ. Vào đua nào!`, tag: 'waiting' }, [member]);
    }

    /** Send a notification to every device of the members who are not in the game, except `skip`. */
    private notify(note: PushNote, skip: readonly MemberId[]): void {
        const push = this.push;
        if (!push) return;
        const present = new Set(this.conns().filter((c) => c.member && !c.away).map((c) => c.member));
        for (const id of MEMBERS) {
            if (skip.includes(id) || present.has(id)) continue;
            for (const sub of this.subs[id] ?? []) {
                void push.send(sub, note).then((outcome) => {
                    // The browser dropped the subscription (notifications turned off, app removed...).
                    if (outcome !== 'gone') return;
                    this.dropSub(id, sub.endpoint);
                    this.persist();
                });
            }
        }
    }

    private dropSub(member: MemberId, endpoint: string): void {
        const list = this.subs[member];
        if (list) this.subs[member] = list.filter((s) => s.endpoint !== endpoint);
    }
}

function memberName(id: MemberId): string {
    return HEROES.find((h) => h.id === id)?.name ?? id;
}

/** Call details from a client, checked: SFU session ids and track names are short plain tokens. */
function cleanCall(raw: unknown): CallInfo | null {
    const call = raw as CallInfo | null;
    const token = (v: unknown) => typeof v === 'string' && /^[\w-]{1,100}$/.test(v);
    if (!call || !token(call.session) || !Array.isArray(call.tracks)) return null;
    if (call.tracks.length < 1 || call.tracks.length > 4 || !call.tracks.every(token)) return null;
    return { session: call.session, tracks: [...call.tracks] };
}

/** A subscription from a client, checked: push services are always https. */
function cleanSub(raw: unknown): PushSub | null {
    const sub = raw as PushSub | null;
    const str = (v: unknown, max: number) => typeof v === 'string' && v.length > 0 && v.length <= max;
    if (!sub || !str(sub.endpoint, 1000) || !sub.endpoint.startsWith('https://')) return null;
    if (!sub.keys || !str(sub.keys.p256dh, 200) || !str(sub.keys.auth, 100)) return null;
    return { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } };
}

/** Race ranking: highest climb first (ties go to the higher score), dropouts last. */
export function rankRace(results: Partial<Record<MemberId, RaceResult>>): Array<{ id: MemberId; result: RaceResult }> {
    return MEMBERS.filter((id) => results[id])
        .map((id) => ({ id, result: results[id]! }))
        .sort((a, b) => {
            if (a.result.left !== b.result.left) return a.result.left ? 1 : -1;
            return b.result.height - a.result.height || b.result.score - a.result.score;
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
