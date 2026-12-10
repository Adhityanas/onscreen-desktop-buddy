// Every behaviour tunable in one place.
// Distances are logical px (multiplied by the display scale at runtime),
// times are seconds unless the name ends in Ms, [a, b] means a random value in that range.
// Art-related settings (frames, fps, stride, size) live in animations.json instead.

export type Range = readonly [number, number];

export const config = {
  /** Gravity, throwing and landing. */
  physics: {
    gravity: 2600, // px/s²
    maxFallSpeed: 2200, // px/s
    airDrag: 1.2, // horizontal slow-down while airborne, per second
    throwMax: 1400, // cap on release speed after a drag, px/s
    hardLanding: 0.75, // landing impact (0..1) above which it's grumpy for a moment
    dizzySecs: 1.3,
  },

  /** Napping and falling asleep when you're away. */
  sleep: {
    afterIdleMs: 60_000, // no mouse/keyboard input this long -> falls asleep
    wakeIfIdleUnderMs: 1500, // input this recent wakes it up
    napSecs: [15, 40] as Range, // a catnap it takes on its own
  },

  /**
   * What it does next when it's free to choose. Weights are relative chances.
   * "jump" only happens when a window ledge is in reach; otherwise it walks instead.
   */
  wander: {
    weights: { jump: 25, walk: 30, sit: 9, groom: 6, sniff: 5, scratch: 4, meow: 3, rest: 5, nap: 3, idle: 10 },
    sitSecs: [4, 10] as Range,
    groomSecs: [4.5, 7] as Range,
    sniffSecs: [2, 4] as Range,
    scratchRepeats: 2, // times through the scratch animation
    restSecs: [6, 14] as Range,
    idleSecs: [1.5, 4] as Range,
    pauseAfterWalkSecs: [1, 3] as Range,
    walkOffLedgeChance: 0.15, // chance a walk on a window strolls right off its edge
  },

  /** Hopping between the ground and window title bars. */
  jump: {
    crouchSecs: 0.18,
    minRise: 24, // ledges closer than this (up or down) aren't worth a jump
    maxRise: 420, // how high it can jump
    maxDrop: 500, // how far down it will hop
    maxReach: 480, // how far sideways it will jump
  },

  /** Reacting to the mouse. */
  cursor: {
    lookDist: 260, // turns to face the cursor when it's this close
    dragThreshold: 6, // mouse moves this far while pressed -> drag instead of click
  },

  /** Playing: wiggle the cursor near it to start. */
  play: {
    rangeX: 340, // cursor this close sideways...
    rangeUp: 260, // ...no higher than this above its feet...
    rangeDown: 60, // ...and no lower than this below them
    wiggleSpeed: 380, // cursor speed (px/s) that counts as teasing
    wiggleToStart: 0.35, // seconds of teasing before it notices
    boredAfterStill: 1.8, // cursor still this long -> loses interest
    sessionSecs: [8, 15] as Range,
    cooldownSecs: [10, 25] as Range, // before it will play again
    chaseFps: 14, // walk cycle played this fast when running after the cursor
    pounceRange: 100, // closer than this: pounce instead of chase
    pounceSecs: 0.42,
  },

  /** Ctrl+Alt+P / tray summon. */
  summon: {
    dropFrom: 60, // appears this far above the cursor, then drops
  },

  /** Rendering loop. */
  loop: {
    fps: 60,
    calmFps: 30, // while resting: looks identical, half the work
    sleepFps: 12, // asleep only the Zzz drift, in whole art pixels: 12 fps looks the same
    envPollMs: 200, // how often window ledges / idle time are refreshed
  },
} as const;
