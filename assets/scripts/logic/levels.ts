import { FIRST_GENERATED, LAST_LEVEL, buildLevel, generatedLevelName, planLevel } from './level-builder';
import { LevelDef } from './level-parser';

// Hand-made levels. Every level is checked by tests/levels.test.ts:
// the exit and all three stars must be reachable without touching a spike.
/** The first 8 levels are hand-made; levels 9 and up are built by level-builder.ts. */
const HAND_LEVELS: readonly LevelDef[] = [
    {
        name: 'Lối Vào Hang',
        hint: 'Vuốt để lướt. Đèn lồng chỉ dừng khi chạm tường!',
        rows: [
            '###########',
            '#.......E##',
            '#.#########',
            '#.....*...#',
            '#########.#',
            '#.........#',
            '#.#########',
            '#....*....#',
            '#########.#',
            '#P......*.#',
            '###########',
        ],
    },
    {
        name: 'Gai Nhọn',
        hint: 'Gai giết ngay khi chạm. Nghĩ trước khi vuốt.',
        rows: [
            '###########',
            '#E.....*..#',
            '#########.#',
            '#.........#',
            '#.#########',
            '#.......^##',
            '#######.###',
            '#^.*....#.#',
            '###.###.#.#',
            '#...#...*.#',
            '#.###.#####',
            '#P....^...#',
            '###########',
        ],
    },
    {
        name: 'Đàn Dơi',
        hint: 'Dơi bay qua lại. Canh lúc nó đi xa rồi hãy lướt.',
        rows: [
            '###########',
            '#E......*.#',
            '#####.###.#',
            '#####.###.#',
            '#.........#',
            '#.###v#####',
            '#.###.#####',
            '#.###.#####',
            '#...*.....#',
            '#####.###.#',
            '#####v###.#',
            '#####.###.#',
            '#P..*.....#',
            '###########',
        ],
    },
    {
        name: 'Ống Phóng Tên',
        hint: 'Ống tên bắn theo nhịp. Đếm nhịp rồi lướt qua.',
        rows: [
            '###########',
            '#E.*......#',
            '#########.#',
            '#########.L',
            '#########.#',
            '#.........#',
            '#.#########',
            'R.#########',
            '#.#########',
            '#....*....#',
            '#########.#',
            '####D####.#',
            '#P.......*#',
            '###########',
        ],
    },
    {
        name: 'Bóng Tối Dâng',
        hint: 'Bóng Tối đang dâng lên. Đừng dừng lại quá lâu!',
        darkness: 0.55,
        rows: [
            '###########',
            '#.....*.E##',
            '#.#########',
            '#.........^',
            '#########.#',
            '^....c....#',
            '#.#########',
            '#....M....^',
            '#########.#',
            '^...*.....#',
            '#.#########',
            '#....c....^',
            '#########.#',
            '^....S....#',
            '#.#########',
            '#..*......#',
            '#########.#',
            '#P........#',
            '###########',
        ],
    },
    {
        name: 'Khiên Đèn',
        hint: 'Khiên đỡ được một đòn. Băng giá làm mọi thứ đứng yên.',
        rows: [
            '###########',
            '#E......*.#',
            '#########.#',
            '#########.L',
            '#########.#',
            '#########.L',
            '#...*.....#',
            '#.###v#####',
            '#.###.#####',
            '#.###.#####',
            '#....F....#',
            '#####.###.#',
            '#####v###.#',
            '#####.###.#',
            '#P..S..*..#',
            '###########',
        ],
    },
    {
        name: 'Mê Cung Đá',
        hint: 'Màn hình nháy đỏ là rắn sắp lao qua hàng của bạn. Rời hàng đó ngay!',
        snakes: 8,
        rows: [
            '###########',
            '#*...##..E#',
            '#.##.##.###',
            '#.......###',
            '###.#######',
            '###.......#',
            '#########.#',
            '#.c*..^##.#',
            '#.#.#####.#',
            '#.#.......#',
            '#####.###.#',
            '#.....###.#',
            '#c###.###.#',
            '#.###....*#',
            '#.#########',
            '#P#########',
            '###########',
        ],
    },
    {
        name: 'Đỉnh Hang',
        hint: 'Mọi thứ cùng lúc!',
        darkness: 0.7,
        snakes: 9,
        rows: [
            '###########',
            '#E...*....#',
            '#########.#',
            '#########.#',
            '^.........#',
            '#.#########',
            'R.#########',
            '#....F....^',
            '#####v###.#',
            '#####.###.L',
            '^....M.*..#',
            '#.#########',
            '#.#########',
            '#....S....^',
            '#####v###.#',
            '#####.###.#',
            '#P..*.....#',
            '###########',
        ],
    },
];

export const LEVEL_COUNT = LAST_LEVEL;

const built = new Map<number, LevelDef>();

/** Level by index (0-based). Generated levels are built the first time they are asked for. */
export function getLevel(index: number): LevelDef {
    if (index < HAND_LEVELS.length) return HAND_LEVELS[index];
    let def = built.get(index);
    if (!def) {
        def = buildLevel(index + 1);
        built.set(index, def);
    }
    return def;
}

/** Cheap facts for the level select, without building the level. */
export function levelSummary(index: number): { name: string; dark: boolean } {
    if (index < HAND_LEVELS.length) {
        const def = HAND_LEVELS[index];
        return { name: def.name, dark: !!def.darkness };
    }
    return { name: generatedLevelName(index + 1), dark: !!planLevel(index + 1).darkness };
}

if (HAND_LEVELS.length !== FIRST_GENERATED - 1) throw new Error('Hand-made levels must end right before the generated ones');
