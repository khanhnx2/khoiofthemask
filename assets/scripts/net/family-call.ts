/**
 * One video call through the Cloudflare Realtime SFU, seen from this device: our camera and
 * microphone go up to the SFU once (one session, one connection), and every other member's
 * tracks come back down the same connection, whatever the number of people in the call.
 * The SFU calls go through the room server (`api`), which holds the SFU app secret.
 */
import { CallInfo, MemberId, MemberState } from '../logic/family-room';

/** Calls the room server's /sfu/<path> proxy and returns the SFU's JSON answer. */
export type SfuApi = (path: string, method: 'POST' | 'PUT', body?: unknown) => Promise<SfuReply>;

export interface SfuReply {
    sessionId?: string;
    requiresImmediateRenegotiation?: boolean;
    sessionDescription?: RTCSessionDescriptionInit;
    tracks?: Array<{ mid?: string; trackName?: string; sessionId?: string; errorCode?: string }>;
}

/** Small video keeps the SFU bill low: about 0.2-0.3 GB per hour per viewer. */
const VIDEO = { width: 320, height: 240, frameRate: 15 };
const VIDEO_BITRATE = 250_000;
/** Someone's tracks may not be ready on the SFU yet: try again after this long. */
const RETRY_MS = 2000;
/** Track names in our SFU session. */
const TRACKS = ['audio', 'video'];

export class FamilyCall {
    /** Each other member's camera and voice, once they arrive. */
    readonly remote = new Map<MemberId, MediaStream>();
    private readonly pc: RTCPeerConnection;
    private session = '';
    /** Members whose tracks we pulled: from which SFU session, on which of our transceivers. */
    private readonly pulled = new Map<MemberId, { session: string; mids: string[] }>();
    private readonly midOwner = new Map<string, MemberId>();
    /** SFU changes run one at a time (each offer/answer exchange must finish first). */
    private queue: Promise<void> = Promise.resolve();
    private latest: { members: MemberState[]; me: MemberId | null } = { members: [], me: null };
    private retry: ReturnType<typeof setTimeout> | null = null;
    private closed = false;

    /** Open the camera and microphone and publish them to a new SFU session. */
    static async open(api: SfuApi, iceServers: RTCIceServer[], onChange: () => void): Promise<FamilyCall> {
        const local = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
            video: { width: { ideal: VIDEO.width }, height: { ideal: VIDEO.height }, frameRate: { ideal: VIDEO.frameRate, max: VIDEO.frameRate }, facingMode: 'user' },
        });
        const call = new FamilyCall(api, iceServers, local, onChange);
        try {
            await call.publish();
        } catch (e) {
            call.close();
            throw e;
        }
        return call;
    }

    private constructor(
        private readonly api: SfuApi, iceServers: RTCIceServer[], readonly local: MediaStream, private readonly onChange: () => void,
    ) {
        this.pc = new RTCPeerConnection({ iceServers, bundlePolicy: 'max-bundle' });
        this.pc.onconnectionstatechange = onChange;
        this.pc.ontrack = (e) => {
            const id = e.transceiver.mid ? this.midOwner.get(e.transceiver.mid) : undefined;
            if (!id) return;
            let stream = this.remote.get(id);
            if (!stream) { stream = new MediaStream(); this.remote.set(id, stream); }
            stream.addTrack(e.track);
            onChange();
        };
    }

    /** What the room tells the others so they can pull our tracks. */
    get info(): CallInfo {
        return { session: this.session, tracks: TRACKS };
    }

    get state(): RTCPeerConnectionState {
        return this.pc.connectionState;
    }

    private async publish(): Promise<void> {
        const audio = this.pc.addTransceiver(this.local.getAudioTracks()[0], { direction: 'sendonly' });
        const video = this.pc.addTransceiver(this.local.getVideoTracks()[0], {
            direction: 'sendonly', sendEncodings: [{ maxBitrate: VIDEO_BITRATE, maxFramerate: VIDEO.frameRate }],
        });
        const created = await this.api('sessions/new', 'POST');
        if (!created.sessionId) throw new Error('no SFU session');
        this.session = created.sessionId;
        await this.pc.setLocalDescription(await this.pc.createOffer());
        const res = await this.api(`sessions/${this.session}/tracks/new`, 'POST', {
            sessionDescription: { type: 'offer', sdp: this.pc.localDescription!.sdp },
            tracks: [audio, video].map((t, i) => ({ location: 'local', mid: t.mid, trackName: TRACKS[i] })),
        });
        if (!res.sessionDescription) throw new Error('no SFU answer');
        await this.pc.setRemoteDescription(res.sessionDescription);
    }

    /** Pull the tracks of everyone else in the call, and let go of those who left it. */
    sync(members: MemberState[], me: MemberId | null): void {
        this.latest = { members, me };
        this.queue = this.queue.then(() => this.syncNow()).catch(() => this.retryLater());
    }

    private async syncNow(): Promise<void> {
        if (this.closed) return;
        const { members, me } = this.latest;
        const want = new Map(members.filter((m) => m.id !== me && m.call).map((m) => [m.id, m.call!] as const));
        for (const [id, p] of [...this.pulled]) {
            if (want.get(id)?.session !== p.session) await this.drop(id);
        }
        const add = [...want].filter(([id]) => !this.pulled.has(id));
        if (add.length === 0) return;
        const res = await this.api(`sessions/${this.session}/tracks/new`, 'POST', {
            tracks: add.flatMap(([, call]) => call.tracks.map((trackName) => ({ location: 'remote', sessionId: call.session, trackName }))),
        });
        let missing = false;
        for (const [id, call] of add) {
            const mids = (res.tracks ?? []).filter((t) => t.sessionId === call.session && t.mid && !t.errorCode).map((t) => t.mid!);
            if (mids.length < call.tracks.length) missing = true;
            if (mids.length === 0) continue; // nothing yet: pulled again on the retry
            this.pulled.set(id, { session: call.session, mids });
            for (const mid of mids) this.midOwner.set(mid, id);
        }
        if (res.requiresImmediateRenegotiation && res.sessionDescription) {
            await this.pc.setRemoteDescription(res.sessionDescription);
            await this.pc.setLocalDescription(await this.pc.createAnswer());
            await this.api(`sessions/${this.session}/renegotiate`, 'PUT', {
                sessionDescription: { type: 'answer', sdp: this.pc.localDescription!.sdp },
            });
        }
        if (missing) this.retryLater();
        this.onChange();
    }

    private async drop(id: MemberId): Promise<void> {
        const p = this.pulled.get(id);
        this.pulled.delete(id);
        this.remote.get(id)?.getTracks().forEach((t) => t.stop());
        this.remote.delete(id);
        if (!p) return;
        p.mids.forEach((mid) => this.midOwner.delete(mid));
        // Forced close: the SFU stops sending without another offer/answer round.
        await this.api(`sessions/${this.session}/tracks/close`, 'PUT', { tracks: p.mids.map((mid) => ({ mid })), force: true })
            .catch(() => undefined);
        this.onChange();
    }

    private retryLater(): void {
        if (this.closed || this.retry) return;
        this.retry = setTimeout(() => {
            this.retry = null;
            this.sync(this.latest.members, this.latest.me);
        }, RETRY_MS);
    }

    /** Hang up: camera and microphone off, connection closed (the SFU drops the session by itself). */
    close(): void {
        this.closed = true;
        if (this.retry) clearTimeout(this.retry);
        this.local.getTracks().forEach((t) => t.stop());
        this.remote.forEach((s) => s.getTracks().forEach((t) => t.stop()));
        this.remote.clear();
        this.pc.close();
    }
}
