// Phase 2 stub: the settings window opened from the tray. See README.md in this folder.

/** What the settings window will let you change (initial plan). */
export interface Settings {
  coat: "orange" | "grey" | "white";
  /** Logical px per art pixel (see animations.json `pixel`). */
  size: number;
  hotkey: string;
  launchOnStartup: boolean;
  /** Minutes of no input before it falls asleep (config.sleep.afterIdleMs). */
  sleepAfterMinutes: number;
}

/** Placeholder until Phase 2: the tray item is disabled ("coming soon"). */
export function openSettings(): void {}
