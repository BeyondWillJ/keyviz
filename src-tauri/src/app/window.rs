pub fn config_window(window: &tauri::WebviewWindow) {
    window
        .set_always_on_top(true)
        .expect("Failed to set always on top");

    window
        .set_ignore_cursor_events(true)
        .expect("Failed to set ignore cursor events");

    #[cfg(target_os = "windows")]
    {
        windows_topmost::start(
            window
                .hwnd()
                .expect("Failed to get visualization window handle")
                .0 as isize,
        );
    }
    #[cfg(target_os = "macos")]
    {
        if let Ok(Some(monitor)) = window.primary_monitor() {
            let position = monitor.position();
            let size = monitor.size();

            window
                .set_position(tauri::PhysicalPosition {
                    x: position.x,
                    y: position.y,
                })
                .unwrap();
            window
                .set_size(tauri::PhysicalSize {
                    width: size.width,
                    height: size.height,
                })
                .unwrap();
        }

        use cocoa::appkit::{NSWindow, NSWindowCollectionBehavior};
        use cocoa::base::id;

        unsafe {
            let ns_window = window.ns_window().unwrap() as id;
            ns_window.setLevel_(1000);

            ns_window.setCollectionBehavior_(
                NSWindowCollectionBehavior::NSWindowCollectionBehaviorCanJoinAllSpaces,
            );
        }
    }

    window.show().expect("Failed to show window");
}

#[cfg(target_os = "windows")]
pub fn stop_keeping_on_top() {
    windows_topmost::stop();
}

#[cfg(target_os = "windows")]
mod windows_topmost {
    use std::cell::Cell;

    use windows::Win32::{
        Foundation::{HMODULE, HWND},
        UI::{
            Accessibility::{SetWinEventHook, UnhookWinEvent, HWINEVENTHOOK},
            WindowsAndMessaging::{
                GetAncestor, KillTimer, SetTimer, SetWindowPos, EVENT_OBJECT_SHOW,
                EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_MENUPOPUPSTART, GA_ROOT, HWND_TOPMOST,
                OBJID_WINDOW, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOOWNERZORDER, SWP_NOSIZE,
                WINEVENT_OUTOFCONTEXT,
            },
        },
    };

    thread_local! {
        static OVERLAY: Cell<HWND> = Cell::new(HWND(0));
        static HOOKS: Cell<[HWINEVENTHOOK; 2]> = Cell::new([HWINEVENTHOOK(0); 2]);
        static RETRY: Cell<usize> = Cell::new(0);
    }

    fn raise_overlay(hwnd: HWND) -> windows::core::Result<()> {
        unsafe {
            SetWindowPos(
                hwnd,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER,
            )
            .ok()
        }
    }

    unsafe extern "system" fn on_window_event(
        _hook: HWINEVENTHOOK,
        event: u32,
        hwnd: HWND,
        object: i32,
        child: i32,
        _thread: u32,
        _time: u32,
    ) {
        let overlay = OVERLAY.with(Cell::get);
        if overlay.0 == 0 || hwnd == overlay {
            return;
        }
        // Ignore accessibility notifications for individual controls.
        if event == EVENT_OBJECT_SHOW
            && (object != OBJID_WINDOW.0
                || child != 0
                || hwnd.0 == 0
                || GetAncestor(hwnd, GA_ROOT) != hwnd)
        {
            return;
        }

        // Shell popups may finish changing the Z order after the notification.
        // Coalesce each burst into one immediate raise and one delayed check.
        if RETRY.with(Cell::get) == 0 {
            restore();
            RETRY.with(|timer| timer.set(SetTimer(HWND(0), 0, 80, Some(on_retry))));
        }
    }

    unsafe extern "system" fn on_retry(_: HWND, _: u32, id: usize, _: u32) {
        if RETRY.with(Cell::get) == id && id != 0 {
            cancel_retry();
            restore();
        }
    }

    fn cancel_retry() {
        let id = RETRY.with(|timer| timer.replace(0));
        if id != 0 {
            unsafe {
                let _ = KillTimer(HWND(0), id);
            }
        }
    }

    fn restore() {
        OVERLAY.with(|overlay| {
            let hwnd = overlay.get();
            if hwnd.0 != 0 {
                if let Err(error) = raise_overlay(hwnd) {
                    eprintln!("Failed to restore visualization window on top: {error}");
                }
            }
        });
    }

