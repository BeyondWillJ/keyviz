use windows::Win32::{
    Foundation::RECT,
    Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST},
    UI::WindowsAndMessaging::{GetClassNameW, GetClientRect, GetForegroundWindow},
};

// Fullscreen Remote Desktop can install its own keyboard hook after Keyviz.
// Refresh once per activation so our existing listener sees the chord before
// mstsc handles it. Events still pass through to the original destination.
pub(super) fn listen(callback: impl FnMut(rdev::Event) + 'static) -> Result<(), rdev::ListenError> {
    let mut previous = None;
    rdev::listen_with_refresh(
        callback,
        Some(&mut || entered(&mut previous, fullscreen_client())),
    )
}

fn entered(previous: &mut Option<isize>, current: Option<isize>) -> bool {
    let changed = *previous != current;
    *previous = current;
    changed && current.is_some()
}

fn fullscreen_client() -> Option<isize> {
    unsafe {
        let window = GetForegroundWindow();
        let mut class = [0; 64];
        let len = GetClassNameW(window, &mut class) as usize;
        if !class[..len]
            .iter()
            .copied()
            .eq("TscShellContainerClass".encode_utf16())
        {
            return None;
        }
        let mut client = RECT::default();
        let mut info = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        let monitor = MonitorFromWindow(window, MONITOR_DEFAULTTONEAREST);
        if !GetClientRect(window, &mut client).as_bool()
            || !GetMonitorInfoW(monitor, &mut info).as_bool()
        {
            return None;
        }
        covers_monitor(client, info.rcMonitor).then_some(window.0)
    }
}

fn covers_monitor(client: RECT, monitor: RECT) -> bool {
    client.right - client.left >= monitor.right - monitor.left
        && client.bottom - client.top >= monitor.bottom - monitor.top
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refresh_only_on_activation_or_switching_sessions() {
        let mut previous = None;
        let events = [None, Some(1), Some(1), Some(2), None, Some(2)];
        assert_eq!(
            events.map(|client| entered(&mut previous, client)),
            [false, true, false, true, false, true]
        );
    }

    #[test]
    fn distinguish_maximized_and_fullscreen_on_a_secondary_monitor() {
        let monitor = RECT {
            left: -1920,
            top: 0,
            right: 0,
            bottom: 1080,
        };
        let full = RECT {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1080,
        };
        assert!(covers_monitor(full, monitor));
        assert!(!covers_monitor(
            RECT {
                bottom: 1040,
                ..full
            },
            monitor
        ));
        assert!(!covers_monitor(
            RECT {
                right: 1800,
                ..full
            },
            monitor
        ));
    }
}
