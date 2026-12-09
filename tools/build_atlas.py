"""Build the cat's sprite atlas from src/pet/animations.json and its source sheet.

For every animation and facing (right/left) this copies the listed cells out of
the sheet (mirroring where asked), shifts the whole animation so its lowest
pixel sits on one shared ground row, and packs it as one atlas row.

Outputs:
  public/sprites/cat.png   atlas, one row per animation side
  src/pet/atlas.json       per-animation fps/loop/speed, frame positions and
                           opaque boxes (cell coords), plus the foot anchor

Run:  python -I tools/build_atlas.py
"""

import json
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SPEC = ROOT / "src/pet/animations.json"
OUT_PNG = ROOT / "public/sprites/cat.png"
OUT_JSON = ROOT / "src/pet/atlas.json"

# Lowest opaque row of every animation after alignment; the feet stand on the line below it.
GROUND_ROW = 27


def cells(sheet: np.ndarray, cell: int, row: int, cols: list[int]) -> list[np.ndarray]:
    return [sheet[row * cell : (row + 1) * cell, c * cell : (c + 1) * cell].copy() for c in cols]


def align(frames: list[np.ndarray], name: str, per_frame: bool = False) -> list[np.ndarray]:
    """Shift all frames of one animation by the same amount (keeps designed hops, kills float),
    or with per_frame, put every frame's own lowest pixel on the ground (paws always planted)."""
    if per_frame:
        return [align([f], name)[0] for f in frames]
    bottoms = [np.nonzero(f[..., 3].any(1))[0].max() for f in frames if f[..., 3].any()]
    if not bottoms:
        raise SystemExit(f"{name}: all frames are empty, check its row/cols")
    dy = GROUND_ROW - max(bottoms)
    out = []
    for f in frames:
        g = np.zeros_like(f)
        if dy >= 0:
            g[dy:] = f[: f.shape[0] - dy]
        else:
            g[:dy] = f[-dy:]
        out.append(g)
    return out


def box(f: np.ndarray) -> list[int]:
    a = f[..., 3] > 0
    ys, xs = np.nonzero(a)
    return [int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1]


def main() -> None:
    spec = json.loads(SPEC.read_text())
    cell = spec["cell"]
    sheet = np.asarray(Image.open(ROOT / spec["sheet"]).convert("RGBA"))

    strips: list[list[np.ndarray]] = []
    meta: dict = {}
    for name, a in spec["animations"].items():
        sides: dict[str, list[np.ndarray]] = {}
        for side in ("right", "left"):
            src = a[side]
            if src != "mirror":
                row, cols = src
                sides[side] = align(cells(sheet, cell, row, cols), f"{name}.{side}", a.get("align") == "frame")
        for side, other in (("right", "left"), ("left", "right")):
            if a[side] == "mirror":
                if other not in sides:
                    raise SystemExit(f"{name}: both sides can't be 'mirror'")
                sides[side] = [f[:, ::-1].copy() for f in sides[other]]

        entry = {"fps": a["fps"], "loop": a["loop"]}
        if "speed" in a:
            entry["speed"] = a["speed"]
        for side in ("right", "left"):
            r = len(strips)
            strips.append(sides[side])
            entry[side] = {
                "frames": [[c, r] for c in range(len(sides[side]))],
                "boxes": [box(f) for f in sides[side]],
            }
        meta[name] = entry

    cols = max(len(s) for s in strips)
    atlas = np.zeros((len(strips) * cell, cols * cell, 4), dtype=np.uint8)
    for r, strip in enumerate(strips):
        for c, f in enumerate(strip):
            atlas[r * cell : (r + 1) * cell, c * cell : (c + 1) * cell] = f

    OUT_PNG.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(atlas, "RGBA").save(OUT_PNG, optimize=True)
    OUT_JSON.write_text(
        json.dumps(
            {
                "cell": cell,
                "pixel": spec["pixel"],
                # foot anchor inside a cell, art px: centre column line, top of the ground
                "footX": cell // 2,
                "footY": GROUND_ROW + 1,
                "anims": meta,
            },
            indent=1,
        )
    )
    print(f"{len(meta)} animations, {sum(len(s) for s in strips)} frames, atlas {atlas.shape[1]}x{atlas.shape[0]}")


if __name__ == "__main__":
    main()
