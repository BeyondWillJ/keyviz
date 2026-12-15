const RETURN_MARGIN = 12;
export const INDICATOR_WIDTH_RATIO = 0.92;

export function isOnScreen(x: number, y: number, width: number, height: number) {
    return x >= 0 && x < width && y >= 0 && y < height;
}

// Evaluate each axis independently. Negative offsets mean left or above.
export function indicatorOffset(pointer: number, extent: number, size: number, offset: number, flipped: boolean) {
    const gap = Math.abs(offset);
    const before = pointer - size;
    const after = extent - pointer - size;
    const preferBefore = after < gap + (flipped ? RETURN_MARGIN : 0);
    if (preferBefore && (before >= gap || (after < gap && before > after))) {
        return -Math.min(gap, Math.max(0, before)) - size;
    }
    return Math.min(gap, Math.max(0, after));
}

// Clamp intermediate animation frames too, including abrupt pointer jumps.
export function visibleOffset(pointer: number, extent: number, size: number, offset: number) {
    return Math.max(-pointer, Math.min(offset, extent - size - pointer));
}
