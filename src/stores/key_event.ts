import { applyKeyPress, applyKeyRelease, applyMouseDrag, KeyFilterMode, KeyGroup, shouldIgnoreKeyEvent } from "@/lib/key-filter";
import { EventPayload, MappedKeys, MouseButton, MouseButtonEvent, MouseMoveEvent, MouseWheelEvent, RawKey, RawKeyEvent } from "@/types/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { createJSONStorage, persist } from "zustand/middleware";
import { tauriStorage } from "./storage";
import { createSyncedStore } from "./sync";


export const KEY_EVENT_STORE = "key_event_store";
const SCROLL_LINGER_MS = 300;

export interface KeyEventState {
    // ───────────── physical state ─────────────
    pressedKeys: string[];
    pressedMouseButton: MouseButton | null;
    mouse: {
        x: number;
        y: number;
        wheel: number;
        lastScrollAt?: number;
        dragStart?: { x: number; y: number; };
        dragging: boolean;
    };
    // ───────────── visual state ─────────────
    settingsOpen: boolean;
    groups: KeyGroup[];
    // ───────────── config ─────────────
    dragThreshold: number;
    filter: KeyFilterMode;
    allowedKeys: string[];
    showEventHistory: boolean;
    maxHistory: number;
    showMouseEvents: boolean;
    lingerDurationMs: number;
    toggleShortcut: string[];
}

interface KeyEventActions {
    // ───────────── setters ─────────────
    setDragThreshold(value: KeyEventState["dragThreshold"]): void;
    setFilter(value: KeyEventState["filter"]): void;
    setAllowedKeys(keys: KeyEventState["allowedKeys"]): void;
    setShowEventHistory(value: KeyEventState["showEventHistory"]): void;
    setMaxHistory(value: KeyEventState["maxHistory"]): void;
    setShowMouseEvents(value: KeyEventState["showMouseEvents"]): void;
    setLingerDurationMs(value: KeyEventState["lingerDurationMs"]): void;
    setToggleShortcut(value: KeyEventState["toggleShortcut"]): void;
    // ───────────── event actions ─────────────
    onEvent(event: EventPayload): void;
    onKeyPress(event: RawKeyEvent): void;
    ignoreEvent(pressedKeys: string[]): boolean;
    onKeyRelease(event: RawKeyEvent): void;
    onMouseMove(event: MouseMoveEvent): void;
    onMouseButtonPress(event: MouseButtonEvent): void;
    onMouseButtonRelease(event: MouseButtonEvent): void;
    onMouseWheel(event: MouseWheelEvent): void;
    tick(): void;
}

export type KeyEventStore = KeyEventState & KeyEventActions;

