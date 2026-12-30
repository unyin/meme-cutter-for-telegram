# Drag cancel and axis lock: what the libraries offer (TKT-75)

Checked 2026-12-30 against the installed sources: konva 10.14.0, react-konva 19.3.2, react-image-crop 11.1.2 (`node_modules/…`), tauri 2.13.1 and wry 0.58.2 (`~/.cargo/registry`). WebKit is checked at `main`, commit `a13c37dfb4ab5aa7e2cf7b7504450dc47c117d1a`. Background: TKT-53's hand test (CMT-242, CMT-243). Feeds TKT-64 (cancel) and TKT-65 (axis lock).

## Short answer

- **Cancel: no library has it.** Konva, react-konva and react-image-crop have no Escape or "put it back" behaviour. All of them give you enough to build it in a few lines.
  - **Konva** has `node.stopDrag()`, `node.isDragging()` and `Konva.isDragging()`. Because the app keeps a drag in the store's `draft`, a cancel is: clear `draft`, then `stopDrag()`. The `dragend` that follows runs `commitDraft`, which finds nothing to commit. Positions come from props, so the Rect snaps back by itself.
  - **react-image-crop** has no cancel and no way to stop its gesture. The box is controlled, though, so the app can put the box from `onDragStart` back. To end the library's gesture, dispatch a synthetic `pointercancel` on `document`, or ignore its `onChange` until `onDragEnd`.
- **Axis lock: build it in the app.** Konva's `dragBoundFunc(pos, evt)` is the library's hook, but `Draggable` already measures pointer travel itself and pins the Rect to its props. The simplest lock is to zero `dx` or `dy` in the `onMove` handlers. react-image-crop has no axis option (only `aspect`); the app can hold `x` or `y` at the start value in `onChange`.
- **Right-click menu (Tauri 2, macOS): only JavaScript can stop it.** Call `preventDefault()` on the `contextmenu` event. Neither Tauri nor wry has a macOS setting; wry's `with_default_context_menus` is Windows-only. The community plugin `tauri-plugin-prevent-default` just injects that same JS listener.
- **Oddity 1 (releasing the middle button ends a left drag) is Konva.** Konva ends drags on *any* window `mouseup`. Every mouse event has pointer id 999, whatever the button, and `Konva.dragButtons` only filters the button that *starts* a drag.
- **Oddity 2 (the right-click menu pauses a drag) is WebKit on macOS.** WebKit opens the menu on right mouse *down* and AppKit tracks the menu modally. The page gets no `mousemove` and no `mouseup` until the menu closes. The next `mousemove` then puts the image at the pointer's absolute position, all in one step.

## 1. Konva / react-konva

### What starts and ends a drag

- `Konva.dragButtons` (default `[0, 1]`, left and middle) is checked only in the node's `mousedown` handler, before the drag element is created (`node_modules/konva/lib/Node.js:2308-2330`; default in `lib/Global.js:129-137`). The app sets it to `[0]` (`src/editor/CanvasView.tsx:30`). That stops the middle button *starting* a drag. It does nothing for buttons pressed or released during one.
- A drag follows **mouse** (and touch) events on `window`, not pointer events. `DD._listenToWindow` adds `mouseup` handlers in both the capture and the bubble phase, plus `mousemove` (`lib/DragAndDrop.js:28-41`). The Stage calls this once per window, when the first Stage is created (`lib/Stage.js:94-99`).
- For a mouse event, the pointer id is `evt.pointerId ?? 999` (`lib/Util.js:1135-1139`). A `MouseEvent` has no `pointerId`, so every mouse button gets id 999 (`Stage.setPointersPositions`, `lib/Stage.js:883-896`).
- `_endDragBefore` (on `mouseup`, capture phase) ends every drag whose pointer id is among the changed pointers (`lib/DragAndDrop.js:160-188`). It never looks at `evt.button`. Then `_endDragAfter` fires `dragend` (`lib/DragAndDrop.js:221-236`).

**That is oddity 1.** A left drag is "pointer 999". The middle button's `mouseup` is also "pointer 999", so Konva ends the drag. `Draggable`'s `onDragEnd` runs `pin` + `onEnd` → `commitDraft` (`src/editor/Draggable.tsx:55-58`, `src/editor/CanvasView.tsx:189-192`). So the image stays where it was and the move is committed, which is what the user saw. The right button's `mouseup` would do the same, except that on macOS the context menu swallows it (section 3).

