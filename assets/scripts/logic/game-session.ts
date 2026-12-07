import { EndlessGenerator } from './endless-generator';
import { computeSlide } from './grid';
import { Rng } from './rng';
import {
    CHASER_SPEED, CHASER_SPEED_MAX, CHASER_START_GAP, Chaser, SNAKE_SPEED, SNAKE_SPEED_MAX, Snake, SnakeAxis, TRAIL_STEP, Trail,
} from './snake';
import { DIR_VEC, Dir, Item, POWER_UP_DURATION, Point, Tile } from './types';
import { World } from './world';

export type GameMode = 'level' | 'endless';
export type GameState = 'ready' | 'playing' | 'won' | 'dead';
export type DeathCause = 'spike' | 'bat' | 'dart' | 'bomb' | 'darkness' | 'snake' | 'chaser';

export type SessionEvent =
    | { type: 'collect'; item: Item; x: number; y: number }
    | { type: 'slideStart'; dir: Dir }
    | { type: 'slideEnd'; dir: Dir; x: number; y: number }
    | { type: 'shieldBreak'; x: number; y: number }
    | { type: 'death'; cause: DeathCause; x: number; y: number }
    | { type: 'snakeWarn'; axis: SnakeAxis; line: number; dir: 1 | -1 }
    | { type: 'snakeRun'; axis: SnakeAxis; line: number; dir: 1 | -1 }
    | { type: 'chaserStart' }
    | { type: 'chaserEnd' }
    | { type: 'bombBlast'; x: number; y: number }
    | { type: 'win' };

/** Tiles per second while sliding. */
export const SLIDE_SPEED = 24;
const HIT_RADIUS = 0.62;
const MAGNET_RADIUS = 2.6;
const INVULN_TIME = 1.5;
/** Endless runs get snakes once the player has climbed this many rows. */
export const ENDLESS_SNAKE_HEIGHT = 12;
/** Endless runs get the black chaser once the player has climbed this many rows. */
export const ENDLESS_CHASER_HEIGHT = 20;
/** Endless: each snake reaches top speed after this many appearances of its kind. */
export const ENDLESS_SPEEDUP_APPEARANCES = 12;

export interface SessionOptions {
    mode: GameMode;
    /** Darkness rise speed in rows per second; 0 disables it. */
    darknessSpeed: number;
    generator?: EndlessGenerator;
    /** Levels: average seconds between snakes; 0 or missing = no snakes. Endless picks its own pace. */
    snakeEvery?: number;
    /** Seed for random snake timing and sides (tests pass a fixed one). */
    seed?: number;
    /** Turn the black chaser snake off (it is on by default, appearing at random). */
    noChaser?: boolean;
    /** Levels: 0 for the first level up to 1 for the last; both snakes get faster with it. */
    progress?: number;
}

export class Player {
    x: number;
    y: number;
    sliding = false;
    dir: Dir = Dir.Up;
    private fromX = 0;
    private fromY = 0;
    path: Point[] = [];
    /** Distance travelled along the current path in tiles. */
    progress = 0;
    /** Path cells already processed (items, spikes, exit). */
    entered = 0;

    constructor(p: Point) {
        this.x = p.x;
        this.y = p.y;
    }

    get cellX(): number { return Math.round(this.x); }
    get cellY(): number { return Math.round(this.y); }

    begin(dir: Dir, path: Point[]): void {
        this.dir = dir;
        this.fromX = this.cellX;
        this.fromY = this.cellY;
        this.path = path;
        this.progress = 0;
        this.entered = 0;
        this.sliding = true;
    }

    syncPosition(): void {
        const v = DIR_VEC[this.dir];
        this.x = this.fromX + v.x * this.progress;
        this.y = this.fromY + v.y * this.progress;
    }
}

/**
 * One run of the game (a level attempt or an endless run).
 * Pure simulation: the Cocos view reads its state each frame and drains `events`.
 */
export class GameSession {
    readonly world: World;
    readonly mode: GameMode;
    readonly player: Player;
    readonly generator: EndlessGenerator | null;
    state: GameState = 'ready';
    events: SessionEvent[] = [];

    fireflies = 0;
    coins = 0;
    stars = 0;
    readonly startY: number;
    maxY: number;
    time = 0;

