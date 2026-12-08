/**
 * The family's video call pictures: HTML <video> elements laid over the game canvas (the canvas
 * cannot show a live camera by itself). The game places them in its own design coordinates.
 * A tile with no place on the current screen moves off screen but keeps playing, so voices are
 * still heard on every screen.
 */

/** A tile's place in design coordinates: centre and size, y pointing up (as in the game). */
export interface TileRect {
    x: number;
    y: number;
    w: number;
    h: number;
}

export interface Tile {
    key: string;
    stream: MediaStream;
    /** null: keep the sound, show no picture. */
    rect: TileRect | null;
    /** Our own camera: mirrored, and muted so we do not hear ourselves. */
    mine: boolean;
    /** The player turned this member's sound off (they sit next to each other). */
    muted: boolean;
}

export class VideoTiles {
    private readonly els = new Map<string, HTMLVideoElement>();

    /** `design` gives the game's visible size in design pixels. */
    constructor(private readonly design: () => { width: number; height: number }) {
        // Browsers may refuse to play sound outside a tap: try again on every tap.
        const resume = () => this.els.forEach((v) => { if (v.paused) void v.play().catch(() => undefined); });
        document.addEventListener('pointerdown', resume, true);
        document.addEventListener('touchend', resume, true);
    }

    /** Show exactly these tiles; elements for anything else are removed. */
    update(tiles: Tile[]): void {
        const keep = new Set(tiles.map((t) => t.key));
        this.els.forEach((el, key) => {
            if (keep.has(key)) return;
            el.srcObject = null;
            el.remove();
            this.els.delete(key);
        });
        const canvas = document.querySelector('canvas');
        const box = canvas?.getBoundingClientRect();
        const { width, height } = this.design();
        const scale = box ? box.width / width : 1;
        for (const tile of tiles) {
            const el = this.element(tile);
            const s = el.style;
            if (!tile.rect || !box) {
                s.left = '-10000px';
                s.top = '0';
                s.width = s.height = '2px';
                continue;
            }
            const { x, y, w, h } = tile.rect;
            s.left = `${box.left + (x - w / 2 + width / 2) * scale}px`;
            s.top = `${box.top + (height / 2 - (y + h / 2)) * scale}px`;
            s.width = `${w * scale}px`;
            s.height = `${h * scale}px`;
        }
    }

    private element(tile: Tile): HTMLVideoElement {
        let el = this.els.get(tile.key);
        if (!el) {
            el = document.createElement('video');
            el.autoplay = true;
            el.playsInline = true;
            el.setAttribute('playsinline', '');
            // pointer-events none: taps and swipes still reach the game underneath.
            el.style.cssText = 'position:fixed;z-index:15;object-fit:cover;border-radius:12px;pointer-events:none;background:#000;';
            document.body.append(el);
            this.els.set(tile.key, el);
        }
        el.muted = tile.mine || tile.muted;
        el.style.transform = tile.mine ? 'scaleX(-1)' : '';
        if (el.srcObject !== tile.stream) {
            el.srcObject = tile.stream;
            void el.play().catch(() => undefined);
        }
        return el;
    }
}
