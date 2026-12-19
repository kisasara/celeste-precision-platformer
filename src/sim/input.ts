// Deterministic SOCD (Last-Input Priority) input processor with Hold/Toggle Grab.
// ZERO DOM/Canvas imports.

import type { GrabMode, InputFrame, RawInput } from './types';

export type InputAction = keyof RawInput;

export const DEFAULT_KEY_BINDINGS: Readonly<Record<string, InputAction>> = {
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
  ArrowUp: 'up',
  KeyW: 'up',
  ArrowDown: 'down',
  KeyS: 'down',
  KeyC: 'jump',
  Space: 'jump',
  KeyJ: 'jump',
  KeyX: 'dash',
  KeyK: 'dash',
  KeyZ: 'grab',
  KeyL: 'grab',
  ShiftLeft: 'grab',
  ShiftRight: 'grab',
};

export function createEmptyRawInput(): RawInput {
  return {
    left: false,
    right: false,
    up: false,
    down: false,
    jump: false,
    dash: false,
    grab: false,
  };
}

export function createEmptyInputFrame(): InputFrame {
  return {
    moveX: 0,
    moveY: 0,
    jump: false,
    jumpPressed: false,
    jumpReleased: false,
    dash: false,
    dashPressed: false,
    grab: false,
  };
}

/**
 * Resolves raw directional + action states into a deterministic InputFrame
 * using last-input priority SOCD (Simultaneous Opposite Cardinal Directions)
 * and optional Hold vs Toggle Grab mode.
 */
export class InputProcessor {
  private readonly raw: RawInput = createEmptyRawInput();
  private readonly prevRaw: RawInput = createEmptyRawInput();
  private readonly frame: InputFrame = createEmptyInputFrame();
  private readonly heldCodesByAction: Record<InputAction, Set<string>> = {
    left: new Set(),
    right: new Set(),
    up: new Set(),
    down: new Set(),
    jump: new Set(),
    dash: new Set(),
    grab: new Set(),
  };

  private lastHorizontal: -1 | 1 = 1;
  private lastVertical: -1 | 1 = 1;
  private grabMode: GrabMode = 'hold';
  private grabLatched = false;

  public setGrabMode(mode: GrabMode): void {
    this.grabMode = mode;
    if (mode === 'hold') {
      this.grabLatched = false;
    }
  }

  public getGrabMode(): GrabMode {
    return this.grabMode;
  }

  public isGrabLatched(): boolean {
    return this.grabMode === 'toggle' && this.grabLatched;
  }

  /**
   * Update an action directly (useful for tests or custom bindings).
   */
  public setAction(action: InputAction, down: boolean): void {
    const wasDown = this.raw[action];
    this.raw[action] = down;
    if (down && !wasDown) {
      this.onDirectionPressed(action);
    }
  }

  /**
   * Update state from a KeyboardEvent.code string using DEFAULT_KEY_BINDINGS.
   * Returns true if the key code is bound.
   */
  public setKey(code: string, down: boolean): boolean {
    const action = DEFAULT_KEY_BINDINGS[code];
    if (!action) return false;
    const set = this.heldCodesByAction[action];
    const wasDown = set.size > 0;
    if (down) {
      set.add(code);
    } else {
      set.delete(code);
    }
    const isDown = set.size > 0;
    this.raw[action] = isDown;
    if (isDown && !wasDown) {
      this.onDirectionPressed(action);
    }
    return true;
  }

  private onDirectionPressed(action: InputAction): void {
    if (action === 'left') this.lastHorizontal = -1;
    else if (action === 'right') this.lastHorizontal = 1;
    else if (action === 'up') this.lastVertical = -1;
    else if (action === 'down') this.lastVertical = 1;
  }

  /**
   * Sample the current frame. Optionally pass a synthetic RawInput (for headless
   * Node simulation / deterministic tests); SOCD last-input priority is still
   * tracked across consecutive ticks.
   *
   * Note: returns a reused InputFrame object to avoid per-frame allocations.
   */
  public sample(overrideRaw?: RawInput): InputFrame {
    const cur = overrideRaw ?? this.raw;

    if (overrideRaw) {
      if (cur.left && !this.prevRaw.left) this.lastHorizontal = -1;
      if (cur.right && !this.prevRaw.right) this.lastHorizontal = 1;
      if (cur.up && !this.prevRaw.up) this.lastVertical = -1;
      if (cur.down && !this.prevRaw.down) this.lastVertical = 1;
    }

    // SOCD horizontal: last-input priority
    let moveX: -1 | 0 | 1 = 0;
    if (cur.left && cur.right) {
      moveX = this.lastHorizontal;
    } else if (cur.left) {
      moveX = -1;
    } else if (cur.right) {
      moveX = 1;
    }

    // SOCD vertical: last-input priority
    let moveY: -1 | 0 | 1 = 0;
    if (cur.up && cur.down) {
      moveY = this.lastVertical;
    } else if (cur.up) {
      moveY = -1;
    } else if (cur.down) {
      moveY = 1;
    }

    const grabPressed = cur.grab && !this.prevRaw.grab;
    if (this.grabMode === 'toggle' && grabPressed) {
      this.grabLatched = !this.grabLatched;
    }

    const f = this.frame;
    f.moveX = moveX;
    f.moveY = moveY;
    f.jump = cur.jump;
    f.jumpPressed = cur.jump && !this.prevRaw.jump;
    f.jumpReleased = !cur.jump && this.prevRaw.jump;
    f.dash = cur.dash;
    f.dashPressed = cur.dash && !this.prevRaw.dash;
    f.grab = this.grabMode === 'toggle' ? this.grabLatched : cur.grab;

    this.prevRaw.left = cur.left;
    this.prevRaw.right = cur.right;
    this.prevRaw.up = cur.up;
    this.prevRaw.down = cur.down;
    this.prevRaw.jump = cur.jump;
    this.prevRaw.dash = cur.dash;
    this.prevRaw.grab = cur.grab;

    return f;
  }

  public reset(): void {
    this.raw.left = false;
    this.raw.right = false;
    this.raw.up = false;
    this.raw.down = false;
    this.raw.jump = false;
    this.raw.dash = false;
    this.raw.grab = false;

    this.prevRaw.left = false;
    this.prevRaw.right = false;
    this.prevRaw.up = false;
    this.prevRaw.down = false;
    this.prevRaw.jump = false;
    this.prevRaw.dash = false;
    this.prevRaw.grab = false;

    this.heldCodesByAction.left.clear();
    this.heldCodesByAction.right.clear();
    this.heldCodesByAction.up.clear();
    this.heldCodesByAction.down.clear();
    this.heldCodesByAction.jump.clear();
    this.heldCodesByAction.dash.clear();
    this.heldCodesByAction.grab.clear();

    this.lastHorizontal = 1;
    this.lastVertical = 1;
    this.grabLatched = false;
  }
}
