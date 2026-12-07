/**
 * Browser side of the family room: login with a PIN, presence, voice chat, text chat and race messages.
 * Uses the browser's WebSocket, getUserMedia and RTCPeerConnection, so it only works in web
 * builds (FamilyLink.supported() says whether it can run here).
 *
 * Voice chat is a small mesh: every pair of members who turned their mic on gets one
 * peer-to-peer audio connection. The member whose id sorts first makes the offer.
 */
import {
    CLOSE_BAD_PIN, CLOSE_KICKED, CHAT_HISTORY, ChatLine, ClientMessage, MemberId, MemberState, RaceInfo, RaceResult, ServerMessage,
} from '../logic/family-room';

/** Production room address, filled in after the Cloudflare Worker is deployed. */
const PROD_URL = 'wss://khoi-nguyen-room.nguyenkhanhvietnam.workers.dev/room';
const LOCAL_URL = 'ws://localhost:8787/room';
const PIN_KEY = 'khoi-family-pin';
/** 'off' once the player turns the mic off; otherwise voice starts on its own after login. */
const VOICE_KEY = 'khoi-family-voice';

export interface StorageLike {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
}

export interface FamilyListener {
    /** Connection, login, member list or voice state changed. */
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
    voiceOn = false;
    /** Last voice problem to show the player (for example: no microphone permission). */
    voiceError = '';
    /** The latest family chat lines, oldest first. */
    chat: ChatLine[] = [];

    private ws: WebSocket | null = null;
    private retry = 0;
    private retryTimer: ReturnType<typeof setTimeout> | null = null;
    private iceServers: RTCIceServer[] = [];
    private mic: MediaStream | null = null;
    private readonly peers = new Map<MemberId, Peer>();

    constructor(private readonly url: string, private readonly storage: StorageLike, private readonly listener: FamilyListener) {
        if (this.savedPin) this.connect();
        // Browsers may refuse to start the other side's audio outside a tap: retry on every tap.
        if (typeof document !== 'undefined') {
            const resume = () => this.peers.forEach((p) => p.resume());
            document.addEventListener('pointerdown', resume, true);
            document.addEventListener('touchend', resume, true);
        }
    }

    /** How the audio link to another member is doing (null: no link). */
    peerState(id: MemberId): RTCPeerConnectionState | null {
        return this.peers.get(id)?.state ?? null;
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
        this.storage.setItem(PIN_KEY, pin);
        this.retry = 0;
        this.reconnectNow();
    }

    logout(): void {
        this.storage.removeItem(PIN_KEY);
        this.shutdown();
        this.listener.changed();
    }

    async setVoice(on: boolean): Promise<void> {
        this.voiceError = '';
        if (on && !this.mic) {
            try {
                this.mic = await navigator.mediaDevices.getUserMedia({
                    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
                });
            } catch {
                this.voiceError = 'Không mở được micro. Hãy cho phép dùng micro rồi thử lại.';
                this.listener.changed();
                return;
            }
        }
        this.voiceOn = on;
        this.storage.setItem(VOICE_KEY, on ? 'on' : 'off');
        if (!on) this.stopVoice();
        this.send({ t: 'voice', on });
        this.syncPeers();
        this.listener.changed();
    }

