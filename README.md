# Onscreen Desktop Buddy

A little 2D cartoon cat that lives on your Windows desktop. It wanders along the taskbar, hops onto the title bars of your open windows, naps when you're away, plays with your cursor, and can be picked up and thrown around. It stays out of your way: clicks pass straight through everywhere except the cat itself.

> **Status:** Phase 1 — the "alive" pet. No AI yet. See [Roadmap](#roadmap).

## Features

- **Lives on top of everything.** Transparent, frameless, always-on-top window with no taskbar entry; clicking the cat doesn't steal focus from the app you're using.
- **Click-through.** Mouse input only reaches the pet when the cursor is over its body.
- **Wanders.** Walks, sits, grooms and rests along the top of the taskbar, with natural pauses.
- **Sits on windows.** Finds the visible top edges of your app windows (skipping minimised, cloaked and covered parts) and jumps up onto them. It rides along when you move the window and falls off when the window closes, minimises or gets covered.
- **Sleeps.** Dozes off after a minute of no mouse/keyboard activity, then stretches and yawns awake when you come back.
- **Plays.** Wiggle the cursor near it: it notices, stalks, chases and pounces.
- **Pick up and throw.** Drag it anywhere; let go and it falls with gravity (and gets dizzy after a hard landing).
- **Pets.** Click it for a happy reaction with hearts.
- **DPI-aware.** Works in physical pixels end to end, so it stays crisp and correctly sized on scaled displays.

## Controls

| Action | How |
| --- | --- |
| Hide / summon the pet | **Ctrl + Alt + P** (summons it at the cursor) |
| Tray menu | Tray icon → *Hide / Summon*, *Quit* |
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

The cat comes from a single reference sheet that gets sliced into a sprite atlas:

1. Edit or replace `assets/source/cat-sheet.png` (12 panels × 4 frames: idle, walk, run, sleep, rest, stretch, sit, happy, sad, alert, interact, misc).
2. Regenerate the atlas (needs Python with `numpy`, `pillow` and `scipy`):
   ```bash
   python -I tools/slice_sheet.py
   ```
   This writes `public/sprites/cat.png` and `src/pet/sprites.json` (cell size and frame positions).
3. Which frames are used for each behaviour is decided by `pick()` in `src/pet/render.ts`.

## Project layout

```
src/
  main.ts            game loop: polls cursor/windows, moves the window, toggles click-through
  pet/brain.ts       behaviour state machine + physics (tunables at the top of the file)
  pet/render.ts      sprite-sheet renderer and effects
  pet/sprites.json   atlas description (generated)
src-tauri/src/
  main.rs            app setup, global hotkey, tray icon
  desktop.rs         Win32 queries: monitors, window ledges, cursor, idle time
tools/slice_sheet.py reference sheet → sprite atlas
assets/source/       original artwork
public/sprites/      generated atlas
```

Behaviour tuning (speeds, timers, ranges) lives in the constants at the top of `src/pet/brain.ts`.

## Roadmap

1. **Alive pet**: movement, idle/sleep, sitting on windows, hotkey ← *we are here*
2. Chat brain, personality and basic memory
3. Screen awareness and suggestions
4. PC tools behind permission tiers (free / ask first / never)
5. Voice, email/calendar, outfits and growth
