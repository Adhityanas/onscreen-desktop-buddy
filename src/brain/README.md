# src/brain: the pet's mind (Phase 2+)

Empty in Phase 1. Not to be confused with `src/pet/brain.ts`, which is the cat's *body*: movement, physics and idle behaviour. This folder is where it starts to *think* and talk.

Planned (see CLAUDE.md for the full stack):

| Phase | What lives here |
| --- | --- |
| 2 | Chat: a text box to talk to the cat, an LLM with a cute personality prompt, replies shown in the speech bubble (`src/ui/speechBubble.ts`), and basic memory (remembers your name, preferences, past chats). |
| 3 | Screen awareness: reacting to what you're doing (screenshots + Windows UI Automation, OCR fallback) and making suggestions. |
| 4 | Tools behind permission tiers: the agent loop decides which tool to call; the tools themselves live in `src-tauri/src/tools/`. |
| 5 | Voice (wake word, Whisper, pitched TTS), email/calendar, outfits and growth. |

Design notes:
- The LLM agent loop runs in the Rust backend (API keys never reach the webview); this folder is the frontend side: chat UI state, streaming replies into the bubble, and mapping the brain's mood to `src/pet` behaviours (e.g. happy → meow + hearts).
- Memory: SQLite + vector store, with a viewer where you can review and delete what it remembers.
