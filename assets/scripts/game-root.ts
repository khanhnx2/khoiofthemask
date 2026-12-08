import {
    _decorator, Canvas, Color, Component, Director, Graphics, Label, Node, ResolutionPolicy, UIOpacity, UITransform,
    director, sys, tween, view,
} from 'cc';
import { EDITOR } from 'cc/env';
import { EndlessGenerator } from './logic/endless-generator';
import { ChatLine, EMOTES, EmoteId, MEMBERS, MemberId, RACE_MIN_PLAYERS, RaceInfo, RaceResult, CALLS_ENABLED, rankRace } from './logic/family-room';
import { FamilyLink, familyServerUrl } from './net/family-link';
import { ChatPanel, ChatSpeaker } from './view/chat-panel';
import { Tile, TileRect, VideoTiles } from './view/video-tiles';
import { DeathCause, GameSession, SessionEvent } from './logic/game-session';
import { parseLevel } from './logic/level-parser';
import { LEVEL_COUNT, getLevel, levelSummary } from './logic/levels';
import { HEROES, SKINS, SaveData } from './logic/save-data';
import { Dir, Item } from './logic/types';
import { drawHero } from './view/hero-art';
import { OPPONENT_VIEW_CELLS, drawOpponentView } from './view/opponent-view';
import { PALETTE, hex, withAlpha } from './view/palette';
import { Sound } from './view/sound';
import { SwipeInput } from './view/swipe-input';
import {
    makeButton, makeLabel, makeNode, makeOverlay, setButtonClickHook, starText,
} from './view/ui-kit';
import { TILE, WorldView } from './view/world-view';

const { ccclass } = _decorator;

const DESIGN_W = 720;
const DESIGN_H = 1280;
const ENDLESS_DARKNESS_SPEED = 0.8;
/** Pause between the end of a run and the result panel, so the death or win effect can play. */
const RESULT_DELAY = 0.9;
const LEVELS_PER_PAGE = 20;
/** Levels without their own snake pace still get a crossing snake now and then. */
const DEFAULT_SNAKE_EVERY = 14;
/**
 * Family room rows, measured down from the top edge. The last row ends 830 below the top, which
 * keeps it above the chat box (the bottom third) even at the shortest screen, 1280 high.
 */
const ROOM_MIC = 540;
const ROOM_READY = 640;
const ROOM_RULE = 710;
const ROOM_NAV = 790;

const DEATH_TEXT: Record<DeathCause, (name: string) => string> = {
    spike: (n) => `${n} chạm phải gai!`,
    bat: (n) => `${n} bị dơi tông trúng!`,
    dart: (n) => `${n} trúng phải tên!`,
    bomb: (n) => `${n} dính bom nổ!`,
    darkness: (n) => `Bóng Tối đã nuốt chửng ${n}!`,
    snake: (n) => `${n} bị rắn khổng lồ cuốn đi!`,
    chaser: (n) => `Rắn đen đã đuổi kịp ${n}!`,
};

/** A family race in progress on this device. */
interface RaceState {
    info: RaceInfo;
    /** Seconds left before the start; the cave is shown but nobody can move yet. */
    countdown: number;
    countLabel: Label | null;
    ghosts: Map<MemberId, { x: number; y: number }>;
    /** Highest climb seen so far for each other racer, in metres. */
    heights: Map<MemberId, number>;
    /** Live standings shown during the race, one row per possible racer. */
    board: Label[];
    boardKey: string;
    /** Square windows on the cave around each other racer. */
    views: Array<{ id: MemberId; g: Graphics; label: Label }>;
    /** The reaction bubble on show for each racer (a newer one replaces it). */
    bubbles: Map<MemberId, Node>;
    /** Seconds before this player can send another reaction. */
    emoteWait: number;
    results: Partial<Record<MemberId, RaceResult>>;
    over: boolean;
    reported: boolean;
    posTimer: number;
}

/** Seconds between position updates sent to the other racers. */
const RACE_POS_INTERVAL = 0.1;
/** Side of each opponent's square view, in design pixels. */
const OPPONENT_SQUARE = 170;
/** Size of each racer's video tile during a race (4:3, like the camera). */
const RACE_TILE = { w: 150, h: 112 };

/** Centre of the i-th member card in the family room. */
function memberCardX(i: number): number {
    return (i - (HEROES.length - 1) / 2) * 215;
}

/** Pause between two reactions from the same player, so a bubble can be read. */
const EMOTE_COOLDOWN = 1;
/** How long a reaction bubble stays up before fading. */
const EMOTE_SHOW = 2.2;

type FamilyScreen = 'pin' | 'lobby' | 'waiting' | 'race-wait';

const RACE_RULE_TEXT = 'Đủ 2 người sẵn sàng sẽ đếm ngược 10 giây rồi cùng chạy Vô Tận.';

interface Hud {
    left: Label;
    center: Label;
    right: Label;
    status: Label;
}

/**
 * Entry component. Builds every screen from code, so the scene only needs this
 * component (it is also attached automatically if the scene does not have it).
 */
@ccclass('GameRoot')
export class GameRoot extends Component {
    private save!: SaveData;
    private input!: SwipeInput;
    private sound!: Sound;
    private width = DESIGN_W;
    private height = DESIGN_H;
    private gameLayer!: Node;
    private hudLayer!: Node;
    private uiLayer!: Node;

    private session: GameSession | null = null;
    private worldView: WorldView | null = null;
    private hud: Hud | null = null;
    private levelIndex = 0;
    /** Page shown in the level select (LEVELS_PER_PAGE levels per page). */
    private levelPage: number | null = null;
    private paused = false;
    /** Seconds until the result panel; null while the run is still going. */
    private endTimer: number | null = null;
    private deathCause: DeathCause = 'spike';
    private hudCache = '';

    /** Family room link (web builds only). */
    private family: FamilyLink | null = null;
    /** Which family screen is open, so presence changes can redraw it. */
    private familyScreen: FamilyScreen | null = null;
    private pinEntry = '';
    private pinError = '';
    private race: RaceState | null = null;
    /** Docked under the family room screens; their buttons stay in the top two thirds. */
    private chatPanel: ChatPanel | null = null;
    /** The video call's pictures, laid over the game. */
    private videoTiles: VideoTiles | null = null;

    onLoad(): void {
        this.setupResolution();
        const t = this.node.getComponent(UITransform) ?? this.node.addComponent(UITransform);
        t.setContentSize(this.width, this.height);

        this.save = new SaveData(sys.localStorage);
        this.drawBackground();
        this.gameLayer = makeNode('GameLayer', this.node, this.width, this.height);
        this.hudLayer = makeNode('HudLayer', this.node, this.width, this.height);
        this.uiLayer = makeNode('UiLayer', this.node, this.width, this.height);
        this.input = new SwipeInput((dir) => this.onSwipe(dir));
        this.sound = new Sound(makeNode('Audio', this.node), this.save.soundOn);
        setButtonClickHook(() => this.sound.play('sfx-click', 0.6));
        if (FamilyLink.supported()) {
            this.family = this.createFamilyLink();
            this.chatPanel = new ChatPanel((line) => this.chatSpeaker(line), (text) => this.family?.sendChat(text));
            this.videoTiles = new VideoTiles(() => ({ width: this.width, height: this.height }));
            window.addEventListener('resize', () => this.layoutVideo());
        }
        // Opened from a notification: go straight to the family room.
        if (this.family && typeof location !== 'undefined' && location.hash === '#family') this.showFamily();
        else this.showMenu();
    }