    /** Whether the server has us down as ready for the next race. */
    get ready(): boolean { return !!this.members.find((m) => m.id === this.me)?.ready; }
    setReady(on: boolean): void { this.send({ t: 'ready', on }); }
    sendPos(x: number, y: number): void { this.send({ t: 'pos', x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 }); }
    sendResult(id: number, result: RaceResult): void { this.send({ t: 'race-result', id, result }); }
    sendChat(text: string): void { this.send({ t: 'chat', text }); }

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
            this.stopVoice();
            if (e.code === CLOSE_BAD_PIN || e.code === CLOSE_KICKED) {
                this.storage.removeItem(PIN_KEY);
                this.voiceOn = false;
            } else {
                // Network hiccup: try again with growing pauses (2 s, 4 s, ... up to 15 s).
                this.retry = wasOnline ? 0 : this.retry + 1;
                this.retryTimer = setTimeout(() => this.connect(), Math.min(15000, 2000 * 2 ** Math.min(this.retry, 3)));
            }
            this.listener.changed();
        };
    }

    /** Close the socket and voice without scheduling a reconnect. */
    private shutdown(): void {
        if (this.retryTimer) clearTimeout(this.retryTimer);
        this.retryTimer = null;
        const ws = this.ws;
        this.ws = null;
        if (ws) { ws.onclose = null; ws.close(); }
        this.state = 'offline';
        this.me = null;
        this.members = [];
        this.voiceOn = false;
        this.stopVoice();
    }

    private onMessage(msg: ServerMessage): void {
        switch (msg.t) {
            case 'welcome':
                this.state = 'online';
                this.me = msg.you;
                this.members = msg.members;
                this.iceServers = msg.iceServers as RTCIceServer[];
                this.chat = msg.chat ?? [];
                this.retry = 0;
                // Voice is on in the room (lobby included) unless the player turned it off.
                // This also reopens the mic after a reconnect, since a dropped connection closes it.
                if (this.voiceOn || this.storage.getItem(VOICE_KEY) !== 'off') void this.setVoice(true);
                this.listener.changed();
                break;
            case 'members':
                this.members = msg.members;
                this.syncPeers();
                this.listener.changed();
                break;
            case 'bad-pin': this.listener.badPin(); break;
            case 'kicked': this.listener.kicked(); break;
            case 'signal': void this.onSignal(msg.from, msg.data as Signal); break;
            case 'race': this.listener.race(msg.race); break;
            case 'pos': this.listener.pos(msg.from, msg.x, msg.y); break;
            case 'race-result': this.listener.raceResult(msg.from, msg.result); break;
            case 'race-over': this.listener.raceOver(msg.id, msg.results); break;
            case 'chat':
                this.chat = [...this.chat, msg.line].slice(-CHAT_HISTORY);
                this.listener.chat(msg.line);
                break;
        }
    }

    // ---------------------------------------------------------------- voice

    /** Keep one audio connection to every other member who also has the mic on. */
    private syncPeers(): void {
        const wanted = new Set<MemberId>();
        if (this.voiceOn && this.mic && this.me) {
            for (const m of this.members) if (m.voice && m.id !== this.me) wanted.add(m.id);
        }
        this.peers.forEach((peer, id) => {
            if (!wanted.has(id)) { peer.close(); this.peers.delete(id); }
        });
        wanted.forEach((id) => {
            if (!this.peers.has(id) && this.me! < id) void this.peer(id).offer();
        });
    }

    private peer(id: MemberId): Peer {
        let peer = this.peers.get(id);
        if (!peer) {
            peer = new Peer(this.iceServers, this.mic!, (data) => this.send({ t: 'signal', to: id, data }), () => this.listener.changed());
            this.peers.set(id, peer);
        }
        return peer;
    }

    private async onSignal(from: MemberId, data: Signal): Promise<void> {
        if (!this.voiceOn || !this.mic) return;
        await this.peer(from).receive(data);
    }

    private stopVoice(): void {
        this.peers.forEach((p) => p.close());
        this.peers.clear();
        this.mic?.getTracks().forEach((t) => t.stop());
        this.mic = null;
    }
}

type Signal = { sdp?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit };

/** One peer-to-peer audio connection and the <audio> element that plays the other side. */
class Peer {
    private readonly pc: RTCPeerConnection;
    private readonly audio: HTMLAudioElement;
    private pending: RTCIceCandidateInit[] = [];

    constructor(iceServers: RTCIceServer[], mic: MediaStream, private readonly signal: (data: Signal) => void, onState: () => void) {
        this.pc = new RTCPeerConnection({ iceServers });
        mic.getTracks().forEach((t) => this.pc.addTrack(t, mic));
        // Kept in the page: some mobile browsers do not play a detached element's WebRTC audio.
        this.audio = document.createElement('audio');
        this.audio.autoplay = true;
        this.audio.setAttribute('playsinline', '');
        this.audio.style.display = 'none';
        document.body.appendChild(this.audio);
        this.pc.ontrack = (e) => {
            this.audio.srcObject = e.streams[0] ?? new MediaStream([e.track]);
            this.resume();
        };
        this.pc.onconnectionstatechange = onState;
        this.pc.onicecandidate = (e) => { if (e.candidate) this.signal({ candidate: e.candidate.toJSON() }); };
    }

    get state(): RTCPeerConnectionState {
        return this.pc.connectionState;
    }

    /** Start (or restart) playing the other side; refused playback is retried on the next tap. */
    resume(): void {
        if (this.audio.srcObject && this.audio.paused) void this.audio.play().catch(() => undefined);
    }

    async offer(): Promise<void> {
        await this.pc.setLocalDescription(await this.pc.createOffer());
        this.signal({ sdp: this.pc.localDescription!.toJSON() });
    }

    async receive(data: Signal): Promise<void> {
        if (data.sdp) {
            await this.pc.setRemoteDescription(data.sdp);
            for (const c of this.pending) await this.pc.addIceCandidate(c).catch(() => undefined);
            this.pending = [];
            if (data.sdp.type === 'offer') {
                await this.pc.setLocalDescription(await this.pc.createAnswer());
                this.signal({ sdp: this.pc.localDescription!.toJSON() });
            }
        } else if (data.candidate) {
            if (this.pc.remoteDescription) await this.pc.addIceCandidate(data.candidate).catch(() => undefined);
            else this.pending.push(data.candidate);
        }
    }

    close(): void {
        this.pc.close();
        this.audio.srcObject = null;
        this.audio.remove();
    }
}
