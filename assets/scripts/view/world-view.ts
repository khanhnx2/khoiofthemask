import { Color, Graphics, Node } from 'cc';
import { GameSession, SessionEvent } from '../logic/game-session';
import { DIR_VEC, Dir, Item, Tile, dartTileDir } from '../logic/types';
import { Bomb } from '../logic/world';
import { Hero, LanternSkin } from '../logic/save-data';
import { drawHero } from './hero-art';
import { CHASER_LENGTH, SNAKE_LENGTH } from '../logic/snake';
import { PALETTE, hex, withAlpha } from './palette';
import { makeNode } from './ui-kit';

export const TILE = 64;
const CHUNK_ROWS = 16;
/** Where the player sits on screen in endless mode (0 = bottom, 1 = top). */
const PLAYER_SCREEN_RATIO = 0.38;
/** Screen height kept free at the top for the HUD bar. */
const HUD_RESERVE = 120;

interface Particle {
    x: number; y: number; vx: number; vy: number;
    life: number; max: number; size: number; color: Color;
}

/**
 * Draws a GameSession with Graphics only: cached static chunks for the cave,
 * and per-frame layers for items, creatures, the player, darkness and effects.
 */
export class WorldView {
    readonly root: Node;
    private readonly session: GameSession;
    private readonly screenW: number;
    private readonly screenH: number;
    private readonly originX: number;
    private readonly chunkLayer: Node;
    private readonly chunks = new Map<number, Node>();
    private readonly items: Graphics;
    private readonly actors: Graphics;
    private readonly fx: Graphics;
    private readonly dark: Graphics;
    private readonly alert: Graphics;
    private readonly bodyColor: Color;
    private readonly glowColor: Color;
    private readonly hero: Hero;
    private particles: Particle[] = [];
    /** Other players in a race, drawn as ghosts. */
    private ghosts: Array<{ hero: Hero; x: number; y: number }> = [];
    private camY: number;
    private time = 0;
    private squash = 0;
    private shake = 0;

    constructor(parent: Node, session: GameSession, hero: Hero, skin: LanternSkin, screenW: number, screenH: number) {
        this.session = session;
        this.hero = hero;
        this.screenW = screenW;
        this.screenH = screenH;
        this.bodyColor = hex(skin.body);
        this.glowColor = hex(skin.glow);
        this.originX = -(session.world.grid.width * TILE) / 2;
        this.root = makeNode('World', parent);
        this.chunkLayer = makeNode('Chunks', this.root);
        this.items = makeNode('Items', this.root).addComponent(Graphics);
        this.actors = makeNode('Actors', this.root).addComponent(Graphics);
        this.fx = makeNode('Fx', this.root).addComponent(Graphics);
        this.dark = makeNode('Darkness', this.root).addComponent(Graphics);
        this.alert = makeNode('SnakeAlert', this.root).addComponent(Graphics);
        this.camY = session.player.y;
        this.placeCamera(1);
    }

    destroy(): void {
        this.root.destroy();
    }

    setGhosts(ghosts: Array<{ hero: Hero; x: number; y: number }>): void {
        this.ghosts = ghosts;
    }

    /** React to simulation events with effects. */
    handle(e: SessionEvent): void {
        switch (e.type) {
            case 'collect': this.burst(e.x, e.y, itemColor(e.item), e.item === Item.Firefly ? 5 : 12, 1); break;
            case 'slideEnd': this.squash = 0.14; break;
            case 'shieldBreak': this.burst(e.x, e.y, PALETTE.shield, 18, 1.4); this.shake = 0.2; break;
            case 'death': this.burst(e.x, e.y, this.bodyColor, 30, 2); this.shake = 0.35; break;
            case 'snakeRun': this.shake = Math.max(this.shake, 0.25); break;
            case 'bombBlast':
                this.shake = Math.max(this.shake, 0.18);
                this.burst(e.x, e.y, PALETTE.blast, 16, 1.6);
                break;
            default: break;
        }
    }

    update(dt: number): void {
        this.time += dt;
        this.squash = Math.max(0, this.squash - dt);
        this.shake = Math.max(0, this.shake - dt);
        this.placeCamera(dt);
        const [y0, y1] = this.visibleRows();
        this.syncChunks(y0, y1);
        this.drawItems(y0, y1);
        this.drawActors(y0, y1);
        this.drawParticles(dt);
        this.drawDarkness(y0);
        this.drawSnake();
    }

