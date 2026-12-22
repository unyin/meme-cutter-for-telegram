//! Scrolls and pinches, labelled with the device they came from (spec 5.2).
//!
//! A web page can't tell a wheel mouse from a trackpad: WebKit hides the gesture phase. So on macOS a local
//! event monitor reads it here and sends every scroll to the webview, which acts on those over the Canvas
//! and ignores its own wheel events there. Other systems have no monitor; the webview guesses instead.

use serde::Serialize;
use ts_rs::TS;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum ScrollSource {
    /// A wheel mouse, smooth-scrolling ones included.
    Wheel,
    /// A trackpad or Magic Mouse.
    Touch,
    Pinch,
}

/// Sent to the webview as the `scroll` event.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Scroll {
    pub source: ScrollSource,
    /// How far the content should move, in CSS pixels. 0 for a pinch.
    pub dx: f64,
    pub dy: f64,
    /// How much to zoom in (above 0) or out if this one zooms, in wheel notches.
    pub notches: f64,
    /// Cmd is held: always zoom.
    pub cmd: bool,
}

/// Scroll distance that counts as one wheel notch when a device reports pixels.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
const PIXELS_PER_NOTCH: f64 = 10.0;
/// Fast wheels report many lines at once; more than this per event would make the zoom leap.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
const MAX_NOTCHES: f64 = 3.0;

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn notches(dy: f64, precise: bool) -> f64 {
    (if precise { dy / PIXELS_PER_NOTCH } else { dy }).clamp(-MAX_NOTCHES, MAX_NOTCHES)
}

#[cfg(target_os = "macos")]
pub fn forward(app: tauri::AppHandle) {
    use std::ptr::NonNull;

    use block2::RcBlock;
    use objc2_app_kit::{NSEvent, NSEventMask, NSEventModifierFlags, NSEventPhase, NSEventType};
    use tauri::Emitter;

    let read = |event: &NSEvent| -> Scroll {
        let cmd = event.modifierFlags().contains(NSEventModifierFlags::Command);
        if event.r#type() == NSEventType::Magnify {
            // A magnification of 0.1 is 10% larger, which is one notch.
            return Scroll { source: ScrollSource::Pinch, dx: 0.0, dy: 0.0, notches: event.magnification() * 10.0, cmd };
        }
        let touch = event.phase() != NSEventPhase::None || event.momentumPhase() != NSEventPhase::None;
        let precise = event.hasPreciseScrollingDeltas();
        let (dx, dy) = (event.scrollingDeltaX(), event.scrollingDeltaY());
        // Lines, not pixels: about what WebKit scrolls for one.
        let line = if precise { 1.0 } else { 40.0 };
        let source = if touch { ScrollSource::Touch } else { ScrollSource::Wheel };
        Scroll { source, dx: dx * line, dy: dy * line, notches: notches(dy, precise), cmd }
    };
    let handler = RcBlock::new(move |event: NonNull<NSEvent>| -> *mut NSEvent {
        // SAFETY: AppKit passes a valid event that lives for the whole call.
        let _ = app.emit("scroll", read(unsafe { event.as_ref() }));
        // Passed on unchanged, so everything outside the Canvas scrolls as usual.
        event.as_ptr()
    });
    // SAFETY: the handler returns the event it was given, which is valid.
    let monitor = unsafe { NSEvent::addLocalMonitorForEventsMatchingMask_handler(NSEventMask::ScrollWheel | NSEventMask::Magnify, &handler) };
    // It stays for as long as the app runs.
    std::mem::forget(monitor);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn smooth_and_notched_wheels_zoom_at_the_same_pace() {
        assert_eq!(notches(1.0, false), 1.0);
        assert_eq!(notches(10.0, true), 1.0);
        assert_eq!(notches(-25.0, true), -2.5);
        assert_eq!(notches(40.0, false), MAX_NOTCHES);
    }
}
