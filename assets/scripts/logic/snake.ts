/** Seconds of warning (screen flash + alarm) before the snake bursts across its row. */
export const SNAKE_WARN_TIME = 1.6;
/** Tiles per second while the snake runs. */
export const SNAKE_SPEED = 15;
/** Body length in tiles, head included. */
export const SNAKE_LENGTH = 5;

export type SnakePhase = 'warn' | 'run' | 'gone';

/**
 * A giant snake that crosses one whole row from one side to the other, straight through
 * the walls. It first warns for SNAKE_WARN_TIME seconds so the player can leave that row.
 */
export class Snake {
    readonly y: number;
    /** +1 runs left → right, -1 runs right → left. */
    readonly dir: 1 | -1;
    phase: SnakePhase = 'warn';
    /** Seconds spent in the warning phase. */
    warnTime = 0;
    /** Head position in tiles (only meaningful while running). */
    headX: number;
    private readonly endX: number;

    /** `width` is the map width; the snake starts and ends fully off the board. */
    constructor(y: number, dir: 1 | -1, width: number) {
        this.y = y;
        this.dir = dir;
        this.headX = dir === 1 ? -2 : width + 1;
        this.endX = dir === 1 ? width + SNAKE_LENGTH : -1 - SNAKE_LENGTH;
    }

    /** 0..1 progress of the warning. */
    get warnProgress(): number {
        return Math.min(1, this.warnTime / SNAKE_WARN_TIME);
    }

    /** X of the tail end (the body spans tailX..headX). */
    get tailX(): number {
        return this.headX - this.dir * (SNAKE_LENGTH - 1);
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
            this.headX += this.dir * SNAKE_SPEED * dt;
            if ((this.headX - this.endX) * this.dir >= 0) this.phase = 'gone';
        }
        return false;
    }

    /** Does the running body overlap a point (in tiles) within `radius`? */
    touches(x: number, y: number, radius: number): boolean {
        if (this.phase !== 'run' || Math.abs(y - this.y) >= radius) return false;
        const lo = Math.min(this.headX, this.tailX) - radius;
        const hi = Math.max(this.headX, this.tailX) + radius;
        return x > lo && x < hi;
    }
}
