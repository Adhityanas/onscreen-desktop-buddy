// Phase 2 stub: the cat's speech bubble. See README.md in this folder.

export interface Bubble {
  /** Show `text` above the cat (typed out), hiding again after a while. */
  say(text: string): void;
  /** Hide immediately. */
  hide(): void;
}

/** Placeholder until Phase 2: accepts calls and does nothing. */
export const speechBubble: Bubble = {
  say: () => {},
  hide: () => {},
};
