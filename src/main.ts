import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow, PhysicalPosition } from "@tauri-apps/api/window";
import { Pet } from "./pet/brain";
import { Renderer } from "./pet/render";
import type { Cursor, Env } from "./pet/types";

const ENV_POLL_MS = 200;
const FOOT_PAD = 6; // logical px between feet and window bottom (matches render.ts)

async function main() {
  const win = getCurrentWindow();
  const canvas = document.getElementById("pet") as HTMLCanvasElement;
  const renderer = new Renderer(canvas);

  const scale = await win.scaleFactor();
  const size = await win.outerSize();
  const start = await win.outerPosition();
  let env = await invoke<Env>("get_env");
  let cursor = await invoke<Cursor>("get_cursor");

  const pet = new Pet(
    { scale, width: size.width, height: size.height, footPad: FOOT_PAD * scale },
    start.x + size.width / 2,
    start.y + size.height - FOOT_PAD * scale,
  );

  canvas.addEventListener("mousedown", (e) => {
    if (e.button === 0) pet.grabAt(cursor);
  });
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());

  await listen<Cursor>("summon", (e) => pet.summon(e.payload));

  // Cursor every frame (drag needs it smooth); window layout a few times a second.
  let cursorInFlight = false;
  let lastEnvAt = 0;
  let lastPos = { x: NaN, y: NaN };
  let ignoring: boolean | null = null;
  let last = performance.now();

  const frame = (now: number) => {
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
    const ignore = !(pet.hitTest(cursor) || pet.mode === "held" || pet.mode === "drag");
    if (ignore !== ignoring) {
      ignoring = ignore;
      win.setIgnoreCursorEvents(ignore);
    }

    for (const ev of pet.events.splice(0)) {
      if (ev === "hearts") renderer.spawnHearts();
    }
    renderer.draw(pet.pose(), dt);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

main().catch((err) => console.error("buddy failed to start", err));
