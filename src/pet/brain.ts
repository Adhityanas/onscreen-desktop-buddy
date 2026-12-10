import type { Cursor, Env, Ledge, Rect } from "./types";
import { animSecs, walkSpeed } from "./render";
import { config, type Range } from "./config";

// Behaviour + physics. Works in physical screen pixels; `x,y` is the point
// between the pet's feet. All tunables are in config.ts (logical px, multiplied
// by the display scale here).

export type Mode =
  | "fall"
  | "land"
  | "idle"
  | "walk"
  | "sit"
  | "sleep"
  | "wake"
  | "jump"
  | "held"
  | "drag"
  | "happy"
  | "groom"
  | "rest"
  | "sniff" // nose to the ground
  | "scratch" // itch behind the ear
  | "meow"
  // playing with the cursor
  | "alert" // noticed it
  | "stalk" // crouched, butt wiggling
  | "chase" // running after it
  | "pounce" // leaping at it
  | "bat"; // swatting after landing

const { physics, sleep, wander, jump: JUMP, cursor: CURSOR, play: PLAY } = config;

/** From the walk cycle's own stride (animations.json), so the paws don't slide. */
const WALK_SPEED = walkSpeed("walk");
const RUN_SPEED = walkSpeed("walk", PLAY.chaseFps);
/** Gait cycles (radians) per second, for anything that wants the stride phase. */
const STRIDE_RATE = 9;
const RUN_STRIDE_RATE = 16;

const GROUNDED: ReadonlySet<Mode> = new Set([
  "land", "idle", "walk", "sit", "sleep", "wake", "happy", "groom", "rest", "alert", "stalk", "chase", "bat",
  "sniff", "scratch", "meow",
]);
// Calm modes it can start on its own; the only ones allowed while wandering is paused.
const PLAYABLE: ReadonlySet<Mode> = new Set(["idle", "sit", "rest", "walk", "groom", "land", "sniff", "scratch", "meow"]);
const WAKE_SECS = animSecs("yawn") + 0.3; // a big yawn
const HAPPY_SECS = animSecs("meow") + 0.3;

type Choice = keyof typeof wander.weights;
const STAY_PUT: ReadonlySet<Choice> = new Set(["sit", "groom", "sniff", "scratch", "meow", "rest", "nap", "idle"]);

export interface Metrics {
  scale: number;
  /** Window size, physical px. */
  width: number;
  height: number;
  /** Gap between feet and window bottom, physical px. */
  footPad: number;
}

export interface Pose {
  mode: Mode;
  /** Seconds in the current mode. */
  t: number;
  facing: 1 | -1;
  lookX: number;
  lookY: number;
  walkPhase: number;
  /** Velocity, logical px/s (smoothed). */
  vx: number;
  vy: number;
  /** Height of the feet above the ground they left from, logical px (jumps, pounces). */
  lift: number;
  /** Hardness of the last landing, 0..1. */
  impact: number;
  /** Feet position on screen, logical px (for effects that stay put in the world). */
  wx: number;
  wy: number;
}

export type PetEvent = "hearts" | "pickup" | "drop" | "poof";

interface Jump {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  h: number;
  dur: number;
  id: number;
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = (r: Range) => rand(r[0], r[1]);
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

export class Pet {
  x: number;
  y: number;
  mode: Mode = "fall";
  facing: 1 | -1 = 1;
  readonly events: PetEvent[] = [];
  /** Tray "Pause wandering": stays where it is (still alive, still clickable). */
  paused = false;

  private t = 0;
  private vx = 0; // airborne horizontal speed, physical px/s
  private vy = 0;
  private wait = 0;
  private targetX = 0;
  private walkPhase = 0;
  private ledgeId: number | null = null;
  private ledgeWx = 0;
  private jump: Jump | null = null;
  private grab = { x: 0, y: 0, offX: 0, offY: 0, prev: "idle" as Mode };
  private look = { x: 0, y: 0 };
  private cur = { x: 0, y: 0, speed: 0, still: 0, seen: false };
  private wiggle = 0;
  private playCooldown = 0;
  private playLeft = 0;
  private pounce: { x0: number; x1: number; y: number; h: number } | null = null;
  private prev = { x: 0, y: 0 };
  private vel = { x: 0, y: 0 };
  private impact = 0;
  private greet = false; // just summoned: say hello after landing

