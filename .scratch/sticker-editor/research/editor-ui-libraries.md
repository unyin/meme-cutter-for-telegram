# Ready-made editor UI vs layout pattern (for TKT-9)

Checked 2026-12-19 via GitHub and npm.

## Filerobot Image Editor: not workable

- **Licence**: MIT. It is built on react-konva, which matches TKT-2.
- **Maintenance**: v5 is still in beta (`5.0.0-beta.159` on npm, 2026-06-02). The last code commit was a dependency chore on 2026-06-04, and nothing since. Open issues from mid-2026 have no response (for example, saving at a low pixel ratio produces a blurry image).
- **Pinned dependencies**: it pins `konva` 9.3.18 exactly and ships its own beta UI kit (`@scaleflex/ui` 3.0.0-beta) on `styled-components`.
- **Editing model**: the tabs are a fixed set (Adjust, Finetune, Filters, Annotate, Watermark, Resize), chosen with `tabsIds`. The README documents no plugin or custom-tool API. Canvas plus Placement, Shift/Alt snapping and the Suggestion → Confirm/Adjust/Manual flow would all need a fork.

Verdict: we would be forking a stalled beta to remove most of its features. Using Konva directly (TKT-2) costs less.

## Layout pattern: Apple Photos / Telegram sticker maker

A single-image editor. The fixed-size Canvas sits centred with a checkerboard showing transparency. A slim top bar holds the file name, the Sticker/Pack Icon toggle and the format. A bottom action bar holds Confirm / Adjust / Manual. A collapsible side panel holds Adjust controls (Scale, position, Trim, background removal, Enhance).

## shadcn/ui

- **Licence and maintenance**: `shadcn-ui/ui` is MIT and active (last push 2026-12-19). It is copied-in components (Radix + Tailwind), not a runtime dependency.
- **With Filerobot**: no. Filerobot brings its own styled-components UI, so the two would clash.
- **With the layout pattern**: yes, for everything outside the canvas (toolbar, buttons, toggle groups, sliders, tooltips, dialogs, sheets). Konva still draws the Canvas.
- **React vs Svelte (TKT-11)**: this stays open. `huntabyte/shadcn-svelte` is an MIT, active port (last push 2026-12-16).
