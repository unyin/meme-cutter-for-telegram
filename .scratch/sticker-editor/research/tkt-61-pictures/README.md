# Pictures for the V2 sorting round (TKT-61)

Throwaway scripts that made the pictures shown to the user on 2026-12-30. Run with `uv run <script> <folder>`; the folder holds the inputs (images are not committed).

- `render_shadow.py`: none / outline / outline plus shadow on Telegram dark and light, from a cut-out `cut.png`.
- `show.py`: a cut-out with and without Keep text side by side on dark.
- `wand.py`: one simulated magic wand click (tolerance 30 and 60) against an automatic edge clean-up, on `src.png` (test-set/manga-cart.png) and its Keep text cut-out `cut-text.png`.

Cut-outs come from the app's helper: `src-tauri/binaries/sticker-helper-aarch64-apple-darwin remove-background --in X --out Y [--keep-text]`.