  constructor(private m: Metrics, x: number, y: number) {
    this.x = x;
    this.y = y;
    this.prev = { x, y };
  }

  private get s() {
    return this.m.scale;
  }

  // ---- public API -------------------------------------------------------

  update(dt: number, env: Env, c: Cursor) {
    this.t += dt;
    this.updateLook(c, dt);
    this.trackCursor(c, dt);
    if (!this.paused && this.wiggle > PLAY.wiggleToStart && this.playCooldown <= 0 && PLAYABLE.has(this.mode)) this.startPlay(c);

    switch (this.mode) {
      case "alert":
      case "stalk":
      case "chase":
      case "pounce":
      case "bat":
        this.doPlay(dt, env, c);
        break;
      case "fall":
        this.doFall(dt, env);
        break;
      case "jump":
        this.doJump(env);
        break;
      case "held":
        this.doHeld(c);
        break;
      case "drag":
        this.doDrag(c);
        break;
      case "walk":
        this.doWalk(dt);
        break;
      case "sleep":
        if (this.wait > 0) {
          // a nap: wake on its own
          this.wait -= dt;
          if (this.wait <= 0) this.set("wake", WAKE_SECS);
        } else if (env.idle_ms < sleep.wakeIfIdleUnderMs) {
          this.set("wake", WAKE_SECS); // the human is back
        }
        break;
      default:
        this.wait -= dt;
        if (this.wait <= 0) this.decide(env);
    }

    if (GROUNDED.has(this.mode)) this.followSupport(env);
    this.trackVelocity(dt);
  }

  private trackVelocity(dt: number) {
    const k = Math.min(1, dt * 15);
    const d = Math.max(dt, 1e-3) * this.s;
    this.vel.x += ((this.x - this.prev.x) / d - this.vel.x) * k;
    this.vel.y += ((this.y - this.prev.y) / d - this.vel.y) * k;
    this.prev = { x: this.x, y: this.y };
  }

  /** Height above the take-off ground during a hop, logical px. */
  private lift(): number {
    if (this.mode === "pounce" && this.pounce) return (this.pounce.y - this.y) / this.s;
    const j = this.jump;
    if (this.mode === "jump" && j && this.t >= JUMP.crouchSecs) {
      const u = clamp((this.t - JUMP.crouchSecs) / j.dur, 0, 1);
      return (j.y0 + (j.y1 - j.y0) * u - this.y) / this.s;
    }
    return 0;
  }

  /** Mouse pressed on the pet. Becomes a drag or a click once we see what the cursor does. */
  grabAt(c: Cursor) {
    if (this.mode === "held" || this.mode === "drag") return;
    this.grab = { x: c.x, y: c.y, offX: c.x - this.x, offY: c.y - this.y, prev: this.mode };
    this.set("held");
  }

  /** Hotkey summon: pops in just above the cursor, drops, then says hello. */
  summon(c: Cursor) {
    this.x = c.x;
    this.y = c.y - config.summon.dropFrom * this.s;
    this.prev = { x: this.x, y: this.y };
    this.vel = { x: 0, y: 0 };
    this.jump = this.pounce = null;
    this.greet = true;
    this.events.push("poof");
    this.startFall();
  }

  windowPos() {
    return {
      x: Math.round(this.x - this.m.width / 2),
      y: Math.round(this.y - this.m.height + this.m.footPad),
    };
  }

  pose(): Pose {
    return {
      mode: this.mode,
      t: this.t,
      facing: this.facing,
      lookX: this.look.x,
      lookY: this.look.y,
      walkPhase: this.walkPhase,
      vx: this.vel.x,
      vy: this.vel.y,
      lift: this.lift(),
      impact: this.impact,
      wx: this.x / this.s,
      wy: this.y / this.s,
    };
  }