    // ---------------------------------------------------------------- camera

    private placeCamera(dt: number): void {
        const s = this.session;
        const mapH = s.world.grid.height * TILE;
        let rootY: number;
        const available = this.screenH - HUD_RESERVE;
        if (s.mode === 'level' && mapH <= available) {
            rootY = -this.screenH / 2 + (available - mapH) / 2;
        } else {
            // Ease toward the player; snap quickly so fast slides stay on screen.
            this.camY += (s.player.y - this.camY) * Math.min(1, dt * 8);
            const anchor = -this.screenH / 2 + this.screenH * PLAYER_SCREEN_RATIO;
            rootY = anchor - (this.camY * TILE + TILE / 2);
            if (s.mode === 'level') {
                rootY = Math.min(-this.screenH / 2, Math.max(this.screenH / 2 - HUD_RESERVE - mapH, rootY));
            } else {
                rootY = Math.min(-this.screenH / 2 + TILE, rootY);
            }
        }
        const k = this.shake > 0 ? this.shake * 40 : 0;
        this.root.setPosition((Math.random() - 0.5) * k, rootY + (Math.random() - 0.5) * k);
    }

    private visibleRows(): [number, number] {
        const bottom = -this.screenH / 2 - this.root.position.y;
        const y0 = Math.floor(bottom / TILE) - 1;
        return [y0, y0 + Math.ceil(this.screenH / TILE) + 2];
    }

    private cx(x: number): number { return this.originX + x * TILE + TILE / 2; }
    private cy(y: number): number { return y * TILE + TILE / 2; }

    // ---------------------------------------------------------------- static cave

    private syncChunks(y0: number, y1: number): void {
        const c0 = Math.max(0, Math.floor(y0 / CHUNK_ROWS) - 1);
        const c1 = Math.floor(y1 / CHUNK_ROWS) + 1;
        const maxChunk = Math.floor((this.session.world.grid.height - 1) / CHUNK_ROWS);
        for (let c = c0; c <= Math.min(c1, maxChunk); c++) {
            if (!this.chunks.has(c)) this.chunks.set(c, this.buildChunk(c));
        }
        this.chunks.forEach((node, c) => {
            if (c < c0 - 2 || c > c1 + 2) {
                node.destroy();
                this.chunks.delete(c);
            }
        });
    }

    private buildChunk(c: number): Node {
        const node = makeNode(`Chunk${c}`, this.chunkLayer);
        const g = node.addComponent(Graphics);
        const grid = this.session.world.grid;
        const yStart = c * CHUNK_ROWS;
        const yEnd = Math.min(grid.height, yStart + CHUNK_ROWS);
        for (let y = yStart; y < yEnd; y++) {
            for (let x = 0; x < grid.width; x++) this.drawTile(g, x, y, grid.get(x, y));
        }
        return node;
    }

    private drawTile(g: Graphics, x: number, y: number, t: Tile): void {
        const grid = this.session.world.grid;
        const left = this.originX + x * TILE;
        const bottom = y * TILE;
        if (t === Tile.Wall || dartTileDir(t) !== null) {
            g.fillColor = PALETTE.wall;
            g.rect(left, bottom, TILE, TILE);
            g.fill();
            g.fillColor = PALETTE.wallInner;
            g.rect(left + 10, bottom + 10, TILE - 20, TILE - 20);
            g.fill();
            // Glowing rim on every side that faces open space.
            g.lineWidth = 5;
            g.strokeColor = PALETTE.wallEdge;
            const open = (dx: number, dy: number) => grid.inBounds(x + dx, y + dy) && !grid.isSolid(x + dx, y + dy);
            if (open(0, 1)) this.line(g, left, bottom + TILE - 2.5, left + TILE, bottom + TILE - 2.5);
            if (open(0, -1)) this.line(g, left, bottom + 2.5, left + TILE, bottom + 2.5);
            if (open(-1, 0)) this.line(g, left + 2.5, bottom, left + 2.5, bottom + TILE);
            if (open(1, 0)) this.line(g, left + TILE - 2.5, bottom, left + TILE - 2.5, bottom + TILE);
            const dir = dartTileDir(t);
            if (dir !== null) this.drawTrapFace(g, x, y, dir);
            return;
        }
        if (t === Tile.Spike) this.drawSpike(g, x, y);
        if (t === Tile.Exit) this.drawExit(g, x, y);
    }

