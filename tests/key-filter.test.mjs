import test from 'node:test';
import assert from 'node:assert/strict';
import { applyKeyPress, applyKeyRelease, applyMouseDrag, shouldIgnoreKeyEvent } from '../src/lib/key-filter.ts';
import { RawKey } from '../src/types/event.ts';

function createSimulator(options = {}) {
    let state = {
        pressedKeys: [],
        groups: [],
        filter: options.filter ?? 'modifiers',
        allowedKeys: options.allowedKeys ?? [RawKey.ControlLeft, RawKey.MetaLeft, RawKey.Alt],
        showEventHistory: options.showEventHistory ?? false,
        maxHistory: options.maxHistory ?? 5,
    };
    let time = 1000;

    return {
        press(key) {
            time += 10;
            const next = applyKeyPress({
                groups: state.groups,
                priorPressedKeys: state.pressedKeys,
                eventName: key,
                filter: state.filter,
                allowedKeys: state.allowedKeys,
                showEventHistory: state.showEventHistory,
                maxHistory: state.maxHistory,
                now: time,
            });
            state.pressedKeys = next.pressedKeys;
            state.groups = next.groups;
            return this;
        },
        release(key) {
            time += 10;
            const next = applyKeyRelease(state.groups, state.pressedKeys, key, time);
            state.pressedKeys = next.pressedKeys;
            state.groups = next.groups;
            return this;
        },
        drag(buttonName = RawKey.Left) {
            time += 10;
            const next = applyMouseDrag({
                groups: state.groups,
                priorPressedKeys: state.pressedKeys,
                buttonName,
                filter: state.filter,
                allowedKeys: state.allowedKeys,
                showEventHistory: state.showEventHistory,
                maxHistory: state.maxHistory,
                now: time,
            });
            state.pressedKeys = next.pressedKeys;
            state.groups = next.groups;
            return this;
        },
        tap(key) {
            return this.press(key).release(key);
        },
        groupNames() {
            return state.groups.map((g) => g.keys.map((k) => k.name));
        },
        groupCounts() {
            return state.groups.map((g) => g.keys.map((k) => [k.name, k.pressedCount]));
        },
        pressedKeys() {
            return [...state.pressedKeys];
        },
    };
}

test('hotkeys mode hides plain typing, uppercase letters, shifted symbols, and standalone Shift', () => {
    const sim = createSimulator();

    // Plain lowercase letters, digits, punctuation, space
    sim.tap(RawKey.KeyA)
        .tap(RawKey.Num1)
        .tap(RawKey.Comma)
        .tap(RawKey.Space);
    assert.deepEqual(sim.groupNames(), []);

    // Standalone Shift (e.g. IME toggle)
    sim.tap(RawKey.ShiftLeft).tap(RawKey.ShiftRight);
    assert.deepEqual(sim.groupNames(), []);

    // Uppercase letter: Shift + A (and fast rollover Shift + A + B)
    sim.press(RawKey.ShiftLeft)
        .tap(RawKey.KeyA)
        .press(RawKey.KeyA)
        .press(RawKey.KeyB)
        .release(RawKey.KeyA)
        .release(RawKey.KeyB)
        .release(RawKey.ShiftLeft);
    assert.deepEqual(sim.groupNames(), []);

    // Shifted symbols: “ / " (Shift + Quote), ! (Shift + 1), ? (Shift + Slash), _ (Shift + Minus)
    for (const key of [
        RawKey.Quote,
        RawKey.Num1,
        RawKey.Num2,
        RawKey.Slash,
        RawKey.Minus,
        RawKey.Equal,
        RawKey.LeftBracket,
        RawKey.RightBracket,
        RawKey.BackSlash,
        RawKey.SemiColon,
        RawKey.Comma,
        RawKey.Dot,
        RawKey.BackQuote,
        RawKey.Space,
    ]) {
        sim.press(RawKey.ShiftLeft).tap(key).release(RawKey.ShiftLeft);
    }
    assert.deepEqual(sim.groupNames(), []);
});

