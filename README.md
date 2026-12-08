# Proper Water

Reads Bestprod 16-in-1 water test strips from photos, for the ME 4506 campus drinking-fountain study.
You calibrate the color chart once from photos of the kit bottle. Then each strip pad is matched to
the chart by CIELAB color difference.

**Live site:** https://hayd-wong.github.io/proper-water/

Everything runs in the browser. Photos and results are saved in the browser's own storage
(IndexedDB) and are never uploaded anywhere. To share with the group, save a project file on
the Results tab.

## Walkthrough: one test session

**Once per kit** (one person does it, then shares it):

1. Photograph the kit bottle three times, turning it so every column of the chart faces the
   camera in one of them. Use even light without glare.
2. **Calibrate** tab: add the photos, mark the bottle's edges, set the block size, click each
   block and set the kit ranges (details below). **Export JSON** gives the group the same
   calibration; it's also inside every project file.

**Each session:**

1. Put each strip in the holder with a white paper strip beside it, full length, or lay it flat
   on plain white paper (lined paper is fine), tip (Total Hardness) at the top. Lock the
   exposure about a stop lower: on an iPhone, press and hold on the strip until AE/AF Lock
   shows, then drag the sun down.
2. Dip a strip, wait the kit's reading time, and take two photos of it. Repeat for each strip.
3. Copy the original photo files to the computer (AirDrop or a cable). Chat apps convert and
   shrink photos, which loses color.
4. **Strips** tab: drop the batch in. Select each fountain's photos and set the fountain and
   sample type, then **Number them by time taken**. The two photos of each strip share a number.
5. Open any photo marked "check pads", and fix the pad boxes if they're off.
6. **Results** tab: check the tables. Save **Strips CSV** and **Summary CSV** for the report, and
   **Save project file** for the group and as a backup.

A browser can lose its storage (for example when its site data is cleared), so keep the latest
project file and calibration JSON somewhere safe.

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
   show a "2 shots" badge, and are averaged into one reading on the Results tab. Photos with the same number that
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

On white paper there's no holder, band or shadow lines, so if that finds no strip (or a poor
fit), the app looks for one lying on paper instead: the colored pads stand out from the paper on
both sides (thin printed lines don't count), and along them the wet plastic between pads is the
brightest thing. It fits evenly spaced bright gaps, takes the 16 positions that stand out most,
pad 1 at the top, and centers the row on the plastic at each gap. A tinted light doesn't stop it,
and it allows for a slightly bent strip.

## Reading values

With a calibration loaded, the pad list shows each pad's value, and selecting a pad shows the
pad's color next to the matching point on the chart. Values follow the current calibration, so
re-sampling a block updates every strip.

- **Matching.** The pad's corrected color is compared with its row's sampled blocks by ΔE00. The
  value comes from the nearest block and the neighbor on whichever side the pad leans toward,
  interpolated linearly in CIELAB. Reading only between neighbors means a pad halfway between the
  0 and 50 colors can't read 25 when the 25 block looks different. Values are rounded to about a
  tenth of the chart's step there (Alkalinity, in steps of 40: whole numbers).
- **Match distance.** ΔE00 from the pad to that point on the chart: under 6 is a good match, 6–15
  rough ("uncertain"), over 15 "no match" (a wrong pad, a stain, or a badly overexposed pad).
- **Ambiguous** means the nearest block has a neighbor within ΔE00 2.5 of it (red on the
  Calibrate page; e.g. Fluoride 0 and 10, QAC 5 and 10), or a block further along matches about
  as well, so neighboring values can't be told apart.
- **Outside the kit's range** (red values) means the reading is nearer a block outside the black
  box than the box's edge block, as you'd call it by eye: H₂S reading 0.04 is still "0".
- **Chart gap**: blocks next to the value aren't calibrated, so it was read across the gap.

The 6 and 15 limits are provisional. The first session's photos (23 Nov) were overexposed (171 of
240 pads clipped) and had no paper strip, so most of their pads match the chart only roughly: the
colored pads came out much lighter than the printed blocks, and the orange ones yellower. Repeat shots of a strip
still agreed closely (median ΔE00 0.5–1.1 between the two), so the measurement is repeatable and
the offset is systematic. With well-exposed photos (exposure locked about a stop lower, a white
paper strip beside the test strip), check how the good matches spread and adjust `MATCH_LIMITS` in
`src/match/match.ts`.

## Results

The **Results** tab shows one reading per strip and the mean ± SD per fountain and sample.

- **A strip** is the photos labeled with the same fountain, sample, test day and strip number:
  its repeat shots. For each pad the shots' corrected colors are averaged, and the mean color is
  read off the chart once. If two shots of a pad differ by more than ΔE00 3 (they usually agree
  within 1), the reading is flagged "repeat shots differ".
