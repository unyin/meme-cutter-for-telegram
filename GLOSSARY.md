# Glossary

**Source Image**: The meme file the user brings in (.jpg, .png, .webp, .gif, .jfif, and so on) before anything is done to it.

**Sticker**: A finished image ready to upload to Telegram's @stickers bot as one static sticker. Its longest side is exactly 512px, the other side is 512px or less, it is PNG or WebP, and it is at most 512 KB (524,288 bytes; tested with the live bot).

**Pack Icon**: The small image that represents a whole sticker pack in Telegram's sticker panel. It is exactly 100×100px, PNG or WebP, and at most 128 KB. _Avoid_: thumbnail (Telegram's API uses that word for other things too).

**Trim**: Cutting away the fully transparent rows and columns around the edges of an image, so the content touches the border. Trim never removes coloured pixels. _Avoid_: crop to content, auto-crop.

**Crop**: Cutting the content down to a box the user draws with the Crop tool, then applies on purpose. It is stored in Source Image pixels and overrides Trim. Content hanging outside the Canvas is not called Crop.

**Canvas**: The output frame a Sticker or Pack Icon is drawn into. For a Sticker the user picks which side is 512px and how long the other side is (512px or less), and can change both at any time while editing; a 512×512 square preset is one click. For a Pack Icon it is always 100×100px.

**Orientation**: Which way round the Source Image is: one of four 90° turns, each optionally mirrored (eight states in all, the same set an EXIF orientation tag describes). The EXIF tag is applied on import; Rotate left/right and Flip horizontal/vertical change it afterwards. Orientation applies before everything else, so Crop turns with the image and Placement keeps its centre. _Avoid_: free rotation (any angle; that is in the V3 Parking Lot).

**Scale**: How large the content is drawn on the Canvas, as a percentage of the image's own pixel size (after Enhance, the enhanced image's). It runs from 1% to 100%: content is never drawn larger than its own pixels, so only Enhance enlarges. 100% means one image pixel per Canvas pixel, whatever the Canvas size.

**Placement**: Where the content sits on the Canvas (its Scale plus its position). Position is always in whole pixels.

**Snap**: Pulling the content into alignment with the Canvas while dragging. Edge Snap lines content edges up with Canvas edges; Centre Snap lines content centrelines up with Canvas centrelines. Using both together does both on one edge at once: the midpoint of a content edge lands on the midpoint of the matching Canvas edge (for example, top edge on top edge and centred left to right).

**Recipe**: The full list of edits for the current image: Orientation, Crop, which tools are on, the Canvas and the Placement. The editor holds it and undo steps through it; the Rust core turns it into pixels, the same way for the preview and the saved file. _Avoid_: edit state, document.

**Enhance**: Enlarging the content with AI (Apple's on-device upscaler) by a factor of 2×, 4×, 8× or 16×, so it keeps detail instead of going blurry. It is a toggle in the Recipe that runs after Crop, so it always starts from the original pixels. It is only offered while the cropped (or else trimmed) image is smaller than the target (512 px, or 100 px for a Pack Icon). The suggested factor is the smallest that reaches the target. After Enhance, the enlarged image counts as 100% Scale and the content is Fit to the Canvas.

**Remove background**: Cutting the subject out with Apple's on-device subject lifting, so everything else becomes transparent. With **Keep text** on (the default), lines of caption text are kept too, each with its own background as a box. The Keep text value belongs to the Remove background step; changing the checkbox while it is on cuts out again. _Avoid_: background erase, matting.

**Touch-up**: A hand-made change to which parts of the image are transparent: a paint brush stroke that erases or restores, or a magic wand click that clears an area of similar colour. _Avoid_: mask edit.

**Pointer tool**: What a left click or drag on the Canvas does, picked from the group in the toolbar: Move (the default), Brush or Wand. One is on at a time. Not the same as the inspector's Tools section (Remove background, Crop, Trim and the rest). _Avoid_: mode, pointer mode, tool on its own.

**Suggestion**: The result the app proposes automatically for a Source Image, shown before anything is saved.

**Adjust**: Starting from the Suggestion and changing it by hand. Used while editing, it starts again from the Suggestion.

**Manual**: Throwing the Suggestion away and starting again by hand from the untouched Source Image.

**V2 Parking Lot**: The list in the spec of ideas deliberately left out of the first version.

**V3 Parking Lot**: The list in the spec of ideas deliberately left out of V2.
