import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow, PhysicalPosition } from "@tauri-apps/api/window";
import { Pet } from "./pet/brain";
import { Renderer, footPadPx } from "./pet/render";
import { config } from "./pet/config";
import type { Cursor, Env } from "./pet/types";

const { fps: FPS, calmFps: CALM_FPS, envPollMs: ENV_POLL_MS } = config.loop;
/** Calm poses only breathe; a lower rate looks identical and halves the work. */
const CALM: ReadonlySet<string> = new Set(["sleep", "rest"]);

async function main() {
  const win = getCurrentWindow();
  const canvas = document.getElementById("pet") as HTMLCanvasElement;
  const renderer = new Renderer(canvas);

  const scale = await win.scaleFactor();
  const size = await win.outerSize();
  const start = await win.outerPosition();
  let env = await invoke<Env>("get_env");
  let cursor = await invoke<Cursor>("get_cursor");

  const footPad = footPadPx(scale);
  const pet = new Pet(
    { scale, width: size.width, height: size.height, footPad },
    start.x + size.width / 2,
    start.y + size.height - footPad,
  );

  canvas.addEventListener("mousedown", (e) => {
    if (e.button === 0) pet.grabAt(cursor);
  });
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());

  let last = performance.now();
  // Hidden: blank the canvas (so summoning never flashes a stale frame) and stop working.
  let hidden = false;
  await listen("hidden", () => {
    hidden = true;
    renderer.clear();
  });
  await listen<Cursor>("summon", (e) => {
    hidden = false;
    last = performance.now(); // no giant dt after a long hide
    pet.summon(e.payload);
  });
  await listen<boolean>("pause", (e) => (pet.paused = e.payload));

  // Cursor every frame (drag needs it smooth); window layout a few times a second.
  let cursorInFlight = false;
  let lastEnvAt = 0;
  let lastPos = { x: NaN, y: NaN };
  let ignoring: boolean | null = null;

  const frame = (now: number) => {
    requestAnimationFrame(frame);
    if (hidden) return;
    // Cap the rate (high-refresh monitors would otherwise run 120-240 fps).
    const fps = CALM.has(pet.mode) ? CALM_FPS : FPS;
    if (now - last < 1000 / fps - 2) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;

    if (!cursorInFlight) {
      cursorInFlight = true;
      invoke<Cursor>("get_cursor")
        .then((c) => (cursor = c))
        .finally(() => (cursorInFlight = false));
    }
    if (now - lastEnvAt > ENV_POLL_MS) {
      lastEnvAt = now;
      invoke<Env>("get_env").then((e) => (env = e));
    }

    pet.update(dt, env, cursor);

    const pos = pet.windowPos();
    if (pos.x !== lastPos.x || pos.y !== lastPos.y) {
      lastPos = pos;
      win.setPosition(new PhysicalPosition(pos.x, pos.y));
    }

    // Click-through everywhere except the pet's body.
    const onCat = renderer.hit(cursor.x - pos.x, cursor.y - pos.y);
    const ignore = !(onCat || pet.mode === "held" || pet.mode === "drag");
    if (ignore !== ignoring) {
      ignoring = ignore;
      win.setIgnoreCursorEvents(ignore);
    }

    for (const ev of pet.events.splice(0)) {
      if (ev === "hearts") renderer.spawnHearts();
      if (ev === "poof") renderer.spawnPoof(pet.pose()); // at the new spot, not last frame's
    }
    renderer.draw(pet.pose(), dt);
  };
  requestAnimationFrame(frame);
}

main().catch((err) => console.error("buddy failed to start", err));
