/**
 * Browser side of the family room: login with a PIN, presence, video call, text chat and race messages.
 * Uses the browser's WebSocket, getUserMedia and RTCPeerConnection, so it only works in web
 * builds (FamilyLink.supported() says whether it can run here).
 *
 * The video call goes through the Cloudflare Realtime SFU (see FamilyCall): each device sends its
 * camera once and gets the others' back over one connection.
 */
import {
    CALLS_ENABLED, CLOSE_BAD_PIN, CLOSE_KICKED, CHAT_HISTORY, ChatLine, ClientMessage, EmoteId, MemberId, MemberState, PushSub,
    RaceInfo, RaceResult, ServerMessage,
} from '../logic/family-room';
import { FamilyCall, SfuApi } from './family-call';

/** Production room address, filled in after the Cloudflare Worker is deployed. */
const PROD_URL = 'wss://khoi-nguyen-room.nguyenkhanhvietnam.workers.dev/room';
const LOCAL_URL = 'ws://localhost:8787/room';
const PIN_KEY = 'khoi-family-pin';
/** 'on' while the player wants to be in the video call (it rejoins after a reload or reconnect). */
const CALL_KEY = 'khoi-family-call';
/** 'on' while this device wants notifications. */
const PUSH_KEY = 'khoi-family-push';
/** Members whose sound this device does not play (comma list): people sitting next to it, to stop the echo. */
const MUTED_KEY = 'khoi-family-muted';
/** The camera turns itself off after this long with no tap, key or screen change (the SFU costs money). */
export const IDLE_CALL_MS = 30 * 60 * 1000;
const IDLE_CHECK_MS = 30 * 1000;

export interface StorageLike {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
}

export interface FamilyListener {
    /** Connection, login, member list or call state changed. */
    changed(): void;
    /** Another device logged in as the same member; this one is logged out. */
    kicked(): void;
    badPin(): void;
    race(race: RaceInfo): void;
    pos(from: MemberId, x: number, y: number): void;
    raceResult(from: MemberId, result: RaceResult): void;
    raceOver(id: number, results: Partial<Record<MemberId, RaceResult>>): void;
    /** A new chat line (the history arrives with the login and is in FamilyLink.chat). */
    chat(line: ChatLine): void;
    /** Another racer sent a quick reaction. */
    emote(from: MemberId, id: EmoteId): void;
}

export type LinkState = 'offline' | 'connecting' | 'online';

/** Where the room lives: the local wrangler dev server on localhost, the deployed Worker otherwise. */
export function familyServerUrl(): string {
    if (typeof location === 'undefined') return '';
    return /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? LOCAL_URL : PROD_URL;
}

export class FamilyLink {
    state: LinkState = 'offline';
    me: MemberId | null = null;
    members: MemberState[] = [];
    /** Last call problem to show the player (for example: no camera permission). */
    callError = '';
    /** Opening the camera and joining the call. */
    callStarting = false;
    /** The latest family chat lines, oldest first. */
    chat: ChatLine[] = [];
    /** Last notification problem to show the player. */
    pushError = '';
    /** The server's key for notifications (null: the server does not send any). */
    private pushKey: string | null = null;
    /** The server can do video calls (switched on and has an SFU app). */
    private callsReady = false;
    /** Last tap, key press or screen change (ms). */
    private lastActive = Date.now();
    /** The camera was turned off for being idle: it stays off (reconnects included) until turned on again. */
    private idleMuted = false;

    private ws: WebSocket | null = null;
    private retry = 0;
    private retryTimer: ReturnType<typeof setTimeout> | null = null;
    private iceServers: RTCIceServer[] = [];
    private call: FamilyCall | null = null;

    constructor(private readonly url: string, private readonly storage: StorageLike, private readonly listener: FamilyListener) {
        if (this.savedPin) this.connect();
        if (typeof document !== 'undefined') {
            // In the background the player counts as gone: notifications reach them.
            document.addEventListener('visibilitychange', () => this.send({ t: 'away', on: document.hidden }));
            const active = () => this.noteActivity();
            document.addEventListener('pointerdown', active, true);
            document.addEventListener('touchstart', active, true);
            document.addEventListener('keydown', active, true);
            setInterval(() => this.checkIdle(), IDLE_CHECK_MS);
        }
    }