- **By fountain and sample**: mean ± SD (sample SD, n − 1) for each test, with n counting strips,
  not photos. **Split by day** gives each test day its own column.
  - Readings that match no chart block are left out of the mean and SD, and counted ("n 2").
  - Rough, ambiguous, overexposed or uneven readings stay in, and put a dot on the mean.
  - A red mean is outside the kit's range.
  - "≥" marks a mean that includes readings at an open top (Copper 10+, Fluoride 100+), so it's
    a lower bound.
- **Strips**: every strip's readings. Click one to check its pads. Grey struck-through values
  matched no block, red ones are outside the kit's range, and a dot means a caveat (hover for
  it).
- A photo needs a fountain, sample, day and strip number to be counted. The page lists the photos
  left out and why: unlabeled, unnumbered, "same #" slips, or no pads found.

**Strips CSV** has one row per strip. Each row starts with fountain, building, sample, test day,
strip, number of shots and photo names, then each test's reading, match ΔE00 and flags in words.
Readings are rounded as shown, and "10+" is written as 10 with "at or above the top block".

**Summary CSV** has one row per group and test: strips, n, left out, mean, SD, min, max, whether
the mean is a lower bound, strips outside the kit range, whether the mean is outside it, the kit
range ("0 to 3", which Excel won't turn into a date) and strips flagged. Both CSVs are UTF-8 with
a byte-order mark, so Excel shows ΔE00, H₂S and CO₃ correctly.

## Sharing with your group

**Save project file** (Results tab) writes the labels, pad placements, readings, fountains and
calibration, with a small thumbnail of each strip photo but not the photos, which stay on your
computer. **Open project file** adds a file's strips to yours:

- New strips come in as thumbnails ("thumbnail only"). Their readings and results work, but their
  pads can't be adjusted until the original photo is added here. Adding the same file links it
  up, since photos are matched by content, not name.
- If a strip is here already with different labels or pads, it asks whether to take the file's
  version.
- Fountains are merged. New codes are added, and a building or note fills in only where yours is
  empty.
- The calibration fills an empty one; a different one is replaced only if you say so.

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
  blocks: amber under 5, red under 2.5 (too close to tell apart reliably; readings there are
  flagged "ambiguous").

iPhone photos are Display P3. The app reads them in P3 (Chrome and Safari can), so "clipped" means
the camera itself clipped.

**HEIC photos.** Only Safari opens HEIC itself. In other browsers the app decodes HEIC with
[libheif](https://github.com/strukturag/libheif) compiled to WebAssembly
([libheif-js](https://github.com/catdad-experiments/libheif-js), LGPL-3.0), in a background
worker that only downloads (0.7 MB compressed) the first time a HEIC photo is added. It returns
the pixels as stored, in Display P3, and takes about a second per 24-megapixel photo.

## Deploying to GitHub Pages

`.github/workflows/deploy.yml` runs the tests on every push and pull request. On `main` it also
builds the site and publishes it to GitHub Pages.

One-time setup:

1. Create the repository `Hayd-Wong/proper-water` on GitHub and push `main`. It has to be
   public for Pages on a free account:

   ```bash
   gh repo create Hayd-Wong/proper-water --public --source . --push
   ```

2. On GitHub: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. The **Actions** tab shows the run. When its deploy job finishes, the site is live at
   https://hayd-wong.github.io/proper-water/, and its footer shows the commit it was built
   from.

After that, every push to `main` redeploys in a couple of minutes. Pull requests only run the
tests.

**Your data and the live site.** Each web address has its own browser storage, so nothing from
the local development app (localhost) shows up on the live site, and each teammate's browser
starts empty. To move data, use **Export JSON** / **Import JSON** on the Calibrate tab for the
calibration, and **Save** / **Open project file** on the Results tab for the strips. To adjust a
strip's pads there, add its original photo.

## Development

Needs Node 22.12 or newer.

```bash
npm install
npm run dev        # then open the URL Vite prints, e.g. http://localhost:5173/proper-water/
npm test           # unit tests (Vitest)
npm run build      # type-check and build into dist/
npm run preview    # serve dist/ as the live site would, at http://localhost:4173/proper-water/
```

Put local test photos in `test-photos/`. That folder and every photo file type are git-ignored, so
photos never end up in the repository.

In development, `?db=<name>` before the `#` opens a separate database, `proper-water-<name>`, so you
can try things without touching your real data (e.g. `http://localhost:5173/proper-water/?db=test#/strips`).
The header shows its name while it's in use. Production builds ignore it.