  // ---- behaviour --------------------------------------------------------

  private set(mode: Mode, wait = 0) {
    this.mode = mode;
    this.t = 0;
    this.wait = wait;
  }

  private decide(env: Env) {
    if (env.idle_ms > sleep.afterIdleMs) return this.set("sleep");
    if (this.greet) {
      // just summoned: hello!
      this.greet = false;
      this.events.push("hearts");
      return this.set("happy", HAPPY_SECS);
    }
    let choice = this.choose();
    if (choice === "jump" && !this.tryJump(env)) choice = "walk";
    switch (choice) {
      case "jump":
        return;
      case "walk":
        return this.startWalk(env);
      case "sit":
        return this.set("sit", pick(wander.sitSecs));
      case "groom":
        return this.set("groom", pick(wander.groomSecs)); // wash up
      case "sniff":
        return this.set("sniff", pick(wander.sniffSecs)); // something interesting on the ground
      case "scratch":
        return this.set("scratch", animSecs("scratch") * wander.scratchRepeats); // itch
      case "meow":
        return this.set("meow", animSecs("meow") + 0.2);
      case "rest":
        return this.set("rest", pick(wander.restSecs)); // lie down a while
      case "nap":
        return this.set("sleep", pick(sleep.napSecs)); // catnap
      case "idle":
        return this.set("idle", pick(wander.idleSecs));
    }
  }

  /** Weighted random pick from config.wander.weights (only staying put while paused). */
  private choose(): Choice {
    const opts = (Object.entries(wander.weights) as [Choice, number][]).filter(([k]) => !this.paused || STAY_PUT.has(k));
    let r = Math.random() * opts.reduce((sum, [, w]) => sum + w, 0);
    for (const [k, w] of opts) if ((r -= w) < 0) return k;
    return "idle";
  }

  private updateLook(c: Cursor, dt: number) {
    const s = this.s;
    const dx = c.x - this.x;
    const dy = c.y - (this.y - 50 * s);
    const near = Math.hypot(dx, dy) < CURSOR.lookDist * s;
    const tx = near ? clamp(dx / (120 * s), -1, 1) : 0;
    const ty = near ? clamp(dy / (120 * s), -1, 1) : 0;
    const k = Math.min(1, dt * 8);
    this.look.x += (tx - this.look.x) * k;
    this.look.y += (ty - this.look.y) * k;
    if (near && (this.mode === "idle" || this.mode === "sit" || this.mode === "rest") && Math.abs(dx) > 30 * s) {
      this.facing = dx > 0 ? 1 : -1;
    }
  }

  // ---- playing with the cursor -------------------------------------------

  private trackCursor(c: Cursor, dt: number) {
    if (this.playCooldown > 0) this.playCooldown -= dt;
    if (!this.cur.seen) {
      this.cur = { x: c.x, y: c.y, speed: 0, still: 0, seen: true };
      return;
    }
    const v = Math.hypot(c.x - this.cur.x, c.y - this.cur.y) / this.s / Math.max(dt, 1e-3);
    this.cur.x = c.x;
    this.cur.y = c.y;
    this.cur.speed += (v - this.cur.speed) * Math.min(1, dt * 6);
    this.cur.still = this.cur.speed < 25 ? this.cur.still + dt : 0;
    const teasing = this.cursorInPlayRange(c) && this.cur.speed > PLAY.wiggleSpeed;
    this.wiggle = teasing ? this.wiggle + dt : Math.max(0, this.wiggle - dt * 0.5);
  }

  private cursorInPlayRange(c: Cursor) {
    const s = this.s;
    return Math.abs(c.x - this.x) < PLAY.rangeX * s && c.y > this.y - PLAY.rangeUp * s && c.y < this.y + PLAY.rangeDown * s;
  }