    /** The player did something (a tap, a key, a new screen): the idle clock starts again. */
    noteActivity(): void {
        this.lastActive = Date.now();
    }

    /** Nobody touched the game for IDLE_CALL_MS while in the call: leave it to save SFU costs. */
    checkIdle(now = Date.now()): void {
        if (!this.call || now - this.lastActive < IDLE_CALL_MS) return;
        this.idleMuted = true;
        this.hangUp();
        this.callError = 'Camera tự tắt sau 30 phút không thao tác.';
        this.listener.changed();
    }

    /** In the video call. */
    get callOn(): boolean {
        return this.call !== null;
    }

    /** How our connection to the SFU is doing (null: not in the call). */
    get callState(): RTCPeerConnectionState | null {
        return this.call?.state ?? null;
    }

    /** A member's camera: ours (local preview) or another member's once it arrives. */
    stream(id: MemberId): MediaStream | null {
        if (!this.call) return null;
        return id === this.me ? this.call.local : this.call.remote.get(id) ?? null;
    }

    /** This device does not play the member's sound (their picture still shows). */
    isMuted(id: MemberId): boolean {
        return (this.storage.getItem(MUTED_KEY) ?? '').split(',').includes(id);
    }

    /** Stop or restart playing a member's sound here; remembered on this device. */
    toggleMute(id: MemberId): void {
        const muted = (this.storage.getItem(MUTED_KEY) ?? '').split(',').filter((m) => m && m !== id);
        if (!this.isMuted(id)) muted.push(id);
        this.storage.setItem(MUTED_KEY, muted.join(','));
        this.listener.changed();
    }

