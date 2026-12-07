import test from 'node:test';
import assert from 'node:assert/strict';
import { ENDLESS_SPEEDUP_APPEARANCES, GameSession } from '../assets/scripts/logic/game-session';
import { computeSlide } from '../assets/scripts/logic/grid';
import { parseLevel } from '../assets/scripts/logic/level-parser';
import { EndlessGenerator } from '../assets/scripts/logic/endless-generator';
import { Dir, Item } from '../assets/scripts/logic/types';
import { CHASER_TIME, Chaser, Trail } from '../assets/scripts/logic/snake';
import { BOMB_BLAST, BOMB_IDLE, BOMB_WARN, Bomb } from '../assets/scripts/logic/world';

function session(rows: string[], darkness = 0) {
    return new GameSession(parseLevel({ name: 'test', rows }), { mode: 'level', darknessSpeed: darkness });
}

/** Advance the simulation in small steps. */
function run(s: GameSession, seconds: number) {
    for (let t = 0; t < seconds; t += 1 / 60) s.update(1 / 60);
}

test('a slide stops right before the first solid cell', () => {
    const w = parseLevel({ name: 't', rows: ['#######', '#P   ##', '#######'] });
    const r = computeSlide(w.grid, w.start.x, w.start.y, Dir.Right);
    assert.deepEqual([r.x, r.y], [4, 1]);
    assert.equal(r.cells.length, 3);
    assert.equal(computeSlide(w.grid, w.start.x, w.start.y, Dir.Up).cells.length, 0);
});

test('sliding collects fireflies, coins and stars on the way', () => {
    const s = session(['#######', '#P.c*.#', '#######']);
    s.move(Dir.Right);
    run(s, 1);
    assert.equal(s.fireflies, 2);
    assert.equal(s.coins, 1);
    assert.equal(s.stars, 1);
    assert.equal(s.player.cellX, 5);
    assert.equal(s.player.sliding, false);
});

test('a swipe during a slide is buffered and runs when the slide ends', () => {
    const s = session(['#####', '#  ##', '#P ##', '#####']);
    s.move(Dir.Right);
    s.move(Dir.Up);
    run(s, 1);
    assert.deepEqual([s.player.cellX, s.player.cellY], [2, 2]);
});

test('touching a spike kills, a shield saves once', () => {
    const dead = session(['######', '#P ^ #', '######']);
    dead.move(Dir.Right);
    run(dead, 1);
    assert.equal(dead.state, 'dead');

    const saved = session(['######', '#PS^ #', '######']);
    saved.move(Dir.Right);
    run(saved, 1);
    assert.equal(saved.state, 'playing');
    assert.equal(saved.shield, false);
    assert.ok(saved.events.some((e) => e.type === 'shieldBreak'));
});

test('entering the exit wins the level', () => {
    const s = session(['#####', '#P E#', '#####']);
    s.move(Dir.Right);
    run(s, 1);
    assert.equal(s.state, 'won');
});

test('darkness only rises after the first move and kills an idle player', () => {
    const rows = ['###', '# #', '# #', '# #', '# #', '#P#', '###'];
    const s = session(rows, 2);
    const before = s.darknessY;
    run(s, 2);
    assert.equal(s.darknessY, before, 'no rise before the first move');
    s.move(Dir.Up);
    run(s, 6);
    assert.equal(s.state, 'dead');
});

test('start() lets the darkness rise without a first move (race countdown)', () => {
    const s = session(['###', '# #', '# #', '#P#', '###'], 2);
    s.start();
    assert.equal(s.state, 'playing');
    run(s, 6);
    assert.equal(s.state, 'dead');
});

test('freeze stops the darkness', () => {
    const s = session(['####', '#  #', '#F #', '#P #', '####'], 3);
    s.move(Dir.Up);
    run(s, 0.5);
    const y = s.darknessY;
    run(s, 2);
    assert.equal(s.darknessY, y);
    assert.equal(s.state, 'playing');
});

test('a bat crossing the player kills them', () => {
    const s = session(['#######', '#P  h #', '#######']);
    run(s, 3);
    assert.equal(s.state, 'dead');
});

test('a dart trap shoots across a corridor', () => {
    const s = session(['###D###', '#P    #', '#######']);
    s.move(Dir.Right);
    let sawDart = false;
    for (let t = 0; t < 3; t += 1 / 60) {
        s.update(1 / 60);
        if (s.world.darts.length > 0) sawDart = true;
    }
    assert.ok(sawDart);
});

test('the magnet pulls nearby fireflies', () => {
    const s = session(['#######', '#.....#', '#PM  ##', '#######']);
    s.move(Dir.Right);
    run(s, 0.5);
    assert.ok(s.magnetTime > 0);
    assert.ok(s.fireflies >= 3, `pulled ${s.fireflies}`);
});

