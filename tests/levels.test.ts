import test from 'node:test';
import assert from 'node:assert/strict';
import { LEVEL_COUNT, getLevel, levelSummary } from '../assets/scripts/logic/levels';
import { parseLevel } from '../assets/scripts/logic/level-parser';
import { analyzeReachability } from '../assets/scripts/logic/solver';
import { Item } from '../assets/scripts/logic/types';

test('there are 1000 levels and every level number gets the same level each time', () => {
    assert.equal(LEVEL_COUNT, 1000);
    assert.deepEqual(getLevel(499), getLevel(499));
    assert.equal(levelSummary(499).name, getLevel(499).name);
    assert.equal(levelSummary(500).dark, !!getLevel(500).darkness);
});

for (let i = 0; i < LEVEL_COUNT; i++) {
    const def = getLevel(i);
    test(`level ${i + 1} "${def.name}" is completable with all 3 stars`, () => {
        const world = parseLevel(def);
        assert.ok(world.exit, 'level must have an exit');
        assert.equal(world.countItems(Item.Star), 3, 'level must have exactly 3 stars');
        assert.equal(world.grid.width, 11, 'levels are 11 tiles wide to fit the screen');

        const reach = analyzeReachability(world);
        assert.ok(reach.exitReached, 'exit must be reachable without touching spikes');
        world.items.forEach((item, key) => {
            if (item === Item.Star) assert.ok(reach.passed.has(key), `star at key ${key} must be reachable`);
        });
    });
}
