import { Color, Graphics } from 'cc';
import { Grid } from '../logic/grid';
import { Hero } from '../logic/save-data';
import { Tile } from '../logic/types';
import { drawHero } from './hero-art';
import { PALETTE, withAlpha } from './palette';
import { TILE } from './world-view';

/** Cells shown across (and up) a race opponent's square view. */
export const OPPONENT_VIEW_CELLS = 9;

/**
 * A small square window on the cave around another racer. Everyone races the same cave
 * (same seed), so our own copy of the map shows where they are and what is around them.
 */
export function drawOpponentView(g: Graphics, grid: Grid, cx: number, cy: number, size: number,
    hero: Hero, pos: { x: number; y: number } | null, frame: Color, body: Color, glow: Color, out: boolean): void {
    const n = OPPONENT_VIEW_CELLS;
    const half = (n - 1) / 2;
    const cell = size / n;
    const left = cx - size / 2;
    const bottom = cy - size / 2;

    g.fillColor = withAlpha(PALETTE.backgroundDeep, 235);
    g.roundRect(left - 4, bottom - 4, size + 8, size + 8, 10);
    g.fill();

    if (pos) {
        // Keep the window inside the cave sideways; follow the racer up and down.
        const col = grid.width <= n ? Math.floor((grid.width - 1) / 2) : Math.max(half, Math.min(grid.width - 1 - half, Math.round(pos.x)));
        const row = Math.round(pos.y);
        for (let j = 0; j < n; j++) {
            const y = row - half + j;
            for (let i = 0; i < n; i++) {
                const x = col - half + i;
                const t = grid.get(x, y); // outside the cave reads as wall
                const color = grid.isSolid(x, y) ? PALETTE.wall : t === Tile.Spike ? PALETTE.spike : t === Tile.Exit ? PALETTE.exit : null;
                if (!color) continue;
                g.fillColor = color;
                g.rect(left + i * cell, bottom + j * cell, cell, cell);
                g.fill();
            }
        }
        const hx = left + (pos.x - (col - half) + 0.5) * cell;
        const hy = bottom + (pos.y - (row - half) + 0.5) * cell;
        drawHero(g, hero, hx, hy, (cell / TILE) * 1.4, body, glow, { glow: out ? 0 : 0.6 });
    }
    if (out) {
        g.fillColor = withAlpha(PALETTE.backgroundDeep, 160);
        g.rect(left, bottom, size, size);
        g.fill();
    }

    g.lineWidth = 4;
    g.strokeColor = frame;
    g.roundRect(left - 4, bottom - 4, size + 8, size + 8, 10);
    g.stroke();
}