test('hotkeys mode shows standalone action, navigation, editing, and function keys', () => {
    const actionKeys = [
        RawKey.Return,
        RawKey.KpReturn,
        RawKey.Escape,
        RawKey.UpArrow,
        RawKey.DownArrow,
        RawKey.LeftArrow,
        RawKey.RightArrow,
        RawKey.Delete,
        RawKey.Backspace,
        RawKey.Tab,
        RawKey.Insert,
        RawKey.Home,
        RawKey.End,
        RawKey.PageUp,
        RawKey.PageDown,
        RawKey.F1,
        RawKey.F5,
        RawKey.F12,
        RawKey.PrintScreen,
        RawKey.Pause,
        RawKey.CapsLock,
        RawKey.VolumeMute,
    ];

    for (const key of actionKeys) {
        const sim = createSimulator();
        sim.tap(key);
        assert.deepEqual(sim.groupNames(), [[key]], `Expected ${key} to be shown`);
    }
});

test('hotkeys mode backfills deferred Shift when paired with action keys, modifiers, or mouse', () => {
    // Shift + LeftArrow after an earlier Escape
    const sim1 = createSimulator();
    sim1.tap(RawKey.Escape);
    assert.deepEqual(sim1.groupNames(), [[RawKey.Escape]]);

    sim1.press(RawKey.ShiftLeft);
    // Still showing Escape until Shift pairs with a real hotkey/action
    assert.deepEqual(sim1.groupNames(), [[RawKey.Escape]]);

    sim1.press(RawKey.LeftArrow);
    assert.deepEqual(sim1.groupNames(), [[RawKey.ShiftLeft, RawKey.LeftArrow]]);

    // Repeating LeftArrow while holding Shift increments count instead of losing Shift
    sim1.release(RawKey.LeftArrow).press(RawKey.LeftArrow);
    assert.deepEqual(sim1.groupCounts(), [[[RawKey.ShiftLeft, 1], [RawKey.LeftArrow, 2]]]);

    // Typing uppercase A while still holding Shift after releasing LeftArrow does not pollute the group
    sim1.release(RawKey.LeftArrow).tap(RawKey.KeyA).release(RawKey.ShiftLeft);
    assert.deepEqual(sim1.groupCounts(), [[[RawKey.ShiftLeft, 1], [RawKey.LeftArrow, 2]]]);

    // Shift + Enter right after standalone Enter starts a fresh [Shift, Enter] group (not Enter x2)
    const sim2 = createSimulator();
    sim2.tap(RawKey.Return);
    assert.deepEqual(sim2.groupCounts(), [[[RawKey.Return, 1]]]);
    sim2.press(RawKey.ShiftLeft).tap(RawKey.Return).release(RawKey.ShiftLeft);
    assert.deepEqual(sim2.groupCounts(), [[[RawKey.ShiftLeft, 1], [RawKey.Return, 1]]]);

    // Shift pressed before Ctrl + P still shows [Shift, Ctrl, P]
    const sim3 = createSimulator();
    sim3.press(RawKey.ShiftLeft).press(RawKey.ControlLeft).tap(RawKey.KeyP)
        .release(RawKey.ControlLeft).release(RawKey.ShiftLeft);
    assert.deepEqual(sim3.groupNames(), [[RawKey.ShiftLeft, RawKey.ControlLeft, RawKey.KeyP]]);

    // Shift + Mouse click / scroll shows [Shift, Left] / [Shift, ScrollUp], while standalone click stays hidden
    const sim4 = createSimulator();
    sim4.tap(RawKey.Left);
    assert.deepEqual(sim4.groupNames(), []);
    sim4.press(RawKey.ShiftLeft).tap(RawKey.Left).release(RawKey.ShiftLeft);
    assert.deepEqual(sim4.groupNames(), [[RawKey.ShiftLeft, RawKey.Left]]);
    sim4.press(RawKey.ShiftLeft).tap(RawKey.ScrollUp).release(RawKey.ShiftLeft);
    assert.deepEqual(sim4.groupNames(), [[RawKey.ShiftLeft, RawKey.ScrollUp]]);

    // Consecutive released Shift combos start fresh instead of carrying over previous action key
    const sim5 = createSimulator();
    sim5.press(RawKey.ShiftLeft).tap(RawKey.LeftArrow).release(RawKey.ShiftLeft);
    assert.deepEqual(sim5.groupNames(), [[RawKey.ShiftLeft, RawKey.LeftArrow]]);
    sim5.press(RawKey.ShiftLeft).tap(RawKey.Tab).release(RawKey.ShiftLeft);
    assert.deepEqual(sim5.groupNames(), [[RawKey.ShiftLeft, RawKey.Tab]]);

    // Released Ctrl+C followed by Ctrl+V starts a fresh count for Ctrl
    const sim6 = createSimulator();
    sim6.press(RawKey.ControlLeft).tap(RawKey.KeyC).release(RawKey.ControlLeft);
    sim6.press(RawKey.ControlLeft).tap(RawKey.KeyV).release(RawKey.ControlLeft);
    assert.deepEqual(sim6.groupCounts(), [[[RawKey.ControlLeft, 1], [RawKey.KeyV, 1]]]);
});