  private startPlay(c: Cursor) {
    this.wiggle = 0;
    this.playLeft = pick(PLAY.sessionSecs);
    this.faceToward(c.x);
    this.set("alert", 0.5);
  }

  private endPlay() {
    this.playCooldown = pick(PLAY.cooldownSecs);
    this.set("sit", rand(3, 6));
  }

  private faceToward(x: number) {
    if (Math.abs(x - this.x) > 8 * this.s) this.facing = x > this.x ? 1 : -1;
  }

  /** Closest point to x the pet can reach without leaving what it stands on. */
  private playTarget(env: Env, x: number) {
    const span = this.currentSpan(env);
    return clamp(x, span.left, span.right);
  }

  private doPlay(dt: number, env: Env, c: Cursor) {
    const s = this.s;
    this.playLeft -= dt;
    switch (this.mode) {
      case "alert":
        this.faceToward(c.x);
        if ((this.wait -= dt) <= 0) this.set("stalk", rand(0.5, 1.0));
        return;
      case "stalk":
        this.faceToward(c.x);
        if (this.cur.still > PLAY.boredAfterStill || this.playLeft <= 0 || this.paused) return this.endPlay();
        if ((this.wait -= dt) <= 0) this.nextPlayMove(env, c);
        return;
      case "chase": {
        const tx = this.playTarget(env, c.x);
        this.faceToward(tx);
        this.x += this.facing * RUN_SPEED * s * dt;
        this.walkPhase += dt * RUN_STRIDE_RATE;
        if (Math.abs(tx - this.x) < PLAY.pounceRange * s * 0.8 || this.t > 3) this.set("stalk", rand(0.15, 0.35));
        return;
      }
      case "pounce": {
        const p = this.pounce;
        if (!p) return this.set("stalk", 0.3);
        const u = Math.min(1, this.t / PLAY.pounceSecs);
        this.x = p.x0 + (p.x1 - p.x0) * u;
        this.y = p.y - p.h * 4 * u * (1 - u);
        if (u < 1) return;
        this.y = p.y;
        this.pounce = null;
        const caught = Math.abs(c.x - this.x) < 40 * s && c.y > this.y - 110 * s && c.y < this.y + 20 * s;
        if (caught) this.events.push("hearts");
        this.set("bat", caught ? 0.9 : 0.5);
        return;
      }
      case "bat":
        if ((this.wait -= dt) <= 0) this.set("stalk", rand(0.4, 0.9));
        return;
    }
  }

  private nextPlayMove(env: Env, c: Cursor) {
    const s = this.s;
    const tx = this.playTarget(env, c.x);
    this.faceToward(tx);
    if (Math.abs(tx - this.x) > PLAY.pounceRange * s) return this.set("chase");
    // leap higher when the cursor is up in the air
    const up = clamp(this.y - c.y, 0, 140 * s);
    this.pounce = { x0: this.x, x1: tx, y: this.y, h: 22 * s + up * 0.6 };
    this.set("pounce");
  }

  // ---- wandering -----------------------------------------------------------

  private startWalk(env: Env) {
    const s = this.s;
    const span = this.currentSpan(env);
    let tx = rand(span.left, span.right);
    // Sometimes stroll right off the edge of a window.
    if (this.ledgeId !== null && Math.random() < wander.walkOffLedgeChance) {
      tx = Math.random() < 0.5 ? span.left - 40 * s : span.right + 40 * s;
    }
    if (Math.abs(tx - this.x) < 20 * s) return this.set("idle", 1);
    this.targetX = tx;
    this.facing = tx > this.x ? 1 : -1;
    this.set("walk");
  }

  private doWalk(dt: number) {
    this.x += this.facing * WALK_SPEED * this.s * dt;
    this.walkPhase += dt * STRIDE_RATE;
    const arrived = this.facing > 0 ? this.x >= this.targetX : this.x <= this.targetX;
    if (arrived) this.set("idle", pick(wander.pauseAfterWalkSecs));
  }

