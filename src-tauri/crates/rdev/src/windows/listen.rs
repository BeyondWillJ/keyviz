use crate::{
    rdev::{Event, ListenError},
    windows::common::{
        convert, get_scan_code, set_key_hook, set_mouse_hook, HookError, KEYBOARD_HOOK,
    },
};
use std::{os::raw::c_int, ptr::null_mut, time::SystemTime};
use winapi::{
    shared::{
        basetsd::ULONG_PTR,
        minwindef::{LPARAM, LRESULT, WPARAM},
    },
    um::winuser::{
        CallNextHookEx, GetMessageA, KillTimer, SetTimer, UnhookWindowsHookEx, HC_ACTION, MSG,
        PKBDLLHOOKSTRUCT, PMOUSEHOOKSTRUCT, WM_TIMER,
    },
};

static mut GLOBAL_CALLBACK: Option<Box<dyn FnMut(Event)>> = None;

impl From<HookError> for ListenError {
    fn from(error: HookError) -> Self {
        match error {
            HookError::Mouse(code) => ListenError::MouseHookError(code),
            HookError::Key(code) => ListenError::KeyHookError(code),
        }
    }
}

unsafe fn raw_callback(
    code: c_int,
    param: WPARAM,
    lpdata: LPARAM,
    f_get_extra_data: impl FnOnce(isize) -> ULONG_PTR,
) -> LRESULT {
    if code == HC_ACTION {
        let (opt, code) = convert(param, lpdata);
        if let Some(event_type) = opt {
            let event = Event {
                event_type,
                time: SystemTime::now(),
                unicode: None,
                platform_code: code as _,
                position_code: get_scan_code(lpdata),
                usb_hid: 0,
                extra_data: f_get_extra_data(lpdata),
            };
            if let Some(callback) = &mut GLOBAL_CALLBACK {
                callback(event);
            }
        }
    }
    CallNextHookEx(null_mut(), code, param, lpdata)
}

unsafe extern "system" fn raw_callback_mouse(code: i32, param: usize, lpdata: isize) -> isize {
    raw_callback(code, param, lpdata, |data: isize| unsafe {
        (*(data as PMOUSEHOOKSTRUCT)).dwExtraInfo
    })
}

unsafe extern "system" fn raw_callback_keyboard(code: i32, param: usize, lpdata: isize) -> isize {
    raw_callback(code, param, lpdata, |data: isize| unsafe {
        (*(data as PKBDLLHOOKSTRUCT)).dwExtraInfo
    })
}

pub fn listen<T>(callback: T) -> Result<(), ListenError>
where
    T: FnMut(Event) + 'static,
{
    listen_with_refresh(callback, None)
}

/// Run the optional refresh check on the hook's own message thread.
pub fn listen_with_refresh<T>(
    callback: T,
    mut refresh: Option<&mut dyn FnMut() -> bool>,
) -> Result<(), ListenError>
where
    T: FnMut(Event) + 'static,
{
    unsafe {
        GLOBAL_CALLBACK = Some(Box::new(callback));
        set_key_hook(raw_callback_keyboard)?;
        if !crate::keyboard_only() {
            set_mouse_hook(raw_callback_mouse)?;
        }

        let timer = if refresh.is_some() {
            SetTimer(null_mut(), 0, 250, None)
        } else {
            0
        };
        let mut msg: MSG = std::mem::zeroed();
        while GetMessageA(&mut msg, null_mut(), 0, 0) > 0 {
            if timer != 0
                && msg.message == WM_TIMER
                && msg.wParam == timer
                && refresh.as_mut().is_some_and(|check| check())
            {
                // Keep the original hook if installing its replacement fails.
                let old = KEYBOARD_HOOK;
                if set_key_hook(raw_callback_keyboard).is_ok() {
                    UnhookWindowsHookEx(old);
                }
            }
        }
        if timer != 0 {
            KillTimer(null_mut(), timer);
        }
    }
    Ok(())
}
