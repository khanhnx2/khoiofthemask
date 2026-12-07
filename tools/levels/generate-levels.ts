/**
 * Generates levels 9..100 into assets/scripts/logic/levels-generated.ts.
 * Usage: npm run levels:generate   (run from the project root)
 *
 * Each level is a climbing cave carved by the endless cave generator with a fixed seed,
 * cut at the top of its guaranteed route (where the exit goes). Size and hazards grow
 * with the level number; darkness, snakes and bombs join in later. Every level is checked with
 * the BFS solver (the exit and all 3 stars reachable without touching spikes).
 */
import * as fs from 'fs';
import * as path from 'path';
import { EndlessGenerator } from '../../assets/scripts/logic/endless-generator';
import { LevelDef, parseLevel } from '../../assets/scripts/logic/level-parser';
import { Rng } from '../../assets/scripts/logic/rng';
import { analyzeReachability } from '../../assets/scripts/logic/solver';
import { Item, Tile } from '../../assets/scripts/logic/types';

const FIRST = 9;
const LAST = 100;

const PLACES = ['Hang', 'Động', 'Vực', 'Suối', 'Hầm', 'Khe', 'Đèo', 'Giếng'];
const MOODS = [
    'Rêu Xanh', 'Gió Lạnh', 'Đá Ngầm', 'Pha Lê', 'Ánh Trăng', 'Sương Mù', 'Thạch Nhũ',
    'Dơi Đêm', 'Lửa Đỏ', 'Nấm Phát Sáng', 'Mạch Vàng', 'Tiếng Vọng', 'Bão Cát',
];

const ITEM_CHAR: Record<number, string> = {
    [Item.Firefly]: '.', [Item.Coin]: 'c', [Item.Star]: '*',
    [Item.Shield]: 'S', [Item.Magnet]: 'M', [Item.Freeze]: 'F',
};
const TILE_CHAR: Partial<Record<Tile, string>> = {
    [Tile.Wall]: '#', [Tile.Spike]: '^', [Tile.Exit]: 'E',
    [Tile.DartUp]: 'U', [Tile.DartDown]: 'D', [Tile.DartLeft]: 'L', [Tile.DartRight]: 'R',
};

interface Plan {
    rows: number;
    difficulty: number;
    darkness?: number;
    snakes?: number;
    bombs: boolean;
    hint?: string;
}

/** Difficulty curve for level n (9..100). */
function plan(n: number): Plan {
    const t = (n - FIRST) / (LAST - FIRST);
    const p: Plan = { rows: Math.round(22 + 48 * t), difficulty: 0.15 + 0.85 * t, bombs: n >= 30 };
    if (n >= 15 && n % 3 !== 0) p.darkness = Math.round((0.4 + 0.5 * t) * 100) / 100;
    if (n >= 24 && (n % 2 === 0 || n >= 60)) p.snakes = Math.round(12 - 6 * t);
    if (n === FIRST) p.hint = 'Hang mới mở! Càng về sau hang càng cao và càng nhiều bẫy.';
    if (n === 15) p.hint = 'Bóng Tối quay lại. Đừng chần chừ!';
    if (n === 24) p.hint = 'Rắn khổng lồ xuất hiện. Thấy màn hình nháy đỏ thì rời hàng hoặc cột ngay!';
    if (n === 30) p.hint = 'Bom xuất hiện! Khi ngòi lóe sáng, bom sẽ nổ kín ô 3x3. Đợi nổ xong rồi hãy lướt qua.';
    if (n === 60) p.hint = 'Từ đây, màn nào cũng có rắn.';
    if (n === LAST) p.hint = 'Màn cuối cùng. Chúc may mắn!';
    return p;
}

function buildLevel(n: number): LevelDef {
    const p = plan(n);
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
function toDef(n: number, p: Plan, world: EndlessGenerator['world'], topRow: number): LevelDef {
    const bats = new Map<number, string>();
    for (const b of world.bats) bats.set(world.key(b.cx, b.cy), b.dx !== 0 ? 'h' : 'v');
    for (const b of world.bombs) bats.set(world.key(b.x, b.y), 'B');
    const rows: string[] = [];
    for (let y = topRow; y >= 0; y--) {
        let line = '';
        for (let x = 0; x < world.grid.width; x++) {
            const k = world.key(x, y);
            if (x === world.start.x && y === world.start.y) line += 'P';
            else if (bats.has(k)) line += bats.get(k);
            else if (world.grid.get(x, y) !== Tile.Empty) line += TILE_CHAR[world.grid.get(x, y)] ?? '#';
            else {
                const item = world.itemAt(x, y);
                line += item === undefined ? ' ' : ITEM_CHAR[item];
            }
        }
        rows.push(line);
    }
    const name = `${PLACES[n % PLACES.length]} ${MOODS[Math.floor(n / PLACES.length) % MOODS.length]}`;
    const def: LevelDef = { name, rows };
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

function main(): void {
    const levels: LevelDef[] = [];
    for (let n = FIRST; n <= LAST; n++) levels.push(buildLevel(n));
    const out = path.join(process.cwd(), 'assets', 'scripts', 'logic', 'levels-generated.ts');
    const body = levels.map((l) => JSON.stringify(l, null, 4).replace(/^/gm, '    ')).join(',\n');
    fs.writeFileSync(out, `// Generated by tools/levels/generate-levels.ts (npm run levels:generate). Do not edit by hand.
import { LevelDef } from './level-parser';

export const GENERATED_LEVELS: LevelDef[] = [
${body},
];
`);
    console.log(`wrote ${levels.length} levels to ${path.relative(process.cwd(), out)}`);
}

main();