test('hotkeys mode handles non-Shift shortcuts and fast typing rollover cleanly', () => {
    // Ctrl + Shift + A and Ctrl + Shift + Quote are real shortcuts and must show
    const sim = createSimulator();
    sim.press(RawKey.ControlLeft).press(RawKey.ShiftLeft).tap(RawKey.KeyA)
        .release(RawKey.ShiftLeft).release(RawKey.ControlLeft);
    assert.deepEqual(sim.groupNames(), [[RawKey.ControlLeft, RawKey.ShiftLeft, RawKey.KeyA]]);

    sim.press(RawKey.ControlLeft).press(RawKey.ShiftLeft).tap(RawKey.Quote)
        .release(RawKey.ShiftLeft).release(RawKey.ControlLeft);
    assert.deepEqual(sim.groupNames(), [[RawKey.ControlLeft, RawKey.ShiftLeft, RawKey.Quote]]);

    // Typing rollover: KeyO still held when Enter is pressed -> shows only [Enter], not [O, Enter]
    const rollover = createSimulator();
    rollover.tap(RawKey.Escape);
    rollover.press(RawKey.KeyO).press(RawKey.Return).release(RawKey.KeyO).release(RawKey.Return);
    assert.deepEqual(rollover.groupNames(), [[RawKey.Return]]);

    // Typing rollover into Ctrl + S -> shows [Ctrl, S], not [O, Ctrl, S]
    rollover.press(RawKey.KeyO).press(RawKey.ControlLeft).release(RawKey.KeyO).tap(RawKey.KeyS)
        .release(RawKey.ControlLeft);
    assert.deepEqual(rollover.groupNames(), [[RawKey.ControlLeft, RawKey.KeyS]]);

    // Rollover from Enter into uppercase "Apple" -> only Enter is shown
    const enterThenCaps = createSimulator();
    enterThenCaps.press(RawKey.Return)
        .press(RawKey.ShiftLeft)
        .release(RawKey.Return)
        .tap(RawKey.KeyA)
        .release(RawKey.ShiftLeft)
        .tap(RawKey.KeyP);
    assert.deepEqual(enterThenCaps.groupNames(), [[RawKey.Return]]);
});

test('history mode preserves previous groups when deferred Shift activates', () => {
    const sim = createSimulator({ showEventHistory: true, maxHistory: 5 });
    sim.tap(RawKey.Return);
    sim.press(RawKey.ShiftLeft).tap(RawKey.KeyA).release(RawKey.ShiftLeft); // hidden
    sim.press(RawKey.ShiftLeft).tap(RawKey.Tab).release(RawKey.ShiftLeft);  // visible
    sim.tap(RawKey.Escape);

    assert.deepEqual(sim.groupNames(), [
        [RawKey.Return],
        [RawKey.ShiftLeft, RawKey.Tab],
        [RawKey.Escape],
    ]);
});

