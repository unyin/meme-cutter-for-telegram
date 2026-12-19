# PROTOTYPE: TKT-9 editor screen layout (throwaway)

Question: which editor layout should the app use, and does Canvas plus Placement replace a Crop tool?

    bun install && bun dev    # http://localhost:5199/?variant=A

- `?variant=A`: Apple Photos / Preview (light, top toolbar, right inspector while adjusting)
- `?variant=B`: Telegram sticker maker (dark, no sidebars, tool row + one drawer at a time)
- `[` / `]` switch variants; the arrow keys nudge the content 1px.
- Test memes come from `../test-set/` (gitignored); "Open file…" works without them.

Not real: background removal, Enhance, GIF frame picking. The KB number comes from the browser's encoder, not the Rust one.
Once a layout wins, this folder goes to a throwaway branch.