A related side effect (inferred from the code, not tested): the Canvas area pans on any `pointermove` whose `buttons & 4` (`src/editor/CanvasView.tsx:145-147`). If the pointer moves while the middle button is held during a left drag, the view pans as well as dragging.

### Stopping a drag: `stopDrag`, `isDragging`

- `node.stopDrag(evt?)` marks the drag stopped and runs `_endDragBefore` / `_endDragAfter` for that drag only, so `dragend` fires on the node (`lib/Node.js:2285-2293`; drag elements are deleted before `dragend` fires, `lib/DragAndDrop.js:227-230`). After that the left button is still held, but no drag exists. Konva starts a new one only on a new `mousedown`, so further movement does nothing until the button is released.
- `node.isDragging()` (`lib/Node.js:2303-2306`) and `Konva.isDragging()` (`lib/Global.js:143-145`) say whether a drag is on. `Konva.DD.node` gives the node being dragged (`lib/DragAndDrop.js:12-21`), but it is internal. A ref inside `Draggable` is cleaner.
- Konva has no keyboard handling and no "revert": no file under `konva/lib` or react-konva mentions `keydown` or `Escape`.

**How a cancel fits today's code.** The store's `preview` writes `draft`, and `commitDraft` settles it only if it exists (`src/editor/store.ts:366-370`). `Draggable` re-pins the Rect to its `x`/`y` props on every `dragmove` and on `dragend` (`src/editor/Draggable.tsx:38, 49-57`). So a cancel would be:

1. `set({ draft: null })` and clear the snap guides,
2. `node.stopDrag()`.

The `dragend` that follows calls `commitDraft`, which does nothing, and everything shows the committed Recipe again. No store change is needed beyond a way to drop the draft. Triggers:
- Escape: the global `keydown` handler (`src/editor/commands.ts:76-93`).
- The right button: a `mousedown` with `button === 2`, or the `contextmenu` event itself. WebKit sends `mousedown` and then `contextmenu` for the same press (section 3).

### Ignoring other buttons mid-drag (oddity 1 fix, if wanted)

Konva has no option for this. One way is a `window` `mouseup` listener in the **capture** phase that calls `stopImmediatePropagation()` when `e.button !== 0` and `Konva.isDragging()`. It must be registered **before** the first Stage is created, because listeners on the same target and phase run in the order they were added, and Konva adds its own when the Stage is created (`lib/Stage.js:94-99`). CMT-243 says there should be no ticket for this now. If the right button cancels, oddity 1 then only concerns the middle button.

### Axis lock: `dragBoundFunc`

- `dragBoundFunc(pos, evt)` gets the absolute position Konva is about to set, plus the native event (so `evt.shiftKey` is there). It returns the position to use (`lib/Node.js:2250-2279`; doc and a vertical-only example at `lib/Node.js:2950-2973`). In react-konva it is a plain prop.
- In this app it adds nothing. `Draggable` ignores where Konva puts the Rect: it measures `clientX/clientY` travel from the `mousedown` and pins the Rect to its props (`src/editor/Draggable.tsx:44-54`). The lock belongs in `moveContent` (`src/editor/CanvasView.tsx:194-202`): zero `dx` or `dy` before snapping. The edge handles already move along one axis (`moveEdge` uses only `dx` or `dy`).
- Because travel is always measured from the drag's start, the axis can be chosen at any time (from the first movement, or from the larger distance so far) and changed mid-drag without drift.

### Transforms

The app has no `Konva.Transformer` today. The Canvas edge handles are `Draggable`s, so the drag cancel covers them. If a Transformer comes later, it has `stopTransform()` and `isTransforming()` (`lib/shapes/Transformer.d.ts:221-228`, `lib/shapes/Transformer.js:1437-1441`). Its `mouseup` check uses the same pointer-id test as drags (`Transformer.js:1044-1056`), so any button's release would end a transform too.

## 2. react-image-crop 11.1.2 (the crop box)