    private line(g: Graphics, x0: number, y0: number, x1: number, y1: number): void {
        g.moveTo(x0, y0);
        g.lineTo(x1, y1);
        g.stroke();
    }

    private drawTrapFace(g: Graphics, x: number, y: number, dir: Dir): void {
        const v = DIR_VEC[dir];
        const px = this.cx(x) + v.x * TILE * 0.3;
        const py = this.cy(y) + v.y * TILE * 0.3;
        g.fillColor = PALETTE.trap;
        g.circle(this.cx(x), this.cy(y), TILE * 0.3);
        g.fill();
        g.fillColor = PALETTE.dart;
        g.circle(px, py, 11);
        g.fill();
        g.fillColor = PALETTE.eye;
        g.circle(px, py, 6);
        g.fill();
    }

    private drawSpike(g: Graphics, x: number, y: number): void {
        const grid = this.session.world.grid;
        // Spikes grow out of the nearest wall: below first, then sides, then above.
        const bases: Dir[] = [Dir.Down, Dir.Left, Dir.Right, Dir.Up];
        const base = bases.find((d) => grid.isSolid(x + DIR_VEC[d].x, y + DIR_VEC[d].y)) ?? Dir.Down;
        const v = DIR_VEC[base];
        const cx = this.cx(x);
        const cy = this.cy(y);
        const half = TILE / 2;
        g.fillColor = PALETTE.spike;
        for (let i = 0; i < 3; i++) {
            const off = -half + (i + 0.5) * (TILE / 3);
            // Base edge sits on the wall side, tip points into the open cell.
            const bx = cx + v.x * half;
            const by = cy + v.y * half;
            const px = v.y !== 0 ? 1 : 0;
            const py = v.x !== 0 ? 1 : 0;
            const w = TILE / 6;
            g.moveTo(bx + px * (off - w), by + py * (off - w));
            g.lineTo(bx + px * (off + w), by + py * (off + w));
            g.lineTo(bx + px * off - v.x * TILE * 0.62, by + py * off - v.y * TILE * 0.62);
            g.close();
            g.fill();
        }
    }

    private drawExit(g: Graphics, x: number, y: number): void {
        const cx = this.cx(x);
        const cy = this.cy(y);
        g.fillColor = withAlpha(PALETTE.exit, 60);
        g.circle(cx, cy, TILE * 0.48);
        g.fill();
        g.lineWidth = 5;
        g.strokeColor = PALETTE.exit;
        g.circle(cx, cy, TILE * 0.36);
        g.stroke();
        g.fillColor = PALETTE.exit;
        g.circle(cx, cy, TILE * 0.14);
        g.fill();
    }

    // ---------------------------------------------------------------- per-frame layers

    private drawItems(y0: number, y1: number): void {
        const g = this.items;
        g.clear();
        const world = this.session.world;
        for (let y = Math.max(0, y0); y <= y1; y++) {
            for (let x = 0; x < world.grid.width; x++) {
                const item = world.itemAt(x, y);
                if (item !== undefined) this.drawItem(g, item, this.cx(x), this.cy(y), x + y);
            }
        }
    }