test('endless sessions keep generating ahead of the player', () => {
    const gen = new EndlessGenerator(5);
    const s = new GameSession(gen.world, { mode: 'endless', darknessSpeed: 0.8, generator: gen });
    assert.ok(gen.routeTop >= s.player.cellY + 40);
    assert.equal(s.world.countItems(Item.Star), 0);
});

test('a snake warns first, then runs along the player\'s row or column through the walls', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
        const rows = ['#######', '#  #  #', '#P # ##', '#######'];
        const s = new GameSession(parseLevel({ name: 't', rows }), { mode: 'level', darknessSpeed: 0, snakeEvery: 1, noChaser: true, seed });
        s.move(Dir.Up); // starts the run, then the player just waits in place
        run(s, 0.5);
        const { cellX, cellY } = s.player;
        run(s, 10);
        const warn = s.events.find((e) => e.type === 'snakeWarn');
        assert.ok(warn && warn.type === 'snakeWarn');
        assert.equal(warn.line, warn.axis === 'row' ? cellY : cellX);
        const death = s.events.find((e) => e.type === 'death');
        assert.ok(death && death.type === 'death' && death.cause === 'snake', `seed ${seed}: the waiting player is hit`);
        const runAt = s.events.findIndex((e) => e.type === 'snakeRun');
        assert.ok(runAt > s.events.indexOf(warn), 'the warning comes before the run');
    }
});

test('snakes come from all four sides', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 40; seed++) {
        const s = new GameSession(parseLevel({ name: 't', rows: ['#####', '#P  #', '#####'] }),
            { mode: 'level', darknessSpeed: 0, snakeEvery: 1, noChaser: true, seed });
        s.move(Dir.Right);
        run(s, 5);
        const warn = s.events.find((e) => e.type === 'snakeWarn');
        if (warn && warn.type === 'snakeWarn') seen.add(`${warn.axis}${warn.dir}`);
    }
    assert.deepEqual([...seen].sort(), ['column-1', 'column1', 'row-1', 'row1']);
});

test('leaving the lane during the warning dodges the snake', () => {
    const rows = ['#####', '#   #', '#   #', '#P  #', '#####'];
    const s = new GameSession(parseLevel({ name: 't', rows }), { mode: 'level', darknessSpeed: 0, snakeEvery: 1, noChaser: true, seed: 5 });
    s.move(Dir.Right);
    let dodged = 0;
    for (let t = 0; t < 30; t += 1 / 60) {
        s.update(1 / 60);
        const snake = s.snake;
        const p = s.player;
        if (!snake || snake.phase !== 'warn' || p.sliding) continue;
        if (snake.axis === 'row' && snake.line === p.cellY) {
            s.move(p.cellY === 1 ? Dir.Up : Dir.Down);
            dodged++;
        } else if (snake.axis === 'column' && snake.line === p.cellX) {
            s.move(p.cellX === 1 ? Dir.Right : Dir.Left);
            dodged++;
        }
    }
    assert.ok(dodged >= 2, 'several snakes came');
    assert.equal(s.state, 'playing');
});

test('endless snakes only start after climbing a little', () => {
    const gen = new EndlessGenerator(9);
    const s = new GameSession(gen.world, { mode: 'endless', darknessSpeed: 0, generator: gen, seed: 1 });
    s.move(Dir.Up);
    run(s, 20);
    assert.ok(s.height < 12);
    assert.ok(!s.events.some((e) => e.type === 'snakeWarn'));
});

test('the black chaser appears at random and catches a player who stands still', () => {
    const rows = ['#############', '#P          #', '#############'];
    const s = new GameSession(parseLevel({ name: 't', rows }), { mode: 'level', darknessSpeed: 0, seed: 2 });
    s.move(Dir.Right); // 11 tiles: enough trail for the snake to start behind the player
    run(s, 60);
    assert.ok(s.events.some((e) => e.type === 'chaserStart'));
    const death = s.events.find((e) => e.type === 'death');
    assert.ok(death && death.type === 'death' && death.cause === 'chaser');
});

test('a shield shoves the black chaser back instead of ending the run', () => {
    const rows = ['#############', '#P          #', '#############'];
    const s = new GameSession(parseLevel({ name: 't', rows }), { mode: 'level', darknessSpeed: 0, seed: 2 });
    s.move(Dir.Right);
    s.shield = true;
    for (let t = 0; t < 60 && !s.events.some((e) => e.type === 'shieldBreak'); t += 1 / 60) s.update(1 / 60);
    assert.ok(s.events.some((e) => e.type === 'shieldBreak'));
    assert.equal(s.state, 'playing');
    assert.ok(s.chaser && !s.chaser.touches(s.trail, s.player.x, s.player.y, 0.62));
});

