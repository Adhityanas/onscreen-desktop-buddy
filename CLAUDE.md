# Onscreen Desktop Buddy

2D cartoon animal living on the desktop: walks, sits on windows, sleeps, reacts to activity, hide/summon hotkey. Later: sees screen, talks (text + cute voice), operates PC, long-term memory, outfits.

Target OS: Windows.

## Permission tiers
- Free: read, search, summarize, move windows
- Ask first: send, delete, install, form submits, payments
- Never: passwords, banking

## Stack
- Shell: Tauri, transparent click-through always-on-top window, sprite sheets
- Brain: LLM with tool calling, agent loop in backend
- Eyes: screenshots + Windows UI Automation, OCR fallback
- Hands: discrete tools (files, Playwright, shell, window mgmt)
- Voice: wake word + Whisper + pitched TTS
- Memory: SQLite + vector store, with review/delete viewer

## Dev
- Run: `npm run tauri dev` · Rust tests: `cargo test` in `src-tauri/` · Frontend check: `npm run build`
- Toolchain: Rust (rustup, MSVC) + VS 2022 Build Tools C++ workload; cargo lives in `%USERPROFILE%\.cargo\bin`
- Art: pixel-art pack in `Free pack/` (gitignored, licence) → `src/pet/animations.json` (rows/frames/fps per animation) → `python -I tools/build_atlas.py` → `public/sprites/cat.png` + `src/pet/atlas.json`. Mode→animation mapping is `pick()` in `src/pet/render.ts`; drawn pixel-perfect (whole device px per art px, no smoothing/stretching)
- Layout: `src/pet/config.ts` all behaviour tunables, `src/pet/brain.ts` behaviour/physics, `src/pet/render.ts` sprite renderer, `src-tauri/src/desktop.rs` Win32 queries (monitors, window ledges, cursor, idle time), `src-tauri/src/main.rs` hotkey + tray
- Coordinates are physical pixels end to end

## Phases
1. Alive pet (movement, idle/sleep, sit on windows, hotkey) — no AI
2. Chat brain + personality + basic memory
3. Screen awareness + suggestions
4. Tools behind permission tiers
5. Voice → email/calendar → outfits & growth