    shield = false;
    invulnTime = 0;
    magnetTime = 0;
    freezeTime = 0;

    readonly darknessEnabled: boolean;
    private readonly baseDarknessSpeed: number;
    darknessY: number;

    /** The snake currently warning or running, if any. */
    snake: Snake | null = null;
    private readonly snakeEvery: number;
    private snakeTimer = 0;
    private readonly rng: Rng;
    /** Where the player has been; the black chaser follows it. */
    readonly trail: Trail;
    /** The black snake chasing the player, if any. */
    chaser: Chaser | null = null;
    private readonly chaserEnabled: boolean;
    private chaserTimer = 0;
    private readonly progress: number;
    /** How many crossing snakes / black chasers have appeared this run. */
    snakesSeen = 0;
    chasersSeen = 0;

    private pendingDir: Dir | null = null;

    constructor(world: World, opts: SessionOptions) {
        this.world = world;
        this.mode = opts.mode;
        this.generator = opts.generator ?? null;
        this.player = new Player(world.start);
        this.startY = world.start.y;
        this.maxY = world.start.y;
        this.darknessEnabled = opts.darknessSpeed > 0;
        this.baseDarknessSpeed = opts.darknessSpeed;
        this.darknessY = world.start.y - 5;
        this.snakeEvery = opts.snakeEvery ?? 0;
        this.rng = new Rng(opts.seed ?? Date.now());
        this.snakeTimer = this.nextSnakeDelay();
        this.progress = Math.max(0, Math.min(1, opts.progress ?? 0));
        this.trail = new Trail(world.start.x, world.start.y);
        this.chaserEnabled = !opts.noChaser;
        this.chaserTimer = this.nextChaserDelay();
        if (this.generator) this.generator.generateUntil(this.player.cellY + 40);
    }

    get score(): number {
        if (this.mode === 'endless') return this.fireflies + (this.maxY - this.startY) * 2;
        return this.fireflies + this.stars * 50;
    }

    get height(): number {
        return this.maxY - this.startY;
    }

    get isOver(): boolean {
        return this.state === 'won' || this.state === 'dead';
    }

    /** Queue a move. A swipe made while sliding is buffered and runs when the slide ends. */
    move(dir: Dir): void {
        if (this.isOver) return;
        if (this.player.sliding) {
            this.pendingDir = dir;
            return;
        }
        this.startSlide(dir);
    }

    update(dt: number): void {
        if (this.isOver) return;
        this.time += dt;
        this.invulnTime = Math.max(0, this.invulnTime - dt);
        this.magnetTime = Math.max(0, this.magnetTime - dt);
        this.freezeTime = Math.max(0, this.freezeTime - dt);

        if (this.generator) this.generator.generateUntil(this.player.cellY + 40);

        this.updatePlayer(dt);
        if (this.isOver) return;
        this.trail.follow(this.player.x, this.player.y);

        if (this.freezeTime <= 0) {
            this.updateHazards(dt);
            if (this.isOver) return;
            if (this.state === 'playing') this.updateDarkness(dt);
            if (this.isOver) return;
            if (this.state === 'playing') this.updateSnake(dt);
            if (this.isOver) return;
            if (this.state === 'playing') this.updateChaser(dt);
            if (this.isOver) return;
        }

        if (this.magnetTime > 0) this.pullItems();
        this.checkStandingOnSpike();
        this.maxY = Math.max(this.maxY, this.player.cellY);
    }

    /** Starts the run without waiting for the first slide (a race starts on the countdown). */
    start(): void {
        if (this.state === 'ready') this.state = 'playing';
    }

    private startSlide(dir: Dir): void {
        const p = this.player;
        const slide = computeSlide(this.world.grid, p.cellX, p.cellY, dir);
        if (slide.cells.length === 0) return;
        this.start();
        p.begin(dir, slide.cells);
        this.events.push({ type: 'slideStart', dir });
    }

