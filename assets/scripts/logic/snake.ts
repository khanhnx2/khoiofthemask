/** Seconds of warning (screen flash + alarm) before the snake bursts across its lane. */
export const SNAKE_WARN_TIME = 1.6;
/** Tiles per second while the snake runs. */
export const SNAKE_SPEED = 15;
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

    /**
     * `width` is the map width (rows start and end fully off the board);
     * `aroundY` is the row a column snake is aimed at (it starts and ends off screen).
     */
    constructor(axis: SnakeAxis, line: number, dir: 1 | -1, width: number, aroundY = 0) {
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
            this.head += this.dir * SNAKE_SPEED * dt;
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