    onDestroy(): void {
        this.input?.destroy();
    }

    update(dt: number): void {
        this.sound.tick(dt);
        const s = this.session;
        const v = this.worldView;
        if (!s || !v) return;
        const race = this.race;
        if (race && race.countdown > 0) {
            this.tickCountdown(race, dt);
        } else if (!this.paused) {
            // Clamp the step so a hitch never teleports the player through a wall check.
            s.update(Math.min(dt, 1 / 20));
            if (race) this.tickRace(race, s, v, dt);
            for (const e of s.events) {
                v.handle(e);
                this.playEventSound(e);
                if (e.type === 'death') this.deathCause = e.cause;
            }
            s.events.length = 0;
            if (s.isOver && this.endTimer === null) {
                this.endTimer = RESULT_DELAY;
                this.input.enabled = false;
            }
            if (this.endTimer !== null && this.endTimer > 0) {
                this.endTimer -= dt;
                if (this.endTimer <= 0) this.finishRun();
            }
        }
        v.update(this.paused ? 0 : dt);
        this.refreshHud();
    }

    // ---------------------------------------------------------------- setup

    /** Portrait 720x1280. Tall phones see more cave; wide windows get side margins. */
    private setupResolution(): void {
        const frame = view.getFrameSize();
        const tallEnough = frame.height / frame.width >= DESIGN_H / DESIGN_W;
        view.setDesignResolutionSize(DESIGN_W, DESIGN_H, tallEnough ? ResolutionPolicy.FIXED_WIDTH : ResolutionPolicy.FIXED_HEIGHT);
        const size = view.getVisibleSize();
        this.width = size.width;
        this.height = size.height;
    }

    private drawBackground(): void {
        const g = makeNode('Background', this.node, this.width, this.height).addComponent(Graphics);
        const w = this.width;
        const h = this.height;
        g.fillColor = PALETTE.backgroundDeep;
        g.rect(-w / 2, -h / 2, w, h);
        g.fill();
        // Soft vertical bands give the cave some depth behind the board.
        const bands = 6;
        for (let i = 0; i < bands; i++) {
            g.fillColor = withAlpha(PALETTE.background, 255 - i * 30);
            const bw = (11 * TILE) * (1 - i * 0.08);
            g.rect(-bw / 2, -h / 2, bw, h);
            g.fill();
        }
    }

    private get panelWidth(): number {
        return Math.min(this.width, DESIGN_W);
    }

    // ---------------------------------------------------------------- game flow

    private startLevel(index: number): void {
        const def = getLevel(index);
        this.levelIndex = index;
        this.beginSession(new GameSession(parseLevel(def), {
            mode: 'level', darknessSpeed: def.darkness ?? 0, snakeEvery: def.snakes ?? DEFAULT_SNAKE_EVERY,
            progress: index / Math.max(1, LEVEL_COUNT - 1),
        }));
        this.flashText(`Màn ${index + 1}: ${def.name}`, def.hint);
    }

    private startEndless(): void {
        this.beginSession(this.endlessSession(Math.floor(Math.random() * 1e9)));
        this.flashText('Chế độ Vô Tận', 'Leo càng cao càng tốt. Bóng Tối không bao giờ dừng!');
    }

    /** An endless run; the same seed gives the same cave and the same snakes. */
    private endlessSession(seed: number): GameSession {
        const gen = new EndlessGenerator(seed);
        return new GameSession(gen.world, { mode: 'endless', darknessSpeed: ENDLESS_DARKNESS_SPEED, generator: gen, seed });
    }

    private beginSession(session: GameSession): void {
        this.familyScreen = null;
        this.family?.noteActivity();
        this.chatPanel?.close();
        this.endSession();
        this.session = session;
        this.worldView = new WorldView(this.gameLayer, session, this.save.hero, this.save.skin, this.width, this.height);
        this.paused = false;
        this.endTimer = null;
        this.buildHud();
        // In a race, swipes only count once the countdown is over.
        this.input.enabled = !this.race;
        this.sound.playMusic('music-game', !!this.race);
    }

    private playEventSound(e: SessionEvent): void {
        switch (e.type) {
            case 'slideStart': this.sound.play('sfx-slide', 0.5); break;
            case 'shieldBreak': this.sound.play('sfx-shield'); break;
            case 'death': this.sound.play('sfx-death'); break;
            case 'win': this.sound.play('sfx-win'); break;
            case 'snakeWarn': this.sound.play('sfx-snake-warn'); break;
            case 'snakeRun': this.sound.play('sfx-snake-run'); break;
            case 'chaserStart':
                this.sound.play('sfx-chaser');
                this.flashText('Rắn đen đang đuổi theo!', 'Chạy tiếp đi, đừng đứng yên! Sau 20 giây nó sẽ biến mất.');
                break;
            case 'bombBlast': this.sound.play('sfx-bomb', 0.8); break;
            case 'chaserEnd':
                this.sound.play('sfx-power');
                this.flashText(`${this.save.hero.name} chạy với tốc độ ánh sáng!`, 'Rắn đen đã biến mất.');
                break;
            case 'collect':
                switch (e.item) {
                    case Item.Firefly: this.sound.play('sfx-firefly', 0.5); break;
                    case Item.Coin: this.sound.play('sfx-coin', 0.8); break;
                    case Item.Star: this.sound.play('sfx-star'); break;
                    default: this.sound.play('sfx-power'); break;
                }
                break;
            default: break;
        }
    }

    /** Small corner toggle used on the menu and pause screens. */
    private soundToggle(parent: Node, x: number, y: number): void {
        const label = this.sound.isEnabled ? '♪ BẬT' : '♪ TẮT';
        makeButton(parent, label, x, y, 150, 70, () => {
            const on = !this.sound.isEnabled;
            this.save.setSound(on);
            this.sound.setEnabled(on);
            if (this.session) { this.uiLayer.destroyAllChildren(); this.showPause(); } else this.showMenu();
        }, { textSize: 26, color: this.sound.isEnabled ? PALETTE.buttonGood : PALETTE.button });
    }

    private endSession(): void {
        this.worldView?.destroy();
        this.worldView = null;
        this.session = null;
        this.hud = null;
        this.hudCache = '';
        this.hudLayer.destroyAllChildren();
        this.uiLayer.destroyAllChildren();
        this.input.enabled = false;
    }

    private onSwipe(dir: Dir): void {
        if (this.session && !this.paused) this.session.move(dir);
    }