- It uses **pointer events**: `pointermove`, `pointerup` and `pointercancel` on `document`, in the capture phase (`src/ReactCrop.tsx:35, 179-201`). Under Pointer Events, a second button pressed or released while one is down does not fire its own `pointerdown`/`pointerup` ("Pointer Events do not fire overlapping pointerdown and pointerup events for chorded button presses", [Pointer Events 3, §4.1.1.1](https://www.w3.org/TR/pointerevents3/#chorded-button-interactions)). So **oddity 1 cannot happen to a crop-box drag**: the middle release is a `pointermove`, and the drag ends only on the last button's `pointerup`. The app's capture filter for buttons other than the left (`src/editor/CropTool.tsx:33`) only sees a gesture's first press.
- **No cancel.**
  - The props are `onChange`, `onComplete`, `onDragStart` and `onDragEnd` (`src/ReactCrop.tsx:76-83`), and there is no method to end a gesture.
  - Setting `disabled` mid-drag is a trap. `onDocPointerDone` returns early when `disabled` is set, *before* it resets `mouseDownOnCrop`/`dragStarted`, and it never calls `onDragEnd` (`src/ReactCrop.tsx:473-492`). The store's `cropDrag` would then stay `true`.
  - The library has no Escape handling. Today the app's Escape **closes the whole Crop tool** (`cancelCrop`, `src/editor/commands.ts:81-85`), even during a box drag. TKT-64 must decide whether Escape during a box drag cancels only the drag.
- **How to cancel anyway** (the box is controlled, so the store's box is the truth):
  1. On `onDragStart`, keep the store's `cropBox`.
  2. On cancel, put it back.
  3. End the library's gesture: `document.dispatchEvent(new PointerEvent("pointercancel"))` reaches its capture-phase `onDocPointerDone`, which does not check the pointer id. That unbinds its listeners, resets its state and calls `onDragEnd` (`src/ReactCrop.tsx:473-492`), so `setCropDrag(false)` runs as usual. This relies on internals of 11.1.2, and the app pins that version exactly in `package.json`. The alternative: ignore `onChange` from cancel until `onDragEnd`. This needs no internals, but the box stays "live" until release.
- **No axis lock.**
  - A move is `startCropX + (clientX − startClientX)`, and the same for y, clamped to the media (`dragCrop`, `src/ReactCrop.tsx:515-526`).
  - The only constraint option is `aspect`, which locks the ratio when resizing.
  - Because each move is computed from the gesture's start, the app can lock an axis in `onChange` with no drift: if width and height equal the start values (a move, not a resize), replace `x` or `y` with the start value.
  - `onChange` gets no event. Shift would come from the app's own key or pointer listener.
  - Edge handles (`n`, `s`, `e`, `w`) already resize along one axis.

## 3. Right-click menu in Tauri 2 on macOS (WKWebView)

### When the menu opens, and why a drag pauses (oddity 2)

- WebKit treats a context click on **mouse down**. In `WebFrame::handleMouseEvent`, the `MousePressed` case first runs the normal press handling, so the DOM gets `mousedown`. Then, for a context click, it calls `handleContextMenuEvent`, which dispatches `contextmenu` and shows the menu ([WebFrame.cpp](https://github.com/WebKit/WebKit/blob/a13c37dfb4ab5aa7e2cf7b7504450dc47c117d1a/Source/WebKit/WebProcess/WebPage/WebFrame.cpp#L1708-L1792)).
  - On AppKit, "context click" means `event.isContextMenuEvent()`, not "right button". That is AppKit's own test, and it also covers Control-click: WebKit bugs [52174](https://bugs.webkit.org/show_bug.cgi?id=52174) and [143452](https://bugs.webkit.org/show_bug.cgi?id=143452) note that Control-click reaches the DOM as a left `mousedown`.
- WebKit's own comment says the page will not get the release: "Caret blinking is normally un-suspended in handleMouseReleaseEvent, but we won't receive that event once the context menu is up" ([EventHandler.cpp:4123-4124](https://github.com/WebKit/WebKit/blob/a13c37dfb4ab5aa7e2cf7b7504450dc47c117d1a/Source/WebCore/page/EventHandler.cpp#L4108-L4150)).
- The UI process shows the menu with `+[NSMenu popUpContextMenu:withEvent:forView:]` or `popUpMenuPositioningItem:atLocation:inView:` ([WebContextMenuProxyMac.mm](https://github.com/WebKit/WebKit/blob/a13c37dfb4ab5aa7e2cf7b7504450dc47c117d1a/Source/WebKit/UIProcess/mac/WebContextMenuProxyMac.mm), lines 427, 1077, 1083). These run AppKit menu tracking, which returns only "if menu tracking ended because an item was selected" or was cancelled ([Apple: popUp(positioning:at:in:)](https://developer.apple.com/documentation/appkit/nsmenu/popup(positioning:at:in:))). While tracking runs, mouse events go to the menu, not the web view.
- A WebKit bug report from 2010 gives the same timing: "On Mac OS X it shows right after the mouse button is down (i.e. onmousedown)" ([bug 43781](https://bugs.webkit.org/show_bug.cgi?id=43781)).

**That is oddity 2.** The right `mousedown` doesn't start anything: Konva's `dragButtons` and `Draggable` both ignore button 2. Then the menu opens and tracks the mouse. The page gets no `mousemove`, so no `dragmove`, and the image stops. It also gets no right `mouseup`, so Konva doesn't end the drag (unlike the middle button). When the menu closes with the left button still held, the next `mousemove` resumes the drag. Konva's position is absolute: pointer minus the grab offset (`lib/Node.js:2250-2258`). `Draggable` measures from the `mousedown` point (`src/editor/Draggable.tsx:52-53`). So the image lands at the pointer in one step. Nothing is lost or wrong; there are just no events in between.

### Suppressing it

- **JavaScript is the only route on macOS.** `contextmenu` is cancelable, and calling `preventDefault()` stops the browser's menu ([MDN: contextmenu event](https://developer.mozilla.org/en-US/docs/Web/API/Element/contextmenu_event)). In WebKit, the menu is built during the event's default handling, and `sendContextMenuEvent` returns the dispatch result (`EventHandler.cpp:4108-4150`).
- **Tauri / wry: no macOS setting.**
  - wry 0.58.2 has `with_default_context_menus(bool)` only in `#[cfg(windows)]` platform attributes; it calls WebView2's `SetAreDefaultContextMenusEnabled` (`wry-0.58.2/src/lib.rs:1757-1819`, `src/webview2/mod.rs:683`).
  - Its WKWebView code has no context-menu hook. It only turns on `developerExtrasEnabled` in debug/devtools builds, which adds "Inspect Element" (`src/wkwebview/mod.rs:608-620`).
  - tauri-utils' `config.rs` (2.10.4, 2.11.1) has no context-menu key.
- **`tauri-plugin-prevent-default` (6.0.2, community, needs Tauri ≥ 2.12) is not needed.** Its `Flags::CONTEXT_MENU` only injects `window.addEventListener('contextmenu', e => e.preventDefault())` through `js_init_script` (crate source `assets/script.js` `onPointer`; `src/lib.rs:168-172, 317-321`). On Windows it can also call the WebView2 setting. One line in the app does the same.
- **Scope.**
  - A global `preventDefault` also removes "Inspect Element" in dev builds. Limit it to the Canvas area, or skip it under `import.meta.env.DEV`.
  - When suppressed, the right button's `mouseup` reaches the page again. Unless the right `mousedown` cancels the drag first (`stopDrag` removes the drag, so the later `mouseup` finds nothing), a right click mid-drag would **end** the drag the way the middle button does.
  - Control-click still sends a *left* `mousedown`, so it would start a drag. Its `contextmenu` must also be cancelled.
  - Not checked here: which items WKWebView's default menu shows in a release build without devtools.

## Sources

- Konva 10.14.0: `node_modules/konva/lib/DragAndDrop.js`, `Node.js`, `Stage.js`, `Global.js`, `Util.js`, `shapes/Transformer.js` / `.d.ts` (line numbers above).
- react-image-crop 11.1.2: `node_modules/react-image-crop/src/ReactCrop.tsx`.
- wry 0.58.2, tauri-utils 2.10.4 / 2.11.1: `~/.cargo/registry/src/index.crates.io-*/…`.
- tauri-plugin-prevent-default 6.0.2: crate from crates.io (`/api/v1/crates/tauri-plugin-prevent-default/6.0.2/download`); [README on docs.rs](https://docs.rs/crate/tauri-plugin-prevent-default/latest/source/README.md).
- WebKit at `a13c37dfb4ab5aa7e2cf7b7504450dc47c117d1a`: `Source/WebKit/WebProcess/WebPage/WebFrame.cpp`, `Source/WebCore/page/EventHandler.cpp`, `Source/WebKit/UIProcess/mac/WebContextMenuProxyMac.mm`.
- [W3C Pointer Events Level 3 §4.1.1.1](https://www.w3.org/TR/pointerevents3/#chorded-button-interactions); [MDN contextmenu](https://developer.mozilla.org/en-US/docs/Web/API/Element/contextmenu_event); [Apple NSMenu popUp(positioning:at:in:)](https://developer.apple.com/documentation/appkit/nsmenu/popup(positioning:at:in:)); WebKit bugs [43781](https://bugs.webkit.org/show_bug.cgi?id=43781), [52174](https://bugs.webkit.org/show_bug.cgi?id=52174), [143452](https://bugs.webkit.org/show_bug.cgi?id=143452).
- App code read, unchanged: `src/editor/Draggable.tsx`, `CropTool.tsx`, `CanvasView.tsx`, `commands.ts`, `store.ts`.
