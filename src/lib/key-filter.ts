import { KeyEvent, MODIFIERS, RawKey } from "../types/event.ts";

export type KeyFilterMode = "none" | "modifiers" | "custom";

export interface KeyGroup {
    keys: KeyEvent[];
    createdAt: number;
    archivedAt?: number;
}

export const SHIFT_KEYS = new Set<string>([
    RawKey.ShiftLeft,
    RawKey.ShiftRight,
]);

export const HOTKEY_MODIFIERS = new Set<string>([
    RawKey.ControlLeft,
    RawKey.ControlRight,
    RawKey.Alt,
    RawKey.MetaLeft,
    RawKey.MetaRight,
    RawKey.Function,
]);

// Standalone action, navigation, editing, function, and system keys that viewers
// cannot easily infer from on-screen text output alone.
export const ACTION_KEYS = new Set<string>([
    // Function keys
    RawKey.F1,
    RawKey.F2,
    RawKey.F3,
    RawKey.F4,
    RawKey.F5,
    RawKey.F6,
    RawKey.F7,
    RawKey.F8,
    RawKey.F9,
    RawKey.F10,
    RawKey.F11,
    RawKey.F12,
    // Control / editing
    RawKey.Return,
    RawKey.KpReturn,
    RawKey.Escape,
    RawKey.Delete,
    RawKey.Backspace,
    RawKey.Tab,
    RawKey.Insert,
    // Navigation & arrows
    RawKey.UpArrow,
    RawKey.DownArrow,
    RawKey.LeftArrow,
    RawKey.RightArrow,
    RawKey.Home,
    RawKey.End,
    RawKey.PageUp,
    RawKey.PageDown,
    // System / lock / media
    RawKey.PrintScreen,
    RawKey.Pause,
    RawKey.CapsLock,
    RawKey.ScrollLock,
    RawKey.NumLock,
    RawKey.VolumeUp,
    RawKey.VolumeDown,
    RawKey.VolumeMute,
]);

export const MOUSE_KEYS = new Set<string>([
    RawKey.Left,
    RawKey.Middle,
    RawKey.Right,
    RawKey.Back,
    RawKey.Forward,
    RawKey.Drag,
    RawKey.ScrollUp,
    RawKey.ScrollDown,
]);

export function shouldIgnoreKeyEvent(
    filter: KeyFilterMode,
    allowedKeys: string[],
    pressedKeys: string[],
    eventName: string = pressedKeys[pressedKeys.length - 1] ?? "",
): boolean {
    if (filter === "none") {
        return false;
    }

    if (filter === "custom") {
        return !allowedKeys.includes(pressedKeys[0]);
    }

    // "modifiers" (Hotkeys) mode:
    // 1. Any non-Shift modifier (Ctrl, Alt, Meta/Win/Cmd, Function) starts/keeps a shortcut chord.
    if (pressedKeys.some((key) => HOTKEY_MODIFIERS.has(key))) {
        return false;
    }

    // 2. Action/navigation/function keys always show (standalone or combined with Shift).
    if (ACTION_KEYS.has(eventName)) {
        return false;
    }

    // 3. Shift + mouse action (e.g. Shift+Click, Shift+Scroll, Shift+Drag) is a shortcut, not typing.
    if (MOUSE_KEYS.has(eventName) && pressedKeys.some((key) => SHIFT_KEYS.has(key))) {
        return false;
    }

    // Everything else — plain typing, Shift alone (deferred), Shift + letters/digits/symbols/Space,
    // and standalone mouse clicks — is hidden from the keycap overlay.
    return true;
}

export interface KeyPressInput {
    groups: KeyGroup[];
    priorPressedKeys: string[];
    eventName: string;
    filter: KeyFilterMode;
    allowedKeys: string[];
    showEventHistory: boolean;
    maxHistory: number;
    now?: number;
}

export interface KeyPressResult {
    pressedKeys: string[];
    groups: KeyGroup[];
}