  private tryJump(env: Env): boolean {
    const s = this.s;
    const options: { l: Ledge; tx: number }[] = [];
    for (const l of this.usableLedges(env)) {
      if (l.id === this.ledgeId) continue;
      const lo = l.left + 24 * s;
      const hi = l.right - 24 * s;
      if (hi <= lo) continue;
      const up = this.y - l.y;
      if (Math.abs(up) < JUMP.minRise * s || up > JUMP.maxRise * s || up < -JUMP.maxDrop * s) continue;
      const tx = clamp(this.x + rand(-120, 120) * s, lo, hi);
      if (Math.abs(tx - this.x) > JUMP.maxReach * s) continue;
      options.push({ l, tx });
    }
    if (!options.length) return false;
    const { l, tx } = options[Math.floor(Math.random() * options.length)];
    const up = this.y - l.y;
    const dist = Math.hypot(tx - this.x, up) / s;
    this.jump = {
      x0: this.x,
      y0: this.y,
      x1: tx,
      y1: l.y,
      h: up > 0 ? up / 2 + 60 * s : 50 * s,
      dur: 0.45 + dist / 1400,
      id: l.id,
    };
    this.facing = tx >= this.x ? 1 : -1;
    this.ledgeId = null;
    this.set("jump");
    return true;
  }

  private doJump(env: Env) {
    const j = this.jump;
    if (!j) return this.startFall();
    if (this.t < JUMP.crouchSecs) return;
    const u = (this.t - JUMP.crouchSecs) / j.dur;
    if (u < 1) {
      this.x = j.x0 + (j.x1 - j.x0) * u;
      this.y = j.y0 + (j.y1 - j.y0) * u - j.h * 4 * u * (1 - u);
      return;
    }
    this.x = j.x1;
    this.y = j.y1;
    this.jump = null;
    const l = this.spanOf(env, j.id, this.x);
    if (l && Math.abs(l.y - j.y1) < 30 * this.s) {
      this.y = l.y;
      this.land(l);
    } else {
      this.startFall(); // the window moved away mid-jump
    }
  }

  private doHeld(c: Cursor) {
    if (!c.down) {
      // A click, not a drag.
      this.events.push("hearts");
      const wasGrounded = GROUNDED.has(this.grab.prev);
      if (!wasGrounded) return this.startFall();
      this.set(this.grab.prev === "sleep" ? "wake" : "happy", this.grab.prev === "sleep" ? WAKE_SECS : HAPPY_SECS);
      return;
    }
    if (Math.hypot(c.x - this.grab.x, c.y - this.grab.y) > CURSOR.dragThreshold * this.s) {
      this.ledgeId = null;
      this.events.push("pickup");
      this.set("drag");
    }
  }

  private doDrag(c: Cursor) {
    this.x = c.x - this.grab.offX;
    this.y = c.y - this.grab.offY;
    if (!c.down) {
      this.events.push("drop");
      // keep the mouse's momentum: a flick throws the cat
      const s = this.s;
      this.startFall(clamp(this.vel.x, -physics.throwMax, physics.throwMax) * s, clamp(this.vel.y, -physics.throwMax, physics.throwMax) * s);
    }
  }

  // ---- physics / support -----------------------------------------------

  private startFall(vx = 0, vy = 0) {
    this.ledgeId = null;
    this.vx = vx;
    this.vy = vy;
    this.set("fall");
  }

  private land(l: Ledge | null) {
    this.ledgeId = l ? l.id : null;
    this.ledgeWx = l ? l.wx : 0;
    const v = Math.max(this.vy / this.s, this.vel.y);
    this.impact = clamp((v - 300) / 1500, 0, 1);
    this.vy = 0;
    this.vx = 0;
    this.set("land", this.impact > physics.hardLanding ? physics.dizzySecs : 0.35);
  }