    private drawItem(g: Graphics, item: Item, x: number, y: number, seed: number): void {
        const pulse = 0.5 + 0.5 * Math.sin(this.time * 4 + seed);
        switch (item) {
            case Item.Firefly:
                g.fillColor = withAlpha(PALETTE.firefly, 40 + 50 * pulse);
                g.circle(x, y, 11);
                g.fill();
                g.fillColor = PALETTE.firefly;
                g.circle(x, y, 5);
                g.fill();
                break;
            case Item.Coin: {
                const squeeze = 0.35 + 0.65 * Math.abs(Math.cos(this.time * 3 + seed));
                g.fillColor = PALETTE.coinDark;
                g.ellipse(x, y - 2, 15 * squeeze, 15);
                g.fill();
                g.fillColor = PALETTE.coin;
                g.ellipse(x, y, 14 * squeeze, 14);
                g.fill();
                break;
            }
            case Item.Star:
                g.fillColor = withAlpha(PALETTE.star, 50 + 60 * pulse);
                g.circle(x, y, 26);
                g.fill();
                this.starShape(g, x, y, 22, 9, this.time);
                g.fillColor = PALETTE.star;
                g.fill();
                break;
            case Item.Shield:
                this.powerBadge(g, x, y, PALETTE.shield, pulse);
                g.lineWidth = 4;
                g.strokeColor = PALETTE.text;
                g.moveTo(x - 9, y + 8);
                g.lineTo(x + 9, y + 8);
                g.lineTo(x + 9, y - 1);
                g.lineTo(x, y - 11);
                g.lineTo(x - 9, y - 1);
                g.close();
                g.stroke();
                break;
            case Item.Magnet:
                this.powerBadge(g, x, y, PALETTE.magnet, pulse);
                g.lineWidth = 6;
                g.strokeColor = PALETTE.text;
                g.arc(x, y + 1, 9, Math.PI, Math.PI * 2, true); // U shape opening upward
                g.stroke();
                this.line(g, x - 9, y + 1, x - 9, y + 10);
                this.line(g, x + 9, y + 1, x + 9, y + 10);
                break;
            case Item.Freeze:
                this.powerBadge(g, x, y, PALETTE.freeze, pulse);
                g.lineWidth = 3;
                g.strokeColor = PALETTE.background;
                for (let i = 0; i < 3; i++) {
                    const a = (i * Math.PI) / 3;
                    this.line(g, x - Math.cos(a) * 11, y - Math.sin(a) * 11, x + Math.cos(a) * 11, y + Math.sin(a) * 11);
                }
                break;
        }
    }

    private powerBadge(g: Graphics, x: number, y: number, color: Color, pulse: number): void {
        g.fillColor = withAlpha(color, 50 + 60 * pulse);
        g.circle(x, y, 27);
        g.fill();
        g.fillColor = color;
        g.roundRect(x - 19, y - 19, 38, 38, 10);
        g.fill();
    }

    private starShape(g: Graphics, x: number, y: number, outer: number, inner: number, spin: number): void {
        for (let i = 0; i < 10; i++) {
            const r = i % 2 === 0 ? outer : inner;
            const a = Math.PI / 2 + (i * Math.PI) / 5 + Math.sin(spin * 2) * 0.15;
            const px = x + Math.cos(a) * r;
            const py = y + Math.sin(a) * r;
            if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
        }
        g.close();
    }

    private drawActors(y0: number, y1: number): void {
        const g = this.actors;
        g.clear();
        const s = this.session;
        const w = s.world;
        const frozen = s.freezeTime > 0;

        if (w.exit) {
            const pulse = 0.5 + 0.5 * Math.sin(this.time * 3);
            g.fillColor = withAlpha(PALETTE.exit, 30 + 50 * pulse);
            g.circle(this.cx(w.exit.x), this.cy(w.exit.y), TILE * (0.55 + 0.1 * pulse));
            g.fill();
        }

        for (const trap of w.traps) {
            if (trap.y < y0 || trap.y > y1 || trap.charge < 0.7) continue;
            const v = DIR_VEC[trap.dir];
            const k = (trap.charge - 0.7) / 0.3;
            g.fillColor = withAlpha(PALETTE.dart, 80 + 150 * k);
            g.circle(this.cx(trap.x) + v.x * TILE * 0.3, this.cy(trap.y) + v.y * TILE * 0.3, 8 + 10 * k);
            g.fill();
        }

        for (const dart of w.darts) {
            const v = DIR_VEC[dart.dir];
            const x = this.cx(dart.x);
            const y = this.cy(dart.y);
            g.lineWidth = 7;
            g.strokeColor = PALETTE.dart;
            this.line(g, x - v.x * 18, y - v.y * 18, x + v.x * 18, y + v.y * 18);
            g.fillColor = PALETTE.text;
            g.circle(x + v.x * 18, y + v.y * 18, 4);
            g.fill();
        }

        for (const bomb of w.bombs) {
            if (bomb.y < y0 - 1 || bomb.y > y1 + 1) continue;
            this.drawBomb(g, bomb, frozen);
        }

        for (const bat of w.bats) {
            if (bat.y < y0 || bat.y > y1) continue;
            this.drawBat(g, this.cx(bat.x), this.cy(bat.y), frozen);
        }

        this.drawChaser(g, frozen);
        // Other racers: see-through, a little smaller, drawn under the player.
        for (const ghost of this.ghosts) {
            if (ghost.y < y0 - 1 || ghost.y > y1 + 1) continue;
            drawHero(g, ghost.hero, this.cx(ghost.x), this.cy(ghost.y), 0.85,
                withAlpha(this.bodyColor, 110), withAlpha(this.glowColor, 70), { glow: 0.4 });
        }
        if (s.state !== 'dead') this.drawPlayer(g);

        if (frozen) {
            g.lineWidth = 10;
            g.strokeColor = withAlpha(PALETTE.freeze, 120);
            const bottom = -this.screenH / 2 - this.root.position.y;
            g.rect(-this.screenW / 2 + 5, bottom + 5, this.screenW - 10, this.screenH - 10);
            g.stroke();
        }
    }