    private setPaused(paused: boolean): void {
        if (!this.session || this.session.isOver) return;
        this.paused = paused;
        this.input.enabled = !paused;
        this.uiLayer.destroyAllChildren();
        if (paused) this.showPause();
    }

    /** Save the results of the run and show the result panel. */
    private finishRun(): void {
        const s = this.session;
        if (!s) return;
        this.save.addCoins(s.coins);
        if (this.race) {
            this.finishRace(this.race, s);
        } else if (s.mode === 'endless') {
            const isBest = this.save.recordEndless(s.score, s.height);
            this.showEndlessResult(s, isBest);
        } else if (s.state === 'won') {
            this.save.recordLevel(this.levelIndex, s.stars, LEVEL_COUNT);
            this.showLevelWin(s);
        } else {
            this.showLevelLose(s);
        }
    }

    // ---------------------------------------------------------------- HUD

    private buildHud(): void {
        const top = this.height / 2 - 56;
        const half = this.panelWidth / 2;
        const bar = makeNode('HudBar', this.hudLayer).addComponent(Graphics);
        bar.fillColor = withAlpha(PALETTE.backgroundDeep, 200);
        bar.rect(-this.width / 2, top - 44, this.width, 100);
        bar.fill();

        this.hud = {
            left: makeLabel(this.hudLayer, '', -half + 120, top, { size: 30, bold: true }),
            center: makeLabel(this.hudLayer, '', 0, top, { size: 40, bold: true, color: PALETTE.firefly }),
            right: makeLabel(this.hudLayer, '', half - 190, top, { size: 30, bold: true, color: PALETTE.coin }),
            status: makeLabel(this.hudLayer, '', 0, top - 76, { size: 26, bold: true, color: PALETTE.shield }),
        };
        // No pausing in a race: the others keep running. The live standings sit there instead.
        if (!this.race) makeButton(this.hudLayer, 'II', half - 56, top, 72, 72, () => this.setPaused(true), { textSize: 30 });
        else this.buildRaceBoard(this.race, top - 100, half);
        this.layoutVideo();
    }

    private buildRaceBoard(race: RaceState, y: number, half: number): void {
        const rows = MEMBERS.length;
        const x = half - 150;
        const panel = makeNode('RaceBoard', this.hudLayer).addComponent(Graphics);
        panel.fillColor = withAlpha(PALETTE.backgroundDeep, 170);
        panel.roundRect(x - 135, y - (rows - 0.5) * 44 - 8, 270, rows * 44 + 16, 14);
        panel.fill();
        race.board = MEMBERS.map((_, i) => makeLabel(this.hudLayer, '', x, y - i * 44, { size: 26, bold: true }));
        race.boardKey = '';

        // One square per possible opponent, top left; filled in once they are in the race.
        const me = this.family?.me;
        race.views = MEMBERS.filter((id) => id !== me).map((id, i) => {
            const cx = -half + 15 + OPPONENT_SQUARE / 2 + i * (OPPONENT_SQUARE + 20);
            const cy = y - OPPONENT_SQUARE / 2;
            const g = makeNode(`Opponent-${id}`, this.hudLayer).addComponent(Graphics);
            const label = makeLabel(this.hudLayer, '', cx, cy - OPPONENT_SQUARE / 2 - 22, { size: 22, bold: true });
            return { id, g, label };
        });
        race.bubbles = new Map();

        // Quick reactions along the bottom edge (a tap, not a swipe, so they do not move the hero).
        const size = 80;
        const gap = Math.min(8, (this.panelWidth - 20 - EMOTES.length * size) / (EMOTES.length - 1));
        const by = -this.height / 2 + 64;
        EMOTES.forEach((emote, i) => {
            const bx = (i - (EMOTES.length - 1) / 2) * (size + gap);
            makeButton(this.hudLayer, emote.icon, bx, by, size, size, () => this.sendEmote(race, emote.id), { textSize: 40 });
        });
    }

    private sendEmote(race: RaceState, id: EmoteId): void {
        const me = this.family?.me;
        if (!me || race.emoteWait > 0) return;
        race.emoteWait = EMOTE_COOLDOWN;
        this.family?.sendEmote(id);
        this.showEmote(race, me, id);
    }

    /** A reaction bubble: over the sender's square, or above the reaction bar for our own. */
    private showEmote(race: RaceState, from: MemberId, id: EmoteId): void {
        const emote = EMOTES.find((e) => e.id === id);
        if (!emote) return;
        let x = 0;
        let y = -this.height / 2 + 190;
        if (from !== this.family?.me) {
            const view = race.views.find((v) => v.id === from);
            if (!view) return;
            x = view.label.node.position.x;
            y = view.label.node.position.y + 22 + OPPONENT_SQUARE / 2;
        }
        race.bubbles.get(from)?.destroy();
        const node = makeNode(`Emote-${from}`, this.hudLayer);
        node.setPosition(x, y);
        const bg = node.addComponent(Graphics);
        bg.fillColor = withAlpha(PALETTE.backgroundDeep, 235);
        bg.roundRect(-80, -50, 160, 100, 20);
        bg.fill();
        bg.strokeColor = PALETTE.firefly;
        bg.lineWidth = 3;
        bg.roundRect(-80, -50, 160, 100, 20);
        bg.stroke();
        makeLabel(node, emote.icon, 0, 14, { size: 46 });
        const name = from === this.family?.me ? 'Bạn' : HEROES.find((h) => h.id === from)?.name ?? from;
        makeLabel(node, `${name}: ${emote.text}`, 0, -30, { size: 20, bold: true, color: PALETTE.firefly });
        race.bubbles.set(from, node);
        const opacity = node.addComponent(UIOpacity);
        tween(opacity).delay(EMOTE_SHOW).to(0.4, { opacity: 0 }).call(() => {
            if (race.bubbles.get(from) !== node) return; // already replaced (and destroyed)
            race.bubbles.delete(from);
            node.destroy();
        }).start();
        this.sound.play('sfx-click', 0.5);
    }

    /** Redraw the opponents' squares from their latest positions. */
    private drawOpponentViews(race: RaceState, s: GameSession): void {
        const skin = this.save.skin;
        const cardColor = { khoi: PALETTE.heroBoy, nguyen: PALETTE.heroGirl, bo: PALETTE.heroDad };
        for (const view of race.views) {
            view.g.clear();
            const hero = HEROES.find((h) => h.id === view.id);
            if (!hero || !race.info.players.includes(view.id)) { view.label.string = ''; continue; }
            const done = race.results[view.id];
            const pos = race.ghosts.get(view.id) ?? null;
            const x = view.label.node.position.x;
            const y = view.label.node.position.y + OPPONENT_SQUARE / 2 + 22;
            drawOpponentView(view.g, s.world.grid, x, y, OPPONENT_SQUARE, hero, pos, cardColor[view.id],
                hex(skin.body), hex(skin.glow), !!done);
            const text = done ? `${hero.name} ✕` : `${hero.name}  ${race.heights.get(view.id) ?? 0} m`;
            if (view.label.string !== text) view.label.string = text;
        }
    }

