/**
 * Builds the generated levels (9 and up) on demand from their level number.
 *
 * Each level is a climbing cave carved by the endless cave generator with a fixed seed,
 * cut at the top of its guaranteed route (where the exit goes). Size and hazards grow
 * with the level number; darkness, snakes and bombs join in later. The same number always
 * gives the same level, and every one is checked with the BFS solver (the exit and all
 * 3 stars reachable without touching spikes).
 */
import { EndlessGenerator } from './endless-generator';
import { LevelDef, parseLevel } from './level-parser';
import { Rng } from './rng';
import { analyzeReachability } from './solver';
import { Item, Tile } from './types';

/** First generated level number (1-based); levels before it are hand-made. */
export const FIRST_GENERATED = 9;
/** The difficulty curve ramps up to this level, then keeps growing slowly to the last level. */
const RAMP_END = 100;
export const LAST_LEVEL = 1000;

const PLACES = ['Hang', 'Động', 'Vực', 'Suối', 'Hầm', 'Khe', 'Đèo', 'Giếng'];
const MOODS = [
    'Rêu Xanh', 'Gió Lạnh', 'Đá Ngầm', 'Pha Lê', 'Ánh Trăng', 'Sương Mù', 'Thạch Nhũ',
    'Dơi Đêm', 'Lửa Đỏ', 'Nấm Phát Sáng', 'Mạch Vàng', 'Tiếng Vọng', 'Bão Cát',
];
const NAME_CYCLE = PLACES.length * MOODS.length;

const ITEM_CHAR: Record<number, string> = {
    [Item.Firefly]: '.', [Item.Coin]: 'c', [Item.Star]: '*',
    [Item.Shield]: 'S', [Item.Magnet]: 'M', [Item.Freeze]: 'F',
};
const TILE_CHAR: Partial<Record<Tile, string>> = {
    [Tile.Wall]: '#', [Tile.Spike]: '^', [Tile.Exit]: 'E',
    [Tile.DartUp]: 'U', [Tile.DartDown]: 'D', [Tile.DartLeft]: 'L', [Tile.DartRight]: 'R',
};

export interface LevelPlan {
    rows: number;
    difficulty: number;
    darkness?: number;
    snakes?: number;
    bombs: boolean;
    hint?: string;
}

/** Name of generated level n; names repeat every NAME_CYCLE levels, so later rounds get a number. */
export function generatedLevelName(n: number): string {
    const name = `${PLACES[n % PLACES.length]} ${MOODS[Math.floor(n / PLACES.length) % MOODS.length]}`;
    return n < NAME_CYCLE ? name : `${name} ${Math.floor(n / NAME_CYCLE) + 1}`;
}

/** Difficulty curve for generated level n (FIRST_GENERATED..LAST_LEVEL). */
export function planLevel(n: number): LevelPlan {
    const t = Math.min(1, (n - FIRST_GENERATED) / (RAMP_END - FIRST_GENERATED));
    // Past the ramp: caves keep getting taller, darker and busier, slowly.
    const u = Math.max(0, (n - RAMP_END) / (LAST_LEVEL - RAMP_END));
    const p: LevelPlan = {
        rows: Math.round(22 + 48 * t + 30 * u), difficulty: 0.15 + 0.85 * t, bombs: n >= 30,
    };
    if (n >= 15 && n % 3 !== 0) p.darkness = Math.round((0.4 + 0.5 * t + 0.3 * u) * 100) / 100;
    if (n >= 24 && (n % 2 === 0 || n >= 60)) p.snakes = Math.round(12 - 6 * t - u);
    if (n === FIRST_GENERATED) p.hint = 'Hang mới mở! Càng về sau hang càng cao và càng nhiều bẫy.';
    if (n === 15) p.hint = 'Bóng Tối quay lại. Đừng chần chừ!';
    if (n === 24) p.hint = 'Rắn khổng lồ xuất hiện. Thấy màn hình nháy đỏ thì rời hàng hoặc cột ngay!';
    if (n === 30) p.hint = 'Bom xuất hiện! Khi ngòi lóe sáng, bom sẽ nổ kín ô 3x3. Đợi nổ xong rồi hãy lướt qua.';
    if (n === 60) p.hint = 'Từ đây, màn nào cũng có rắn.';
    if (n === RAMP_END + 1) p.hint = 'Vượt qua 100 màn! Từ đây rắn đen ngày càng nhanh, đừng dừng lâu.';
    if (n === LAST_LEVEL) p.hint = 'Màn cuối cùng. Chúc may mắn!';
    return p;
}

