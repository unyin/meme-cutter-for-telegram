// Scrolling and pinching over the Canvas (spec 5.2). On macOS Rust sends every scroll already labelled with
// its device (src-tauri/src/scroll.rs) and the webview's own wheel events are ignored; elsewhere the label
// is a guess from the wheel's numbers.
import { type RefObject, useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import type { Scroll } from "@/bindings/Scroll";
import type { ScrollZoom } from "@/bindings/ScrollZoom";
import { clamp } from "./geometry";
import { useEditor } from "./store";
import { pan, zoomTo } from "./view";

export const isMac = navigator.userAgent.includes("Mac");

/** Zoom factor for one wheel notch. */
const NOTCH = 1.1;
/** The same as PIXELS_PER_NOTCH and MAX_NOTCHES in src-tauri/src/scroll.rs. */
const PIXELS_PER_NOTCH = 10;
const MAX_NOTCHES = 3;

/** Whether a scroll zooms; otherwise it pans. */
export function zooms({ source, cmd }: Pick<Scroll, "source" | "cmd">, mode: ScrollZoom): boolean {
  return source === "pinch" || cmd || (mode === "automatic" && source === "wheel");
}

type Wheel = Pick<WheelEvent, "deltaX" | "deltaY" | "ctrlKey"> & { wheelDeltaY?: number };

/** Windows and Linux: a notched wheel moves in steps of 120 and never sideways. A pinch arrives with Ctrl set. */
export function labelWheel(e: Wheel): Scroll {
  const notched = !!e.wheelDeltaY && e.wheelDeltaY % 120 === 0 && e.deltaX === 0;
  const notches = notched ? e.wheelDeltaY! / 120 : -e.deltaY / PIXELS_PER_NOTCH;
  return {
    source: e.ctrlKey ? "pinch" : notched ? "wheel" : "touch",
    dx: -e.deltaX,
    dy: -e.deltaY,
    notches: clamp(notches, -MAX_NOTCHES, MAX_NOTCHES),
    cmd: false,
  };
}

/** `area` is the Canvas area; its part left of the inspector is the viewport. */
export function useScroll(area: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    // Rust's events don't say where on the page the pointer is; the page's own ones do.
    const pointer = { x: 0, y: 0 };
    const follow = (e: MouseEvent) => {
      [pointer.x, pointer.y] = [e.clientX, e.clientY];
    };
    const apply = (scroll: Scroll) => {
      const { settings, viewport, userView } = useEditor.getState();
      if (!zooms(scroll, settings.scrollZoom)) return userView((v) => pan(v, scroll.dx, scroll.dy));
      const box = el.getBoundingClientRect();
      const at = { x: pointer.x - box.left - viewport.width / 2, y: pointer.y - box.top - viewport.height / 2 };
      userView((v) => zoomTo(v, v.zoom * NOTCH ** scroll.notches, at));
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      follow(e);
      if (!isMac) apply(labelWheel(e));
    };
    window.addEventListener("pointermove", follow);
    el.addEventListener("wheel", onWheel, { passive: false });
    const unlisten = listen<Scroll>("scroll", ({ payload }) => {
      // The inspector lies over the area, so ask what is really under the pointer.
      if (el.contains(document.elementFromPoint(pointer.x, pointer.y))) apply(payload);
    });
    return () => {
      window.removeEventListener("pointermove", follow);
      el.removeEventListener("wheel", onWheel);
      void unlisten.then((stop) => stop());
    };
  }, [area]);
}