test('none and custom filter modes keep their existing behavior', () => {
    assert.equal(shouldIgnoreKeyEvent('none', [], [RawKey.KeyA], RawKey.KeyA), false);
    assert.equal(shouldIgnoreKeyEvent('custom', [RawKey.ControlLeft], [RawKey.KeyA], RawKey.KeyA), true);
    assert.equal(shouldIgnoreKeyEvent('custom', [RawKey.ControlLeft], [RawKey.ControlLeft, RawKey.KeyA], RawKey.KeyA), false);
    assert.equal(shouldIgnoreKeyEvent('custom', [RawKey.Return], [RawKey.Return], RawKey.Return), false);
});

test('mouse drag obeys key filter rules and never pollutes previous groups', () => {
    // Hotkeys mode: standalone drag is hidden and does not append to lingering groups
    const hotkeys = createSimulator({ filter: 'modifiers' });
    hotkeys.press(RawKey.Left).drag(RawKey.Left).release(RawKey.Left);
    assert.deepEqual(hotkeys.groupNames(), []);

    hotkeys.tap(RawKey.Return);
    hotkeys.press(RawKey.Left).drag(RawKey.Left);
    assert.deepEqual(hotkeys.groupNames(), [[RawKey.Return]]);
    assert.deepEqual(hotkeys.pressedKeys(), [RawKey.Left]);
    hotkeys.release(RawKey.Left);

    // Hotkeys mode: Shift + Drag and Ctrl + Drag replace the held mouse button with Drag
    hotkeys.press(RawKey.ShiftLeft).press(RawKey.Left).drag(RawKey.Left);
    assert.deepEqual(hotkeys.groupNames(), [[RawKey.ShiftLeft, RawKey.Drag]]);
    assert.deepEqual(hotkeys.pressedKeys(), [RawKey.ShiftLeft, RawKey.Drag]);
    hotkeys.release(RawKey.Drag).release(RawKey.ShiftLeft);

    hotkeys.press(RawKey.ControlLeft).press(RawKey.Left).drag(RawKey.Left);
    assert.deepEqual(hotkeys.groupNames(), [[RawKey.ControlLeft, RawKey.Drag]]);
    hotkeys.release(RawKey.Drag).release(RawKey.ControlLeft);

    // Hotkeys mode: pressing Left before Shift then dragging backfills Shift + Drag cleanly
    const lateShift = createSimulator({ filter: 'modifiers' });
    lateShift.tap(RawKey.Escape);
    lateShift.press(RawKey.Left).press(RawKey.ShiftLeft).drag(RawKey.Left);
    assert.deepEqual(lateShift.groupNames(), [[RawKey.ShiftLeft, RawKey.Drag]]);
    lateShift.release(RawKey.Drag).release(RawKey.ShiftLeft);

    // Custom mode: Drag allowed without Left starts a fresh group instead of mutating prior group
    const customDragOnly = createSimulator({ filter: 'custom', allowedKeys: [RawKey.Return, RawKey.Drag] });
    customDragOnly.tap(RawKey.Return);
    customDragOnly.press(RawKey.Left).drag(RawKey.Left);
    assert.deepEqual(customDragOnly.groupNames(), [[RawKey.Drag]]);
    customDragOnly.release(RawKey.Drag);

    // Custom mode: Left allowed without Drag keeps Left as a regular hold
    const customLeftOnly = createSimulator({ filter: 'custom', allowedKeys: [RawKey.Left] });
    customLeftOnly.press(RawKey.Left).drag(RawKey.Left);
    assert.deepEqual(customLeftOnly.groupNames(), [[RawKey.Left]]);
    assert.deepEqual(customLeftOnly.pressedKeys(), [RawKey.Left]);
});
