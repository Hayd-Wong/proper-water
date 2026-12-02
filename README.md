# Proper Water

Reads Bestprod 16-in-1 water test strips from photos, for the ME 4506 campus drinking-fountain study.
You calibrate the color chart once from photos of the kit bottle. Then each strip pad is matched to
the chart by CIELAB color difference.

Everything runs in the browser. Photos and results are saved in the browser's own storage
(IndexedDB) and are never uploaded anywhere. To share with the group, export a JSON file.

**Status:** steps 1–3 of 6 are built: chart calibration, strip upload and labeling, and pad
detection. Next: color matching, results and export, then deployment to GitHub Pages.

## Calibrating the chart

1. **Calibrate** tab → **Add bottle photos**. Use the original photo files from the phone (JPEG
   or HEIC, the iPhone default). Copies sent through chat apps are converted to sRGB and lose the
   saturated yellows and oranges; the app flags such blocks as "clipped".
2. Click the bottle's left edge, then its right edge. The photo is shaded wherever the label turns
   more than 30° away from the camera. Blocks sampled there get a warning, so sample each block
   from the photo where it faces the camera.
3. Set **Block size** so the thin white outline matches one printed block.
4. Click the middle of each block. The yellow box is the area averaged; the dashed blue boxes are
   the white label it is corrected against. After each click the selection moves down the column
   (or across the row, if you choose that).
5. Use **Kit range** on each row to record the black box printed around part of that row.
6. **Export JSON** to save a copy, or to hand the calibration to a teammate (**Import JSON**).

Keys: `[` `]` block size (`{` `}` ×5), arrows choose a block, `N`/`P` next/previous, Backspace
clears the selected block, `E` sets edges, `F` fits the photo.

## Adding and labeling strip photos

1. **Strips** tab → drop a batch of strip photos. Photos already added are skipped (matched by file
   contents, not name), and the new ones come in selected, ready to label.
2. Each photo's **test day** comes from when it was taken (the photo's EXIF capture time). Photos
   without one, like screenshots or some re-saved copies, fall back to the file's date and say so.
3. Select photos and set their labels together on the right: **fountain**, **sample** (first-draw
   or flush), **test day** and **strip number**. Click a photo to select it, Shift-click to select a
   range, ⌘/Ctrl-click (or its checkbox) to add or remove one, ⌘/Ctrl-A for all, Escape for none.
4. **Number them by time taken** numbers the selected strips 1, 2, 3… in the order they were
   taken, separately for each fountain, sample and day, after any numbers already used there.
   Photos taken within 30 s of each other are repeat shots of one strip: they share its number,
   show a "2 shots" badge, and will be averaged into one reading. Photos with the same number that
   weren't taken together get a red "same #" badge, since that's probably a labeling slip.
5. The **Fountains** list (F1–F6 to start) holds each fountain's building, so the building fills in
   on every photo of that fountain. Renaming a code relabels its photos; deleting one clears it.
6. **By fountain** groups the photos by fountain and sample, optionally split by day. Photos still
   missing a fountain, sample or day are listed first under "Needs labels".

## Checking the pads

When strip photos are added, the app finds the strip and its 16 pads and measures them. For
photos added before that existed, use **Find pads** on the Strips page. A card shows "pads ✓", or
"check pads" when the detector wasn't sure.

- Open a photo's pads with **Check pads** in the label panel, or double-click the photo.
- Drag the round handle on pad 1 or pad 16 to move that end of the row; the pads between follow.
  Drag any other part of a pad, or select it and use the arrow keys, to nudge just that pad.
  **Flip order** if pad 1 is at the other end, **Detect again** or **Reset to detected** to undo.
- Each pad is sampled on its center 60 %, with glare and texture trimmed out. Pads with pixels at
  the end of the camera's range are flagged "clipped".
- **White reference**, best first: white points you click (W), a white paper strip beside the
  test strip (found automatically), or, failing those, the strip's own plastic between the pads.
  Wet plastic is a little bluer than paper, so plastic-white readings are approximate. With no
  white at all, readings are flagged as uncorrected.

How it finds the pads: the strip is a bright line with darker holder on both sides; along it,
every pad has a dark shadow line under its lower edge, one every 1.44 strip widths. The app fits
evenly spaced lines to those shadows (so a missing or extra one doesn't matter) and counts 16
pads up from the rubber band.

## How the color is measured

- **Sample.** The middle 50 % of the block, narrowed by cos θ on the curved bottle. Each pixel is
  decoded to linear light. The 75 % of pixels closest to the median color are kept, which drops
  printed text and glare, and averaged.
- **White.** The label directly above and below the block. In each band the app finds the
  paper's own level (a window centred on it, so printed text, glare and pixel noise don't bias
  it) and averages those pixels. If one band is clearly darker or more uneven than the other
  (the next row's printing, the blue band under the last row), only the other is used. Because
  the white is measured right next to the block, it shares the block's curvature shading and
  the light's falloff.
- **Correction.** A Bradford chromatic adaptation maps that white to D65 (L\* = 100), which
  cancels exposure and color cast. The answer is the same whether the phone stored the photo as
  sRGB or Display P3.
- **Color difference.** CIELAB (D65) and CIEDE2000. The chart shows ΔE00 between neighboring
  blocks: amber under 5, red under 2.5 (too close to tell apart reliably).

iPhone photos are Display P3. The app reads them in P3 (Chrome and Safari can), so "clipped" means
the camera itself clipped.

**HEIC photos.** Only Safari opens HEIC itself. In other browsers the app decodes HEIC with
[libheif](https://github.com/strukturag/libheif) compiled to WebAssembly
([libheif-js](https://github.com/catdad-experiments/libheif-js), LGPL-3.0), in a background
worker that only downloads (0.7 MB compressed) the first time a HEIC photo is added. It returns
the pixels as stored, in Display P3, and takes about a second per 24-megapixel photo.

## Development

Needs Node 22.12 or newer.

```bash
npm install
npm run dev        # then open the URL Vite prints, e.g. http://localhost:5173/proper-water/
npm test           # unit tests (Vitest)
npm run build      # type-check and build into dist/
```

Put local test photos in `test-photos/`. That folder and every photo file type are git-ignored, so
photos never end up in the repository.