test('the black chaser never catches a player who keeps moving, and vanishes after 20 s', () => {
    const trail = new Trail(0, 0);
    let x = 0;
    trail.follow(x += 12, 0); // a head start, like the trail the snake waits for
    const chaser = new Chaser(trail);
    for (let t = 0; t < CHASER_TIME; t += 1 / 60) {
        // A player who stops 0.5 s after each 4-tile slide still averages ~7 tiles/s.
        if (Math.floor(t / 0.6) !== Math.floor((t + 1 / 60) / 0.6)) trail.follow(x += 4, 0);
        chaser.update(1 / 60, trail);
        assert.ok(!chaser.touches(trail, x, 0, 0.62), `caught at ${t.toFixed(2)} s`);
    }
    chaser.update(1 / 60, trail);
    assert.ok(chaser.done);
});

test('snakes get faster in later levels', () => {
    const rows = ['#############', '#P          #', '#############'];
    const first = (progress: number, opts: object, pick: (s: GameSession) => number) => {
        const s = new GameSession(parseLevel({ name: 't', rows }), { mode: 'level', darknessSpeed: 0, seed: 2, progress, ...opts });
        s.move(Dir.Right);
        for (let t = 0; t < 60 && !s.isOver; t += 1 / 60) {
            s.update(1 / 60);
            if (pick(s)) return pick(s);
        }
        return 0;
    };
    const snakes = [0, 0.5, 1].map((p) => first(p, { snakeEvery: 1, noChaser: true }, (s) => s.snake?.speed ?? 0));
    const chasers = [0, 0.5, 1].map((p) => first(p, {}, (s) => s.chaser?.speed ?? 0));
    assert.ok(snakes[0] > 0 && snakes[0] < snakes[1] && snakes[1] < snakes[2], String(snakes));
    assert.ok(chasers[0] > 0 && chasers[0] < chasers[1] && chasers[1] < chasers[2], String(chasers));
    assert.equal(chasers[2], 22, 'the black chaser reaches 22 tiles/s on the last level');
});

test('endless snakes get faster with each appearance', () => {
    const gen = new EndlessGenerator(9);
    const s = new GameSession(gen.world, { mode: 'endless', darknessSpeed: 0, generator: gen, seed: 1 });
    assert.equal(s.speedProgress(0), 0);
    assert.ok(s.speedProgress(3) < s.speedProgress(6));
    assert.equal(s.speedProgress(ENDLESS_SPEEDUP_APPEARANCES), 1);
    assert.equal(s.speedProgress(ENDLESS_SPEEDUP_APPEARANCES + 5), 1);
});

test('a bomb is harmless while small and blasts its whole 3x3 area', () => {
    const b = new Bomb(5, 5);
    assert.equal(b.phase, 'idle');
    assert.ok(!b.covers(5, 5), 'small bomb does not hurt');
    let blasted = false;
    for (let t = 0; t < BOMB_IDLE + BOMB_WARN + 0.05; t += 1 / 60) blasted = b.update(1 / 60) || blasted;
    assert.ok(blasted);
    assert.equal(b.phase, 'blast');
    assert.ok(b.covers(5, 5) && b.covers(4, 4) && b.covers(6, 6) && b.covers(6.3, 4));
    assert.ok(!b.covers(7, 5) && !b.covers(5, 3), 'outside the 3x3 is safe');
    for (let t = 0; t < BOMB_BLAST; t += 1 / 60) b.update(1 / 60);
    assert.equal(b.phase, 'idle', 'shrinks back after the blast');
    assert.ok(!b.covers(5, 5));
});

test('standing in a blasting bomb room ends the run, passing it while small does not', () => {
    const rows = [
        '#######',
        '#.....#',
        '#.PB..#',
        '#.....#',
        '#######',
    ];
    // Slide straight over the small bomb right away: safe.
    const quick = session(rows);
    quick.move(Dir.Right);
    run(quick, 0.5);
    assert.equal(quick.state, 'playing');
    assert.equal(quick.player.cellX, 5);
    // Stand next to it until it blows up: caught by the 3x3 blast.
    const slow = session(rows);
    run(slow, BOMB_IDLE + BOMB_WARN + 0.2);
    const death = slow.events.find((e) => e.type === 'death');
    assert.ok(death && death.type === 'death' && death.cause === 'bomb');
    assert.ok(slow.events.some((e) => e.type === 'bombBlast'));
});