    /** Join the video call (asks for the camera and microphone) or leave it. */
    async setCall(on: boolean): Promise<void> {
        this.callError = '';
        this.idleMuted = false;
        if (!on) {
            this.hangUp();
            this.storage.setItem(CALL_KEY, 'off');
        } else if (!this.call && !this.callStarting) {
            if (!CALLS_ENABLED || !this.callsReady) {
                this.callError = 'Máy chủ chưa bật gọi video.';
            } else {
                this.callStarting = true;
                this.listener.changed();
                try {
                    this.call = await FamilyCall.open(this.sfu, this.iceServers, () => this.listener.changed());
                } catch (e) {
                    this.callError = e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'NotFoundError')
                        ? 'Không mở được camera. Hãy cho phép dùng camera và micro rồi thử lại.'
                        : 'Không nối được cuộc gọi. Thử lại sau nhé.';
                }
                this.callStarting = false;
                if (this.call && !this.loggedIn) this.hangUp(); // logged out while the camera was opening
                if (this.call) {
                    this.storage.setItem(CALL_KEY, 'on');
                    this.send({ t: 'call', call: this.call.info });
                    this.call.sync(this.members, this.me);
                }
            }
        }
        this.listener.changed();
    }

    /** Leave the call: camera off, and the others stop seeing us. */
    private hangUp(): void {
        if (!this.call) return;
        this.call.close();
        this.call = null;
        this.send({ t: 'call', call: null });
    }

    /** The room server's SFU proxy (members only: it checks our PIN). */
    private readonly sfu: SfuApi = async (path, method, body) => {
        const base = this.url.replace(/^ws/, 'http').replace(/\/room$/, '');
        const res = await fetch(`${base}/sfu/${path}`, {
            method,
            headers: { 'Content-Type': 'application/json', 'X-Family-Pin': this.savedPin },
            body: body === undefined ? undefined : JSON.stringify(body),
        });
        if (!res.ok) throw new Error(`SFU ${res.status}`);
        return res.json();
    };

    /** Notifications are on for this device. */
    get pushOn(): boolean {
        return this.storage.getItem(PUSH_KEY) === 'on' && pushAvailable() && Notification.permission === 'granted';
    }

    /** Turn notifications for this device on (asks the browser's permission) or off. */
    async setPush(on: boolean): Promise<void> {
        this.pushError = '';
        try {
            if (!on) {
                const sub = await this.pushSubscription(false);
                if (sub) this.send({ t: 'push', sub: sub.toJSON() as PushSub, on: false });
                this.storage.setItem(PUSH_KEY, 'off');
            } else if (!pushAvailable()) {
                this.pushError = /iPhone|iPad|iPod/.test(navigator.userAgent)
                    ? 'Trên iPhone/iPad: thêm game vào Màn hình chính, mở game từ đó rồi bật thông báo.'
                    : 'Trình duyệt này không hỗ trợ thông báo.';
            } else if (!this.pushKey) {
                this.pushError = 'Máy chủ chưa bật thông báo.';
            } else if (await Notification.requestPermission() !== 'granted') {
                this.pushError = 'Bạn chưa cho phép thông báo. Hãy cho phép trong cài đặt trình duyệt.';
            } else {
                const sub = await this.pushSubscription(true);
                if (!sub) {
                    this.pushError = 'Không bật được thông báo ở đây. Hãy mở game đã cài (ứng dụng).';
                } else {
                    this.send({ t: 'push', sub: sub.toJSON() as PushSub, on: true });
                    this.storage.setItem(PUSH_KEY, 'on');
                }
            }
        } catch {
            this.pushError = 'Không bật được thông báo. Thử lại sau nhé.';
        }
        this.listener.changed();
    }

    /** This device's push subscription for the server's key (made if `create`). */
    private async pushSubscription(create: boolean): Promise<PushSubscription | null> {
        if (!pushAvailable()) return null;
        const reg = await navigator.serviceWorker.getRegistration();
        if (!reg) return null;
        let sub = await reg.pushManager.getSubscription();
        const key = this.pushKey;
        // Made for another server key (the key was changed): start over with the current one.
        if (sub && key && !sameBytes(sub.options.applicationServerKey, fromB64url(key))) {
            await sub.unsubscribe();
            sub = null;
        }
        if (sub || !create || !key) return sub;
        return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64url(key) });
    }

    static supported(): boolean {
        return typeof WebSocket !== 'undefined' && familyServerUrl() !== '';
    }

    get savedPin(): string {
        return this.storage.getItem(PIN_KEY) ?? '';
    }

    get loggedIn(): boolean {
        return this.state === 'online' && this.me !== null;
    }

    /** Log in with a PIN (remembered on this device until logout or a takeover). */
    login(pin: string): void {
        this.idleMuted = false;
        this.storage.setItem(PIN_KEY, pin);
        this.retry = 0;
        this.reconnectNow();
    }

    logout(): void {
        // Nobody is logged in here any more: drop this device's subscription (the server
        // forgets it when the push service reports it gone).
        if (this.storage.getItem(PUSH_KEY) === 'on') {
            this.storage.setItem(PUSH_KEY, 'off');
            void this.pushSubscription(false).then((sub) => sub?.unsubscribe()).catch(() => undefined);
        }
        this.storage.removeItem(PIN_KEY);
        this.storage.setItem(CALL_KEY, 'off'); // whoever logs in next starts with the camera off
        this.shutdown();
        this.listener.changed();
    }

    /** Whether the server has us down as ready for the next race. */
    get ready(): boolean { return !!this.members.find((m) => m.id === this.me)?.ready; }
    setReady(on: boolean): void { this.send({ t: 'ready', on }); }
    sendPos(x: number, y: number): void { this.send({ t: 'pos', x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 }); }
    sendResult(id: number, result: RaceResult): void { this.send({ t: 'race-result', id, result }); }
    sendChat(text: string): void { this.send({ t: 'chat', text }); }
    sendEmote(id: EmoteId): void { this.send({ t: 'emote', id }); }

    // ---------------------------------------------------------------- connection

    private send(msg: ClientMessage): void {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
    }

    private reconnectNow(): void {
        this.shutdown();
        this.connect();
    }

    private connect(): void {
        const pin = this.savedPin;
        if (!pin || !this.url) return;
        this.state = 'connecting';
        this.listener.changed();
        const ws = new WebSocket(this.url);
        this.ws = ws;
        ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', pin } satisfies ClientMessage));
        ws.onmessage = (e) => {
            if (this.ws === ws) this.onMessage(JSON.parse(String(e.data)) as ServerMessage);
        };
        ws.onclose = (e) => {
            if (this.ws !== ws) return;
            this.ws = null;
            const wasOnline = this.state === 'online';
            this.state = 'offline';
            this.me = null;
            this.members = [];
            this.hangUp(); // rejoined after the reconnect (CALL_KEY)
            if (e.code === CLOSE_BAD_PIN || e.code === CLOSE_KICKED) {
                this.storage.removeItem(PIN_KEY);
                this.storage.setItem(CALL_KEY, 'off');
            } else {
                // Network hiccup: try again with growing pauses (2 s, 4 s, ... up to 15 s).
                this.retry = wasOnline ? 0 : this.retry + 1;
                this.retryTimer = setTimeout(() => this.connect(), Math.min(15000, 2000 * 2 ** Math.min(this.retry, 3)));
            }
            this.listener.changed();
        };
    }

    /** Close the socket and the call without scheduling a reconnect. */
    private shutdown(): void {
        if (this.retryTimer) clearTimeout(this.retryTimer);
        this.retryTimer = null;
        this.hangUp();
        const ws = this.ws;
        this.ws = null;
        if (ws) { ws.onclose = null; ws.close(); }
        this.state = 'offline';
        this.me = null;
        this.members = [];
    }

    private onMessage(msg: ServerMessage): void {
        switch (msg.t) {
            case 'welcome':
                this.state = 'online';
                this.me = msg.you;
                this.members = msg.members;
                this.iceServers = msg.iceServers as RTCIceServer[];
                this.chat = msg.chat ?? [];
                this.pushKey = msg.pushKey ?? null;
                this.callsReady = !!msg.calls;
                this.retry = 0;
                if (typeof document !== 'undefined' && document.hidden) this.send({ t: 'away', on: true });
                // Remind the server of this device (it may be new to this login, or the key changed).
                if (this.pushOn) {
                    void this.pushSubscription(true)
                        .then((sub) => { if (sub) this.send({ t: 'push', sub: sub.toJSON() as PushSub, on: true }); })
                        .catch(() => undefined);
                }
                // Back in the call after a reload or a dropped connection, if the player was in it.
                if (!this.idleMuted && this.storage.getItem(CALL_KEY) === 'on') void this.setCall(true);
                this.listener.changed();
                break;
            case 'members':
                this.members = msg.members;
                this.call?.sync(this.members, this.me);
                this.listener.changed();
                break;
            case 'bad-pin': this.listener.badPin(); break;
            case 'kicked': this.listener.kicked(); break;
            case 'race': this.listener.race(msg.race); break;
            case 'pos': this.listener.pos(msg.from, msg.x, msg.y); break;
            case 'race-result': this.listener.raceResult(msg.from, msg.result); break;
            case 'race-over': this.listener.raceOver(msg.id, msg.results); break;
            case 'emote': this.listener.emote(msg.from, msg.id); break;
            case 'chat':
                this.chat = [...this.chat, msg.line].slice(-CHAT_HISTORY);
                this.listener.chat(msg.line);
                break;
        }
    }

}

/** Push needs a service worker, the Push API and notifications (iPhone: only in the installed app). */
function pushAvailable(): boolean {
    return typeof navigator !== 'undefined' && 'serviceWorker' in navigator
        && typeof window !== 'undefined' && 'PushManager' in window && 'Notification' in window;
}

function fromB64url(text: string): Uint8Array {
    const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function sameBytes(a: ArrayBuffer | null, b: Uint8Array): boolean {
    if (!a || a.byteLength !== b.length) return false;
    const x = new Uint8Array(a);
    return x.every((v, i) => v === b[i]);
}
