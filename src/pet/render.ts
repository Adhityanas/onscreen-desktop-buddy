import type { Mode, Pose } from "./brain";
import atlas from "./atlas.json";
import { config } from "./config";

// Pixel-perfect sprite renderer. Frames come from public/sprites/cat.png, built
// by tools/build_atlas.py from src/pet/animations.json. Every art pixel is drawn
// as an S x S block of device pixels (S a whole number) with smoothing off, so
// the pixel art stays crisp at any display scale. No stretching or rotation:
// all motion comes from the frames themselves.
//
// Works in device pixels. The window's physical size equals the canvas size.

const SPRITE_URL = "/sprites/cat.png";
/** Room under the feet for the contact shadow, logical px. */
export const FOOT_PAD = 6;
/** FOOT_PAD in whole device pixels, so the feet land exactly on a pixel row. */
export const footPadPx = (scale: number) => Math.round(FOOT_PAD * scale);

export type AnimName = keyof typeof atlas.anims;
type Side = { frames: number[][]; boxes: number[][] };
type Anim = { fps: number; loop: boolean; speed?: number; right: Side; left: Side };
const ANIMS = atlas.anims as Record<AnimName, Anim>;

/** Ground speed of a walk-cycle animation, logical px/s, so the paws don't slide. */
export function walkSpeed(name: AnimName, fps = ANIMS[name].fps): number {
  return (ANIMS[name].speed ?? 0) * fps * atlas.pixel;
}
/** Seconds a one-shot animation takes. */
export function animSecs(name: AnimName): number {
  const a = ANIMS[name];
  return a.right.frames.length / a.fps;
}

const CHASE_FPS = config.play.chaseFps; // walk cycle played fast for running
const CROUCH_SECS = config.jump.crouchSecs;
const TURN_SECS = 0.12;
const DIZZY_IMPACT = config.physics.hardLanding;
const SLEEPS: AnimName[] = ["sleep1", "sleep2", "sleep3", "sleep4"];

const HEART_BMP = [".X.X.", "XXXXX", ".XXX.", "..X.."];
const Z_BMP = ["XXXXX", "...XX", "..XX.", ".XX..", "XXXXX"]; // thick diagonal so it reads as a Z when small

interface Particle {
  kind: "heart" | "dust" | "spark";
  /** World position, logical px (so dust stays put while the cat moves on). */
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
}

