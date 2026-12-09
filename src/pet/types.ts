// Shapes returned by the Rust commands in src-tauri/src/desktop.rs.
// All coordinates are physical screen pixels.

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** A visible stretch of a window's top edge the pet can stand on. */
export interface Ledge {
  /** Window handle; several ledges share it when the edge is partly covered. */
  id: number;
  left: number;
  right: number;
  y: number;
  /** The window's left edge, used to ride along when the window moves. */
  wx: number;
}

export interface Env {
  /** Work areas (monitor minus taskbar). */
  monitors: Rect[];
  ledges: Ledge[];
  /** Milliseconds since the last keyboard/mouse input anywhere. */
  idle_ms: number;
}

export interface Cursor {
  x: number;
  y: number;
  /** Left mouse button currently held. */
  down: boolean;
}
