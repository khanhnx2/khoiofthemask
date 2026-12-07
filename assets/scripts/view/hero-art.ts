import { Color, Graphics } from 'cc';
import { Hero } from '../logic/save-data';
import { PALETTE, withAlpha } from './palette';

export interface HeroPose {
    /** Stretch factors for slide / squash (1 = rest). */
    sx?: number;
    sy?: number;
    /** Where the eyes look, in body units (-1..1). */
    lookX?: number;
    lookY?: number;
    /** Glow strength 0..1 around the lantern (0 = none). */
    glow?: number;
}

/**
 * Draws a playable lantern character. All share colors from the equipped skin:
 * Khôi (boy) is a square lantern with bold brows; Nguyên (girl) is a round lantern
 * with a bow, eyelashes and rosy cheeks; Bố (dad) is a broad lantern with glasses,
 * thick brows and a moustache.
 */
export function drawHero(g: Graphics, hero: Hero, x: number, y: number, scale: number,
    body: Color, glow: Color, pose: HeroPose = {}): void {
    const s = scale;
    const sx = pose.sx ?? 1;
    const sy = pose.sy ?? 1;
    const hw = 22 * s * sx;
    const hh = 24 * s * sy;
    const lx = (pose.lookX ?? 0) * 3 * s;
    const ly = (pose.lookY ?? 0) * 3 * s;
    const girl = hero.id === 'nguyen';
    const dad = hero.id === 'bo';

    const halo = pose.glow ?? 1;
    if (halo > 0) {
        g.fillColor = withAlpha(glow, 45 * halo);
        g.circle(x, y, 54 * s);
        g.fill();
        g.fillColor = withAlpha(glow, 70 * halo);
        g.circle(x, y, 37 * s);
        g.fill();
    }

    // Top and bottom caps.
    g.fillColor = PALETTE.eye;
    g.roundRect(x - hw * 0.62, y + hh - 4 * s, hw * 1.24, 10 * s, 4 * s);
    g.roundRect(x - hw * 0.62, y - hh - 6 * s, hw * 1.24, 10 * s, 4 * s);
    g.fill();

    // Body with a glowing rib down the middle.
    g.fillColor = body;
    if (girl) g.ellipse(x, y, hw * 1.05, hh);
    else if (dad) g.roundRect(x - hw * 1.12, y - hh, hw * 2.24, hh * 2, 9 * s);
    else g.roundRect(x - hw, y - hh, hw * 2, hh * 2, 14 * s);
    g.fill();
    g.fillColor = withAlpha(glow, 200);
    if (girl) g.ellipse(x, y, hw * 0.34, hh * 0.84);
    else g.roundRect(x - hw * 0.36, y - hh + 4 * s, hw * 0.72, hh * 2 - 8 * s, 8 * s);
    g.fill();

    // Eyes.
    const ex = 12 * s;
    const ey = y + 2 * s + ly;
    g.fillColor = PALETTE.eye;
    if (girl) {
        g.circle(x - ex + lx, ey, 4.5 * s);
        g.circle(x + ex + lx, ey, 4.5 * s);
    } else if (dad) {
        g.circle(x - ex + lx, ey, 3.8 * s);
        g.circle(x + ex + lx, ey, 3.8 * s);
    } else {
        g.roundRect(x - ex + lx - 3.5 * s, ey - 5.5 * s, 7 * s, 11 * s, 3 * s);
        g.roundRect(x + ex + lx - 3.5 * s, ey - 5.5 * s, 7 * s, 11 * s, 3 * s);
    }
    g.fill();

    if (girl) {
        // Eyelashes: three little strokes above each eye.
        g.strokeColor = PALETTE.eye;
        g.lineWidth = Math.max(1.5, 1.8 * s);
        for (const side of [-1, 1]) {
            const cx = x + side * ex + lx;
            for (const k of [-1, 0, 1]) {
                g.moveTo(cx + k * 3 * s, ey + 4.5 * s);
                g.lineTo(cx + k * 4.5 * s + side * 1.5 * s, ey + 8.5 * s);
            }
        }
        g.stroke();
        // Rosy cheeks.
        g.fillColor = withAlpha(PALETTE.blush, 190);
        g.circle(x - ex - 4 * s, y - 7 * s, 4 * s);
        g.circle(x + ex + 4 * s, y - 7 * s, 4 * s);
        g.fill();
        // Bow on the top cap.
        const by = y + hh + 3 * s;
        g.fillColor = PALETTE.bow;
        g.moveTo(x, by);
        g.lineTo(x - 15 * s, by + 9 * s);
        g.lineTo(x - 15 * s, by - 8 * s);
        g.close();
        g.fill();
        g.moveTo(x, by);
        g.lineTo(x + 15 * s, by + 9 * s);
        g.lineTo(x + 15 * s, by - 8 * s);
        g.close();
        g.fill();
        g.fillColor = PALETTE.bowDark;
        g.circle(x, by, 4.5 * s);
        g.fill();
    } else if (dad) {
        // Round glasses with a bridge.
        g.strokeColor = PALETTE.eye;
        g.lineWidth = Math.max(2, 2.6 * s);
        g.circle(x - ex + lx, ey, 8 * s);
        g.circle(x + ex + lx, ey, 8 * s);
        g.stroke();
        g.moveTo(x - ex + 8 * s + lx, ey + 1 * s);
        g.lineTo(x + ex - 8 * s + lx, ey + 1 * s);
        g.stroke();
        g.fillColor = withAlpha(PALETTE.glasses, 70);
        g.circle(x - ex + lx, ey, 7 * s);
        g.circle(x + ex + lx, ey, 7 * s);
        g.fill();
        // Thick, straight brows above the glasses.
        g.lineWidth = Math.max(2.5, 3.6 * s);
        g.moveTo(x - ex - 7 * s + lx, ey + 12 * s);
        g.lineTo(x - ex + 6 * s + lx, ey + 12 * s);
        g.moveTo(x + ex - 6 * s + lx, ey + 12 * s);
        g.lineTo(x + ex + 7 * s + lx, ey + 12 * s);
        g.stroke();
        // Moustache: two curled halves under the nose.
        const my = y - 9 * s + ly;
        g.fillColor = PALETTE.eye;
        for (const side of [-1, 1]) {
            const cx = x + lx;
            g.moveTo(cx, my + 2 * s);
            g.lineTo(cx + side * 6 * s, my + 4 * s);
            g.lineTo(cx + side * 12 * s, my + 1 * s);
            g.lineTo(cx + side * 14 * s, my - 3 * s);
            g.lineTo(cx + side * 9 * s, my - 2 * s);
            g.lineTo(cx + side * 4 * s, my - 3 * s);
            g.close();
            g.fill();
        }
    } else {
        // Bold, slightly slanted brows.
        g.strokeColor = PALETTE.eye;
        g.lineWidth = Math.max(2, 3 * s);
        g.moveTo(x - ex - 5 * s + lx, ey + 9 * s);
        g.lineTo(x - ex + 5 * s + lx, ey + 11 * s);
        g.moveTo(x + ex + 5 * s + lx, ey + 9 * s);
        g.lineTo(x + ex - 5 * s + lx, ey + 11 * s);
        g.stroke();
    }
}