const createKeyEventStore = createSyncedStore<KeyEventStore>(
    KEY_EVENT_STORE,
    (set, get) => ({
        pressedKeys: <string[]>[],
        pressedMouseButton: null,
        mouse: { x: 0, y: 0, wheel: 0, dragging: false },
        groups: <KeyGroup[]>[],
        listening: true,
        settingsOpen: false,
        dragThreshold: 50,
        filter: "modifiers",
        allowedKeys: [
            RawKey.ControlLeft,
            RawKey.MetaLeft,
            RawKey.Alt
        ],
        showEventHistory: false,
        maxHistory: 5,
        showMouseEvents: true,
        lingerDurationMs: 5_000,
        toggleShortcut: [RawKey.ShiftLeft, RawKey.F10],

        setDragThreshold(value: number) {
            set({ dragThreshold: value });
        },
        setFilter(value: "none" | "modifiers" | "custom") {
            set({ filter: value });
        },
        setAllowedKeys(keys: string[]) {
            set({ allowedKeys: keys });
        },
        setShowEventHistory(value: boolean) {
            set({ showEventHistory: value });
        },
        setShowMouseEvents(value: boolean) {
            set({ showMouseEvents: value });
        },
        setMaxHistory(value: number) {
            set({ maxHistory: value });
        },
        setLingerDurationMs(value: number) {
            set({ lingerDurationMs: value });
        },
        setToggleShortcut(value: string[]) {
            set({ toggleShortcut: value });
        },
        onEvent(event: EventPayload) {
            const state = get();
            switch (event.type) {
                case "KeyEvent":
                    if (!MappedKeys.has(event.name)) return;
                    if (event.pressed) {
                        state.onKeyPress(event);
                    } else {
                        state.onKeyRelease(event);
                    }
                    break;

                case "MouseMoveEvent":
                    state.onMouseMove(event);
                    break;

                case "MouseButtonEvent":
                    if (event.button === "Other") return;
                    if (event.pressed) {
                        state.onMouseButtonPress(event);
                    } else {
                        state.onMouseButtonRelease(event);
                    }
                    break;

                case "MouseWheelEvent":
                    if (!state.showMouseEvents) return;
                    state.onMouseWheel(event);
                    break;
            }
        },
        onKeyPress(event: RawKeyEvent) {
            const state = get();
            const result = applyKeyPress({
                groups: state.groups,
                priorPressedKeys: state.pressedKeys,
                eventName: event.name,
                filter: state.filter,
                allowedKeys: state.allowedKeys,
                showEventHistory: state.showEventHistory,
                maxHistory: state.maxHistory,
            });
            set(result);
        },
        ignoreEvent(pressedKeys) {
            const state = get();
            return shouldIgnoreKeyEvent(state.filter, state.allowedKeys, pressedKeys);
        },
        onKeyRelease(event: RawKeyEvent) {
            const state = get();
            const result = applyKeyRelease(state.groups, state.pressedKeys, event.name);
            set(result);
        },
        onMouseMove(event: MouseMoveEvent) {
            const state = get();
            const mouse = { ...state.mouse };
            // update position
            mouse.x = event.x;
            mouse.y = event.y;
            // check dragging
            if (state.showMouseEvents && mouse.dragStart && !mouse.dragging) {
                const dx = mouse.x - mouse.dragStart.x;
                const dy = mouse.y - mouse.dragStart.y;
                const dragDistance = Math.hypot(dx, dy);

                if (dragDistance > state.dragThreshold) {
                    mouse.dragging = true;

                    const result = applyMouseDrag({
                        groups: state.groups,
                        priorPressedKeys: state.pressedKeys,
                        buttonName: state.pressedMouseButton?.toString(),
                        filter: state.filter,
                        allowedKeys: state.allowedKeys,
                        showEventHistory: state.showEventHistory,
                        maxHistory: state.maxHistory,
                    });

                    set({ mouse, ...result });
                    return;
                }
            }
            set({ mouse });
        },
        onMouseButtonPress(event: MouseButtonEvent) {
            const state = get();
            // set drag start position
            const mouse = {
                ...state.mouse,
                dragStart: { x: state.mouse.x, y: state.mouse.y },
            };

            // simulate mouse button press as key
            if (state.showMouseEvents) {
                state.onKeyPress({ type: "KeyEvent", name: event.button.toString(), pressed: true });
            }

            set({
                pressedMouseButton: event.button,
                mouse
            });
        },
        onMouseButtonRelease(event: MouseButtonEvent) {
            const state = get();
            // reset drag state
            const mouse = {
                ...state.mouse,
                dragging: false,
                dragStart: undefined
            };

            if (state.showMouseEvents) {
                // check if drag was visualized
                if (state.mouse.dragging && state.pressedKeys.includes("Drag")) {
                    // simulate drag release as key
                    state.onKeyRelease({ type: "KeyEvent", name: "Drag", pressed: false });
                } else {
                    // simulate mouse button release as key
                    state.onKeyRelease({ type: "KeyEvent", name: event.button.toString(), pressed: false });
                }
            }

            set({
                pressedMouseButton: null,
                mouse
            });
        },
        onMouseWheel(event: MouseWheelEvent) {
            // bug: history mode, ctrl + scroll, scroll
            const state = get();
            const wheel = Math.sign(event.delta_y);

            if (wheel === 0) return;

            const raw_key = wheel > 0 ? RawKey.ScrollUp : RawKey.ScrollDown;
            const previous_raw_key = state.mouse.wheel > 0 ? RawKey.ScrollUp : RawKey.ScrollDown;

            if (
                state.showMouseEvents &&
                state.mouse.wheel !== 0 &&
                state.mouse.wheel !== wheel &&
                state.pressedKeys.includes(previous_raw_key)
            ) {
                state.onKeyRelease({ type: "KeyEvent", name: previous_raw_key, pressed: false });
            }

            // update mouse wheel state
            const mouse = {
                ...state.mouse,
                wheel, // -1 for down, 1 for up
                lastScrollAt: Date.now()
            };
            // simulate mouse wheel as key press
            if (state.showMouseEvents && !get().pressedKeys.includes(raw_key)) {
                state.onKeyPress({ type: "KeyEvent", name: raw_key, pressed: true });
            }

            set({ mouse });
        },
        tick() {
            // todo: remove pressed keys with unsually long linger duration
            const state = get();
            const now = Date.now();
            let notify = false;

            const groups = <KeyGroup[]>[];

            // handle scroll linger
            if (state.mouse.lastScrollAt && now - state.mouse.lastScrollAt > SCROLL_LINGER_MS) {
                if (state.pressedKeys.includes(RawKey.ScrollUp)) {
                    state.onKeyRelease({ type: "KeyEvent", name: RawKey.ScrollUp, pressed: false });
                }
                if (state.pressedKeys.includes(RawKey.ScrollDown)) {
                    state.onKeyRelease({ type: "KeyEvent", name: RawKey.ScrollDown, pressed: false });
                }
                set({ mouse: { ...state.mouse, wheel: 0, lastScrollAt: undefined } });
            }

            // don't remove keys while styling
            if (state.settingsOpen) return;

            // remove keys that have exceeded linger duration
            for (const group of state.groups) {
                const updatedKeys = group.keys.filter((key) => {
                    if (group.archivedAt === undefined && !key.released && state.pressedKeys.includes(key.name)) {
                        return true;
                    }

                    const lastActivity = Math.max(key.lastPressedAt, group.archivedAt ?? 0);
                    return now - lastActivity < state.lingerDurationMs;
                });

                if (updatedKeys.length !== group.keys.length) {
                    notify = true;
                }
                if (updatedKeys.length > 0) {
                    groups.push({ keys: updatedKeys, createdAt: group.createdAt, archivedAt: group.archivedAt });
                }
            }

            if (notify) {
                set({ groups });
            }
        }
    }),
    (config) => persist(config, {
        name: KEY_EVENT_STORE,
        storage: createJSONStorage(() => tauriStorage),
        partialize: (state) => {
            const { pressedKeys, pressedMouseButton, mouse, groups, settingsOpen, ...persistedState } = state;
            return persistedState;
        },
    }),
);

export const useKeyEvent = createKeyEventStore(getCurrentWindow().label === "settings");