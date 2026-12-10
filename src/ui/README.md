# src/ui: on-screen UI around the pet

Phase 1 ships stubs only; nothing here is wired into the app yet.

| File | Purpose | Phase |
| --- | --- | --- |
| `speechBubble.ts` | Pixel-style speech bubble that follows the cat and shows what it says: typed-out text, auto-hides, never steals focus. | 2 (chat brain) |
| `settings.ts` | Settings window opened from the tray (*Settings…*): behaviour config, coat, size, hotkey, launch on startup, and later API keys, personality and the memory viewer. | 2 |

Notes for when this is built:
- The pet window is click-through except over the cat, so the bubble either lives in the same canvas (and gets its own hit area) or in a second small transparent window positioned above the cat.
- Settings should write to a config file the Rust side loads, so `src/pet/config.ts` defaults can be overridden without a rebuild.