    /** The black snake slithering along the player's trail, blinking out in its last seconds. */
    private drawChaser(g: Graphics, frozen: boolean): void {
        const s = this.session;
        const c = s.chaser;
        if (!c) return;
        if (c.timeLeft < 3 && Math.floor(this.time * 10) % 2 === 0) return;
        const steps = CHASER_LENGTH * 3;
        for (let i = steps; i >= 0; i--) {
            const p = c.pointAt(s.trail, i / 3);
            const x = this.cx(p.x);
            const y = this.cy(p.y);
            const r = 23 - i * 0.7;
            g.fillColor = withAlpha(PALETTE.chaserEdge, 120);
            g.circle(x, y, r + 3);
            g.fill();
            g.fillColor = frozen ? PALETTE.freeze : (i % 2 === 0 ? PALETTE.chaser : PALETTE.chaserScale);
            g.circle(x, y, r);
            g.fill();
        }
        // Head with glowing red eyes, facing along the trail.
        const h = c.pointAt(s.trail, 0);
        const b = c.pointAt(s.trail, 0.5);
        let ax = h.x - b.x;
        let ay = h.y - b.y;
        const len = Math.hypot(ax, ay) || 1;
        ax /= len;
        ay /= len;
        const hx = this.cx(h.x) + ax * 8;
        const hy = this.cy(h.y) + ay * 8;
        g.fillColor = frozen ? PALETTE.freeze : PALETTE.chaser;
        g.circle(hx, hy, 26);
        g.fill();
        for (const side of [1, -1]) {
            const ex = hx + ax * 10 - ay * 10 * side;
            const ey = hy + ay * 10 + ax * 10 * side;
            g.fillColor = withAlpha(PALETTE.chaserEye, 90);
            g.circle(ex, ey, 9);
            g.fill();
            g.fillColor = PALETTE.chaserEye;
            g.circle(ex, ey, 5);
            g.fill();
        }
    }