interface Shown {
  anim: AnimName;
  frame: number;
  fps?: number;
}

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private img = new Image();
  private particles: Particle[] = [];
  private clock = 0;
  private lastPose: Pose | null = null;
  private lastMode: Mode | "" = "";
  private prevMode: Mode | "" = ""; // mode before the current one
  private lastFacing: number | null = null;
  private turnLeft = 0;
  private dustTimer = 0;
  private sleepAnim: AnimName = "sleep1";
  private shown: { anim: AnimName; frame: number; facing: number } | null = null;
  private lastSig = ""; // what's on the canvas now, to skip identical redraws
  // device-pixel layout
  private dpr = 1;
  private s = 4; // device px per art px
  private footX = 0;
  private footY = 0;

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext("2d")!;
    this.img.src = SPRITE_URL;
    this.resize();
    window.addEventListener("resize", () => this.resize());
  }

  private resize() {
    const dpr = window.devicePixelRatio || 1;
    this.dpr = dpr;
    this.canvas.width = Math.round(window.innerWidth * dpr);
    this.canvas.height = Math.round(window.innerHeight * dpr);
    this.s = Math.max(1, Math.round(atlas.pixel * dpr));
    this.lastSig = ""; // resizing wiped the canvas
    // Must match Pet.windowPos(): feet centred, footPadPx above the window bottom.
    this.footX = Math.floor(this.canvas.width / 2);
    this.footY = this.canvas.height - footPadPx(dpr);
  }

  spawnHearts(n = 3) {
    const p = this.lastPose;
    if (!p) return;
    const top = this.shown ? this.box(this.shown)[1] : 10;
    const headY = p.wy - ((atlas.footY - top) * this.s) / this.dpr;
    for (let i = 0; i < n; i++) {
      this.particles.push({
        kind: "heart",
        x: p.wx + (i - (n - 1) / 2) * 12,
        y: headY - 4,
        vx: (Math.random() - 0.5) * 14,
        vy: -28 - Math.random() * 8,
        age: -i * 0.12, // stagger
        life: 1.3,
      });
    }
  }

  /** Wipe everything (pet hidden); particles too, so nothing resumes mid-air. */
  clear() {
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.particles = [];
    this.lastSig = ""; // force a full draw when it comes back
  }

  /** Summon entrance: a ring of sparkles bursting out around the cat. */
  spawnPoof(p: Pose) {
    const n = 12;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const v = 70 + Math.random() * 40;
      this.particles.push({ kind: "spark", x: p.wx, y: p.wy - 30, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 20, age: 0, life: 0.45 + Math.random() * 0.2 });
    }
  }

  /** Is this point (device px, relative to the window) on the cat? Pixel-exact box test. */
  hit(lx: number, ly: number): boolean {
    if (!this.shown) return false;
    const [x0, y0, x1, y1] = this.box(this.shown);
    const ox = this.footX - atlas.footX * this.s;
    const oy = this.footY - atlas.footY * this.s;
    const m = this.s; // one art pixel of slack
    return lx >= ox + x0 * this.s - m && lx < ox + x1 * this.s + m && ly >= oy + y0 * this.s - m && ly < oy + y1 * this.s;
  }

  draw(p: Pose, dt: number) {
    this.clock += dt;
    if (p.mode !== this.lastMode) {
      this.prevMode = this.lastMode;
      this.onEnter(p.mode);
    }
    this.lastPose = p;
    this.tickTurn(p, dt);
    this.emitDust(p, dt);
    this.lastMode = p.mode;

    const shown = this.pick(p);
    this.shown = { ...shown, facing: p.facing };

    // Nothing moved on the canvas (a still pose, no effects)? Skip the redraw:
    // the window moving doesn't need one, and it saves the GPU compositing.
    const loaded = this.img.complete && this.img.naturalWidth > 0;
    const sig = `${shown.anim}/${shown.frame}/${p.facing}/${Math.round(p.lift)}/${p.mode === "fall" || p.mode === "held" || p.mode === "drag"}`;
    if (loaded && sig === this.lastSig && this.particles.length === 0 && p.mode !== "sleep") return;
    this.lastSig = loaded ? sig : "";

    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.imageSmoothingEnabled = false;
    this.shadow(p);
    this.drawParticles(p, dt, "dust");
    if (loaded) this.blit(this.shown);
    if (p.mode === "sleep") this.zzz(p.facing);
    this.drawParticles(p, dt, "heart");
    this.drawParticles(p, dt, "spark");
  }

  // ---- frames -------------------------------------------------------------

  private side(anim: AnimName, facing: number): Side {
    return facing > 0 ? ANIMS[anim].right : ANIMS[anim].left;
  }

  private box(s: { anim: AnimName; frame: number; facing: number }) {
    return this.side(s.anim, s.facing).boxes[s.frame];
  }

  private blit(s: { anim: AnimName; frame: number; facing: number }) {
    const [col, row] = this.side(s.anim, s.facing).frames[s.frame];
    const c = atlas.cell;
    const S = this.s;
    const x = this.footX - atlas.footX * S;
    const y = this.footY - atlas.footY * S;
    this.ctx.drawImage(this.img, col * c, row * c, c, c, x, y, c * S, c * S);
  }

  /** Frame index of `anim` after `t` seconds. */
  private at(anim: AnimName, t: number, fps = ANIMS[anim].fps): Shown {
    const a = ANIMS[anim];
    const n = a.right.frames.length;
    const i = fps > 0 ? Math.floor(t * fps) : 0;
    return { anim, frame: a.loop ? i % n : Math.min(i, n - 1) };
  }

  private onEnter(mode: Mode) {
    if (mode === "sleep") {
      // curl up from a loaf, otherwise any of the sleeping poses
      this.sleepAnim = this.lastMode === "rest" ? "sleep2" : SLEEPS[Math.floor(Math.random() * SLEEPS.length)];
    }
  }

  private pick(p: Pose): Shown {
    const t = p.t;
    if (this.turnLeft > 0) return this.at("turn", 0);
    const lying = this.prevMode === "sleep" || this.prevMode === "rest";

    switch (p.mode) {
      case "walk":
        return this.at("walk", t);
      case "chase":
        return this.at("walk", t, CHASE_FPS);
      case "idle":
        return this.at("stand", t);
      case "sit":
        return this.at("sit", t);
      case "rest":
        // eyes open, drowsy blinks, then dozing off
        if (t > 8 || t % 4 > 3.7) return this.at("doze", t);
        return this.at("loaf", t);
      case "sleep":
        return this.at(this.sleepAnim, t);
      case "wake":
        return this.at(lying ? "yawnLie" : "yawn", t);
      case "groom":
        return this.at(lying ? "washLie" : "wash", t);
      case "sniff":
        return this.at("sniff", t);
      case "scratch":
        return this.at("scratch", t);
      case "meow":
      case "happy":
        return this.at("meow", t);
      case "held":
        return this.at("alert", t);
      case "drag":
        return this.at("dangle", t);
      case "fall":
        return this.at("sprawl", t);
      case "jump":
        return t < CROUCH_SECS ? this.at("crouch", t) : this.at("leap", t);
      case "land":
        if (p.impact > DIZZY_IMPACT) return this.at("hiss", t); // grumpy after a hard landing
        return this.at("crouch", t);
      case "alert":
        return this.at("alert", t);
      case "stalk":
        return this.at("crouch", t);
      case "pounce":
        return this.at("leap", t);
      case "bat":
        return this.at("swat", t);
    }
  }

  /** Brief front-facing frame when the cat turns around. */
  private tickTurn(p: Pose, dt: number) {
    if (this.turnLeft > 0) this.turnLeft -= dt;
    const turnable = p.mode === "walk" || p.mode === "idle" || p.mode === "sit";
    if (this.lastFacing !== null && p.facing !== this.lastFacing && turnable) this.turnLeft = TURN_SECS;
    this.lastFacing = p.facing;
  }

  // ---- effects (all on the art-pixel grid) ----------------------------------

  /** Flat dark contact shadow just under the feet; shrinks as the cat leaves the ground. */
  private shadow(p: Pose) {
    if (p.mode === "fall" || p.mode === "held" || p.mode === "drag" || !this.shown) return;
    const S = this.s;
    const lift = Math.round((p.lift * this.dpr) / S); // art px above the ground
    if (lift > 24) return;
    const [x0, , x1] = this.box(this.shown);
    const shrink = Math.min(4, Math.floor(lift / 5));
    const l = x0 + 1 + shrink;
    const r = x1 - 1 - shrink;
    if (r - l < 2) return;
    const ox = this.footX - atlas.footX * S;
    const y = this.footY + lift * S;
    const ctx = this.ctx;
    ctx.fillStyle = "rgba(20, 12, 10, 0.22)";
    ctx.fillRect(ox + (l + 1) * S, y, (r - l - 2) * S, S); // rounded ends: inner row...
    ctx.fillRect(ox + l * S, y, (r - l) * S, Math.max(1, Math.round(S / 2))); // ...over a wider half row
  }

  private puff(x: number, y: number, vx: number, vy: number) {
    this.particles.push({ kind: "dust", x, y, vx, vy, age: 0, life: 0.4 + Math.random() * 0.2 });
  }

  private emitDust(p: Pose, dt: number) {
    const entered = p.mode !== this.lastMode;
    if (entered && p.mode === "land") {
      const n = 2 + Math.round(p.impact * 4);
      for (let i = 0; i < n; i++) {
        const side = i % 2 ? 1 : -1;
        this.puff(p.wx + side * (10 + Math.random() * 12), p.wy - 2, side * (30 + Math.random() * 40 + p.impact * 40), -10 - Math.random() * 10);
      }
    }
    if ((p.mode === "jump" && this.lastMode === "jump" && p.t >= CROUCH_SECS && p.t - dt < CROUCH_SECS) || (entered && p.mode === "pounce")) {
      for (let i = 0; i < 2; i++) this.puff(p.wx - p.facing * 8, p.wy - 2, -p.facing * (40 + Math.random() * 30), -8);
    }
    if (p.mode === "chase") {
      this.dustTimer -= dt;
      if (this.dustTimer <= 0) {
        this.dustTimer = 0.12;
        this.puff(p.wx - p.facing * 14, p.wy - 2, -p.facing * (25 + Math.random() * 25), -6 - Math.random() * 8);
      }
    }
  }

  private drawParticles(p: Pose, dt: number, kind: Particle["kind"]) {
    const ctx = this.ctx;
    const S = this.s;
    const half = Math.max(1, Math.round(S / 2));
    for (const q of this.particles) {
      if (q.kind !== kind) continue;
      q.age += dt;
      if (q.age < 0) continue;
      q.x += q.vx * dt;
      q.y += q.vy * dt;
      const u = q.age / q.life;
      // world (logical) -> canvas (device), snapped to the art grid
      const x = this.snap(this.footX + (q.x - p.wx) * this.dpr);
      const y = this.snap(this.footY + (q.y - p.wy) * this.dpr);
      if (kind === "dust") {
        q.vx *= Math.exp(-dt * 4);
        q.vy += 20 * dt;
        ctx.globalAlpha = 0.6 * (1 - u);
        ctx.fillStyle = "#e8dccb";
        const sz = u < 0.5 ? S : half;
        ctx.fillRect(x, y, sz, sz);
      } else if (kind === "spark") {
        q.vx *= Math.exp(-dt * 3);
        q.vy *= Math.exp(-dt * 3);
        ctx.globalAlpha = 1 - u;
        // a little plus-shaped twinkle that shrinks to a dot
        // gold then orange: saturated enough to read on white pages and dark themes alike
        ctx.fillStyle = u < 0.5 ? "#ffc23d" : "#ff8a3d";
        ctx.fillRect(x, y, half, half);
        if (u < 0.6) {
          ctx.fillRect(x - half, y, half, half);
          ctx.fillRect(x + half, y, half, half);
          ctx.fillRect(x, y - half, half, half);
          ctx.fillRect(x, y + half, half, half);
        }
      } else {
        const wob = Math.round(Math.sin(q.age * 9)) * half;
        ctx.globalAlpha = Math.min(1, (1 - u) * 3);
        this.bitmapAt(HEART_BMP, x + wob - 2 * half, y, half, "#ef4f6a");
      }
    }
    ctx.globalAlpha = 1;
    this.particles = this.particles.filter((q) => q.age < q.life);
  }

  /** Snap a device x/y onto the cat's art-pixel grid. */
  private snap(v: number) {
    const S = this.s;
    return Math.round(v / S) * S;
  }

  private bitmapAt(rows: string[], x0: number, y0: number, px: number, color: string) {
    const ctx = this.ctx;
    ctx.fillStyle = color;
    rows.forEach((row, y) => {
      for (let x = 0; x < row.length; x++) if (row[x] === "X") ctx.fillRect(x0 + x * px, y0 + y * px, px, px);
    });
  }

  private zzz(facing: number) {
    const S = this.s;
    const half = Math.max(1, Math.round(S / 2));
    const top = this.shown ? this.box(this.shown)[1] : 16;
    const ox = this.footX - atlas.footX * S;
    const headY = this.footY - (atlas.footY - top) * S;
    for (let i = 0; i < 3; i++) {
      const u = (this.clock * 0.35 + i / 3) % 1;
      const side = facing > 0 ? 1 : -1; // drift up from the head end
      const ax = side > 0 ? atlas.footX + 6 : atlas.footX - 10;
      const x = ox + Math.round(ax + side * u * 5 + Math.sin(u * 7 + i)) * S;
      const y = headY - Math.round(u * 16) * S;
      const px = u > 0.5 ? S : half;
      this.ctx.globalAlpha = Math.sin(u * Math.PI) * 0.8;
      this.bitmapAt(Z_BMP, x + half, y + half, px, "#3d3f78"); // drop shadow keeps it legible anywhere
      this.ctx.globalAlpha = Math.sin(u * Math.PI);
      this.bitmapAt(Z_BMP, x, y, px, "#f4f1ff");
    }
    this.ctx.globalAlpha = 1;
  }
}
