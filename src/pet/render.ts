import type { Pose } from "./brain";
import sheet from "./sprites.json";

// Sprite renderer. Frames come from public/sprites/cat.png, cut from the
// reference sheet by tools/slice_sheet.py. Each atlas cell has the cat
// horizontally centred with its feet `footGap` px above the bottom edge.
// The sheet's cats face left, so the sprite is mirrored when facing right.
//
// On top of the frames this adds procedural motion: squash & stretch,
// breathing, step bounce, lean, a springy pendulum swing when dragged,
// a ground shadow that stays on the floor, dust, and effect particles.

const SPRITE_URL = "/sprites/cat.png";
const BOX = 144; // window size, logical px (tauri.conf.json)
const FOOT_X = BOX / 2;
const FOOT_Y = BOX - 6; // footPad = 6 (main.ts)
const SCALE = 0.85; // sheet px -> logical px
const NATIVE_FACING = -1;
const CAT_H = 100; // rough drawn height, logical px
const DIZZY_IMPACT = 0.75; // matches HARD_LANDING in brain.ts

type FrameName = keyof typeof sheet.frames;

const HEART_BMP = [".X.X.", "XXXXX", ".XXX.", "..X.."];
const Z_BMP = ["XXXXX", "...X.", "..X..", ".X...", "XXXXX"];

interface Particle {
  kind: "heart" | "dust";
  /** World position, logical px (so dust stays put while the cat moves on). */
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
}