    /**
     * A round bomb with a red band and a fuse. While it waits, a tiny spark flickers on the fuse;
     * in the warning the spark flares, the bomb swells and turns red, and its 3x3 area is outlined;
     * then a fiery burst fills the 3x3 area and fades as the bomb shrinks back.
     */
    private drawBomb(g: Graphics, b: Bomb, frozen: boolean): void {
        const x = this.cx(b.x);
        const y = this.cy(b.y);
        const half = TILE * 1.5;
        const phase = b.phase;

        if (phase === 'warn') {
            const k = b.warnProgress;
            const blink = Math.sin(this.time * (14 + 20 * k)) > 0 ? 1 : 0.45;
            g.fillColor = withAlpha(PALETTE.snakeAlert, (25 + 55 * k) * blink);
            g.roundRect(x - half + 3, y - half + 3, half * 2 - 6, half * 2 - 6, 14);
            g.fill();
            g.lineWidth = 4;
            g.strokeColor = withAlpha(PALETTE.snakeAlert, (110 + 120 * k) * blink);
            g.roundRect(x - half + 3, y - half + 3, half * 2 - 6, half * 2 - 6, 14);
            g.stroke();
        }

        if (phase === 'blast') {
            const k = b.blastProgress;
            const fade = 1 - k * k;
            // Jagged fire flower that fills the 3x3 area.
            const points = 16;
            const spin = this.time * 2;
            g.fillColor = withAlpha(PALETTE.blast, 235 * fade);
            for (let i = 0; i <= points * 2; i++) {
                const a = spin + (i / (points * 2)) * Math.PI * 2;
                const r = (i % 2 === 0 ? half * 0.98 : half * 0.74) * (0.92 + 0.08 * Math.sin(this.time * 40 + i));
                const px = x + Math.cos(a) * r;
                const py = y + Math.sin(a) * r;
                if (i === 0) g.moveTo(px, py);
                else g.lineTo(px, py);
            }
            g.close();
            g.fill();
            g.fillColor = withAlpha(PALETTE.blast, 200 * fade);
            g.roundRect(x - half + 4, y - half + 4, half * 2 - 8, half * 2 - 8, 18);
            g.fill();
            g.fillColor = withAlpha(PALETTE.blastCore, 230 * fade);
            g.circle(x, y, half * (0.55 + 0.25 * Math.sin(this.time * 30)));
            g.fill();
            g.fillColor = withAlpha(PALETTE.text, 200 * fade);
            g.circle(x, y, half * 0.25);
            g.fill();
            return;
        }

        const swell = phase === 'warn' ? b.warnProgress : 0;
        const pulse = phase === 'warn' && !frozen ? Math.sin(this.time * (16 + 24 * swell)) * 2.5 * swell : 0;
        const r = 20 + 6 * swell + pulse;
        // Fuse: a short curved cord from the top right of the bomb.
        g.lineWidth = 4;
        g.strokeColor = PALETTE.bombFuse;
        g.moveTo(x + r * 0.5, y + r * 0.8);
        g.lineTo(x + r * 0.75, y + r * 1.15);
        g.lineTo(x + r * 1.1, y + r * 1.25);
        g.stroke();
        // Body, band and shine.
        g.fillColor = frozen ? PALETTE.freeze : PALETTE.bomb;
        g.circle(x, y, r);
        g.fill();
        if (swell > 0) {
            g.fillColor = withAlpha(PALETTE.snakeAlert, 170 * swell);
            g.circle(x, y, r);
            g.fill();
        }
        g.fillColor = PALETTE.bombBand;
        g.rect(x - r * 0.96, y - r * 0.18, r * 1.92, r * 0.36);
        g.fill();
        g.fillColor = withAlpha(PALETTE.bombShine, 220);
        g.circle(x - r * 0.38, y + r * 0.42, r * 0.22);
        g.fill();
        // Spark at the tip of the fuse.
        if (!frozen) {
            const tipX = x + r * 1.1;
            const tipY = y + r * 1.25;
            const flick = 0.6 + 0.4 * Math.sin(this.time * 35);
            const size = (phase === 'warn' ? 6 + 8 * swell : 3.5) * flick;
            g.fillColor = withAlpha(PALETTE.blast, 230);
            g.circle(tipX, tipY, size);
            g.fill();
            g.fillColor = withAlpha(PALETTE.blastCore, 255);
            g.circle(tipX, tipY, size * 0.5);
            g.fill();
        }
    }

    private drawBat(g: Graphics, x: number, y: number, frozen: boolean): void {
        const flap = frozen ? 0 : Math.sin(this.time * 18) * 10;
        g.fillColor = frozen ? PALETTE.freeze : PALETTE.bat;
        g.moveTo(x - 6, y + 2);
        g.lineTo(x - 28, y + 10 + flap);
        g.lineTo(x - 20, y - 6);
        g.close();
        g.fill();
        g.moveTo(x + 6, y + 2);
        g.lineTo(x + 28, y + 10 + flap);
        g.lineTo(x + 20, y - 6);
        g.close();
        g.fill();
        g.circle(x, y, 13);
        g.fill();
        g.fillColor = PALETTE.batEye;
        g.circle(x - 5, y + 3, 3);
        g.circle(x + 5, y + 3, 3);
        g.fill();
    }

    private drawPlayer(g: Graphics): void {
        const s = this.session;
        const p = s.player;
        if (s.invulnTime > 0 && Math.floor(this.time * 16) % 2 === 0) return;
        const x = this.cx(p.x);
        const y = this.cy(p.y);
        const horizontal = p.dir === Dir.Left || p.dir === Dir.Right;
        // Stretch along the slide, squash briefly on impact.
        let sx = 1;
        let sy = 1;
        if (p.sliding) { sx = horizontal ? 1.25 : 0.82; sy = horizontal ? 0.82 : 1.25; }
        else if (this.squash > 0) {
            const k = this.squash / 0.14 * 0.25;
            sx = horizontal ? 1 - k : 1 + k;
            sy = horizontal ? 1 + k : 1 - k;
        }

        if (s.magnetTime > 0) {
            g.lineWidth = 3;
            g.strokeColor = withAlpha(PALETTE.magnet, 90 + 60 * Math.sin(this.time * 10));
            g.circle(x, y, TILE * 2.6);
            g.stroke();
        }

        // Eyes look where the hero is heading.
        const v = DIR_VEC[p.dir];
        const look = p.sliding ? 1.3 : 0.7;
        drawHero(g, this.hero, x, y, 1, this.bodyColor, this.glowColor, {
            sx, sy, lookX: v.x * look, lookY: v.y * look, glow: 0.85 + 0.15 * Math.sin(this.time * 9),
        });

        if (s.shield) {
            g.lineWidth = 4;
            g.strokeColor = withAlpha(PALETTE.shield, 170 + 60 * Math.sin(this.time * 6));
            g.circle(x, y, 40);
            g.stroke();
        }
    }

