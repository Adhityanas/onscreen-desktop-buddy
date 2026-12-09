"""Cut the reference sheet (assets/source/cat-sheet.png) into a sprite atlas.

Each cat is found by colour (fur is far more saturated/darker than the peach
panels and pink ground shadows), masked out with holes filled, and packed into
a grid of equal cells, centred, with the feet `footGap` px above the cell's
bottom edge.

Outputs:
  public/sprites/cat.png   atlas, one row per sheet panel, 4 frames per row
  src/pet/sprites.json     cell size + frame names -> (col, row)

Run:  python -I tools/slice_sheet.py
"""

import json
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "assets/source/cat-sheet.png"
OUT_PNG = ROOT / "public/sprites/cat.png"
OUT_JSON = ROOT / "src/pet/sprites.json"

# Panels in reading order, with the sheet's own frame labels.
PANELS = [
    ("idle", ["idle1", "idle2", "idle3", "idle4"]),
    ("walk", ["walk1", "walk2", "walk3", "walk4"]),
    ("run", ["run1", "run2", "run3", "run4"]),
    ("sleep", ["sleep1", "sleep2", "sleep3", "sleep4"]),
    ("rest", ["rest1", "rest2", "rest3", "rest4"]),
    ("stretch", ["stretch1", "stretch2", "yawn1", "yawn2"]),
    ("sit", ["sit1", "sit2", "lookLeft", "lookRight"]),
    ("happy", ["happy1", "happy2", "excited1", "excited2"]),
    ("sad", ["sad1", "sad2", "hurt1", "hurt2"]),
    ("alert", ["alert1", "alert2", "surprised1", "surprised2"]),
    ("interact", ["pet1", "pet2", "play1", "play2"]),
    ("misc", ["blink", "shake", "turnAround", "disappear"]),
]
ROW_EDGES = [0, 276, 524, 774, 1024]  # sheet rows of panels
COL_EDGES = [0, 507, 1029, 1536]  # sheet columns of panels
LABEL_BAND = 44  # px at the bottom of each panel holding the frame labels
TITLE_BAND = 40  # px at the top holding the panel title (tall cats poke into it)
MIN_AREA = 1200
MIN_HEIGHT = 55  # excludes the title lettering, which is short and wide
PAD = 4
GUTTER = 4


def fur_mask(rgb: np.ndarray) -> np.ndarray:
    r, g, b = (rgb[..., i].astype(int) for i in range(3))
    chroma = r - b
    lum = 0.3 * r + 0.59 * g + 0.11 * b
    return (chroma > 72) | (lum < 165)


def main() -> None:
    rgb = np.asarray(Image.open(SRC).convert("RGB"))
    frames: dict[str, tuple[np.ndarray, np.ndarray]] = {}

    for p, (panel, names) in enumerate(PANELS):
        r0, r1 = ROW_EDGES[p // 3] + TITLE_BAND, ROW_EDGES[p // 3 + 1] - LABEL_BAND
        c0, c1 = COL_EDGES[p % 3], COL_EDGES[p % 3 + 1]
        region = rgb[r0:r1, c0:c1]
        mask = fur_mask(region)
        # join fur tufts and whiskers into one body
        joined = ndimage.binary_closing(mask, iterations=2)
        labels, n = ndimage.label(joined)
        sizes = ndimage.sum(np.ones_like(labels), labels, range(1, n + 1))
        objs = ndimage.find_objects(labels)
        boxes = sorted(
            (
                (objs[i], i + 1)
                for i, s in enumerate(sizes)
                if s >= MIN_AREA and objs[i][0].stop - objs[i][0].start >= MIN_HEIGHT
            ),
            key=lambda bk: bk[0][1].start,
        )
        if len(boxes) != 4:
            print(f"[{panel}] found {len(boxes)} cats (expected 4): {[ (b[1].start, b[1].stop) for b, _ in boxes]}")
        for name, (box, k) in zip(names, boxes):
            sy, sx = box
            body = ndimage.binary_fill_holes(labels[sy, sx] == k)
            body = ndimage.binary_opening(body, iterations=1)
            frames[name] = (region[sy, sx], body)

    cell_w = max(m.shape[1] for _, m in frames.values()) + 2 * PAD
    # GUTTER: empty rows under the feet so smoothing never samples the next cell.
    cell_h = max(m.shape[0] for _, m in frames.values()) + PAD + GUTTER
    atlas = np.zeros((cell_h * len(PANELS), cell_w * 4, 4), dtype=np.uint8)
    index = {}
    for p, (_, names) in enumerate(PANELS):
        for c, name in enumerate(names):
            if name not in frames:
                continue
            px, m = frames[name]
            h, w = m.shape
            y = p * cell_h + cell_h - GUTTER - h  # feet GUTTER px above the bottom edge
            x = c * cell_w + (cell_w - w) // 2
            atlas[y : y + h, x : x + w, :3] = np.where(m[..., None], px, 0)
            atlas[y : y + h, x : x + w, 3] = m * 255
            index[name] = [c, p]

    OUT_PNG.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(atlas, "RGBA").save(OUT_PNG, optimize=True)
    OUT_JSON.write_text(json.dumps({"cellW": cell_w, "cellH": cell_h, "footGap": GUTTER, "frames": index}, indent=1))
    print(f"{len(index)} frames, cell {cell_w}x{cell_h}, atlas {atlas.shape[1]}x{atlas.shape[0]}")
    missing = [n for _, ns in PANELS for n in ns if n not in index]
    if missing:
        print("missing:", missing)


if __name__ == "__main__":
    main()
