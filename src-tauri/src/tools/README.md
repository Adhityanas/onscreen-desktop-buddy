# src-tauri/src/tools: the pet's hands (Phase 4)

Empty in Phase 1 (`mod.rs` is a placeholder). In Phase 4 each file here is one discrete tool the brain's agent loop can call, e.g. files, browser (Playwright), shell, window management.

Every tool declares a **permission tier**, enforced here in Rust, not by the LLM:

| Tier | Examples | Behaviour |
| --- | --- | --- |
| Free | read, search, summarize, move windows | runs immediately |
| Ask first | send, delete, install, form submits, payments | the cat asks you and waits for a yes |
| Never | passwords, banking | refused, whatever the brain asks |

Design notes:
- A tool is a struct with a name, a JSON schema for its arguments, a tier, and a `run` function; a registry exposes them to the agent loop as tool definitions.
- Window management can reuse the Win32 queries in `../desktop.rs`.
- Log every tool call so it can be reviewed later.
