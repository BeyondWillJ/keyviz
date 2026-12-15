import test from 'node:test';
import assert from 'node:assert/strict';
import { indicatorOffset, isOnScreen, visibleOffset } from '../src/lib/indicator-position.ts';

test('prefer right/below, flip at the edge and leave a return margin', () => {
    const at = (x, flipped = false) => indicatorOffset(x, 800, 50, -40, flipped);
    assert.equal(at(710), 40);
    assert.equal(at(711), -90);
    assert.equal(at(710, true), -90);
    assert.equal(at(699, true), -90);
    assert.equal(at(698, true), 40);
});

test('keep the icon visible during rapid moves, including oversized gaps', () => {
    for (const size of [46, 50, 90.5]) {
        for (const gap of [0, -12, 50, 2000]) {
            for (let x = 0; x <= 800; x++) {
                const offset = indicatorOffset(x, 800, size, gap, true);
                assert.ok(x + offset >= 0 && x + offset + size <= 800);
                for (const frame of [-100, 0, 100]) {
                    const left = x + visibleOffset(x, 800, size, frame);
                    assert.ok(left >= 0 && left + size <= 800);
                }
            }
        }
    }
});

test('hide the indicator when the pointer leaves the selected display', () => {
    assert.equal(isOnScreen(0, 0, 800, 600), true);
    assert.equal(isOnScreen(799.5, 599.5, 800, 600), true);
    for (const [x, y] of [[-1, 0], [0, -1], [800, 0], [0, 600]]) {
        assert.equal(isOnScreen(x, y, 800, 600), false);
    }
});