/** Build generated level n. */
export function buildLevel(n: number): LevelDef {
    const p = planLevel(n);
    // Try seeds until the stars can be placed (almost always the first one).
    for (let attempt = 0; attempt < 50; attempt++) {
        const seed = n * 7919 + attempt * 104729;
        const gen = new EndlessGenerator(seed, {
            safeRows: 4, difficulty: p.difficulty, powerUpsFrom: 10, dartsFrom: n >= 12 ? 8 : 1e9,
            bombsFrom: p.bombs ? 6 : undefined,
        });
        gen.generateUntil(p.rows);
        const world = gen.world;
        const top = gen.routeTop;
        const exitX = [...gen.routeStops].map((k) => ({ x: k % world.grid.width, y: Math.floor(k / world.grid.width) }))
            .find((c) => c.y === top)!.x;
        world.takeItem(exitX, top);
        world.grid.set(exitX, top, Tile.Exit);
        world.exit = { x: exitX, y: top };

        const def = toDef(n, p, world, top + 1);
        const placed = placeStars(def, new Rng(seed ^ 0x5f3759df));
        if (placed) return placed;
    }
    throw new Error(`Level ${n}: could not place 3 reachable stars`);
}

/** Render the world rows 0..topRow as level text (top row first). */
function toDef(n: number, p: LevelPlan, world: EndlessGenerator['world'], topRow: number): LevelDef {
    const marks = new Map<number, string>();
    for (const b of world.bats) marks.set(world.key(b.cx, b.cy), b.dx !== 0 ? 'h' : 'v');
    for (const b of world.bombs) marks.set(world.key(b.x, b.y), 'B');
    const rows: string[] = [];
    for (let y = topRow; y >= 0; y--) {
        let line = '';
        for (let x = 0; x < world.grid.width; x++) {
            const k = world.key(x, y);
            if (x === world.start.x && y === world.start.y) line += 'P';
            else if (marks.has(k)) line += marks.get(k);
            else if (world.grid.get(x, y) !== Tile.Empty) line += TILE_CHAR[world.grid.get(x, y)] ?? '#';
            else {
                const item = world.itemAt(x, y);
                line += item === undefined ? ' ' : ITEM_CHAR[item];
            }
        }
        rows.push(line);
    }
    const def: LevelDef = { name: generatedLevelName(n), rows };
    if (p.darkness) def.darkness = p.darkness;
    if (p.snakes) def.snakes = p.snakes;
    if (p.hint) def.hint = p.hint;
    return def;
}

/**
 * Put one star in each third of the cave, on a cell the player can really reach.
 * Coins (often tucked in side pockets) are preferred over fireflies.
 */
function placeStars(def: LevelDef, rng: Rng): LevelDef | null {
    const world = parseLevel(def);
    const reach = analyzeReachability(world);
    if (!reach.exitReached) return null;
    const height = def.rows.length;
    const rows = def.rows.map((r) => r.split(''));
    for (let third = 0; third < 3; third++) {
        const lo = Math.floor((height * third) / 3);
        const hi = Math.floor((height * (third + 1)) / 3);
        const pick = (want: Item) => [...reach.passed].filter((k) => {
            const y = Math.floor(k / world.grid.width);
            return y >= lo && y < hi && world.items.get(k) === want;
        });
        const options = pick(Item.Coin).length > 0 ? pick(Item.Coin) : pick(Item.Firefly);
        if (options.length === 0) return null;
        const k = rng.pick(options);
        const x = k % world.grid.width;
        const y = Math.floor(k / world.grid.width);
        rows[height - 1 - y][x] = '*';
    }
    const result = { ...def, rows: rows.map((r) => r.join('')) };
    const check = parseLevel(result);
    const r2 = analyzeReachability(check);
    let stars = 0;
    check.items.forEach((item, key) => { if (item === Item.Star && r2.passed.has(key)) stars++; });
    return r2.exitReached && stars === 3 ? result : null;
}