    private burst(cellX: number, cellY: number, color: Color, count: number, power: number): void {
        const x = this.cx(cellX);
        const y = this.cy(cellY);
        for (let i = 0; i < count; i++) {
            const a = Math.random() * Math.PI * 2;
            const sp = (80 + Math.random() * 220) * power;
            const max = 0.35 + Math.random() * 0.35;
            this.particles.push({
                x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: max, max,
                size: 3 + Math.random() * 4 * power, color,
            });
        }
    }

    private drawParticles(dt: number): void {
        const g = this.fx;
        g.clear();
        for (const p of this.particles) {
            p.life -= dt;
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            p.vx *= 0.92;
            p.vy *= 0.92;
            if (p.life <= 0) continue;
            g.fillColor = withAlpha(p.color, 255 * (p.life / p.max));
            g.circle(p.x, p.y, p.size);
            g.fill();
        }
        this.particles = this.particles.filter((p) => p.life > 0);
    }

    /**
     * The snake hazard, drawn above everything (it passes through walls): while warning,
     * the screen flashes red and its lane is marked with arrows; then the body runs along it.
     */
    private drawSnake(): void {
        const g = this.alert;
        g.clear();
        const snake = this.session.snake;
        if (!snake) return;
        const frozen = this.session.freezeTime > 0;
        const row = snake.axis === 'row';
        const left = -this.screenW / 2 - this.root.position.x;
        const bottom = -this.screenH / 2 - this.root.position.y;
        // Unit vectors: `a` points the way the snake travels, `n` across its lane.
        const ax = row ? snake.dir : 0;
        const ay = row ? 0 : snake.dir;
        const nx = row ? 0 : 1;
        const ny = row ? 1 : 0;
        const laneX = row ? 0 : this.cx(snake.line);
        const laneY = row ? this.cy(snake.line) : 0;

        if (snake.phase === 'warn') {
            const k = snake.warnProgress;
            // Blinks faster as the snake gets closer.
            const blink = 0.5 + 0.5 * Math.sin(this.time * (10 + 18 * k));
            g.fillColor = withAlpha(PALETTE.snakeAlert, 25 + 55 * blink);
            g.rect(left, bottom, this.screenW, this.screenH);
            g.fill();
            g.lineWidth = 14;
            g.strokeColor = withAlpha(PALETTE.snakeAlert, 120 + 120 * blink);
            g.rect(left + 7, bottom + 7, this.screenW - 14, this.screenH - 14);
            g.stroke();
            // The danger lane, with chevrons racing in the snake's direction.
            g.fillColor = withAlpha(PALETTE.snakeAlert, 60 + 90 * blink);
            if (row) g.rect(left, laneY - TILE / 2, this.screenW, TILE);
            else g.rect(laneX - TILE / 2, bottom, TILE, this.screenH);
            g.fill();
            g.strokeColor = withAlpha(PALETTE.text, 160 + 90 * blink);
            g.lineWidth = 6;
            const gap = 90;
            const from = row ? left : bottom;
            const span = row ? this.screenW : this.screenH;
            const shift = ((this.time * 260) % gap) * snake.dir;
            for (let t = from - gap; t < from + span + gap; t += gap) {
                // Chevron tip at `t + shift` along the lane, arms pointing back.
                const cx = row ? t + shift : laneX;
                const cy = row ? laneY : t + shift;
                g.moveTo(cx - ax * 12 + nx * 16, cy - ay * 12 + ny * 16);
                g.lineTo(cx + ax * 8, cy + ay * 8);
                g.lineTo(cx - ax * 12 - nx * 16, cy - ay * 12 - ny * 16);
                g.stroke();
            }
            // A warning badge on the edge the snake comes from (clear of the HUD at the top).
            let bx = laneX;
            let by = laneY;
            if (row) bx = snake.dir === 1 ? left + 46 : left + this.screenW - 46;
            else by = snake.dir === 1 ? bottom + 70 : bottom + this.screenH - HUD_RESERVE - 50;
            g.fillColor = withAlpha(PALETTE.snakeAlert, 230);
            g.circle(bx, by, 34 + 6 * blink);
            g.fill();
            g.fillColor = PALETTE.text;
            g.rect(bx - 5, by - 4, 10, 26);
            g.circle(bx, by - 15, 6);
            g.fill();
            return;
        }
        if (snake.phase !== 'run') return;

        // Body: overlapping scales from tail to head, slithering side to side.
        const steps = (SNAKE_LENGTH - 1) * 3;
        const wiggle = (i: number) => (frozen ? 0 : Math.sin(this.time * 22 - i * 0.9)) * 9;
        for (let i = steps; i >= 0; i--) {
            const p = snake.pointAt(i / 3);
            const x = this.cx(p.x) + nx * wiggle(i);
            const y = this.cy(p.y) + ny * wiggle(i);
            const r = 25 - i * 0.6;
            g.fillColor = frozen ? PALETTE.freeze : (i % 2 === 0 ? PALETTE.snake : PALETTE.snakeDark);
            g.circle(x, y, r);
            g.fill();
            g.fillColor = withAlpha(PALETTE.snakeBelly, 200);
            g.circle(x - nx * r * 0.35, y - ny * r * 0.35, r * 0.45);
            g.fill();
        }
        const h = snake.pointAt(0);
        const hx = this.cx(h.x) + ax * 10 + nx * wiggle(0);
        const hy = this.cy(h.y) + ay * 10 + ny * wiggle(0);
        // Head, flickering tongue and glowing eyes.
        g.fillColor = frozen ? PALETTE.freeze : PALETTE.snake;
        g.ellipse(hx, hy, row ? 34 : 26, row ? 26 : 34);
        g.fill();
        if (!frozen && Math.sin(this.time * 30) > 0) {
            g.strokeColor = PALETTE.spike;
            g.lineWidth = 4;
            const tx = hx + ax * 56;
            const ty = hy + ay * 56;
            g.moveTo(hx + ax * 30, hy + ay * 30);
            g.lineTo(tx, ty);
            g.lineTo(tx + ax * 8 + nx * 7, ty + ay * 8 + ny * 7);
            g.moveTo(tx, ty);
            g.lineTo(tx + ax * 8 - nx * 7, ty + ay * 8 - ny * 7);
            g.stroke();
        }
        for (const side of [1, -1]) {
            const ex = hx + ax * 12 + nx * 10 * side;
            const ey = hy + ay * 12 + ny * 10 * side;
            g.fillColor = PALETTE.batEye;
            g.circle(ex, ey, 6);
            g.fill();
            g.fillColor = PALETTE.eye;
            g.circle(ex + ax * 2, ey + ay * 2, 2.5);
            g.fill();
        }
    }