/** Motion layered on a frame. Angles in radians. */
interface Motion {
  sx: number;
  sy: number;
  dx: number;
  dy: number;
  /** Lean in the sprite's own (left-facing) frame, around the body centre. */
  lean: number;
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private img = new Image();
  private particles: Particle[] = [];
  private nextBlink = 2 + Math.random() * 3;
  private blinkLeft = 0;
  private lastFacing: number | null = null;
  private lastMode = "";
  private turnLeft = 0;
  private swing = 0; // pendulum angle while dragged (screen space)
  private swingV = 0;
  private dustTimer = 0;
  private lastPose: Pose | null = null;
  private clock = 0;

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext("2d")!;
    this.img.src = SPRITE_URL;
    this.resize();
    window.addEventListener("resize", () => this.resize());
  }

  private resize() {
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(window.innerWidth * dpr);
    this.canvas.height = Math.round(window.innerHeight * dpr);
  }

  spawnHearts(n = 3) {
    const p = this.lastPose;
    const wx = p ? p.wx : 0;
    const wy = p ? p.wy : 0;
    for (let i = 0; i < n; i++) {
      this.particles.push({
        kind: "heart",
        x: wx - 20 + Math.random() * 40,
        y: wy - CAT_H - 4 - Math.random() * 8,
        vx: (Math.random() - 0.5) * 18,
        vy: -26 - Math.random() * 10,
        age: -i * 0.12, // stagger
        life: 1.3,
        size: 3,
      });
    }
  }

  draw(p: Pose, dt: number) {
    this.clock += dt;
    this.lastPose = p;
    this.tickBlink(dt);
    this.tickTurn(p, dt);
    this.tickSwing(p, dt);
    this.emitDust(p, dt);
    this.lastMode = p.mode;

    const ctx = this.ctx;
    const dpr = window.devicePixelRatio || 1;
    const k = this.canvas.width / dpr / BOX; // logical box -> css px
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(dpr * k, 0, 0, dpr * k, 0, 0);

    this.shadow(p);
    this.drawParticles(p, dt, "dust");

    if (this.img.complete && this.img.naturalWidth) {
      const name = this.turnLeft > 0 ? "turnAround" : this.pick(p);
      const [col, row] = sheet.frames[name];
      const { cellW, cellH } = sheet;
      const m = this.motion(p);
      const w = cellW * SCALE;
      const h = cellH * SCALE;

      ctx.save();
      ctx.translate(FOOT_X + m.dx, FOOT_Y + m.dy);
      // pendulum swing hangs from the scruff, in screen space
      if (this.swing !== 0) {
        ctx.translate(0, -CAT_H);
        ctx.rotate(this.swing);
        ctx.translate(0, CAT_H);
      }
      ctx.scale(p.facing === NATIVE_FACING ? 1 : -1, 1);
      if (m.lean !== 0) {
        ctx.translate(0, -CAT_H * 0.45);
        ctx.rotate(m.lean);
        ctx.translate(0, CAT_H * 0.45);
      }
      ctx.scale(m.sx, m.sy);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(this.img, col * cellW, row * cellH, cellW, cellH, -w / 2, -h + sheet.footGap * SCALE, w, h);
      ctx.restore();
    }

    if (p.mode === "sleep") this.zzz(p.facing);
    this.drawParticles(p, dt, "heart");
  }

  // ---- frame selection ----------------------------------------------------

  private pick(p: Pose): FrameName {
    const t = p.t;
    const blink = this.blinkLeft > 0;
    const loop = (names: FrameName[], fps: number) => names[Math.floor(t * fps) % names.length];
    const once = (names: FrameName[], each: number) => names[Math.min(names.length - 1, Math.floor(t / each))];
    const stride = (names: FrameName[]) => names[Math.floor(p.walkPhase / (Math.PI / 2)) % 4];
    // cursor direction in the sprite's own (left-facing) frame
    const look = p.facing === NATIVE_FACING ? p.lookX : -p.lookX;

    switch (p.mode) {
      case "walk":
        return stride(["walk1", "walk2", "walk3", "walk4"]);
      case "sit":
        if (blink) return "blink";
        if (look < -0.35) return "lookLeft";
        if (look > 0.35) return "lookRight";
        return loop(["sit1", "sit2"], 0.6);
      case "rest":
        if (t > 8) return "rest4"; // settles all the way down
        return blink ? "rest2" : loop(["rest1", "rest3"], 0.4);
      case "sleep":
        return loop(["sleep1", "sleep2", "sleep3", "sleep4"], 1.2);
      case "wake":
        return once(["stretch1", "stretch2", "yawn1", "yawn2"], 0.5);
      case "happy":
        return once(["happy1", "happy2", "excited1", "excited2"], 0.3);
      case "groom":
        return loop(["pet2", "pet1", "pet2", "shake"], 1.4);
      case "held":
        return "surprised1";
      case "drag":
        return loop(["surprised1", "surprised2"], 3);
      case "fall":
        return loop(["surprised2", "excited2"], 7); // flailing
      case "jump":
        if (t < 0.18) return "stretch1";
        return p.vy < 0 ? "run2" : "run3";
      case "land":
        if (p.impact > DIZZY_IMPACT) return loop(["hurt1", "hurt2"], 3);
        return "rest1";
      case "alert":
        return t < 0.25 ? "alert2" : loop(["alert1", "alert2"], 3);
      case "stalk":
        return "play2"; // crouched, butt up
      case "chase":
        return stride(["run1", "run2", "run3", "run4"]);
      case "pounce":
        return p.vy < 0 ? "run2" : "play1";
      case "bat":
        return loop(["play1", "play2"], 6);
      default: // idle
        if (blink) return "idle4";
        return loop(["idle1", "idle2", "idle3", "idle2"], 3);
    }
  }

  // ---- procedural motion ---------------------------------------------------

  private motion(p: Pose): Motion {
    const m: Motion = { sx: 1, sy: 1, dx: 0, dy: 0, lean: 0 };
    const t = p.t;
    const breathe = (amp: number, rate: number) => {
      const b = Math.sin(this.clock * rate);
      m.sy *= 1 + amp * b;
      m.sx *= 1 - amp * 0.4 * b;
    };
    /** Decaying wobble after an impact: squash first, then a small overshoot. */
    const settle = (amount: number, time: number) => {
      const s = amount * Math.exp(-time * 9) * Math.cos(time * 22);
      m.sy *= 1 - s;
      m.sx *= 1 + s * 0.7;
    };

    switch (p.mode) {
      case "idle":
      case "sit":
        breathe(0.014, 2.4);
        break;
      case "rest":
        breathe(0.018, 1.9);
        break;
      case "sleep":
        breathe(0.03, 1.3);
        break;
      case "groom":
        breathe(0.01, 2.4);
        m.lean = Math.sin(this.clock * 3) * 0.03;
        break;
      case "walk": {
        // two small bounces per stride
        m.dy = -Math.abs(Math.sin(p.walkPhase)) * 1.6;
        m.lean = Math.sin(p.walkPhase) * 0.02;
        break;
      }
      case "chase": {
        const b = Math.abs(Math.sin(p.walkPhase));
        m.dy = -b * 4;
        m.sy = 0.96 + b * 0.08;
        m.sx = 1.04 - b * 0.06;
        m.lean = -0.1; // lean into the run
        break;
      }
      case "stalk": {
        const w = Math.sin(t * 22); // butt wiggle before the pounce
        m.sx = 1 + 0.025 * w;
        m.sy = 1 - 0.02 * w;
        m.lean = 0.03 * w;
        break;
      }
      case "pounce":
      case "jump": {
        if (p.mode === "jump" && t < 0.18) {
          const c = t / 0.18; // crouch, loading the spring
          m.sy = 1 - 0.12 * c;
          m.sx = 1 + 0.08 * c;
          break;
        }
        // stretch with speed, tilt along the arc (nose up rising, down falling)
        const speed = Math.hypot(p.vx, p.vy);
        const st = clamp(speed / 2500, 0, 0.14);
        m.sy = 1 + st;
        m.sx = 1 - st * 0.6;
        m.lean = clamp(-p.vy / 1100, -0.45, 0.45);
        break;
      }
      case "fall": {
        const st = clamp(p.vy / 3000, 0, 0.12);
        m.sy = 1 + st;
        m.sx = 1 - st * 0.5;
        m.lean = Math.sin(this.clock * 15) * 0.07; // flail
        break;
      }
      case "land":
        settle(0.08 + 0.18 * p.impact, t);
        if (p.impact > DIZZY_IMPACT) m.lean = Math.sin(this.clock * 6) * 0.05; // wobbly
        break;
      case "bat":
        settle(0.08, t);
        m.lean = Math.sin(t * 18) * 0.05;
        break;
      case "alert":
        settle(-0.1, t); // perk up: stretch tall, then settle
        break;
      case "happy":
        if (t < 0.6) {
          const hop = Math.abs(Math.sin(t * 10));
          m.dy = -hop * 7;
          m.sy = 0.94 + hop * 0.1;
          m.sx = 1.04 - hop * 0.06;
        } else settle(0.05, t - 0.6);
        break;
      case "wake":
        breathe(0.02, 3);
        break;
      case "held":
        m.sy = 1.06; // scooped up: a little stretched
        m.sx = 0.96;
        break;
      case "drag":
        m.sy = 1.08 + Math.min(0.06, Math.abs(p.vy) / 4000);
        m.sx = 0.94;
        break;
    }
    return m;
  }

  /** Spring that makes a dragged cat swing behind the cursor. */
  private tickSwing(p: Pose, dt: number) {
    const dragging = p.mode === "drag" || p.mode === "held";
    const target = dragging ? clamp(p.vx * 0.0016, -0.5, 0.5) : 0; // capped so it stays inside the window
    const sub = 4; // substeps keep the spring stable at low frame rates
    for (let i = 0; i < sub; i++) {
      const h = dt / sub;
      const acc = (target - this.swing) * 90 - this.swingV * (dragging ? 7 : 14);
      this.swingV += acc * h;
      this.swing += this.swingV * h;
    }
    if (!dragging && Math.abs(this.swing) < 0.002 && Math.abs(this.swingV) < 0.01) this.swing = this.swingV = 0;
  }

  /** Brief back-view frame when the pet turns around. */
  private tickTurn(p: Pose, dt: number) {
    if (this.turnLeft > 0) this.turnLeft -= dt;
    const turnable = p.mode === "walk" || p.mode === "idle" || p.mode === "sit";
    if (this.lastFacing !== null && p.facing !== this.lastFacing && turnable) this.turnLeft = 0.16;
    this.lastFacing = p.facing;
  }

  private tickBlink(dt: number) {
    if (this.blinkLeft > 0) {
      this.blinkLeft -= dt;
      return;
    }
    this.nextBlink -= dt;
    if (this.nextBlink <= 0) {
      this.blinkLeft = 0.14;
      this.nextBlink = 2.5 + Math.random() * 4;
    }
  }

  // ---- effects ------------------------------------------------------------

  /** Ground shadow: stays on the floor during hops and shrinks with height. */
  private shadow(p: Pose) {
    const airborne = p.mode === "fall" || p.mode === "held" || p.mode === "drag";
    if (airborne || p.lift > 90) return;
    const k = 1 / (1 + p.lift / 45);
    const ctx = this.ctx;
    ctx.fillStyle = `rgba(200, 140, 130, ${0.35 * k})`;
    ctx.beginPath();
    ctx.ellipse(FOOT_X, FOOT_Y + 1 + p.lift, 42 * k, 4.5 * k, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  private puff(x: number, y: number, vx: number, vy: number, size: number) {
    this.particles.push({ kind: "dust", x, y, vx, vy, age: 0, life: 0.45 + Math.random() * 0.25, size });
  }

  private emitDust(p: Pose, dt: number) {
    const entered = p.mode !== this.lastMode;
    // landing: a ring of puffs, bigger for harder landings
    if (entered && p.mode === "land") {
      const n = 3 + Math.round(p.impact * 5);
      for (let i = 0; i < n; i++) {
        const side = i % 2 ? 1 : -1;
        this.puff(p.wx + side * (14 + Math.random() * 16), p.wy - 1, side * (30 + Math.random() * 50 + p.impact * 40), -8 - Math.random() * 14, 2 + Math.round(Math.random() + p.impact));
      }
    }
    if (entered && p.mode === "bat") for (let i = 0; i < 3; i++) this.puff(p.wx + (Math.random() - 0.5) * 30, p.wy - 1, (Math.random() - 0.5) * 60, -10, 2);
    // take-off kick
    if ((p.mode === "jump" && this.lastMode === "jump" && p.t >= 0.18 && p.t - dt < 0.18) || (entered && p.mode === "pounce")) {
      for (let i = 0; i < 3; i++) this.puff(p.wx - p.facing * 10, p.wy - 1, -p.facing * (40 + Math.random() * 40), -6 - Math.random() * 10, 2);
    }
    // running: kicked up behind the feet
    if (p.mode === "chase") {
      this.dustTimer -= dt;
      if (this.dustTimer <= 0) {
        this.dustTimer = 0.09;
        this.puff(p.wx - p.facing * 18, p.wy - 1, -p.facing * (25 + Math.random() * 30), -5 - Math.random() * 12, 2);
      }
    }
  }

  private drawParticles(p: Pose, dt: number, kind: Particle["kind"]) {
    const ctx = this.ctx;
    for (const q of this.particles) {
      if (q.kind !== kind) continue;
      q.age += dt;
      if (q.age < 0) continue;
      q.x += q.vx * dt;
      q.y += q.vy * dt;
      const u = q.age / q.life;
      // world -> window
      const x = q.x - p.wx + FOOT_X;
      const y = q.y - p.wy + FOOT_Y;
      if (kind === "dust") {
        q.vx *= Math.exp(-dt * 4);
        q.vy += 20 * dt;
        const sz = q.size * (1 + u * 1.2);
        ctx.globalAlpha = 0.55 * (1 - u);
        ctx.fillStyle = "#e9d6c4";
        ctx.fillRect(Math.round(x - sz), Math.round(y - sz), Math.round(sz * 2), Math.round(sz * 2));
      } else {
        // heart: pops in, wobbles as it rises, fades out
        const pop = Math.min(1, q.age / 0.15);
        const px = Math.max(1, Math.round(q.size * (0.6 + 0.4 * pop)));
        const wob = Math.sin(q.age * 9) * 3;
        ctx.globalAlpha = Math.min(1, (1 - u) * 3);
        this.bitmapAt(HEART_BMP, x + wob - 2.5 * px, y, px, "#ef4f6a");
      }
    }
    ctx.globalAlpha = 1;
    this.particles = this.particles.filter((q) => q.age < q.life);
  }

  private bitmapAt(rows: string[], x0: number, y0: number, px: number, color: string) {
    const ctx = this.ctx;
    ctx.fillStyle = color;
    rows.forEach((row, y) => {
      for (let x = 0; x < row.length; x++) if (row[x] === "X") ctx.fillRect(Math.round(x0) + x * px, Math.round(y0) + y * px, px, px);
    });
  }

  private zzz(facing: number) {
    const ctx = this.ctx;
    for (let i = 0; i < 3; i++) {
      const u = (this.clock * 0.35 + i / 3) % 1;
      const side = facing === NATIVE_FACING ? 1 : -1;
      const x = FOOT_X + side * (34 + u * 12) - (side < 0 ? 10 : 0) + Math.sin(u * 7 + i) * 2;
      ctx.globalAlpha = Math.sin(u * Math.PI);
      this.bitmapAt(Z_BMP, x, 84 - u * 72, 2 + Math.round(u), "#3d3f78");
    }
    ctx.globalAlpha = 1;
  }
}