    /** Who leads and by how many metres, refreshed while racing. */
    private refreshRaceBoard(race: RaceState, s: GameSession): void {
        const me = this.family?.me;
        const live: Partial<Record<MemberId, RaceResult>> = {};
        for (const id of race.info.players) {
            const done = race.results[id];
            const height = id === me ? s.height : race.heights.get(id) ?? 0;
            live[id] = done ?? { height, score: 0, time: 0, left: false };
        }
        const ranked = rankRace(live);
        const name = (id: MemberId) => HEROES.find((h) => h.id === id)?.name ?? id;
        const rows = ranked.map((e, i) => {
            const r = race.results[e.id];
            const tail = e.result.left ? 'rời' : r ? `${e.result.height} m ✕` : `${e.result.height} m`;
            return `${i + 1}. ${name(e.id)}  ${tail}`;
        });
        const key = rows.join('|') + '|' + (me ?? '');
        if (key === race.boardKey) return;
        race.boardKey = key;
        race.board.forEach((label, i) => {
            const e = ranked[i];
            label.string = rows[i] ?? '';
            label.color = !e ? PALETTE.text : race.results[e.id] ? PALETTE.textDim : i === 0 ? PALETTE.firefly : e.id === me ? PALETTE.exit : PALETTE.text;
        });
    }

    private refreshHud(): void {
        const s = this.session;
        const hud = this.hud;
        if (!s || !hud) return;
        const left = s.mode === 'endless' ? `${s.height} m` : starText(s.stars);
        const effects: string[] = [];
        if (s.shield) effects.push('KHIÊN');
        if (s.magnetTime > 0) effects.push(`NAM CHÂM ${Math.ceil(s.magnetTime)}s`);
        if (s.freezeTime > 0) effects.push(`BĂNG ${Math.ceil(s.freezeTime)}s`);
        if (s.chaser) effects.push(`RẮN ĐEN ${Math.ceil(s.chaser.timeLeft)}s`);
        const status = effects.join('  •  ');
        const key = `${left}|${s.score}|${s.coins}|${status}`;
        if (key === this.hudCache) return;
        this.hudCache = key;
        hud.left.string = left;
        hud.center.string = String(s.score);
        hud.right.string = `● ${this.save.coins + s.coins}`;
        hud.status.string = status;
    }

    /** Level title and tip that fade out after a few seconds. */
    private flashText(title: string, hint?: string): void {
        const node = makeNode('Flash', this.hudLayer);
        node.setPosition(0, -this.height / 2 + 240);
        const opacity = node.addComponent(UIOpacity);
        makeLabel(node, title, 0, 30, { size: 40, bold: true });
        if (hint) makeLabel(node, hint, 0, -26, { size: 26, color: PALETTE.textDim, width: this.panelWidth - 80 });
        tween(opacity).delay(2.6).to(0.6, { opacity: 0 }).call(() => node.destroy()).start();
    }

    // ---------------------------------------------------------------- screens

    private screen(name: string, dim = true): Node {
        this.familyScreen = null;
        this.family?.noteActivity(); // a new screen counts as activity for the idle camera
        // The chat box belongs to the family room screens only; the video moves off this screen.
        if (name !== 'FamilyLobby' && name !== 'FamilyWaiting') this.chatPanel?.close();
        this.layoutVideo();
        this.uiLayer.destroyAllChildren();
        return makeOverlay(this.uiLayer, name, this.width, this.height, dim ? withAlpha(PALETTE.backgroundDeep, 225) : null);
    }

    private showMenu(): void {
        this.endSession();
        const root = this.screen('Menu');
        const h = this.height;
        const skin = this.save.skin;
        makeLabel(root, 'LƯỚT HANG ĐÈN LỒNG', 0, h / 2 - 150, { size: 44, bold: true, color: PALETTE.wallEdge });
        makeLabel(root, 'Chọn nhân vật', 0, h / 2 - 205, { size: 28, color: PALETTE.textDim });

        // Character picker: tap a card to play as Khôi (boy), Nguyên (girl) or Bố (dad).
        const cardColor = { khoi: PALETTE.heroBoy, nguyen: PALETTE.heroGirl, bo: PALETTE.heroDad };
        HEROES.forEach((hero, i) => {
            const chosen = this.save.hero.id === hero.id;
            const color = chosen ? cardColor[hero.id] : PALETTE.button;
            const card = makeButton(root, '', (i - (HEROES.length - 1) / 2) * 215, h / 2 - 400, 200, 300, () => {
                if (chosen) return;
                this.save.selectHero(hero.id);
                this.showMenu();
            }, { color });
            const art = makeNode('Hero', card).addComponent(Graphics);
            drawHero(art, hero, 0, 30, 1.7, hex(skin.body), hex(skin.glow), { glow: chosen ? 1 : 0.35 });
            makeLabel(card, hero.name.toUpperCase(), 0, -105, {
                size: 40, bold: true, color: chosen ? PALETTE.text : PALETTE.textDim,
            });
        });

        const y0 = -60;
        makeButton(root, 'CHƠI THEO MÀN', 0, y0, 440, 90, () => this.showLevelSelect(), { color: PALETTE.buttonAccent });
        makeButton(root, 'VÔ TẬN', 0, y0 - 110, 440, 90, () => this.startEndless(), { color: PALETTE.buttonGood });
        makeButton(root, 'ĐÈN LỒNG', 0, y0 - 220, 440, 90, () => this.showShop());
        if (this.family) {
            makeButton(root, 'GIA ĐÌNH', 0, y0 - 330, 440, 90, () => this.showFamily(), { color: PALETTE.heroDad });
        }
        this.soundToggle(root, this.panelWidth / 2 - 95, h / 2 - 60);
        this.sound.playMusic('music-menu');

        makeLabel(root, `● ${this.save.coins} xu     Kỷ lục vô tận: ${this.save.bestScore}`, 0, -h / 2 + 130,
            { size: 28, color: PALETTE.coin });
        makeLabel(root, 'Vuốt màn hình hoặc dùng phím mũi tên / WASD', 0, -h / 2 + 70,
            { size: 24, color: PALETTE.textDim });
    }

