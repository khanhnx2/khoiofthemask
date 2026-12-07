/** Seconds of warning (screen flash + alarm) before the snake bursts across its lane. */
export const SNAKE_WARN_TIME = 1.6;
/** Tiles per second while the snake runs: from the first level to the hardest. */
export const SNAKE_SPEED = 15;
export const SNAKE_SPEED_MAX = 24;
/** Body length in tiles, head included. */
export const SNAKE_LENGTH = 5;
/** A vertical snake starts and ends this many rows away from the target row (off screen). */
export const SNAKE_VERTICAL_REACH = 16;

export type SnakePhase = 'warn' | 'run' | 'gone';
/** 'row' runs left/right along a row, 'column' runs up/down along a column. */
export type SnakeAxis = 'row' | 'column';

/**
 * A giant snake that crosses a whole lane (a row or a column), straight through the walls.
 * It first warns for SNAKE_WARN_TIME seconds so the player can leave that lane.
 */
export class Snake {
    readonly axis: SnakeAxis;
    /** The lane: y of the row, or x of the column. */
    readonly line: number;
    /** Travel direction along the lane: +1 = right / up, -1 = left / down. */
    readonly dir: 1 | -1;
    phase: SnakePhase = 'warn';
    /** Seconds spent in the warning phase. */
    warnTime = 0;
    /** Head position along the lane, in tiles (x for a row, y for a column). */
    head: number;
    private readonly end: number;
    /** Tiles per second while running. */
    readonly speed: number;

    /**
     * `width` is the map width (rows start and end fully off the board);
     * `aroundY` is the row a column snake is aimed at (it starts and ends off screen).
     */
    constructor(axis: SnakeAxis, line: number, dir: 1 | -1, width: number, aroundY = 0, speed = SNAKE_SPEED) {
        this.speed = speed;
        this.axis = axis;
        this.line = line;
        this.dir = dir;
        if (axis === 'row') {
            this.head = dir === 1 ? -2 : width + 1;
            this.end = dir === 1 ? width + SNAKE_LENGTH : -1 - SNAKE_LENGTH;
        } else {
            this.head = aroundY - dir * SNAKE_VERTICAL_REACH;
            this.end = aroundY + dir * (SNAKE_VERTICAL_REACH + SNAKE_LENGTH);
        }
    }

    /** 0..1 progress of the warning. */
    get warnProgress(): number {
        return Math.min(1, this.warnTime / SNAKE_WARN_TIME);
    }

    /** Position of the tail end along the lane (the body spans tail..head). */
    get tail(): number {
        return this.head - this.dir * (SNAKE_LENGTH - 1);
    }

    /** Map position of a point `back` tiles behind the head (0 = head). */
    pointAt(back: number): { x: number; y: number } {
        const along = this.head - this.dir * back;
        return this.axis === 'row' ? { x: along, y: this.line } : { x: this.line, y: along };
    }

    /** Advance; returns true on the frame the run starts. */
    update(dt: number): boolean {
        if (this.phase === 'warn') {
            this.warnTime += dt;
            if (this.warnTime < SNAKE_WARN_TIME) return false;
            this.phase = 'run';
            return true;
        }
        if (this.phase === 'run') {
            this.head += this.dir * this.speed * dt;
            if ((this.head - this.end) * this.dir >= 0) this.phase = 'gone';
        }
        return false;
    }

    /** Does the running body overlap a point (in tiles) within `radius`? */
    touches(x: number, y: number, radius: number): boolean {
        if (this.phase !== 'run') return false;
        const across = this.axis === 'row' ? y : x;
        const along = this.axis === 'row' ? x : y;
        if (Math.abs(across - this.line) >= radius) return false;
        const lo = Math.min(this.head, this.tail) - radius;
        const hi = Math.max(this.head, this.tail) + radius;
        return along > lo && along < hi;
    }
}

// ---------------------------------------------------------------- black chaser snake

/** Spacing in tiles between the recorded points of the player's trail. */
export const TRAIL_STEP = 0.25;
/** Seconds the black snake chases before it vanishes. */
export const CHASER_TIME = 20;
/**
 * Tiles per second along the trail, from level 1 up to level 1000 (or the 13th in endless):
 * always a bit slower than a sliding player (24), much faster than one who waits.
 */
export const CHASER_SPEED = 3.5;
export const CHASER_SPEED_MAX = 22;
/** How far back along the trail (in tiles) the black snake appears. */
export const CHASER_START_GAP = 10;
/** Body length in tiles. */
export const CHASER_LENGTH = 4;
/** Tiles the snake is pushed back when a shield blocks it. */
export const CHASER_KNOCKBACK = 6;

const MAX_TRAIL_POINTS = 800;

/**
 * The path the player has travelled, as points TRAIL_STEP tiles apart.
 * Indices are absolute (they keep counting after old points are dropped).
 */
export class Trail {
    private points: Array<{ x: number; y: number }> = [];
    private base = 0;

    constructor(x: number, y: number) {
        this.points.push({ x, y });
    }

    get first(): number { return this.base; }
    get last(): number { return this.base + this.points.length - 1; }

    /** Extend the trail to the player's current position. */
    follow(x: number, y: number): void {
        let tip = this.points[this.points.length - 1];
        let dist = Math.hypot(x - tip.x, y - tip.y);
        while (dist >= TRAIL_STEP) {
            const k = TRAIL_STEP / dist;
            tip = { x: tip.x + (x - tip.x) * k, y: tip.y + (y - tip.y) * k };
            this.points.push(tip);
            dist = Math.hypot(x - tip.x, y - tip.y);
        }
        if (this.points.length > MAX_TRAIL_POINTS) {
            const drop = this.points.length - MAX_TRAIL_POINTS;
            this.points.splice(0, drop);
            this.base += drop;
        }
    }

    /** Point at a (fractional) absolute index, clamped to the stored range. */
    at(index: number): { x: number; y: number } {
        const i = Math.max(0, Math.min(this.points.length - 1, index - this.base));
        const lo = Math.floor(i);
        const hi = Math.min(this.points.length - 1, lo + 1);
        const f = i - lo;
        const a = this.points[lo];
        const b = this.points[hi];
        return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
    }
}

/** A black snake that slithers along the player's trail for CHASER_TIME seconds. */
export class Chaser {
    /** Absolute trail index of the head. */
    head: number;
    time = 0;
    readonly speed: number;

    constructor(trail: Trail, speed = CHASER_SPEED) {
        this.speed = speed;
        this.head = Math.max(trail.first, trail.last - CHASER_START_GAP / TRAIL_STEP);
    }

    get timeLeft(): number {
        return Math.max(0, CHASER_TIME - this.time);
    }

    get done(): boolean {
        return this.time >= CHASER_TIME;
    }

    update(dt: number, trail: Trail): void {
        this.time += dt;
        this.head = Math.min(trail.last, this.head + (this.speed / TRAIL_STEP) * dt);
    }

    /** Map position `back` tiles behind the head (0 = head). */
    pointAt(trail: Trail, back: number): { x: number; y: number } {
        return trail.at(this.head - back / TRAIL_STEP);
    }

    knockBack(trail: Trail): void {
        this.head = Math.max(trail.first, this.head - CHASER_KNOCKBACK / TRAIL_STEP);
    }

    /** Does the head or body touch a point within `radius` tiles? */
    touches(trail: Trail, x: number, y: number, radius: number): boolean {
        for (let back = 0; back <= CHASER_LENGTH; back += 0.5) {
            const p = this.pointAt(trail, back);
            if (Math.abs(p.x - x) < radius && Math.abs(p.y - y) < radius) return true;
        }
        return false;
    }
}
