# Onscreen Desktop Buddy

A little pixel-art cat that lives on your Windows desktop. It wanders along the taskbar, hops onto the title bars of your open windows, naps when you're away, plays with your cursor, and can be picked up and thrown around. It stays out of your way: clicks pass straight through everywhere except the cat itself.

> **Status:** Phase 1 — the "alive" pet. No AI yet. See [Roadmap](#roadmap).

## Features

- **Lives on top of everything.** Transparent, frameless, always-on-top window with no taskbar entry; clicking the cat doesn't steal focus from the app you're using.
- **Click-through.** Mouse input only reaches the pet when the cursor is over its body.
- **Wanders.** Walks, sits, grooms and rests along the top of the taskbar, with natural pauses.
- **Sits on windows.** Finds the visible top edges of your app windows (skipping minimised, cloaked and covered parts) and jumps up onto them. It rides along when you move the window and falls off when the window closes, minimises or gets covered.
- **Sleeps.** Dozes off after a minute of no mouse/keyboard activity, then stretches and yawns awake when you come back.
- **Plays.** Wiggle the cursor near it: it notices, stalks, chases, pounces and swats.
- **Has habits.** Sniffs the ground, scratches an itch, washes, meows, yawns when it wakes, and hisses after a rough landing.
- **Pick up and throw.** Drag it anywhere; let go and it falls with gravity (and gets dizzy after a hard landing).
- **Pets.** Click it for a happy reaction with hearts.
- **DPI-aware.** Works in physical pixels end to end, so it stays crisp and correctly sized on scaled displays.

## Controls

| Action | How |
| --- | --- |
| Hide / summon the pet | **Ctrl + Alt + P** (it pops in with a sparkle just above the cursor, drops, and says hello) |
| Tray menu | Tray icon → *Hide / Summon*, *Pause wandering* (stays put but still alive), *Launch on startup* (off by default), *Settings* (coming soon), *Quit* |
| Pet it | Click the cat |
| Move it | Drag the cat, release to drop or throw |
| Play | Wiggle the mouse near the cat |

## Getting started

### Prerequisites (Windows)

- [Node.js](https://nodejs.org/) LTS
- [Rust](https://rustup.rs/) with the MSVC toolchain: `rustup default stable-msvc`
- [Visual Studio 2022 Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) with the **Desktop development with C++** workload
- WebView2 runtime (already included with Windows 11)

### Run in development

```bash
npm install
npm run tauri dev
```

The first run compiles the Rust side, which takes a few minutes.

### Build a release

```bash
npm run tauri build
```

Installers end up in `src-tauri/target/release/bundle/`. Release builds run without a console window.

### Checks

```bash
npm run build                 # type-check + bundle the frontend
cd src-tauri && cargo test    # Rust unit tests
```

## Replacing the art

The cat is pixel art from a 32×32-cell sprite pack (kept locally in `Free pack/`, not committed: check the pack's licence before redistributing it). Everything about the art is data:

1. `src/pet/animations.json` names the source sheet and lists each animation: which sheet row and columns to use when facing right/left (or `"mirror"`), its fps, whether it loops, and for walk cycles the stride (`speed`, art px per frame, so the paws don't slide). `pixel` sets the size: logical screen px per art pixel.
2. Rebuild the atlas (needs Python with `numpy` and `pillow`):
   ```bash
   python -I tools/build_atlas.py
   ```
   This aligns every animation's feet to one ground line and writes `public/sprites/cat.png` and `src/pet/atlas.json`.
3. Which animation plays in each behaviour is decided by `pick()` in `src/pet/render.ts`.

To switch coat, point `sheet` at another colour variant of the pack (e.g. `Free pack/cat 1.png`) and rebuild.

## Project layout

```
src/
  main.ts            game loop: polls cursor/windows, moves the window, toggles click-through
  pet/config.ts      every behaviour tunable (chances, timers, physics, ranges)
  pet/brain.ts       behaviour state machine + physics
  pet/render.ts      pixel-perfect sprite renderer and effects
  pet/animations.json animation definitions (source of truth for the art)
  pet/atlas.json     generated frame index
src-tauri/src/
  main.rs            app setup, global hotkey, tray menu, launch on startup
  desktop.rs         Win32 queries: monitors, window ledges, cursor, idle time
tools/build_atlas.py sprite pack + animations.json → atlas
public/sprites/      generated atlas
```

Behaviour tuning lives in one file, `src/pet/config.ts`: how often it does each thing, timers (falls asleep after 60 s of no input), physics, play and jump ranges, and the frame rate. Art settings (frames, fps, size) are in `src/pet/animations.json`.

## Roadmap

1. **Alive pet**: movement, idle/sleep, sitting on windows, hotkey ← *we are here*
2. Chat brain, personality and basic memory
3. Screen awareness and suggestions
4. PC tools behind permission tiers (free / ask first / never)
5. Voice, email/calendar, outfits and growth