export function applyKeyPress({
    groups,
    priorPressedKeys,
    eventName,
    filter,
    allowedKeys,
    showEventHistory,
    maxHistory,
    now = Date.now(),
}: KeyPressInput): KeyPressResult {
    // 0. track physical state
    const pressedKeys = priorPressedKeys.includes(eventName)
        ? [...priorPressedKeys]
        : [...priorPressedKeys, eventName];

    // 1. filter event
    if (shouldIgnoreKeyEvent(filter, allowedKeys, pressedKeys, eventName)) {
        return { pressedKeys, groups };
    }

    let nextGroups = [...groups];
    const last = nextGroups.length - 1;
    const activeGroup = last >= 0 ? nextGroups[last] : undefined;
    const key = new KeyEvent(eventName);
    key.lastPressedAt = now;

    // In hotkeys mode, Shift is deferred until paired with a non-Shift modifier,
    // an action key, or a mouse action. Collect held modifiers so they are backfilled
    // when the chord becomes visible.
    const heldModifiers = filter === "modifiers"
        ? priorPressedKeys.filter((k) => k !== eventName && MODIFIERS.has(k))
        : [];

    const isHeldInGroup = (gKey: KeyEvent) => !gKey.released && priorPressedKeys.includes(gKey.name);

    const missingHeldModifiers = activeGroup
        ? heldModifiers.filter((k) => !activeGroup.keys.some((gKey) => gKey.name === k && !gKey.released))
        : heldModifiers;

    const hasActivePriorKey = activeGroup
        ? activeGroup.keys.some(isHeldInGroup)
        : false;

    // 2. check if pressed again in the current group
    const existingKey = activeGroup && missingHeldModifiers.length === 0
        ? activeGroup.keys.find((gKey) => gKey.name === key.name)
        : undefined;

    if (existingKey && (activeGroup!.keys.length === 1 || hasActivePriorKey)) {
        // history mode, add new group for multi-key repeat
        if (showEventHistory && activeGroup!.keys.length > 1) {
            nextGroups[last] = { ...activeGroup!, archivedAt: now };
            const groupKeys: KeyEvent[] = [];
            activeGroup!.keys.forEach((gKey) => {
                if (gKey.name === key.name || isHeldInGroup(gKey)) {
                    const nextKey = new KeyEvent(gKey.name);
                    nextKey.lastPressedAt = now;
                    groupKeys.push(nextKey);
                }
            });
            nextGroups.push({ keys: groupKeys, createdAt: showEventHistory ? now : 0 });
        }
        // replace mode, only currently pressed keys
        // or history mode, last group has only this key
        else {
            const groupKeys: KeyEvent[] = [];
            activeGroup!.keys.forEach((gKey) => {
                if (gKey.name === key.name) {
                    existingKey.press(now);
                    groupKeys.push(existingKey);
                } else if (isHeldInGroup(gKey)) {
                    groupKeys.push(gKey);
                }
            });
            nextGroups[last] = { ...activeGroup!, keys: groupKeys };
        }
    }
    // 3. add to group or start a new group
    else {
        const createdAt = showEventHistory ? now : 0;
        const startNewGroup = last < 0 || missingHeldModifiers.length > 0 || !hasActivePriorKey;

        if (startNewGroup) {
            const groupKeys = [
                ...heldModifiers.map((name) => {
                    const modKey = new KeyEvent(name);
                    modKey.lastPressedAt = now;
                    return modKey;
                }),
                key,
            ];
            if (showEventHistory) {
                if (last >= 0) {
                    nextGroups[last] = { ...nextGroups[last], archivedAt: createdAt };
                }
                nextGroups.push({ keys: groupKeys, createdAt });
            } else {
                nextGroups = [{ keys: groupKeys, createdAt }];
            }
        }
        // key combination continuing active group
        else {
            if (showEventHistory && activeGroup!.keys.some((gKey) => !isHeldInGroup(gKey))) {
                // history mode, partial combination, add new group
                nextGroups[last] = { ...activeGroup!, archivedAt: createdAt };
                const groupKeys = activeGroup!.keys.filter(isHeldInGroup).map((gKey) => {
                    const nextKey = new KeyEvent(gKey.name);
                    nextKey.lastPressedAt = now;
                    return nextKey;
                });
                groupKeys.push(key);
                nextGroups.push({ keys: groupKeys, createdAt });
            } else {
                nextGroups[last] = { ...activeGroup!, keys: [...activeGroup!.keys, key] };
            }
        }
    }

    // ensure max history
    if (showEventHistory && nextGroups.length > maxHistory) {
        nextGroups = nextGroups.slice(nextGroups.length - maxHistory);
    }

    return { pressedKeys, groups: nextGroups };
}

export function applyKeyRelease(
    groups: KeyGroup[],
    priorPressedKeys: string[],
    eventName: string,
    now: number = Date.now(),
): KeyPressResult {
    const pressedKeys = priorPressedKeys.filter((keyName) => keyName !== eventName);

    const nextGroups = [...groups];
    const last = nextGroups.length - 1;
    const kIndex = last >= 0 ? nextGroups[last].keys.findIndex((key) => key.name === eventName) : -1;

    if (kIndex >= 0 && !nextGroups[last].keys[kIndex].released) {
        nextGroups[last].keys[kIndex].release(now);
        return { pressedKeys, groups: nextGroups };
    }

    return { pressedKeys, groups };
}

export interface MouseDragInput {
    groups: KeyGroup[];
    priorPressedKeys: string[];
    buttonName?: string;
    filter: KeyFilterMode;
    allowedKeys: string[];
    showEventHistory: boolean;
    maxHistory: number;
    now?: number;
}

export function applyMouseDrag({
    groups,
    priorPressedKeys,
    buttonName,
    filter,
    allowedKeys,
    showEventHistory,
    maxHistory,
    now = Date.now(),
}: MouseDragInput): KeyPressResult {
    const priorWithoutButton = buttonName
        ? priorPressedKeys.filter((keyName) => keyName !== buttonName)
        : [...priorPressedKeys];

    const candidatePressedKeys = priorWithoutButton.includes(RawKey.Drag)
        ? [...priorWithoutButton]
        : [...priorWithoutButton, RawKey.Drag];

    if (shouldIgnoreKeyEvent(filter, allowedKeys, candidatePressedKeys, RawKey.Drag)) {
        return { pressedKeys: priorPressedKeys, groups };
    }

    const last = groups.length - 1;
    const activeGroup = last >= 0 ? groups[last] : undefined;
    const dragKeyIndex = buttonName && activeGroup
        ? activeGroup.keys.findIndex((gKey) => gKey.name === buttonName && !gKey.released)
        : -1;

    if (dragKeyIndex >= 0 && activeGroup) {
        const nextGroups = [...groups];
        const dragKey = new KeyEvent(RawKey.Drag);
        dragKey.lastPressedAt = now;
        const updatedKeys = [...activeGroup.keys];
        updatedKeys.splice(dragKeyIndex, 1, dragKey);
        nextGroups[last] = {
            ...activeGroup,
            keys: updatedKeys,
        };
        return { pressedKeys: candidatePressedKeys, groups: nextGroups };
    }

    return applyKeyPress({
        groups,
        priorPressedKeys: priorWithoutButton,
        eventName: RawKey.Drag,
        filter,
        allowedKeys,
        showEventHistory,
        maxHistory,
        now,
    });
}