    private showLevelSelect(): void {
        const root = this.screen('LevelSelect');
        const h = this.height;
        makeLabel(root, 'CHỌN MÀN', 0, h / 2 - 140, { size: 60, bold: true });
        let total = 0;
        for (let i = 0; i < LEVEL_COUNT; i++) total += this.save.starsFor(i);
        makeLabel(root, `${total} / ${LEVEL_COUNT * 3} ★`, 0, h / 2 - 210, { size: 30, color: PALETTE.star });

        // 20 levels per page, opening on the page with the newest unlocked level.
        const pages = Math.ceil(LEVEL_COUNT / LEVELS_PER_PAGE);
        const page = Math.max(0, Math.min(pages - 1,
            this.levelPage ?? Math.floor(Math.min(this.save.unlocked, LEVEL_COUNT - 1) / LEVELS_PER_PAGE)));
        this.levelPage = page;
        const cols = 4;
        const bw = 150;
        const bh = 130;
        const gap = 20;
        const startY = h / 2 - 320;
        const first = page * LEVELS_PER_PAGE;
        for (let i = first; i < Math.min(LEVEL_COUNT, first + LEVELS_PER_PAGE); i++) {
            const j = i - first;
            const x = (j % cols - (cols - 1) / 2) * (bw + gap);
            const y = startY - Math.floor(j / cols) * (bh + gap);
            const locked = i > this.save.unlocked;
            const text = locked ? `${i + 1}\nKHÓA` : `${i + 1}\n${starText(this.save.starsFor(i))}`;
            makeButton(root, text, x, y, bw, bh, () => this.startLevel(i), {
                disabled: locked, textSize: 30, color: levelSummary(i).dark ? hex('#3b2a66') : PALETTE.button,
            });
        }
        const pagerY = -h / 2 + 230;
        const turn = (to: number) => { this.levelPage = to; this.showLevelSelect(); };
        makeButton(root, '◀', -230, pagerY, 120, 90, () => turn(page - 1), { disabled: page === 0 });
        makeLabel(root, `Màn ${first + 1}–${Math.min(LEVEL_COUNT, first + LEVELS_PER_PAGE)}`, 0, pagerY,
            { size: 32, bold: true });
        makeButton(root, '▶', 230, pagerY, 120, 90, () => turn(page + 1), { disabled: page === pages - 1 });
        makeButton(root, 'QUAY LẠI', 0, -h / 2 + 110, 300, 90, () => {
            this.levelPage = null;
            this.showMenu();
        });
    }

    private showShop(): void {
        const root = this.screen('Shop');
        const h = this.height;
        makeLabel(root, 'ĐÈN LỒNG', 0, h / 2 - 140, { size: 60, bold: true });
        makeLabel(root, `● ${this.save.coins} xu`, 0, h / 2 - 210, { size: 32, color: PALETTE.coin });

        const rowH = 150;
        const half = this.panelWidth / 2;
        SKINS.forEach((skin, i) => {
            const y = h / 2 - 340 - i * rowH;
            const icon = makeNode('Icon', root).addComponent(Graphics);
            drawHero(icon, this.save.hero, -half + 110, y, 1.1, hex(skin.body), hex(skin.glow));
            makeLabel(root, skin.name, -half + 290, y, { size: 34, bold: true });
            const owned = this.save.owns(skin.id);
            const equipped = this.save.skinId === skin.id;
            const label = equipped ? 'ĐANG DÙNG' : owned ? 'DÙNG' : `${skin.price} xu`;
            const affordable = owned || this.save.coins >= skin.price;
            makeButton(root, label, half - 140, y, 220, 84, () => {
                if (this.save.selectSkin(skin.id)) this.showShop();
            }, {
                disabled: equipped || !affordable,
                color: owned ? PALETTE.buttonGood : PALETTE.buttonAccent,
                textSize: 28,
            });
        });
        makeLabel(root, 'Nhặt xu trong hang để mua đèn mới.', 0, -h / 2 + 200, { size: 26, color: PALETTE.textDim });
        makeButton(root, 'QUAY LẠI', 0, -h / 2 + 110, 300, 90, () => this.showMenu());
    }

    private showPause(): void {
        const root = makeOverlay(this.uiLayer, 'Pause', this.width, this.height, withAlpha(PALETTE.backgroundDeep, 200));
        makeLabel(root, 'TẠM DỪNG', 0, 260, { size: 64, bold: true });
        makeButton(root, 'TIẾP TỤC', 0, 80, 400, 100, () => this.setPaused(false), { color: PALETTE.buttonGood });
        makeButton(root, 'CHƠI LẠI', 0, -50, 400, 100, () => this.restart());
        makeButton(root, 'MENU', 0, -180, 400, 100, () => this.showMenu());
        this.soundToggle(root, 0, -310);
    }

    private restart(): void {
        if (this.session?.mode === 'endless') this.startEndless();
        else this.startLevel(this.levelIndex);
    }

    private resultPanel(title: string, titleColor = PALETTE.text): Node {
        const root = makeOverlay(this.uiLayer, 'Result', this.width, this.height, withAlpha(PALETTE.backgroundDeep, 210));
        const panel = makeNode('Panel', root).addComponent(Graphics);
        const pw = this.panelWidth - 80;
        panel.fillColor = PALETTE.panel;
        panel.roundRect(-pw / 2, -420, pw, 840, 30);
        panel.fill();
        panel.lineWidth = 4;
        panel.strokeColor = withAlpha(PALETTE.wallEdge, 160);
        panel.roundRect(-pw / 2, -420, pw, 840, 30);
        panel.stroke();
        makeLabel(root, title, 0, 320, { size: 58, bold: true, color: titleColor });
        return root;
    }

    private showLevelWin(s: GameSession): void {
        const root = this.resultPanel('QUA MÀN!', PALETTE.exit);
        const last = this.levelIndex >= LEVEL_COUNT - 1;
        makeLabel(root, starText(s.stars), 0, 200, { size: 96, color: PALETTE.star });
        makeLabel(root, `Điểm: ${s.score}`, 0, 80, { size: 36, bold: true });
        makeLabel(root, `Đom đóm: ${s.fireflies}     Xu: +${s.coins}`, 0, 25, { size: 28, color: PALETTE.textDim });
        if (last) {
            makeLabel(root, 'Bạn đã chinh phục Đỉnh Hang!', 0, -40, { size: 30, color: PALETTE.wallEdge });
            makeButton(root, 'CHƠI LẠI', 0, -150, 400, 100, () => this.startLevel(this.levelIndex));
        } else {
            makeButton(root, 'MÀN TIẾP', 0, -110, 400, 100, () => this.startLevel(this.levelIndex + 1),
                { color: PALETTE.buttonGood });
            makeButton(root, 'CHƠI LẠI', 0, -235, 400, 100, () => this.startLevel(this.levelIndex));
        }
        makeButton(root, 'MENU', 0, -340, 400, 90, () => this.showMenu());
    }

    private showLevelLose(s: GameSession): void {
        const root = this.resultPanel('THẤT BẠI', PALETTE.spike);
        makeLabel(root, DEATH_TEXT[this.deathCause](this.save.hero.name), 0, 190, { size: 34, width: this.panelWidth - 160 });
        makeLabel(root, `Sao: ${starText(s.stars)}     Xu: +${s.coins}`, 0, 90, { size: 30, color: PALETTE.textDim });
        makeButton(root, 'THỬ LẠI', 0, -60, 400, 100, () => this.startLevel(this.levelIndex), { color: PALETTE.buttonAccent });
        makeButton(root, 'CHỌN MÀN', 0, -185, 400, 100, () => { this.endSession(); this.showLevelSelect(); });
        makeButton(root, 'MENU', 0, -310, 400, 90, () => this.showMenu());
    }