  private doFall(dt: number, env: Env) {
    const s = this.s;
    this.vy = Math.min(this.vy + physics.gravity * s * dt, physics.maxFallSpeed * s);
    const mon = this.monitorAt(env);
    // thrown sideways: drift, slow down, bounce softly off screen edges
    this.vx *= Math.exp(-physics.airDrag * dt);
    this.x += this.vx * dt;
    const lo = mon.left + 30 * s;
    const hi = mon.right - 30 * s;
    if (this.x < lo || this.x > hi) {
      this.x = clamp(this.x, lo, hi);
      this.vx *= -0.4;
      this.facing = this.vx > 0 ? 1 : -1;
    }
    // don't fly off the top of the screen
    const ceiling = mon.top + this.m.height * 0.7;
    if (this.y < ceiling && this.vy < 0) {
      this.y = ceiling;
      this.vy = 0;
    }
    const ny = this.y + this.vy * dt;

    let landY = Infinity;
    let landOn: Ledge | null = null;
    for (const l of this.usableLedges(env)) {
      if (this.x < l.left || this.x > l.right) continue;
      if (l.y >= this.y - 1 && l.y <= ny && l.y < landY) {
        landY = l.y;
        landOn = l;
      }
    }
    if (ny >= mon.bottom && mon.bottom < landY) {
      landY = mon.bottom;
      landOn = null;
    }
    if (landY !== Infinity) {
      this.y = landY;
      this.land(landOn);
    } else {
      this.y = ny;
    }
  }

  /** Keep a grounded pet glued to whatever it stands on; fall if that's gone. */
  private followSupport(env: Env) {
    const s = this.s;
    if (this.ledgeId === null) {
      const mon = this.monitorAt(env);
      this.y = mon.bottom;
      this.x = clamp(this.x, mon.left + 30 * s, mon.right - 30 * s);
      return;
    }
    const any = env.ledges.find((l) => l.id === this.ledgeId);
    if (!any) return this.startFall();
    // Ride along when the window is dragged sideways.
    this.x += any.wx - this.ledgeWx;
    this.ledgeWx = any.wx;
    const l = this.spanOf(env, this.ledgeId, this.x);
    if (!l || !this.isUsable(l, env)) return this.startFall();
    this.y = l.y;
  }

  private spanOf(env: Env, id: number, x: number): Ledge | undefined {
    const tol = 4 * this.s;
    return env.ledges.find((l) => l.id === id && x >= l.left - tol && x <= l.right + tol);
  }

  /** Horizontal range the pet can wander within on its current support. */
  private currentSpan(env: Env) {
    const s = this.s;
    if (this.ledgeId !== null) {
      const l = this.spanOf(env, this.ledgeId, this.x);
      if (l) return { left: l.left + 16 * s, right: l.right - 16 * s };
    }
    const mon = this.monitorAt(env);
    return { left: mon.left + this.m.width / 2, right: mon.right - this.m.width / 2 };
  }

  private usableLedges(env: Env) {
    return env.ledges.filter((l) => this.isUsable(l, env));
  }

  /** Wide enough, and enough room above it on its monitor for the pet. */
  private isUsable(l: Ledge, env: Env) {
    if (l.right - l.left < 50 * this.s) return false;
    const cx = (l.left + l.right) / 2;
    const mon = env.monitors.find((m) => cx >= m.left && cx < m.right && l.y >= m.top && l.y <= m.bottom);
    return !!mon && l.y - mon.top > this.m.height * 0.8;
  }

  private monitorAt(env: Env): Rect {
    const mons = env.monitors.length
      ? env.monitors
      : [{ left: 0, top: 0, right: screen.width * this.s, bottom: screen.height * this.s }];
    const hit = mons.find((m) => this.x >= m.left && this.x < m.right && this.y >= m.top - 400 * this.s && this.y <= m.bottom + 400 * this.s);
    if (hit) return hit;
    let best = mons[0];
    let bestD = Infinity;
    for (const m of mons) {
      const d = Math.hypot((m.left + m.right) / 2 - this.x, (m.top + m.bottom) / 2 - this.y);
      if (d < bestD) {
        bestD = d;
        best = m;
      }
    }
    return best;
  }
}