    private updatePlayer(dt: number): void {
        const p = this.player;
        if (!p.sliding) return;
        p.progress = Math.min(p.path.length, p.progress + SLIDE_SPEED * dt);
        // A cell counts as entered once the player is more than halfway into it.
        while (p.entered < p.path.length && p.progress >= p.entered + 0.5) {
            const c = p.path[p.entered++];
            this.enterCell(c.x, c.y);
            if (this.isOver) {
                p.progress = p.entered;
                p.syncPosition();
                return;
            }
        }
        p.syncPosition();
        if (p.progress >= p.path.length) {
            p.sliding = false;
            this.events.push({ type: 'slideEnd', dir: p.dir, x: p.cellX, y: p.cellY });
            const next = this.pendingDir;
            this.pendingDir = null;
            if (next !== null) this.startSlide(next);
        }
    }

    private enterCell(x: number, y: number): void {
        this.collectAt(x, y);
        const t = this.world.grid.get(x, y);
        if (t === Tile.Spike) this.hit('spike');
        else if (t === Tile.Exit && this.mode === 'level') {
            this.state = 'won';
            this.events.push({ type: 'win' });
        }
    }

    private collectAt(x: number, y: number): void {
        const item = this.world.takeItem(x, y);
        if (item === undefined) return;
        switch (item) {
            case Item.Firefly: this.fireflies++; break;
            case Item.Coin: this.coins++; break;
            case Item.Star: this.stars++; break;
            case Item.Shield: this.shield = true; break;
            case Item.Magnet: this.magnetTime = POWER_UP_DURATION.magnet; break;
            case Item.Freeze: this.freezeTime = POWER_UP_DURATION.freeze; break;
        }
        this.events.push({ type: 'collect', item, x, y });
    }

    private pullItems(): void {
        const p = this.player;
        const r = Math.ceil(MAGNET_RADIUS);
        for (let y = p.cellY - r; y <= p.cellY + r; y++) {
            for (let x = p.cellX - r; x <= p.cellX + r; x++) {
                const item = this.world.itemAt(x, y);
                if (item !== Item.Firefly && item !== Item.Coin) continue;
                if (Math.hypot(x - p.x, y - p.y) <= MAGNET_RADIUS) this.collectAt(x, y);
            }
        }
    }

    private updateHazards(dt: number): void {
        const w = this.world;
        const p = this.player;
        // Only simulate hazards near the player; endless maps can be very tall.
        const near = (y: number) => Math.abs(y - p.y) < 30;
        for (const bat of w.bats) {
            if (!near(bat.y)) continue;
            bat.update(dt, w.grid);
            if (this.touches(bat.x, bat.y)) { this.hit('bat'); if (this.isOver) return; }
        }
        for (const trap of w.traps) {
            if (!near(trap.y)) continue;
            const dart = trap.update(dt, w.grid);
            if (dart) w.darts.push(dart);
        }
        for (const bomb of w.bombs) {
            if (!near(bomb.y)) continue;
            // Only bombs close to the player make noise and shake the screen.
            if (bomb.update(dt) && Math.abs(bomb.y - p.y) < 9) this.events.push({ type: 'bombBlast', x: bomb.x, y: bomb.y });
            if (bomb.covers(p.x, p.y)) { this.hit('bomb'); if (this.isOver) return; }
        }
        for (const dart of w.darts) {
            dart.update(dt, w.grid);
            if (dart.alive && this.touches(dart.x, dart.y)) {
                dart.alive = false;
                this.hit('dart');
                if (this.isOver) return;
            }
        }
        w.darts = w.darts.filter((d) => d.alive && near(d.y));
    }

    private updateDarkness(dt: number): void {
        if (!this.darknessEnabled) return;
        const p = this.player;
        let speed = this.baseDarknessSpeed;
        if (this.mode === 'endless') speed = Math.min(2.4, speed + this.height * 0.004);
        this.darknessY += speed * dt;
        // Never let the player escape too far: the darkness catches up.
        const maxGap = this.mode === 'endless' ? 13 : 16;
        if (p.y - this.darknessY > maxGap) this.darknessY = p.y - maxGap;
        if (this.darknessY >= p.y - 0.35) this.hit('darkness');
    }

    private get snakesActive(): boolean {
        if (this.mode === 'endless') return this.height >= ENDLESS_SNAKE_HEIGHT;
        return this.snakeEvery > 0;
    }

    /** Seconds until the next snake; endless snakes come more often the higher you climb. */
    private nextSnakeDelay(): number {
        const base = this.mode === 'endless' ? Math.max(5, 10 - this.height * 0.02) : this.snakeEvery;
        return base + this.rng.next() * 3;
    }