    private showEndlessResult(s: GameSession, isBest: boolean): void {
        const root = this.resultPanel('KẾT THÚC', PALETTE.darknessEdge);
        makeLabel(root, DEATH_TEXT[this.deathCause](this.save.hero.name), 0, 230, { size: 30, width: this.panelWidth - 160 });
        makeLabel(root, `${s.score}`, 0, 130, { size: 96, bold: true, color: PALETTE.firefly });
        makeLabel(root, `Độ cao: ${s.height} m     Xu: +${s.coins}`, 0, 40, { size: 30, color: PALETTE.textDim });
        makeLabel(root, isBest ? 'KỶ LỤC MỚI!' : `Kỷ lục: ${this.save.bestScore}`, 0, -20,
            { size: 32, bold: true, color: isBest ? PALETTE.star : PALETTE.textDim });
        makeButton(root, 'CHƠI LẠI', 0, -140, 400, 100, () => this.startEndless(), { color: PALETTE.buttonGood });
        makeButton(root, 'MENU', 0, -265, 400, 100, () => this.showMenu());
    }

    // ---------------------------------------------------------------- family room

    private createFamilyLink(): FamilyLink {
        return new FamilyLink(familyServerUrl(), sys.localStorage, {
            changed: () => {
                const f = this.family;
                if (!f) return;
                // Logging in as a member also plays as that member's hero.
                if (f.me && this.save.hero.id !== f.me) this.save.selectHero(f.me);
                this.sound.setVoiceActive(f.callOn);
                if (this.familyScreen === 'pin' && f.loggedIn) this.showLobby();
                else this.refreshFamilyScreen();
                this.layoutVideo();
            },
            kicked: () => this.onKicked(),
            badPin: () => {
                this.pinError = 'Sai mã PIN, hãy thử lại.';
                this.pinEntry = '';
                if (this.familyScreen === 'pin') this.showPinPad();
            },
            race: (info) => this.startRace(info),
            pos: (from, x, y) => {
                const race = this.race;
                if (!race) return;
                race.ghosts.set(from, { x, y });
                // Same cave, same start: the climb is the row reached above our own start row.
                const s = this.session;
                if (s) {
                    race.heights.set(from, Math.max(race.heights.get(from) ?? 0, Math.round(y) - s.startY));
                    // They may be far ahead: build our copy of the cave up to them (same seed, same cave).
                    s.generator?.generateUntil(Math.round(y) + OPPONENT_VIEW_CELLS);
                }
            },
            raceResult: (from, result) => {
                if (!this.race) return;
                this.race.results[from] = result;
                if (this.familyScreen === 'race-wait') this.showRaceWait();
            },
            raceOver: (id, results) => {
                const race = this.race;
                if (!race || race.info.id !== id) return;
                race.results = results;
                race.over = true;
                if (this.familyScreen === 'race-wait') this.showRaceWait();
            },
            // Lines that come in during a race show up when the room opens again (from f.chat).
            chat: (line) => this.chatPanel?.add(line),
            emote: (from, id) => { if (this.race && this.hud) this.showEmote(this.race, from, id); },
        });
    }

    private showFamily(): void {
        const f = this.family;
        if (!f) return;
        if (f.loggedIn || (f.savedPin && f.state === 'connecting')) this.showLobby();
        else this.showPinPad();
    }

