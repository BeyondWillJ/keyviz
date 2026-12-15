import { easeInOutExpo } from "@/lib/utils";
import { useKeyEvent } from "@/stores/key_event";
import { useKeyStyle } from "@/stores/key_style";
import { INDICATOR_WIDTH_RATIO, indicatorOffset, isOnScreen, visibleOffset } from "@/lib/indicator-position";
import { animate, motion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { MouseIndicator } from "./mouse-indicator";
import { platform } from "@tauri-apps/plugin-os";

const MIN_CLICK_DISPLAY_MS = 200;
const isMacos = platform() === "macos";

export const MouseOverlay = () => {
    const wheel = useKeyEvent(state => state.mouse.wheel);
    const pressedMouseButton = useKeyEvent(state => state.pressedMouseButton);
    const style = useKeyStyle(state => state.mouse);
    const animationDuration = Math.min(useKeyStyle(state => state.appearance.animationDuration), 0.25);

    const [show, setShow] = useState(false);

    const indicatorRef = useRef<HTMLDivElement>(null);
    const positionRef = useRef<HTMLDivElement>(null);
    const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const pressTimestampRef = useRef<number | null>(null);

    // Handle minimum display duration for mouse clicks
    useEffect(() => {
        if (pressedMouseButton) {
            // Mouse button pressed - show immediately and record timestamp
            setShow(true);
            pressTimestampRef.current = Date.now();
            // Clear any pending timeout
            if (timeoutRef.current) {
                clearTimeout(timeoutRef.current);
                timeoutRef.current = null;
            }
        } else if (show && pressTimestampRef.current) {
            // Mouse button released - check if minimum duration has passed
            const elapsed = Date.now() - pressTimestampRef.current;

            if (elapsed >= MIN_CLICK_DISPLAY_MS) {
                // Already displayed long enough - hide immediately
                setShow(false);
                pressTimestampRef.current = null;
            } else {
                // Need to maintain visibility for remaining time
                timeoutRef.current = setTimeout(() => {
                    setShow(false);
                    pressTimestampRef.current = null;
                    timeoutRef.current = null;
                }, MIN_CLICK_DISPLAY_MS - elapsed);
            }
        }

        return () => {
            if (timeoutRef.current) {
                clearTimeout(timeoutRef.current);
            }
        };
    }, [pressedMouseButton, show]);

    // Only animate the indicator offset. The pointer and click ring stay live.
    useLayoutEffect(() => {
        const el = positionRef.current;
        if (!el) return;

        const indicator = indicatorRef.current;
        const width = style.indicatorSize * INDICATOR_WIDTH_RATIO;
        const height = style.indicatorSize;
        const auto = style.autoPositionIndicator;
        let x = 0, y = 0;
        let onScreen = true;
        let dx = style.indicatorOffsetX, dy = style.indicatorOffsetY;
        let targetX = dx, targetY = dy;
        let animation: { stop(): void } | undefined;

        const draw = () => {
            if (!indicator) return;
            const left = auto ? visibleOffset(x, window.innerWidth, width, dx) : dx;
            const top = auto ? visibleOffset(y, window.innerHeight, height, dy) : dy;
            indicator.style.transform = `translate3d(${left}px, ${top}px, 0)`;
        };

        const update = (initial = false) => {
            const { mouse } = useKeyEvent.getState();
            const dpr = isMacos ? 1 : window.devicePixelRatio || 1;
            x = mouse.x / dpr;
            y = mouse.y / dpr;
            el.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -50%)`;
            if (!indicator) return;
            // The overlay belongs to one monitor. Do not pin the icon to its
            // edge while the pointer is moving on a different display.
            const visible = !auto || isOnScreen(x, y, window.innerWidth, window.innerHeight);
            if (initial || visible !== onScreen) {
                indicator.hidden = !visible;
                onScreen = visible;
                initial = true;
            }
            if (!visible) {
                animation?.stop();
                return;
            }
            if (auto) {
                const nextX = indicatorOffset(x, window.innerWidth, width, style.indicatorOffsetX, !initial && targetX < 0);
                const nextY = indicatorOffset(y, window.innerHeight, height, style.indicatorOffsetY, !initial && targetY < 0);
                if (initial || nextX !== targetX || nextY !== targetY) {
                    animation?.stop();
                    targetX = nextX;
                    targetY = nextY;
                    const fromX = dx, fromY = dy;
                    if (initial || !animationDuration) {
                        dx = nextX;
                        dy = nextY;
                    } else {
                        animation = animate(0, 1, {
                            duration: Math.min(animationDuration, 0.18),
                            ease: easeInOutExpo,
                            onUpdate: progress => {
                                dx = fromX + (nextX - fromX) * progress;
                                dy = fromY + (nextY - fromY) * progress;
                                draw();
                            },
                        });
                    }
                }
            }
            draw();
        };

        update(true);
        const resize = () => update();
        window.addEventListener("resize", resize);
        const unsubscribe = useKeyEvent.subscribe((state, previous) => {
            if (state.mouse.x !== previous.mouse.x || state.mouse.y !== previous.mouse.y) update();
        });
        return () => {
            animation?.stop();
            window.removeEventListener("resize", resize);
            unsubscribe();
        };
    }, [style, animationDuration]);

    // Logic to determine if we should render anything at all to keep DOM light
    const shouldRender = style.showClicks || style.keepHighlight || style.showIndicator || style.keepIndicator;
    if (!shouldRender) return null;


    return (
        <div className="absolute top-0 left-0 w-full h-full pointer-events-none overflow-hidden">
            <div
                ref={positionRef}
                className="absolute top-0 left-0 will-change-transform"
                style={{
                    width: style.size,
                    height: style.size,
                }}
            >
                {style.showClicks && (
                    <motion.div
                        className="w-full h-full"
                        initial={false}
                        animate={{
                            opacity: show || style.keepHighlight ? 1 : 0,
                            scale: show ? 0.5 : 1.0,
                            borderWidth: style.size / 20,
                        }}
                        style={{
                            borderColor: style.color,
                            borderStyle: "solid",
                            borderRadius: "50%",
                        }}
                        transition={{
                            duration: animationDuration,
                            ease: easeInOutExpo,
                        }}
                    />
                )}

                {style.showIndicator &&
                    <motion.div
                        className="absolute left-1/2 top-1/2"
                        animate={{ opacity: show || style.keepIndicator || wheel !== 0 ? 1 : 0 }}
                        transition={{ duration: 0.2 }}
                    >
                        <div ref={indicatorRef}>
                            <MouseIndicator />
                        </div>
                    </motion.div>
                }
            </div>
        </div>
    );
};