    private updateSnake(dt: number): void {
        const p = this.player;
        if (!this.snake) {
            if (!this.snakesActive) return;
            this.snakeTimer -= dt;
            if (this.snakeTimer > 0) return;
            // Aim at the player's current row or column, from one of the four sides.
            // They have the warning time to leave that lane.
            const axis: SnakeAxis = this.rng.next() < 0.5 ? 'row' : 'column';
            const dir = this.rng.next() < 0.5 ? 1 : -1;
            const line = axis === 'row' ? p.cellY : p.cellX;
            const speed = SNAKE_SPEED + (SNAKE_SPEED_MAX - SNAKE_SPEED) * this.speedProgress(this.snakesSeen);
            this.snakesSeen++;
            this.snake = new Snake(axis, line, dir, this.world.grid.width, p.cellY, speed);
            this.events.push({ type: 'snakeWarn', axis, line, dir });
            return;
        }
        const snake = this.snake;
        if (snake.update(dt)) this.events.push({ type: 'snakeRun', axis: snake.axis, line: snake.line, dir: snake.dir });
        if (snake.touches(p.x, p.y, HIT_RADIUS)) {
            this.hit('snake');
            if (this.isOver) return;
        }
        if (snake.phase === 'gone') {
            this.snake = null;
            this.snakeTimer = this.nextSnakeDelay();
        }
    }

    /**
     * 0..1 how fast the next snake is: the level's place in the list, or in endless
     * how many of that kind have already appeared (`seen`).
     */
    speedProgress(seen: number): number {
        return this.mode === 'endless' ? Math.min(1, seen / ENDLESS_SPEEDUP_APPEARANCES) : this.progress;
    }

    /** Random wait before the next black chaser. */
    private nextChaserDelay(): number {
        return 10 + this.rng.next() * 25;
    }

    private updateChaser(dt: number): void {
        const p = this.player;
        if (!this.chaser) {
            if (!this.chaserEnabled) return;
            if (this.mode === 'endless' && this.height < ENDLESS_CHASER_HEIGHT) return;
            this.chaserTimer -= dt;
            // Wait until the trail is long enough for the snake to start well behind the player.
            if (this.chaserTimer > 0 || this.trail.last - this.trail.first < CHASER_START_GAP / TRAIL_STEP) return;
            this.chaser = new Chaser(this.trail, CHASER_SPEED + (CHASER_SPEED_MAX - CHASER_SPEED) * this.speedProgress(this.chasersSeen));
            this.chasersSeen++;
            this.events.push({ type: 'chaserStart' });
            return;
        }
        const chaser = this.chaser;
        chaser.update(dt, this.trail);
        if (this.invulnTime <= 0 && chaser.touches(this.trail, p.x, p.y, HIT_RADIUS)) {
            this.hit('chaser');
            if (this.isOver) return;
            chaser.knockBack(this.trail); // the shield shoved it back
        }
        if (chaser.done) {
            this.chaser = null;
            this.chaserTimer = this.nextChaserDelay();
            this.events.push({ type: 'chaserEnd' });
        }
    }

    private checkStandingOnSpike(): void {
        const p = this.player;
        if (p.sliding || this.invulnTime > 0) return;
        if (this.world.grid.get(p.cellX, p.cellY) === Tile.Spike) this.hit('spike');
    }

    private touches(x: number, y: number): boolean {
        const p = this.player;
        return Math.abs(x - p.x) < HIT_RADIUS && Math.abs(y - p.y) < HIT_RADIUS;
    }

    private hit(cause: DeathCause): void {
        if (this.invulnTime > 0 && cause !== 'darkness') return;
        const p = this.player;
        if (this.shield) {
            this.shield = false;
            this.invulnTime = INVULN_TIME;
            if (cause === 'darkness') this.darknessY = p.y - 5;
            this.events.push({ type: 'shieldBreak', x: p.x, y: p.y });
            return;
        }
        if (cause === 'darkness' && this.invulnTime > 0) return;
        this.state = 'dead';
        this.events.push({ type: 'death', cause, x: p.x, y: p.y });
    }
}