    private drawDarkness(y0: number): void {
        const g = this.dark;
        g.clear();
        const s = this.session;
        if (!s.darknessEnabled) return;
        const top = this.cy(s.darknessY);
        const bottom = Math.min(top, y0 * TILE) - this.screenH;
        const left = this.originX - TILE;
        const right = -this.originX + TILE;
        const steps = 16;
        const wave = (i: number) => Math.sin(this.time * 3 + i * 0.9) * 8;

        g.fillColor = withAlpha(PALETTE.darknessEdge, 110);
        g.moveTo(left, bottom);
        for (let i = 0; i <= steps; i++) g.lineTo(left + ((right - left) * i) / steps, top + 14 + wave(i));
        g.lineTo(right, bottom);
        g.close();
        g.fill();

        g.fillColor = withAlpha(PALETTE.darkness, 245);
        g.moveTo(left, bottom);
        for (let i = 0; i <= steps; i++) g.lineTo(left + ((right - left) * i) / steps, top + wave(i + 3));
        g.lineTo(right, bottom);
        g.close();
        g.fill();
    }
}

function itemColor(item: Item): Color {
    switch (item) {
        case Item.Firefly: return PALETTE.firefly;
        case Item.Coin: return PALETTE.coin;
        case Item.Star: return PALETTE.star;
        case Item.Shield: return PALETTE.shield;
        case Item.Magnet: return PALETTE.magnet;
        default: return PALETTE.freeze;
    }
}