    pub fn start(hwnd: isize) {
        let hwnd = HWND(hwnd);
        raise_overlay(hwnd).expect("Failed to put visualization window on top");
        OVERLAY.with(|overlay| overlay.set(hwnd));

        // Out-of-context events are delivered on this thread's existing Tauri message loop.
        let hooks = [
            (EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_MENUPOPUPSTART),
            (EVENT_OBJECT_SHOW, EVENT_OBJECT_SHOW),
        ]
        .map(|(first, last)| {
            let hook = unsafe {
                SetWinEventHook(
                    first,
                    last,
                    HMODULE(0),
                    Some(on_window_event),
                    0,
                    0,
                    WINEVENT_OUTOFCONTEXT,
                )
            };
            if hook.0 == 0 {
                eprintln!(
                    "Failed to monitor window event {first}: {}",
                    std::io::Error::last_os_error()
                );
            }
            hook
        });
        HOOKS.with(|stored| stored.set(hooks));
    }

    pub fn stop() {
        OVERLAY.with(|overlay| overlay.set(HWND(0)));
        cancel_retry();
        for hook in HOOKS.with(|stored| stored.replace([HWINEVENTHOOK(0); 2])) {
            if hook.0 != 0 && !unsafe { UnhookWinEvent(hook) }.as_bool() {
                eprintln!(
                    "Failed to stop monitoring windows: {}",
                    std::io::Error::last_os_error()
                );
            }
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use windows::{
            core::w,
            Win32::UI::WindowsAndMessaging::{
                CreateWindowExW, DestroyWindow, GetForegroundWindow, GetWindow, GW_HWNDNEXT,
                WINDOW_EX_STYLE, WS_POPUP,
            },
        };

        struct TestWindow(HWND);

        impl TestWindow {
            fn new() -> Self {
                let hwnd = unsafe {
                    CreateWindowExW(
                        WINDOW_EX_STYLE(0),
                        w!("STATIC"),
                        w!(""),
                        WS_POPUP,
                        0,
                        0,
                        1,
                        1,
                        HWND(0),
                        None,
                        HMODULE(0),
                        None,
                    )
                };
                assert_ne!(hwnd.0, 0, "Failed to create test window");
                Self(hwnd)
            }
        }

        impl Drop for TestWindow {
            fn drop(&mut self) {
                unsafe { DestroyWindow(self.0) }.ok().unwrap();
            }
        }

        fn is_above(first: HWND, second: HWND) -> bool {
            let mut current = first;
            while current.0 != 0 {
                if current == second {
                    return true;
                }
                current = unsafe { GetWindow(current, GW_HWNDNEXT) };
            }
            false
        }

        #[test]
        fn foreground_change_restores_topmost_without_activation() {
            let overlay = TestWindow::new();
            let other = TestWindow::new();
            let overlay_hwnd = overlay.0;
            start(overlay_hwnd.0);
            raise_overlay(other.0).unwrap();
            assert!(is_above(other.0, overlay.0));

            unsafe {
                on_window_event(
                    HWINEVENTHOOK(0),
                    EVENT_SYSTEM_FOREGROUND,
                    other.0,
                    0,
                    0,
                    0,
                    0,
                );
            }
            assert!(is_above(overlay.0, other.0));
            assert_ne!(unsafe { GetForegroundWindow() }, overlay.0);

            let timer = RETRY.with(Cell::get);
            assert_ne!(timer, 0);
            raise_overlay(other.0).unwrap();
            unsafe {
                on_window_event(
                    HWINEVENTHOOK(0),
                    EVENT_SYSTEM_MENUPOPUPSTART,
                    other.0,
                    0,
                    0,
                    0,
                    0,
                );
                assert_eq!(RETRY.with(Cell::get), timer);
                on_retry(HWND(0), 0, timer, 0);
            }
            assert!(is_above(overlay.0, other.0));
            assert_eq!(RETRY.with(Cell::get), 0);
            stop();
            HOOKS.with(|hooks| assert!(hooks.get().iter().all(|hook| hook.0 == 0)));
            assert_eq!(RETRY.with(Cell::get), 0);
            OVERLAY.with(|window| assert_eq!(window.get(), HWND(0)));

            raise_overlay(other.0).unwrap();
            unsafe {
                on_window_event(
                    HWINEVENTHOOK(0),
                    EVENT_SYSTEM_FOREGROUND,
                    other.0,
                    0,
                    0,
                    0,
                    0,
                );
            }
            assert!(is_above(other.0, overlay.0));
        }
    }
}