    /** Six-digit PIN keypad (the PIN is each member's birthday). */
    private showPinPad(): void {
        this.endSession();
        const root = this.screen('FamilyPin');
        this.familyScreen = 'pin';
        const h = this.height;
        makeLabel(root, 'GIA ĐÌNH', 0, h / 2 - 140, { size: 60, bold: true });
        makeLabel(root, 'Nhập mã PIN 6 số của bạn', 0, h / 2 - 210, { size: 28, color: PALETTE.textDim });
        const dots = Array.from({ length: 6 }, (_, i) => (i < this.pinEntry.length ? '●' : '○')).join(' ');
        makeLabel(root, dots, 0, h / 2 - 290, { size: 54, bold: true, color: PALETTE.firefly });
        const connecting = this.family?.state === 'connecting';
        const note = connecting ? 'Đang kết nối...' : this.pinError;
        makeLabel(root, note, 0, h / 2 - 360, { size: 28, color: connecting ? PALETTE.textDim : PALETTE.spike });

        const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '←', '0', 'XÓA'];
        const bw = 170;
        const bh = 110;
        const gap = 20;
        const top = h / 2 - 460;
        keys.forEach((key, i) => {
            const x = (i % 3 - 1) * (bw + gap);
            const y = top - Math.floor(i / 3) * (bh + gap);
            makeButton(root, key, x, y, bw, bh, () => this.pressPin(key), { textSize: key.length > 1 ? 30 : 48 });
        });
        makeButton(root, 'QUAY LẠI', 0, -h / 2 + 110, 300, 90, () => this.showMenu());
    }

    private pressPin(key: string): void {
        if (key === '←') this.pinEntry = this.pinEntry.slice(0, -1);
        else if (key === 'XÓA') this.pinEntry = '';
        else if (this.pinEntry.length < 6) this.pinEntry += key;
        this.pinError = '';
        if (this.pinEntry.length === 6) {
            const pin = this.pinEntry;
            this.pinEntry = '';
            this.family?.login(pin);
        }
        this.showPinPad();
    }

    /** Who is online, the mic switch, and the race button. */
    private showLobby(): void {
        const f = this.family;
        if (!f) return;
        this.endSession();
        const root = this.screen('FamilyLobby');
        this.familyScreen = 'lobby';
        const h = this.height;
        if (!f.loggedIn) {
            this.chatPanel?.close();
            makeLabel(root, 'GIA ĐÌNH', 0, h / 2 - 140, { size: 60, bold: true });
            makeLabel(root, f.savedPin ? 'Đang kết nối...' : 'Chưa đăng nhập', 0, h / 2 - 210, { size: 30, color: PALETTE.textDim });
            makeButton(root, 'ĐĂNG XUẤT', 0, -h / 2 + 230, 300, 90, () => { f.logout(); this.showPinPad(); });
            makeButton(root, 'QUAY LẠI', 0, -h / 2 + 110, 300, 90, () => this.showMenu());
            return;
        }
        const top = this.drawRoomTop(root, f, 'GIA ĐÌNH', `Bạn là ${this.save.hero.name}`, PALETTE.textDim);
        makeButton(root, 'SẴN SÀNG ĐUA', 0, top - ROOM_READY, 440, 80, () => { f.setReady(true); this.showWaitingRoom(); },
            { color: PALETTE.buttonAccent });
        this.drawRaceRule(root, f, top - ROOM_RULE);
        makeButton(root, 'MENU', -170, top - ROOM_NAV, 300, 80, () => { if (f.ready) f.setReady(false); this.showMenu(); });
        makeButton(root, 'ĐĂNG XUẤT', 170, top - ROOM_NAV, 300, 80, () => { f.logout(); this.showPinPad(); });
    }

    /**
     * Title, note, member cards and mic switch of the lobby and the waiting room, packed into the
     * top two thirds so the chat box can sit under them. Returns the top edge for the rest.
     */
    private drawRoomTop(root: Node, f: FamilyLink, title: string, note: string, noteColor: Color): number {
        const top = this.height / 2;
        makeLabel(root, title, 0, top - 70, { size: 52, bold: true });
        makeLabel(root, note, 0, top - 125, { size: 28, color: noteColor });
        this.drawMemberCards(root, f, top - 300);
        this.drawSwitches(root, f, top - ROOM_MIC);
        this.chatPanel?.open(f.chat);
        this.layoutVideo(); // camera pictures over the member cards
        return top;
    }

    /** Redraw the lobby or the waiting room (after a member, chat or voice change). */
    private refreshFamilyScreen(): void {
        if (this.familyScreen === 'lobby') this.showLobby();
        else if (this.familyScreen === 'waiting') this.showWaitingRoom();
    }

    private chatSpeaker(line: ChatLine): ChatSpeaker {
        const color = { khoi: PALETTE.heroBoy, nguyen: PALETTE.heroGirl, bo: PALETTE.heroDad }[line.from] ?? PALETTE.text;
        return { name: HEROES.find((h) => h.id === line.from)?.name ?? line.from, color: `rgb(${color.r}, ${color.g}, ${color.b})` };
    }

    /** After pressing ready: wait here until a second member is ready, then the race counts down. */
    private showWaitingRoom(): void {
        const f = this.family;
        if (!f) return;
        if (!f.loggedIn) { this.showLobby(); return; }
        this.endSession();
        const root = this.screen('FamilyWaiting');
        this.familyScreen = 'waiting';
        const ready = f.members.filter((m) => m.ready).length;
        const note = !f.ready ? 'Bạn chưa sẵn sàng.'
            : this.racers(f).length > 0 ? 'Cuộc đua đang diễn ra. Chờ...'
                : ready < RACE_MIN_PLAYERS ? `Đang chờ thêm người... (${ready}/${RACE_MIN_PLAYERS})`
                    : 'Đủ người! Chuẩn bị đếm ngược...';
        const top = this.drawRoomTop(root, f, 'PHÒNG CHỜ', note, PALETTE.firefly);
        if (!f.ready) makeButton(root, 'SẴN SÀNG ĐUA', 0, top - ROOM_READY, 440, 80, () => f.setReady(true), { color: PALETTE.buttonAccent });
        this.drawRaceRule(root, f, top - ROOM_RULE);
        makeButton(root, 'HỦY', 0, top - ROOM_NAV, 300, 80, () => { f.setReady(false); this.showLobby(); });
    }

    /** Members in the race going on now (we are never one of them while in the lobby). */
    private racers(f: FamilyLink): string[] {
        return f.members.filter((m) => m.racing).map((m) => HEROES.find((h) => h.id === m.id)?.name ?? m.id);
    }

    /** How races start, or that one is on and the newcomer has to wait for the next. */
    private drawRaceRule(root: Node, f: FamilyLink, y: number): void {
        const racers = this.racers(f);
        if (racers.length > 0) {
            makeLabel(root, `Cuộc đua đang diễn ra (${racers.join(', ')}). Chờ lượt sau nhé!`, 0, y,
                { size: 26, bold: true, color: PALETTE.firefly, width: this.panelWidth - 60 });
        } else {
            makeLabel(root, RACE_RULE_TEXT, 0, y, { size: 24, color: PALETTE.textDim });
        }
    }

    /** The camera switch and the notifications switch, side by side, with the latest problem above them. */
    private drawSwitches(root: Node, f: FamilyLink, y: number): void {
        // With video calls switched off there is no camera button; notifications take the row alone.
        if (CALLS_ENABLED) {
            const label = f.callStarting ? 'ĐANG MỞ...' : f.callOn ? 'TẮT CAMERA' : 'BẬT CAMERA';
            makeButton(root, label, -170, y, 300, 90, () => { void f.setCall(!f.callOn); },
                { color: f.callOn ? PALETTE.buttonAccent : PALETTE.buttonGood, textSize: 28, disabled: f.callStarting });
        }
        makeButton(root, f.pushOn ? 'TẮT THÔNG BÁO' : 'BẬT THÔNG BÁO', CALLS_ENABLED ? 170 : 0, y, CALLS_ENABLED ? 300 : 440, 90,
            () => { void f.setPush(!f.pushOn); },
            { color: f.pushOn ? PALETTE.buttonAccent : PALETTE.buttonGood, textSize: 26 });
        const problem = f.callError || f.pushError;
        // Centred in the 45-pixel gap between the member cards and the switches.
        if (problem) makeLabel(root, problem, 0, y + 68, { size: 22, color: PALETTE.spike, width: this.panelWidth - 60 });
    }

    /** One card per family member: online or not, ready, in the call; their camera covers the picture. */
    private drawMemberCards(root: Node, f: FamilyLink, y: number): void {
        const skin = this.save.skin;
        const cardColor = { khoi: PALETTE.heroBoy, nguyen: PALETTE.heroGirl, bo: PALETTE.heroDad };
        HEROES.forEach((hero, i) => {
            const member = f.members.find((m) => m.id === hero.id);
            // Tap someone in the call to stop playing their sound here: two devices side by side echo.
            const hearable = f.callOn && hero.id !== f.me && !!member?.call;
            const card = makeButton(root, '', memberCardX(i), y, 200, 300, () => { if (hearable) f.toggleMute(hero.id); },
                { color: member ? cardColor[hero.id] : PALETTE.button });
            const art = makeNode('Hero', card).addComponent(Graphics);
            drawHero(art, hero, 0, 45, 1.5, hex(skin.body), hex(skin.glow), { glow: member ? 1 : 0.2 });
            makeLabel(card, hero.name.toUpperCase(), 0, -70, { size: 34, bold: true, color: member ? PALETTE.text : PALETTE.textDim });
            const status = !member ? 'VẮNG' : member.racing ? 'ĐANG ĐUA' : member.ready ? 'SẴN SÀNG' : member.call ? 'ĐANG GỌI' : 'ONLINE';
            makeLabel(card, status, 0, -108, { size: 22, bold: true, color: member ? PALETTE.firefly : PALETTE.textDim });
            // While their picture has not arrived, say why instead of showing nothing.
            const waiting = f.callOn && member?.call && !f.stream(hero.id);
            const failed = f.callState === 'failed' || f.callState === 'disconnected';
            if (waiting || (hero.id === f.me && f.callOn && f.callState !== 'connected')) {
                makeLabel(card, failed ? 'LỖI MẠNG' : 'ĐANG NỐI...', 0, -136, { size: 18, bold: true, color: PALETTE.spike });
            } else if (hearable && f.isMuted(hero.id)) {
                makeLabel(card, 'ĐÃ TẮT TIẾNG', 0, -136, { size: 18, bold: true, color: PALETTE.spike });
            } else if (hearable) {
                makeLabel(card, 'Chạm để tắt tiếng', 0, -136, { size: 16, color: PALETTE.textDim });
            }
        });
    }

    /** Place the call's video: on the member cards in the room, small tiles while racing, sound only elsewhere. */
    private layoutVideo(): void {
        const f = this.family;
        const tiles = this.videoTiles;
        if (!f || !tiles) return;
        const me = f.me;
        const inRoom = this.familyScreen === 'lobby' || this.familyScreen === 'waiting';
        const racing = !!this.race && !!this.session && this.familyScreen === null;
        // Race tiles go down the right side, under the live standings.
        const half = this.panelWidth / 2;
        const raceTop = this.height / 2 - 56 - 100 - MEMBERS.length * 44 - 20;
        let raceRow = 0;
        const list: Tile[] = [];
        HEROES.forEach((hero, i) => {
            const stream = f.stream(hero.id);
            if (!stream) return;
            let rect: TileRect | null = null;
            if (inRoom) {
                rect = { x: memberCardX(i), y: this.height / 2 - 300 + 50, w: 180, h: 135 };
            } else if (racing && hero.id !== me && this.race!.info.players.includes(hero.id)) {
                rect = { x: half - 85, y: raceTop - RACE_TILE.h / 2 - raceRow++ * (RACE_TILE.h + 12), ...RACE_TILE };
            }
            list.push({ key: hero.id, stream, rect, mine: hero.id === me, muted: f.isMuted(hero.id) });
        });
        tiles.update(list);
    }

    /** Everyone online gets this at the same moment: same endless cave (seed), same countdown. */
    private startRace(info: RaceInfo): void {
        // Someone joined during the countdown: the same race with more players.
        if (this.race && this.race.info.id === info.id) { this.race.info = info; return; }
        this.race = {
            info, countdown: info.startsIn / 1000, countLabel: null, ghosts: new Map(), heights: new Map(), results: {},
            board: [], boardKey: '', views: [], bubbles: new Map(), emoteWait: 0,
            over: false, reported: false, posTimer: 0,
        };
        this.beginSession(this.endlessSession(info.seed));
        this.race.countLabel = makeLabel(this.hudLayer, '', 0, 120, { size: 180, bold: true, color: PALETTE.firefly });
        this.flashText('ĐUA VÔ TẬN', 'Ai leo cao nhất sẽ thắng!');
    }

    private tickCountdown(race: RaceState, dt: number): void {
        race.countdown -= dt;
        if (race.countdown > 0) {
            if (race.countLabel) race.countLabel.string = String(Math.ceil(race.countdown));
            return;
        }
        race.countLabel?.node.destroy();
        race.countLabel = null;
        this.input.enabled = true;
        // The darkness rises from "GO", so standing still loses and every race ends.
        this.session?.start();
        this.flashText('CHẠY!');
    }

    /** Share our position and show where the others are. */
    private tickRace(race: RaceState, s: GameSession, v: WorldView, dt: number): void {
        const me = this.family?.me;
        race.emoteWait = Math.max(0, race.emoteWait - dt);
        race.posTimer -= dt;
        if (race.posTimer <= 0 && !s.isOver) {
            race.posTimer = RACE_POS_INTERVAL;
            this.family?.sendPos(s.player.x, s.player.y);
        }
        const ghosts: Array<{ hero: typeof HEROES[number]; x: number; y: number }> = [];
        race.ghosts.forEach((p, id) => {
            const hero = HEROES.find((h) => h.id === id);
            if (hero && id !== me && !race.results[id]) ghosts.push({ hero, x: p.x, y: p.y });
        });
        v.setGhosts(ghosts);
        this.refreshRaceBoard(race, s);
        this.drawOpponentViews(race, s);
    }

    private finishRace(race: RaceState, s: GameSession): void {
        this.save.recordEndless(s.score, s.height);
        if (!race.reported) {
            race.reported = true;
            const result: RaceResult = { height: s.height, score: s.score, time: Math.round(s.time * 10) / 10, left: false };
            const me = this.family?.me;
            if (me && !race.results[me]) race.results[me] = result;
            this.family?.sendResult(race.info.id, result);
        }
        this.showRaceWait();
    }

    /** Waiting for the others, then the ranking. */
    private showRaceWait(): void {
        const race = this.race;
        if (!race) return;
        this.uiLayer.destroyAllChildren();
        this.familyScreen = 'race-wait';
        const root = this.resultPanel(race.over ? 'KẾT QUẢ ĐUA' : 'ĐANG CHỜ...', PALETTE.exit);
        const ranked = rankRace(race.results);
        const waiting = race.info.players.filter((id) => !race.results[id]);
        const name = (id: MemberId) => HEROES.find((h) => h.id === id)?.name ?? id;
        let y = 200;
        ranked.forEach((entry, i) => {
            const r = entry.result;
            const text = r.left ? `${name(entry.id)}   rời cuộc đua` : `${i + 1}. ${name(entry.id)}   ${r.height} m   ${r.score} điểm`;
            makeLabel(root, text, 0, y, { size: 34, bold: !r.left && i === 0, color: r.left ? PALETTE.textDim : PALETTE.text });
            y -= 70;
        });
        for (const id of waiting) {
            makeLabel(root, `${name(id)}   đang chạy...`, 0, y, { size: 30, color: PALETTE.textDim });
            y -= 70;
        }
        if (race.over && this.family?.loggedIn) {
            makeButton(root, 'ĐUA LẠI', 0, -170, 400, 100, () => { this.race = null; this.family?.setReady(true); this.showWaitingRoom(); },
                { color: PALETTE.buttonGood });
        }
        makeButton(root, 'VỀ PHÒNG', 0, -300, 400, 100, () => { this.race = null; this.showLobby(); });
    }

    /** Someone logged in with this member's PIN on another device: this one is logged out. */
    private onKicked(): void {
        const inRace = !!this.race;
        this.race = null;
        if (this.session && !inRace && this.familyScreen === null) {
            this.flashText('Đã thoát phòng gia đình', 'Mã của bạn vừa đăng nhập ở máy khác.');
            return;
        }
        this.endSession();
        const root = this.screen('FamilyKicked');
        makeLabel(root, 'ĐÃ ĐĂNG XUẤT', 0, 200, { size: 54, bold: true, color: PALETTE.spike });
        makeLabel(root, 'Mã của bạn vừa đăng nhập ở máy khác, nên máy này đã thoát khỏi phòng gia đình.', 0, 80,
            { size: 30, width: this.panelWidth - 120 });
        makeButton(root, 'ĐĂNG NHẬP LẠI', 0, -80, 400, 100, () => this.showPinPad(), { color: PALETTE.buttonGood });
        makeButton(root, 'MENU', 0, -210, 400, 100, () => this.showMenu());
    }
}

// Safety net: if the opened scene has no GameRoot (for example a fresh empty scene),
// attach one to its Canvas so the game still starts.
director.on(Director.EVENT_AFTER_SCENE_LAUNCH, () => {
    if (EDITOR) return;
    const scene = director.getScene();
    if (!scene || scene.getComponentInChildren(GameRoot)) return;
    const canvas = scene.getComponentInChildren(Canvas);
    if (canvas) makeNode('GameRoot', canvas.node).addComponent(GameRoot);
});
