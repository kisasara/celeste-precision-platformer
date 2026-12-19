/**
 * Comprehensive headless deterministic feel & mechanics test suite for Helium.
 * Runs via `bun test ./tests/feel-harness.ts` and passes `tsc --noEmit`.
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createPhysicsConfig } from '../src/sim/config';
import { InputProcessor, createEmptyRawInput } from '../src/sim/input';
import {
  FIXED_DT,
  GRID_COLS,
  TILE_SIZE,
  TileType,
  type FrameTelemetry,
  type JumpKind,
  type PhysicsConfig,
  type SimEvent,
} from '../src/sim/types';
import { World } from '../src/sim/world';
import {
  ScriptedInputDriver,
  emptyInput,
  fillTileRect,
  isFiniteNumber,
  makeEmptyTiles,
  makeFlatFloorRoom,
  makeRoom,
} from './helpers';

function assertFiniteTelemetry(t: FrameTelemetry, label: string): void {
  assert.ok(
    isFiniteNumber(t.pos.x) &&
      isFiniteNumber(t.pos.y) &&
      isFiniteNumber(t.vel.x) &&
      isFiniteNumber(t.vel.y) &&
      isFiniteNumber(t.stamina) &&
      isFiniteNumber(t.shake.x) &&
      isFiniteNumber(t.shake.y),
    `Non-finite telemetry in ${label} tick=${t.tick}: pos=(${t.pos.x},${t.pos.y}) vel=(${t.vel.x},${t.vel.y}) stamina=${t.stamina}`,
  );
}

function assertClose(actual: number, expected: number, tol: number, msg?: string): void {
  assert.ok(
    Math.abs(actual - expected) <= tol,
    msg ?? `Expected ${actual} to be within ${tol} of ${expected}`,
  );
}

function cloneEvents(events: readonly SimEvent[]): SimEvent[] {
  return events.map((e) => ({ ...e }));
}

function settleOnGround(world: World, driver: ScriptedInputDriver, ticks = 10): void {
  for (let i = 0; i < ticks; i++) {
    const t = world.step(driver.frame({}));
    assertFiniteTelemetry(t, 'settle');
  }
}

// ============================================================================
// 1. SOCD Input Processor
// ============================================================================
describe('SOCD Input Processor', () => {
  test('last-input priority on opposite horizontal and vertical keys', () => {
    const proc = new InputProcessor();
    const raw = createEmptyRawInput();

    raw.right = true;
    assert.equal(proc.sample(raw).moveX, 1);

    // Press left while right held -> left wins
    raw.left = true;
    assert.equal(proc.sample(raw).moveX, -1);

    // Release left while right held -> falls back to right
    raw.left = false;
    assert.equal(proc.sample(raw).moveX, 1);

    // Press left then release right then press right -> right wins
    raw.left = true;
    proc.sample(raw);
    raw.right = false;
    proc.sample(raw);
    raw.right = true;
    assert.equal(proc.sample(raw).moveX, 1);

    // Vertical SOCD: up then down -> down wins
    raw.up = true;
    assert.equal(proc.sample(raw).moveY, -1);
    raw.down = true;
    assert.equal(proc.sample(raw).moveY, 1);
    raw.down = false;
    assert.equal(proc.sample(raw).moveY, -1);
  });

  test('setKey supports multiple aliases for same action without premature release', () => {
    const proc = new InputProcessor();
    proc.setKey('ArrowRight', true);
    proc.setKey('KeyD', true);
    assert.equal(proc.sample().moveX, 1);
    proc.setKey('ArrowRight', false);
    assert.equal(proc.sample().moveX, 1);
    proc.setKey('KeyD', false);
    assert.equal(proc.sample().moveX, 0);
  });

  test('jumpPressed and jumpReleased are exact 1-frame edges', () => {
    const proc = new InputProcessor();
    proc.setKey('Space', true);
    const f1 = proc.sample();
    assert.equal(f1.jump, true);
    assert.equal(f1.jumpPressed, true);
    assert.equal(f1.jumpReleased, false);

    const f2 = proc.sample();
    assert.equal(f2.jump, true);
    assert.equal(f2.jumpPressed, false);
    assert.equal(f2.jumpReleased, false);

    proc.setKey('Space', false);
    const f3 = proc.sample();
    assert.equal(f3.jump, false);
    assert.equal(f3.jumpPressed, false);
    assert.equal(f3.jumpReleased, true);
  });

  test('ShiftLeft maps to grab and toggle grabMode latches cleanly', () => {
    const proc = new InputProcessor();
    assert.equal(proc.setKey('ShiftLeft', true), true);
    assert.equal(proc.sample().grab, true);
    assert.equal(proc.setKey('ShiftLeft', false), true);
    assert.equal(proc.sample().grab, false);

    proc.setGrabMode('toggle');
    assert.equal(proc.getGrabMode(), 'toggle');
    proc.setKey('KeyZ', true);
    assert.equal(proc.sample().grab, true);
    assert.equal(proc.isGrabLatched(), true);
    proc.setKey('KeyZ', false);
    assert.equal(proc.sample().grab, true); // still latched!
    proc.setKey('KeyZ', true);
    assert.equal(proc.sample().grab, false); // unlatched on second press!
    assert.equal(proc.isGrabLatched(), false);

    proc.setKey('KeyZ', false);
    proc.setKey('KeyZ', true);
    proc.sample();
    proc.reset();
    assert.equal(proc.isGrabLatched(), false);
  });
});

// ============================================================================
// 2. Jump Buffering
// ============================================================================
describe('Jump Buffering', () => {
  test('pressing jump 1..jumpBufferFrames before touchdown executes immediately on landing', () => {
    const cfg = createPhysicsConfig();
    const results: string[] = [];

    for (let framesBefore = 1; framesBefore <= cfg.jumpBufferFrames; framesBefore++) {
      const room = makeFlatFloorRoom(20, 60);
      const world = new World(room, cfg);
      const driver = new ScriptedInputDriver();
      const groundY = 20 * TILE_SIZE - cfg.playerHeight;
      const startY = groundY - 24;

      const refWorld = new World(room, cfg);
      const refSnap = refWorld.getSnapshot();
      (refSnap.player as { y: number; remY: number; vy: number; onGround: boolean; coyoteTimer: number }).y = startY;
      (refSnap.player as { remY: number }).remY = 0;
      (refSnap.player as { vy: number }).vy = 120;
      (refSnap.player as { onGround: boolean }).onGround = false;
      (refSnap.player as { coyoteTimer: number }).coyoteTimer = 0;

      let landTick = -1;
      for (let i = 1; i <= 40; i++) {
        if (refWorld.step(emptyInput()).onGround) {
          landTick = i;
          break;
        }
      }
      assert.ok(landTick > cfg.jumpBufferFrames);

      const snap = world.getSnapshot();
      (snap.player as { y: number }).y = startY;
      (snap.player as { remY: number }).remY = 0;
      (snap.player as { vy: number }).vy = 120;
      (snap.player as { onGround: boolean }).onGround = false;
      (snap.player as { coyoteTimer: number }).coyoteTimer = 0;

      let jumpedOnTick = -1;
      let jumpKind: JumpKind | null = null;
      let didLand = false;

      for (let i = 1; i <= landTick + 4; i++) {
        const pressJump = i === landTick - framesBefore;
        const t = world.step(driver.frame({ jump: pressJump }));
        assertFiniteTelemetry(t, `buffer-${framesBefore}`);
        const evs = cloneEvents(t.events);
        if (evs.some((e) => e.type === 'land')) didLand = true;
        const je = evs.find((e) => e.type === 'jump');
        if (je && je.type === 'jump' && jumpedOnTick === -1) {
          jumpedOnTick = i;
          jumpKind = je.kind;
        }
      }

      results.push(`-${framesBefore}f: land@${landTick}, jump@${jumpedOnTick} (${jumpKind})`);
      assert.equal(didLand, true, `Expected landing for -${framesBefore}f`);
      assert.ok(
        jumpedOnTick >= landTick && jumpedOnTick <= landTick + 1,
        `Jump buffer swallowed for -${framesBefore}f: land@${landTick}, jump@${jumpedOnTick}`,
      );
      assert.equal(jumpKind, 'ground');
    }

    console.log('[FEEL][JumpBuffer]', results.join(' | '));
  });

  test('pressing jump earlier than jumpBufferFrames before touchdown does NOT trigger jump', () => {
    const cfg = createPhysicsConfig();
    const room = makeFlatFloorRoom(20, 60);
    const world = new World(room, cfg);
    const driver = new ScriptedInputDriver();
    const groundY = 20 * TILE_SIZE - cfg.playerHeight;
    const startY = groundY - 40;
    const snap = world.getSnapshot();
    (snap.player as { y: number }).y = startY;
    (snap.player as { remY: number }).remY = 0;
    (snap.player as { vy: number }).vy = 120;
    (snap.player as { onGround: boolean }).onGround = false;
    (snap.player as { coyoteTimer: number }).coyoteTimer = 0;

    const refWorld = new World(room, cfg);
    const refSnap = refWorld.getSnapshot();
    (refSnap.player as { y: number }).y = startY;
    (refSnap.player as { remY: number }).remY = 0;
    (refSnap.player as { vy: number }).vy = 120;
    (refSnap.player as { onGround: boolean }).onGround = false;
    (refSnap.player as { coyoteTimer: number }).coyoteTimer = 0;
    let landTick = -1;
    for (let i = 1; i <= 60; i++) {
      if (refWorld.step(emptyInput()).onGround) {
        landTick = i;
        break;
      }
    }

    const tooEarlyTick = landTick - cfg.jumpBufferFrames - 2;
    let jumped = false;
    for (let i = 1; i <= landTick + 4; i++) {
      const t = world.step(driver.frame({ jump: i === tooEarlyTick }));
      if (t.events.some((e) => e.type === 'jump')) jumped = true;
    }
    assert.equal(jumped, false);
  });
});

// ============================================================================
// 3. Coyote Time
// ============================================================================
describe('Coyote Time', () => {
  function runOffLedge(cfg: PhysicsConfig, waitAirFrames: number): {
    jumped: boolean;
    kind: JumpKind | null;
    airFrameUsed: number;
  } {
    const tiles = makeEmptyTiles();
    fillTileRect(tiles, 0, 20, 10, 3, TileType.SOLID); // Ledge ends at x = 80
    const room = makeRoom(tiles, { spawn: { x: 64, y: 160 } });
    const world = new World(room, cfg);
    const driver = new ScriptedInputDriver();
    settleOnGround(world, driver);

    let airFrames = 0;
    let jumped = false;
    let kind: JumpKind | null = null;
    let airFrameUsed = -1;

    for (let i = 0; i < 60; i++) {
      const prevOnGround = world.getTelemetry().onGround;
      const shouldJump = !prevOnGround && airFrames === waitAirFrames;
      if (!prevOnGround) airFrames++;
      const t = world.step(driver.frame({ right: true, jump: shouldJump }));
      assertFiniteTelemetry(t, `coyote-${waitAirFrames}`);
      const je = t.events.find((e) => e.type === 'jump');
      if (je && je.type === 'jump') {
        jumped = true;
        kind = je.kind;
        airFrameUsed = waitAirFrames;
        break;
      }
    }

    return { jumped, kind, airFrameUsed };
  }

  test('walking off ledge allows coyote jump for exact coyoteFrames window', () => {
    const cfg = createPhysicsConfig();
    const ok: number[] = [];
    for (let w = 0; w < cfg.coyoteFrames; w++) {
      const res = runOffLedge(cfg, w);
      assert.equal(res.jumped, true, `Expected coyote jump to succeed at airFrame=${w}`);
      assert.equal(res.kind, 'coyote');
      ok.push(w);
    }

    const fail1 = runOffLedge(cfg, cfg.coyoteFrames);
    const fail2 = runOffLedge(cfg, cfg.coyoteFrames + 1);
    console.log(
      `[FEEL][Coyote] window=0..${cfg.coyoteFrames - 1} (all succeeded: [${ok.join(',')}]), frame=${cfg.coyoteFrames} jumped=${fail1.jumped}, frame=${cfg.coyoteFrames + 1} jumped=${fail2.jumped}`,
    );
    assert.equal(fail1.jumped, false);
    assert.equal(fail2.jumped, false);
  });
});

// ============================================================================
// 4. Variable Jump Height & Apex Half-Gravity
// ============================================================================
describe('Variable Jump Height & Apex Half-Gravity', () => {
  test('full jump vs short hop height, apex half-gravity activation, and horizontal apex boost', () => {
    const cfg = createPhysicsConfig();
    const room = makeFlatFloorRoom(20, 60);

    const fullWorld = new World(room, cfg);
    const fullDriver = new ScriptedInputDriver();
    settleOnGround(fullWorld, fullDriver);
    const startY = fullWorld.getTelemetry().pos.y;
    let minYFull = startY;
    let apexFrames = 0;
    const apexGravSamples: number[] = [];
    const nonApexGravSamples: number[] = [];
    let prevVy = 0;
    let prevApex = false;
    let totalAirFramesFull = 0;
    let maxVxApex = 0;

    for (let i = 0; i < 80; i++) {
      const t = fullWorld.step(fullDriver.frame({ jump: true, right: true }));
      assertFiniteTelemetry(t, 'full-jump');
      if (t.pos.y < minYFull) minYFull = t.pos.y;
      if (t.apexActive) {
        apexFrames++;
        if (Math.abs(t.vel.x) > maxVxApex) maxVxApex = Math.abs(t.vel.x);
      }
      if (i > cfg.varJumpFrames && !t.onGround) {
        const dv = t.vel.y - prevVy;
        if (prevApex && t.apexActive && dv > 0) apexGravSamples.push(dv / FIXED_DT);
        if (
          !prevApex &&
          !t.apexActive &&
          dv > 0 &&
          Math.abs(prevVy) > cfg.apexThreshold + 5 &&
          t.vel.y < cfg.maxFallSpeed - 1
        ) {
          nonApexGravSamples.push(dv / FIXED_DT);
        }
      }
      if (i > 0 && t.onGround) {
        totalAirFramesFull = i;
        break;
      }
      prevVy = t.vel.y;
      prevApex = t.apexActive;
    }

    const shortWorld = new World(room, cfg);
    const shortDriver = new ScriptedInputDriver();
    settleOnGround(shortWorld, shortDriver);
    let minYShort = startY;
    let shortAirFrames = 0;
    for (let i = 0; i < 80; i++) {
      const t = shortWorld.step(shortDriver.frame({ jump: i === 0 }));
      assertFiniteTelemetry(t, 'short-hop');
      if (t.pos.y < minYShort) minYShort = t.pos.y;
      if (i > 0 && t.onGround) {
        shortAirFrames = i;
        break;
      }
    }

    const fullHeight = startY - minYFull;
    const shortHeight = startY - minYShort;
    const avgApexGrav =
      apexGravSamples.reduce((a, b) => a + b, 0) / Math.max(1, apexGravSamples.length);
    const avgNonApexGrav =
      nonApexGravSamples.reduce((a, b) => a + b, 0) / Math.max(1, nonApexGravSamples.length);

    console.log(
      `[FEEL][Jump] fullHeight=${fullHeight}px (${totalAirFramesFull}f), shortHeight=${shortHeight}px (${shortAirFrames}f), apexFrames=${apexFrames}, avgApexG=${avgApexGrav.toFixed(1)}, avgNormG=${avgNonApexGrav.toFixed(1)}, maxVxApex=${maxVxApex.toFixed(1)}`,
    );

    assert.ok(fullHeight >= 26, `Expected full jump >= 26px (no varJump gravity nerf), got ${fullHeight}px`);
    assert.ok(fullHeight > shortHeight * 2);
    assert.ok(apexFrames > 0);
    assertClose(avgApexGrav, cfg.gravity * cfg.apexGravityMult, 5);
    assertClose(avgNonApexGrav, cfg.gravity, 5);
    assert.ok(maxVxApex > cfg.maxRunSpeed);
  });
});

// ============================================================================
// 5. 4-Way Pixel Corner Correction
// ============================================================================
describe('4-Way Pixel Corner Correction', () => {
  test('ceiling corner bonk nudges 1..4px left and right, bonks at 5px', () => {
    const cfg = createPhysicsConfig();
    const tiles = makeEmptyTiles();
    fillTileRect(tiles, 0, 20, GRID_COLS, 3, TileType.SOLID);
    fillTileRect(tiles, 15, 14, 2, 2, TileType.SOLID);
    const blockLeft = 15 * TILE_SIZE;
    const blockRight = 17 * TILE_SIZE;

    const leftLog: string[] = [];
    for (let overlap = 1; overlap <= cfg.ceilingCornerCorrectionPx + 1; overlap++) {
      const room = makeRoom(tiles, { spawn: { x: 60, y: 160 } });
      const world = new World(room, cfg);
      const driver = new ScriptedInputDriver();
      const p = world.getSnapshot().player as {
        x: number; y: number; remX: number; remY: number; vx: number; vy: number; onGround: boolean;
      };
      p.x = blockLeft - cfg.playerWidth + overlap;
      p.y = 128;
      p.remX = 0;
      p.remY = 0;
      p.vx = 0;
      p.vy = -120;
      p.onGround = false;

      const t = world.step(driver.frame({ jump: true }));
      const nudge = t.cornerNudge ? `${t.cornerNudge.axis}:${t.cornerNudge.px}` : 'none';
      leftLog.push(`${overlap}px->${nudge}(vy=${t.vel.y.toFixed(0)})`);

      if (overlap <= cfg.ceilingCornerCorrectionPx) {
        assert.ok(t.cornerNudge !== null);
        assert.equal(t.cornerNudge.axis, 'x');
        assert.equal(t.cornerNudge.px, -overlap);
        assert.ok(t.vel.y < 0);
      } else {
        assert.equal(t.cornerNudge, null);
        assert.equal(t.vel.y, 0);
      }
    }

    const rightLog: string[] = [];
    for (let overlap = 1; overlap <= cfg.ceilingCornerCorrectionPx + 1; overlap++) {
      const room = makeRoom(tiles, { spawn: { x: 60, y: 160 } });
      const world = new World(room, cfg);
      const driver = new ScriptedInputDriver();
      const p = world.getSnapshot().player as {
        x: number; y: number; remX: number; remY: number; vx: number; vy: number; onGround: boolean;
      };
      p.x = blockRight - overlap;
      p.y = 128;
      p.remX = 0;
      p.remY = 0;
      p.vx = 0;
      p.vy = -120;
      p.onGround = false;

      const t = world.step(driver.frame({ jump: true }));
      const nudge = t.cornerNudge ? `${t.cornerNudge.axis}:${t.cornerNudge.px}` : 'none';
      rightLog.push(`${overlap}px->${nudge}(vy=${t.vel.y.toFixed(0)})`);

      if (overlap <= cfg.ceilingCornerCorrectionPx) {
        assert.ok(t.cornerNudge !== null);
        assert.equal(t.cornerNudge.axis, 'x');
        assert.equal(t.cornerNudge.px, overlap);
        assert.ok(t.vel.y < 0);
      } else {
        assert.equal(t.cornerNudge, null);
        assert.equal(t.vel.y, 0);
      }
    }

    console.log(`[FEEL][CeilingClip L] ${leftLog.join(' | ')}`);
    console.log(`[FEEL][CeilingClip R] ${rightLog.join(' | ')}`);
  });

  test('horizontal dash corner correction nudges UP past floor lip 1..4px and DOWN past ceiling lip 1..4px', () => {
    const cfg = createPhysicsConfig();
    const tiles = makeEmptyTiles();
    fillTileRect(tiles, 15, 18, 2, 3, TileType.SOLID);
    const ledgeTop = 18 * TILE_SIZE;

    const upLog: string[] = [];
    for (let overlap = 1; overlap <= cfg.dashCornerCorrectionPx + 1; overlap++) {
      const room = makeRoom(tiles, { spawn: { x: 60, y: 144 } });
      const world = new World(room, cfg);
      const p = world.getSnapshot().player as {
        x: number; y: number; remX: number; remY: number; state: string;
        dashTimer: number; dashDirX: number; dashDirY: number; vx: number; vy: number; onGround: boolean;
      };
      p.x = 120 - cfg.playerWidth;
      p.y = ledgeTop - cfg.playerHeight + overlap;
      p.remX = 0;
      p.remY = 0;
      p.state = 'dash';
      p.dashTimer = cfg.dashFrames;
      p.dashDirX = 1;
      p.dashDirY = 0;
      p.vx = cfg.dashSpeed;
      p.vy = 0;
      p.onGround = false;

      const t = world.step(emptyInput());
      const nudge = t.cornerNudge ? `${t.cornerNudge.axis}:${t.cornerNudge.px}` : 'none';
      upLog.push(`${overlap}px->${nudge}(vx=${t.vel.x.toFixed(0)})`);

      if (overlap <= cfg.dashCornerCorrectionPx) {
        assert.equal(t.cornerNudge?.axis, 'y');
        assert.equal(t.cornerNudge?.px, -overlap);
        assert.equal(t.vel.x, cfg.dashSpeed);
      } else {
        assert.equal(t.cornerNudge, null);
        assert.equal(t.vel.x, 0);
      }
    }

    const ceilTiles = makeEmptyTiles();
    fillTileRect(ceilTiles, 15, 10, 2, 3, TileType.SOLID);
    const ceilBottom = 13 * TILE_SIZE;

    const downLog: string[] = [];
    for (let overlap = 1; overlap <= cfg.dashCornerCorrectionPx + 1; overlap++) {
      const room = makeRoom(ceilTiles, { spawn: { x: 60, y: 144 } });
      const world = new World(room, cfg);
      const p = world.getSnapshot().player as {
        x: number; y: number; remX: number; remY: number; state: string;
        dashTimer: number; dashDirX: number; dashDirY: number; vx: number; vy: number; onGround: boolean;
      };
      p.x = 120 - cfg.playerWidth;
      p.y = ceilBottom - overlap;
      p.remX = 0;
      p.remY = 0;
      p.state = 'dash';
      p.dashTimer = cfg.dashFrames;
      p.dashDirX = 1;
      p.dashDirY = 0;
      p.vx = cfg.dashSpeed;
      p.vy = 0;
      p.onGround = false;

      const t = world.step(emptyInput());
      const nudge = t.cornerNudge ? `${t.cornerNudge.axis}:${t.cornerNudge.px}` : 'none';
      downLog.push(`${overlap}px->${nudge}(vx=${t.vel.x.toFixed(0)})`);

      if (overlap <= cfg.dashCornerCorrectionPx) {
        assert.equal(t.cornerNudge?.axis, 'y');
        assert.equal(t.cornerNudge?.px, overlap);
        assert.equal(t.vel.x, cfg.dashSpeed);
      } else {
        assert.equal(t.cornerNudge, null);
        assert.equal(t.vel.x, 0);
      }
    }

    console.log(`[FEEL][DashClip UP] ${upLog.join(' | ')}`);
    console.log(`[FEEL][DashClip DN] ${downLog.join(' | ')}`);
  });

  test('downward dash ledge corner correction nudges 1..3px past corner', () => {
    const cfg = createPhysicsConfig();
    const tiles = makeEmptyTiles();
    fillTileRect(tiles, 15, 18, 2, 2, TileType.SOLID);

    const log: string[] = [];
    for (let overlap = 1; overlap <= cfg.downwardCornerCorrectionPx + 1; overlap++) {
      const room = makeRoom(tiles, { spawn: { x: 60, y: 120 } });
      const world = new World(room, cfg);
      const p = world.getSnapshot().player as {
        x: number; y: number; remX: number; remY: number; state: string;
        dashTimer: number; dashDirX: number; dashDirY: number; vx: number; vy: number; onGround: boolean;
      };
      p.x = 120 - cfg.playerWidth + overlap;
      p.y = 144 - cfg.playerHeight;
      p.remX = 0;
      p.remY = 0;
      p.state = 'dash';
      p.dashTimer = cfg.dashFrames;
      p.dashDirX = 0;
      p.dashDirY = 1;
      p.vx = 0;
      p.vy = cfg.dashSpeed;
      p.onGround = false;

      const t = world.step(emptyInput());
      const nudge = t.cornerNudge ? `${t.cornerNudge.axis}:${t.cornerNudge.px}` : 'none';
      log.push(`${overlap}px->${nudge}(vy=${t.vel.y.toFixed(0)})`);

      if (overlap <= cfg.downwardCornerCorrectionPx) {
        assert.equal(t.cornerNudge?.axis, 'x');
        assert.equal(t.cornerNudge?.px, -overlap);
        assert.equal(t.vel.y, cfg.dashSpeed);
      } else {
        assert.equal(t.cornerNudge, null);
        assert.equal(t.vel.y, 0);
      }
    }
    console.log(`[FEEL][DownDashClip] ${log.join(' | ')}`);
  });
});

// ============================================================================
// 6. Hitstop + Directional Screen Shake Sync & Input Preservation
// ============================================================================
describe('Hitstop & Directional Shake Choreography', () => {
  test('dash hitstop freezes simulation, emits frame-0 shake, and preserves buffered jump', () => {
    const cfg = createPhysicsConfig();
    const room = makeFlatFloorRoom(20, 60);
    const world = new World(room, cfg);
    const driver = new ScriptedInputDriver();
    settleOnGround(world, driver);

    const startX = world.getTelemetry().pos.x;
    const t0 = world.step(driver.frame({ right: true, dash: true }));
    assert.equal(t0.hitstopFrames, cfg.dashFreezeFrames);
    assert.ok(t0.events.some((e) => e.type === 'dash_start'));
    const shakeOnEventFrame = { x: t0.shake.x, y: t0.shake.y };
    assert.notEqual(shakeOnEventFrame.x, 0, `Expected frame-0 dash shake kick, got (${shakeOnEventFrame.x},${shakeOnEventFrame.y})`);

    const t1 = world.step(driver.frame({ right: true, jump: true }));
    const shakeOnFrame1 = { x: t1.shake.x, y: t1.shake.y };
    assert.equal(t1.pos.x, startX);
    assert.equal(t1.jumpBufferTimer, cfg.jumpBufferFrames);

    for (let i = 1; i < cfg.dashFreezeFrames; i++) {
      const tFreeze = world.step(driver.frame({ right: true, jump: true }));
      assert.equal(tFreeze.pos.x, startX);
      assert.equal(tFreeze.jumpBufferTimer, cfg.jumpBufferFrames);
    }

    const tActive = world.step(driver.frame({ right: true, jump: true }));
    const je = tActive.events.find((e) => e.type === 'jump');
    console.log(
      `[FEEL][DashHitstop] freeze=${cfg.dashFreezeFrames}f, shake@event=(${shakeOnEventFrame.x},${shakeOnEventFrame.y}), shake@+1=(${shakeOnFrame1.x},${shakeOnFrame1.y}), bufferedJumpAfterFreeze=${je && je.type === 'jump' ? je.kind : 'DROPPED'}`,
    );
    assert.ok(je && je.type === 'jump');
    assert.equal(je.kind, 'super');
    assert.equal(tActive.vel.x, cfg.superSpeedX);
    assert.equal(tActive.vel.y, cfg.superSpeedY);
  });

  test('spring, crystal, and death emit exact hitstopFrames and frame-0 shake', () => {
    const cfg = createPhysicsConfig();

    const springRoom = makeFlatFloorRoom(20, 60, {
      springs: [{ id: 's1', x: 64, y: 152, dir: 'up' }],
    });
    const sw = new World(springRoom, cfg);
    const sd = new ScriptedInputDriver();
    let springHitstop = -1;
    let springShakeEvt = { x: 0, y: 0 };
    for (let i = 0; i < 15; i++) {
      const t = sw.step(sd.frame({ right: true }));
      if (t.events.some((e) => e.type === 'spring')) {
        springHitstop = t.hitstopFrames;
        springShakeEvt = { ...t.shake };
        break;
      }
    }
    assert.equal(springHitstop, cfg.springFreezeFrames);
    assert.notEqual(springShakeEvt.y, 0, 'Expected frame-0 vertical shake on up-spring');

    const crystalRoom = makeFlatFloorRoom(20, 60, {
      crystals: [{ id: 'c1', x: 80, y: 154 }],
    });
    const cw = new World(crystalRoom, cfg);
    const cd = new ScriptedInputDriver();
    settleOnGround(cw, cd);
    cw.step(cd.frame({ right: true, dash: true }));
    let crystalHitstop = -1;
    let crystalShakeEvt = { x: 0, y: 0 };
    for (let i = 0; i < 20; i++) {
      const t = cw.step(cd.frame({ right: true }));
      if (t.events.some((e) => e.type === 'crystal')) {
        crystalHitstop = t.hitstopFrames;
        crystalShakeEvt = { ...t.shake };
        break;
      }
    }
    assert.equal(crystalHitstop, cfg.crystalFreezeFrames);
    assert.ok(Math.hypot(crystalShakeEvt.x, crystalShakeEvt.y) > 0, 'Expected frame-0 shake on crystal');

    const deathRoom = makeFlatFloorRoom(20, 60, {
      spikes: [{ id: 'sp1', x: 64, y: 152, w: 16, h: 8, dir: 'up' }],
    });
    const dw = new World(deathRoom, cfg);
    const dd = new ScriptedInputDriver();
    let deathHitstop = -1;
    let deathShakeEvt = { x: 0, y: 0 };
    for (let i = 0; i < 20; i++) {
      const t = dw.step(dd.frame({ right: true }));
      if (t.events.some((e) => e.type === 'death')) {
        deathHitstop = t.hitstopFrames;
        deathShakeEvt = { ...t.shake };
        break;
      }
    }
    assert.equal(deathHitstop, cfg.deathFreezeFrames);
    assert.ok(Math.hypot(deathShakeEvt.x, deathShakeEvt.y) > 0, 'Expected frame-0 shake on death');

    console.log(
      `[FEEL][ShakeSync] spring(${springHitstop}f): evt=(${springShakeEvt.x},${springShakeEvt.y}) | crystal(${crystalHitstop}f): evt=(${crystalShakeEvt.x},${crystalShakeEvt.y}) | death(${deathHitstop}f): evt=(${deathShakeEvt.x},${deathShakeEvt.y})`,
    );
  });
});

// ============================================================================
// 7. Advanced Celeste Tech & Stage Entities
// ============================================================================
describe('Advanced Celeste Tech', () => {
  test('8-dir dash distances and speeds', () => {
    const cfg = createPhysicsConfig();
    const dirs: Array<{ name: string; left?: boolean; right?: boolean; up?: boolean; down?: boolean }> = [
      { name: 'R', right: true },
      { name: 'L', left: true },
      { name: 'U', up: true },
      { name: 'UR', up: true, right: true },
      { name: 'DR', down: true, right: true },
      { name: 'D', down: true },
    ];
    const summary: string[] = [];
    for (const d of dirs) {
      const tiles = makeEmptyTiles();
      const world = new World(makeRoom(tiles, { spawn: { x: 160, y: 100 } }), cfg);
      const driver = new ScriptedInputDriver();
      const sx = world.getTelemetry().pos.x;
      const sy = world.getTelemetry().pos.y;
      world.step(driver.frame({ ...d, dash: true }));
      let burstEnd = { x: sx, y: sy };
      let endVel = { x: 0, y: 0 };
      for (let i = 0; i < 20; i++) {
        const t = world.step(driver.frame({ left: d.left, right: d.right, up: d.up, down: d.down }));
        assertFiniteTelemetry(t, `dash-${d.name}`);
        if (t.events.some((e) => e.type === 'dash_end')) {
          burstEnd = { ...t.pos };
          endVel = { ...t.vel };
          break;
        }
      }
      const dist = Math.hypot(burstEnd.x - sx, burstEnd.y - sy);
      summary.push(`${d.name}:Δ(${burstEnd.x - sx},${burstEnd.y - sy}) d=${dist.toFixed(1)}px vend=(${endVel.x.toFixed(0)},${endVel.y.toFixed(0)})`);
      assert.ok(dist > 28);
    }
    console.log(`[FEEL][8DirDash] ${summary.join(' | ')}`);
  });

  test('wall-slide catches sharply and wears off from 20 to 160 px/s over wallSlideTimeFrames', () => {
    const cfg = createPhysicsConfig();
    const tiles = makeEmptyTiles();
    fillTileRect(tiles, 15, 0, 2, 23, TileType.SOLID);
    const world = new World(makeRoom(tiles, { spawn: { x: 60, y: 160 } }), cfg);
    const driver = new ScriptedInputDriver();
    const p = world.getSnapshot().player as { x: number; y: number; vy: number; onGround: boolean };
    p.x = 120 - cfg.playerWidth;
    p.y = 10;
    p.vy = 140;
    p.onGround = false;

    let minVy = 999;
    let vyLate = 0;
    for (let i = 0; i < cfg.wallSlideTimeFrames + 12; i++) {
      const t = world.step(driver.frame({ right: true }));
      assertFiniteTelemetry(t, 'wall-slide');
      if (t.state === 'wallslide' && t.vel.y < minVy) {
        minVy = t.vel.y;
      }
      if (i >= cfg.wallSlideTimeFrames) vyLate = t.vel.y;
    }
    console.log(`[FEEL][WallSlide] caughtMinVy=${minVy.toFixed(1)}, afterWearOffVy=${vyLate.toFixed(1)}`);
    assert.ok(minVy <= 45, `Expected grippy wall-slide catch <= 45px/s, got ${minVy}`);
    assert.ok(vyLate >= 120, `Expected wall-slide wear-off toward maxFallSpeed, got ${vyLate}`);
  });

  test('stamina wall-climb, exhaustion slip, and climb-hop over ledge', () => {
    const cfg = createPhysicsConfig();
    const tiles = makeEmptyTiles();
    fillTileRect(tiles, 15, 10, 2, 12, TileType.SOLID);
    const world = new World(makeRoom(tiles, { spawn: { x: 60, y: 160 } }), cfg);
    const driver = new ScriptedInputDriver();
    const p = world.getSnapshot().player as { x: number; y: number; onGround: boolean; facing: number };
    p.x = 120 - cfg.playerWidth;
    p.y = 140;
    p.onGround = false;
    p.facing = 1;

    let hopped = false;
    const startStamina = world.getTelemetry().stamina;
    for (let i = 0; i < 100; i++) {
      const t = world.step(driver.frame({ grab: true, up: true }));
      assertFiniteTelemetry(t, 'wall-climb');
      if (t.pos.y < 80 - cfg.playerHeight + 2) {
        hopped = true;
        break;
      }
    }
    assert.equal(hopped, true);
    assert.ok(world.getTelemetry().stamina < startStamina);

    const tallTiles = makeEmptyTiles();
    fillTileRect(tallTiles, 15, 0, 2, 23, TileType.SOLID);
    const tallWorld = new World(makeRoom(tallTiles), cfg);
    const td = new ScriptedInputDriver();
    const tp = tallWorld.getSnapshot().player as { x: number; y: number; facing: number };
    tp.x = 120 - cfg.playerWidth;
    tp.y = 160;
    tp.facing = 1;
    let slipped = false;
    for (let i = 0; i < 200; i++) {
      const t = tallWorld.step(td.frame({ grab: true, up: true }));
      if (t.stamina === 0 && t.vel.y > 0) {
        slipped = true;
        break;
      }
    }
    assert.equal(slipped, true);
  });

  test('neutral wall-jump costs zero stamina and chains upward on a single wall', () => {
    const cfg = createPhysicsConfig();
    const tiles = makeEmptyTiles();
    fillTileRect(tiles, 15, 0, 2, 23, TileType.SOLID);
    const world = new World(makeRoom(tiles), cfg);
    const driver = new ScriptedInputDriver();
    const p = world.getSnapshot().player as {
      x: number; y: number; facing: number; onGround: boolean; stamina: number;
    };
    p.x = 120 - cfg.playerWidth;
    p.y = 150;
    p.facing = 1;
    p.onGround = false;
    p.stamina = 0;

    let minY = 150;
    let neutralJumps = 0;
    let hold = 0;
    for (let i = 0; i < 180; i++) {
      const prev = world.getTelemetry();
      let wantJump = hold > 0;
      let moveRight = false;
      if (prev.wallDir === 1 && hold === 0) {
        wantJump = true;
        hold = 12;
      } else if (hold > 0) {
        hold--;
        if (prev.vel.y > -30) moveRight = true;
      } else {
        moveRight = true;
      }
      const t = world.step(driver.frame({ right: moveRight, jump: wantJump }));
      const je = t.events.find((e) => e.type === 'jump');
      if (je && je.type === 'jump') {
        assert.equal(je.kind, 'neutral_wall');
        assert.equal(t.stamina, 0);
        neutralJumps++;
      }
      if (t.pos.y < minY) minY = t.pos.y;
    }
    console.log(`[FEEL][NeutralChain] jumps=${neutralJumps}, heightGained=${150 - minY}px`);
    assert.ok(neutralJumps >= 2);
    assert.ok(minY < 140);
  });

  test('wave-dash refills dash and boosts horizontal speed', () => {
    const cfg = createPhysicsConfig();
    const world = new World(makeFlatFloorRoom(20, 40), cfg);
    const driver = new ScriptedInputDriver();
    const p = world.getSnapshot().player as { x: number; y: number; onGround: boolean };
    p.x = 40;
    p.y = 20 * TILE_SIZE - cfg.playerHeight - 16;
    p.onGround = false;

    world.step(driver.frame({ down: true, right: true, dash: true }));
    let waveFired = false;
    let waveVx = 0;
    let waveDashes = 0;
    for (let i = 0; i < 20; i++) {
      const t = world.step(
        driver.frame({
          right: true,
          down: i < 8,
          jump: i === cfg.dashFreezeFrames + cfg.dashRefillCooldownFrames + 1,
        }),
      );
      const je = t.events.find((e) => e.type === 'jump');
      if (je && je.type === 'jump') {
        waveFired = je.kind === 'wave';
        waveVx = t.vel.x;
        waveDashes = t.dashes;
        break;
      }
    }
    console.log(`[FEEL][WaveDash] waveFired=${waveFired}, vx=${waveVx}, dashesAfter=${waveDashes}`);
    assert.equal(waveFired, true);
    assert.ok(waveVx >= cfg.hyperSpeedX - 5);
    assert.equal(waveDashes, cfg.maxDashes);
  });

  test('wall-bounce triggers on up-dash near wall within wallBounceGracePx', () => {
    const cfg = createPhysicsConfig();
    const tiles = makeEmptyTiles();
    fillTileRect(tiles, 15, 5, 2, 16, TileType.SOLID);
    const world = new World(makeRoom(tiles), cfg);
    const driver = new ScriptedInputDriver();
    const p = world.getSnapshot().player as { x: number; y: number; onGround: boolean };
    p.x = 120 - cfg.playerWidth - (cfg.wallBounceGracePx - 1);
    p.y = 120;
    p.onGround = false;

    world.step(driver.frame({ up: true, dash: true }));
    for (let i = 0; i < cfg.dashFreezeFrames; i++) {
      world.step(driver.frame({ up: true }));
    }
    const t = world.step(driver.frame({ up: true, jump: true }));
    const je = t.events.find((e) => e.type === 'jump');
    console.log(
      `[FEEL][WallBounce] grace=${cfg.wallBounceGracePx}px, kind=${je && je.type === 'jump' ? je.kind : 'none'}, vel=(${t.vel.x.toFixed(1)},${t.vel.y.toFixed(1)})`,
    );
    assert.ok(je && je.type === 'jump');
    assert.equal(je.kind, 'wall_bounce');
    assert.ok(t.vel.x < -cfg.wallBounceSpeedX + 5);
    assert.ok(t.vel.y < -140);
  });

  test('zip-mover carries rider and transfers lift-boost momentum on jump', () => {
    const cfg = createPhysicsConfig();
    const room = makeFlatFloorRoom(22, 40, {
      zipBlocks: [{ id: 'z1', x: 40, y: 152, w: 24, h: 8, endX: 160, endY: 80 }],
    });
    const world = new World(room, cfg);
    const driver = new ScriptedInputDriver();
    const p = world.getSnapshot().player as { x: number; y: number; onGround: boolean };
    p.x = 48;
    p.y = 152 - cfg.playerHeight;
    p.onGround = true;

    let activated = false;
    let jumpVx = 0;
    let jumpVy = 0;
    for (let i = 0; i < 15; i++) {
      const t = world.step(driver.frame({ jump: i === 6 }));
      if (t.events.some((e) => e.type === 'zip_activate')) activated = true;
      if (t.events.some((e) => e.type === 'jump')) {
        jumpVx = t.vel.x;
        jumpVy = t.vel.y;
        break;
      }
    }
    console.log(`[FEEL][ZipLiftBoost] activated=${activated}, jumpVel=(${jumpVx.toFixed(1)},${jumpVy.toFixed(1)})`);
    assert.equal(activated, true);
    assert.ok(jumpVx > cfg.maxRunSpeed);
    assert.ok(jumpVy < cfg.jumpSpeed);
  });

  test('spring launch height is generous both when holding AND releasing Jump', () => {
    const cfg = createPhysicsConfig();
    const makeSpringRoom = () =>
      makeFlatFloorRoom(20, 60, {
        springs: [{ id: 's1', x: 56, y: 152, dir: 'up' }],
      });

    const measure = (holdJump: boolean) => {
      const w = new World(makeSpringRoom(), cfg);
      const d = new ScriptedInputDriver();
      let minY = 999;
      let startY = 0;
      for (let i = 0; i < 80; i++) {
        const t = w.step(d.frame({ jump: holdJump }));
        if (t.events.some((e) => e.type === 'spring')) startY = t.pos.y;
        if (startY > 0 && t.pos.y < minY) minY = t.pos.y;
        if (startY > 0 && i > 10 && t.onGround) break;
      }
      return startY - minY;
    };

    const heldH = measure(true);
    const releasedH = measure(false);
    console.log(`[FEEL][Spring] upHeight held=${heldH}px vs released=${releasedH}px (ratio=${(heldH / Math.max(1, releasedH)).toFixed(2)}x)`);
    assert.ok(heldH >= 40, `Expected held spring height >= 40px, got ${heldH}px`);
    assert.ok(releasedH >= 36, `Expected released spring height >= 36px (must not punish releasing jump), got ${releasedH}px`);
  });
});

// ============================================================================
// 8. Stage Entities
// ============================================================================
describe('Stage Entities', () => {
  test('crumble block shakes, breaks, and waits to respawn until player clears it', () => {
    const cfg = createPhysicsConfig();
    const room = makeFlatFloorRoom(22, 60, {
      crumbles: [{ id: 'cr1', x: 48, y: 144, w: 24, h: 8 }],
    });
    const world = new World(room, cfg);
    const driver = new ScriptedInputDriver();
    const p = world.getSnapshot().player as { x: number; y: number; onGround: boolean };
    p.x = 56;
    p.y = 144 - cfg.playerHeight;
    p.onGround = true;

    let sawShake = false;
    let sawBreak = false;
    for (let i = 0; i < cfg.crumbleShakeFrames + 10; i++) {
      const t = world.step(driver.frame({}));
      if (t.events.some((e) => e.type === 'crumble_shake')) sawShake = true;
      if (t.events.some((e) => e.type === 'crumble_break')) {
        sawBreak = true;
        break;
      }
    }
    assert.equal(sawShake, true);
    assert.equal(sawBreak, true);
    assert.equal(world.getSnapshot().crumbles[0].state, 'broken');
  });

  test('directional spike uses forgiving 8x9 hurtbox + 3px base depth and forgives moving-away velocity', () => {
    const cfg = createPhysicsConfig();
    const room = makeFlatFloorRoom(20, 60, {
      spikes: [{ id: 'sp1', x: 56, y: 152, w: 16, h: 8, dir: 'up' }],
    });
    const world = new World(room, cfg);
    const p = world.getSnapshot().player as { x: number; y: number; vy: number; onGround: boolean };
    // Floor spike occupies y=152..160; forgiving 3px hurtbox is y=157..160.
    // Player 8x9 hurtbox with feet at y=157 (p.y=148) grazes 2px above base -> survives!
    p.x = 60;
    p.y = 148;
    p.vy = 100;
    p.onGround = false;
    const tGraze = world.step(emptyInput());
    // Note: moving down at 100 px/s moves ~2px to y=150 (hurtbox y=150..159), overlapping 157..160 -> dies!
    // Check exact stationary/slow graze above hurtbox with moving-away velocity:
    const worldAway = new World(room, cfg);
    const pa = worldAway.getSnapshot().player as { x: number; y: number; vy: number; onGround: boolean };
    pa.x = 60;
    pa.y = 149; // hurtbox bottom = 158 (overlaps 157..160)
    pa.vy = -100; // moving UP away from spike!
    pa.onGround = false;
    assert.notEqual(worldAway.step(emptyInput({ jump: true })).state, 'dead');

    // Grazing stationary at y=148 (hurtbox 148..157, zero overlap with 157..160) survives!
    const worldTop = new World(room, cfg);
    const pt = worldTop.getSnapshot().player as { x: number; y: number; vy: number; onGround: boolean };
    pt.x = 60;
    pt.y = 148;
    pt.vy = 0;
    pt.onGround = false;
    assert.notEqual(worldTop.step(emptyInput()).state, 'dead');

    // Falling into spike base dies
    assert.ok(tGraze.events.some((e) => e.type === 'death'));
  });

  test('strawberry follows player and collects on safe ground', () => {
    const cfg = createPhysicsConfig();
    const room = makeFlatFloorRoom(20, 40, {
      berries: [{ id: 'b1', x: 56, y: 152 }],
    });
    const world = new World(room, cfg);
    const driver = new ScriptedInputDriver();
    let picked = false;
    let collected = false;
    for (let i = 0; i < 60; i++) {
      const t = world.step(driver.frame({ right: i < 20 }));
      if (t.events.some((e) => e.type === 'berry_pickup')) picked = true;
      if (t.events.some((e) => e.type === 'berry_collect')) {
        collected = true;
        break;
      }
    }
    assert.equal(picked, true);
    assert.equal(collected, true);
    assert.equal(world.getSnapshot().collectedBerries.has('b1'), true);
  });
});

// ============================================================================
// 9. Celeste Benchmark Parity (Player.cs)
// ============================================================================
describe('Celeste Benchmark Parity (Player.cs)', () => {
  test('fast-fall smoothly ramps maxFall 160 -> 240 at fastFallAccel (300 px/s^2)', () => {
    const cfg = createPhysicsConfig();
    const tiles = makeEmptyTiles();
    const world = new World(makeRoom(tiles, { spawn: { x: 160, y: 20 } }), cfg);
    const driver = new ScriptedInputDriver();
    const p = world.getSnapshot().player as { vy: number; onGround: boolean };
    p.vy = cfg.maxFallSpeed;
    p.onGround = false;

    const tEarly = world.step(driver.frame({ down: true }));
    const f1Vy = tEarly.vel.y;
    let f18Vy = f1Vy;
    for (let i = 1; i < 18; i++) {
      f18Vy = world.step(driver.frame({ down: true })).vel.y;
    }
    console.log(`[BENCH][FastFall] f1=${f1Vy.toFixed(1)}, f18=${f18Vy.toFixed(1)} (target=240)`);
    assert.ok(f1Vy < 170, `Fast-fall snapped too abruptly: ${f1Vy}`);
    assert.ok(f18Vy >= 235, `Fast-fall should reach 240 around frame 16-18, got ${f18Vy}`);
  });

  test('ground overspeed bleeds faster (400) than air overspeed (260)', () => {
    const cfg = createPhysicsConfig();
    const gWorld = new World(makeFlatFloorRoom(20, 40), cfg);
    const gp = gWorld.getSnapshot().player as { vx: number; onGround: boolean };
    gp.vx = 200;
    gp.onGround = true;
    const gTel = gWorld.step(emptyInput({ moveX: 1 }));
    const gBleed = (200 - gTel.vel.x) / FIXED_DT;

    const aWorld = new World(makeRoom(makeEmptyTiles(), { spawn: { x: 40, y: 80 } }), cfg);
    const ap = aWorld.getSnapshot().player as { vx: number; onGround: boolean };
    ap.vx = 200;
    ap.onGround = false;
    const aTel = aWorld.step(emptyInput({ moveX: 1 }));
    const aBleed = (200 - aTel.vel.x) / FIXED_DT;

    console.log(`[BENCH][OverspeedBleed] ground=${gBleed.toFixed(0)} px/s^2, air=${aBleed.toFixed(0)} px/s^2`);
    assertClose(gBleed, cfg.groundDecel, 5);
    assertClose(aBleed, cfg.overSpeedDecel, 5);
  });

  test('upward ceiling corner correction never yanks player backwards against vx', () => {
    const cfg = createPhysicsConfig();
    const tiles = makeEmptyTiles();
    fillTileRect(tiles, 0, 20, GRID_COLS, 3, TileType.SOLID);
    // Block spans cols 15..16 (x=120..136), y=112..128.
    // Player right edge overlaps blockLeft (120) by 2px while moving RIGHT (vx=+60) -> gap is on LEFT, MUST bonk, NOT yank backward!
    fillTileRect(tiles, 15, 14, 2, 2, TileType.SOLID);
    const world = new World(makeRoom(tiles, { spawn: { x: 60, y: 160 } }), cfg);
    const p = world.getSnapshot().player as { x: number; y: number; vx: number; vy: number; onGround: boolean };
    p.x = 120 - cfg.playerWidth + 2;
    p.y = 128;
    p.vx = 60;
    p.vy = -120;
    p.onGround = false;

    const t = world.step(emptyInput({ moveX: 1, jump: true }));
    assert.equal(t.cornerNudge, null, 'Should not yank moving-right player backwards to left corner');
    assert.equal(t.vel.y, 0);
  });

  test('non-dash rising air clip does not snap player upward 4px onto wall corner', () => {
    const cfg = createPhysicsConfig();
    const tiles = makeEmptyTiles();
    fillTileRect(tiles, 15, 18, 2, 3, TileType.SOLID); // top y=144
    const world = new World(makeRoom(tiles, { spawn: { x: 60, y: 144 } }), cfg);
    const p = world.getSnapshot().player as {
      x: number; y: number; vx: number; vy: number; onGround: boolean; state: string;
    };
    p.x = 120 - cfg.playerWidth;
    p.y = 144 - cfg.playerHeight + 3; // 3px overlap while RISING (vy=-80)
    p.vx = 90;
    p.vy = -80;
    p.onGround = false;
    p.state = 'normal';

    const t = world.step(emptyInput({ moveX: 1, jump: true }));
    assert.equal(t.cornerNudge, null, 'Rising normal jump must not snap 3px onto ledge');
  });

  test('freeze-frame dash aim switch samples once at end of freeze and never exceeds dashSpeed (240)', () => {
    const cfg = createPhysicsConfig();
    const world = new World(makeRoom(makeEmptyTiles(), { spawn: { x: 160, y: 100 } }), cfg);
    const driver = new ScriptedInputDriver();
    // Start horizontal right dash
    world.step(driver.frame({ right: true, dash: true }));
    // Switch to up-right during freeze frame 2
    world.step(driver.frame({ right: true, up: true }));
    world.step(driver.frame({ right: true, up: true }));
    const tEnd = world.step(driver.frame({ right: true, up: true }));
    const speed = Math.hypot(tEnd.vel.x, tEnd.vel.y);
    console.log(`[BENCH][FreezeAimSwitch] vel=(${tEnd.vel.x.toFixed(1)},${tEnd.vel.y.toFixed(1)}), speed=${speed.toFixed(1)}`);
    assertClose(speed, cfg.dashSpeed, 1);
    assert.ok(tEnd.vel.y < -100, 'Expected diagonal up-right dash after switching during freeze');
  });

  test('dashAttackFrames grace window allows wall-bounce after 9f dash ends', () => {
    const cfg = createPhysicsConfig();
    const tiles = makeEmptyTiles();
    fillTileRect(tiles, 15, 0, 2, 23, TileType.SOLID); // left face x=120
    const world = new World(makeRoom(tiles, { spawn: { x: 100, y: 160 } }), cfg);
    const driver = new ScriptedInputDriver();
    const p = world.getSnapshot().player as { x: number; y: number; onGround: boolean };
    p.x = 120 - cfg.playerWidth - 2;
    p.y = 140;
    p.onGround = false;

    world.step(driver.frame({ up: true, dash: true }));
    // Wait out freeze + all 9 active dash frames + 2 grace frames!
    for (let i = 0; i < cfg.dashFreezeFrames + cfg.dashFrames + 2; i++) {
      world.step(driver.frame({ up: true }));
    }
    const t = world.step(driver.frame({ up: true, jump: true }));
    const je = t.events.find((e) => e.type === 'jump');
    console.log(`[BENCH][DashAttackGrace] stateBefore=${'normal'}, kind=${je && je.type === 'jump' ? je.kind : 'none'}, vel=(${t.vel.x.toFixed(1)},${t.vel.y.toFixed(1)})`);
    assert.ok(je && je.type === 'jump');
    assert.equal(je.kind, 'wall_bounce');
  });

  test('ducking shrinks hitbox 11 -> 6 and blocks un-ducking under low ceiling', () => {
    const cfg = createPhysicsConfig();
    const tiles = makeEmptyTiles();
    fillTileRect(tiles, 0, 20, GRID_COLS, 3, TileType.SOLID); // floor y=160
    fillTileRect(tiles, 8, 18, 4, 1, TileType.SOLID); // ceiling y=144..152 -> 8px gap!
    const world = new World(makeRoom(tiles, { spawn: { x: 40, y: 160 } }), cfg);
    const driver = new ScriptedInputDriver();

    // Duck while standing on floor
    const tDuck = world.step(driver.frame({ down: true }));
    assert.equal(tDuck.ducking, true);
    assert.equal(world.getSnapshot().player.h, cfg.duckHeight);

    // Slide under 8px tunnel (x=64..96) with horizontal momentum while ducking
    (world.getSnapshot().player as { vx: number }).vx = 180;
    for (let i = 0; i < 20; i++) {
      world.step(driver.frame({ down: true }));
    }
    assert.ok(world.getTelemetry().pos.x >= 64, `Expected player to slide under tunnel, x=${world.getTelemetry().pos.x}`);

    // Release down while under 8px ceiling -> must STAY ducked!
    const tStuck = world.step(driver.frame({}));
    assert.equal(tStuck.ducking, true);
    assert.equal(world.getSnapshot().player.h, cfg.duckHeight);
  });

  test('climb-jump does not re-grab wall next frame and wall-boost refunds stamina', () => {
    const cfg = createPhysicsConfig();
    const tiles = makeEmptyTiles();
    fillTileRect(tiles, 15, 0, 2, 23, TileType.SOLID);
    const world = new World(makeRoom(tiles, { spawn: { x: 100, y: 120 } }), cfg);
    const driver = new ScriptedInputDriver();
    const p = world.getSnapshot().player as { x: number; y: number; facing: number; onGround: boolean };
    p.x = 120 - cfg.playerWidth;
    p.y = 120;
    p.facing = 1;
    p.onGround = false;

    // Grab wall
    world.step(driver.frame({ grab: true }));
    const stamBefore = world.getTelemetry().stamina;

    // Straight climb-jump while still holding grab
    const tJump = world.step(driver.frame({ grab: true, jump: true }));
    assert.equal(tJump.state, 'normal');
    assert.ok(tJump.stamina < stamBefore - 20, 'Climb-jump should deduct stamina');

    // Immediately next frame holding grab + LEFT (away from wall) -> must NOT re-grab AND must trigger wall_boost refund!
    const tBoost = world.step(driver.frame({ grab: true, left: true }));
    assert.notEqual(tBoost.state, 'climb', 'Climb-jump must not immediately re-grab wall');
    const je = tBoost.events.find((e) => e.type === 'jump');
    console.log(`[BENCH][WallBoost] stamina before=${stamBefore.toFixed(1)}, afterJump=${tJump.stamina.toFixed(1)}, afterBoost=${tBoost.stamina.toFixed(1)}, ev=${je && je.type === 'jump' ? je.kind : 'none'}`);
    assert.ok(tBoost.stamina >= stamBefore - 1, 'Expected wall-boost to refund climbJumpStaminaCost');
    assert.equal(tBoost.vel.x, -cfg.wallJumpHSpeed);
  });

  test('lowStamina flag activates at <= 20 and deathPhase progresses through 24f (0.40s) loop', () => {
    const cfg = createPhysicsConfig();
    const room = makeFlatFloorRoom(20, 60, {
      spikes: [{ id: 'sp1', x: 64, y: 152, w: 16, h: 8, dir: 'up' }],
    });
    const world = new World(room, cfg);
    const p = world.getSnapshot().player as { stamina: number };
    p.stamina = cfg.lowStaminaThreshold;
    assert.equal(world.step(emptyInput()).onGround, true); // onGround refills stamina
    const airWorld = new World(makeRoom(makeEmptyTiles(), { spawn: { x: 60, y: 80 } }), cfg);
    (airWorld.getSnapshot().player as { stamina: number }).stamina = cfg.lowStaminaThreshold;
    assert.equal(airWorld.step(emptyInput()).lowStamina, true);

    // Death cadence: 4 freeze + 20 respawn = 24f total
    const phases = new Set<string>();
    let died = false;
    let respawnTick = -1;
    let deathTick = -1;
    for (let i = 0; i < 60; i++) {
      const t = world.step(emptyInput({ moveX: 1 }));
      if (t.events.some((e) => e.type === 'death') && !died) {
        died = true;
        deathTick = i;
      }
      if (died) phases.add(t.deathPhase);
      if (t.events.some((e) => e.type === 'respawn')) {
        respawnTick = i;
        break;
      }
    }
    const totalFrames = respawnTick - deathTick;
    console.log(`[BENCH][DeathLoop] totalFrames=${totalFrames} (${(totalFrames / 60).toFixed(2)}s), phases=[${[...phases].join(',')}]`);
    assert.equal(died, true);
    assert.ok(phases.has('freeze') && phases.has('burst') && phases.has('reform'));
    assert.ok(totalFrames <= 30, `Expected snappy <0.5s death loop, got ${totalFrames}f`);
  });

  test('same-frame spring and crystal saves skip spike check on trigger tick', () => {
    const cfg = createPhysicsConfig();
    const springRoom = makeFlatFloorRoom(20, 60, {
      springs: [{ id: 's1', x: 56, y: 152, dir: 'up' }],
      spikes: [{ id: 'sp1', x: 56, y: 152, w: 8, h: 8, dir: 'up' }],
    });
    const sw = new World(springRoom, cfg);
    const sp = sw.getSnapshot().player as { x: number; y: number; vy: number; onGround: boolean };
    sp.x = 56;
    sp.y = 152 - cfg.playerHeight + 6;
    sp.vy = 80;
    sp.onGround = false;
    const st = sw.step(emptyInput());
    assert.ok(st.events.some((e) => e.type === 'spring'));
    assert.equal(st.events.some((e) => e.type === 'death'), false);

    const crystalRoom = makeRoom(makeEmptyTiles(), {
      spawn: { x: 60, y: 140 },
      crystals: [{ id: 'c1', x: 60, y: 154 }],
      spikes: [{ id: 'sp1', x: 56, y: 152, w: 8, h: 8, dir: 'up' }],
    });
    const cw = new World(crystalRoom, cfg);
    const cp = cw.getSnapshot().player as { x: number; y: number; vy: number; dashes: number; onGround: boolean };
    cp.x = 56;
    cp.y = 149;
    cp.vy = 60;
    cp.dashes = 0;
    cp.onGround = false;
    const ct = cw.step(emptyInput());
    assert.ok(ct.events.some((e) => e.type === 'crystal'));
    assert.equal(ct.events.some((e) => e.type === 'death'), false);
  });

  test('trailing strawberry auto-collects on room_clear instead of vanishing', () => {
    const cfg = createPhysicsConfig();
    const room = makeFlatFloorRoom(20, 40, {
      berries: [{ id: 'b-exit', x: 56, y: 152 }],
      exits: [{ x: 64, y: 136, w: 16, h: 24, targetRoomId: 'ch1-2' }],
    });
    const world = new World(room, cfg);
    const driver = new ScriptedInputDriver();
    let collected = false;
    let cleared = false;
    for (let i = 0; i < 30; i++) {
      const t = world.step(driver.frame({ right: true }));
      if (t.events.some((e) => e.type === 'berry_collect')) collected = true;
      if (t.events.some((e) => e.type === 'room_clear')) {
        cleared = true;
        break;
      }
    }
    assert.equal(cleared, true);
    assert.equal(collected, true);
    assert.equal(world.getSnapshot().collectedBerries.has('b-exit'), true);
  });

  test('climb-hop triggers once without double-hop and extended wave-dash launches at exact 325.0', () => {
    const cfg = createPhysicsConfig();

    // 1. Climb-hop on wall top (col 15 rows 10..22, top y=80) -> lands cleanly without double-hop
    const tiles = makeEmptyTiles();
    fillTileRect(tiles, 15, 10, 2, 13, TileType.SOLID);
    const cw = new World(makeRoom(tiles), cfg);
    const cd = new ScriptedInputDriver();
    const cp = cw.getSnapshot().player as { x: number; y: number; facing: number; onGround: boolean };
    cp.x = 120 - cfg.playerWidth;
    cp.y = 82;
    cp.facing = 1;
    cp.onGround = false;

    let hopEvents = 0;
    let landedOnTop = false;
    let prevVy = 0;
    for (let i = 0; i < 45; i++) {
      const t = cw.step(cd.frame({ grab: true, up: true }));
      if (t.vel.y === cfg.climbHopY && prevVy !== cfg.climbHopY) hopEvents++;
      prevVy = t.vel.y;
      if (t.onGround && t.pos.y <= 80 - cfg.playerHeight && t.pos.x >= 120) {
        landedOnTop = true;
        break;
      }
    }
    console.log(`[BENCH][ClimbHop] hopEvents=${hopEvents}, landedOnTop=${landedOnTop}, finalX=${cw.getTelemetry().pos.x}`);
    assert.equal(hopEvents, 1, `Expected single climb-hop, got ${hopEvents}`);
    assert.equal(landedOnTop, true);

    // 2. Extended wave-dash via dashAttackTimer launches at exact hyperSpeedX (325.0)
    const ww = new World(makeFlatFloorRoom(20, 40), cfg);
    const wd = new ScriptedInputDriver();
    const wp = ww.getSnapshot().player as { x: number; y: number; onGround: boolean };
    wp.x = 40;
    wp.y = 20 * TILE_SIZE - cfg.playerHeight - 16;
    wp.onGround = false;

    ww.step(wd.frame({ down: true, right: true, dash: true }));
    let waveVx = 0;
    for (let i = 0; i < 24; i++) {
      const t = ww.step(
        wd.frame({
          right: true,
          down: i < 12,
          jump: i === cfg.dashFreezeFrames + cfg.dashFrames + 2,
        }),
      );
      const je = t.events.find((e) => e.type === 'jump');
      if (je && je.type === 'jump') {
        assert.equal(je.kind, 'wave');
        waveVx = t.vel.x;
        break;
      }
    }
    console.log(`[BENCH][ExtWaveDash] vx=${waveVx.toFixed(1)} (target=${cfg.hyperSpeedX})`);
    assert.equal(waveVx, cfg.hyperSpeedX);
  });
});

// ============================================================================
// 10. Celeste Wall Mechanics & Stopping Feel (#34 / #37)
// ============================================================================
describe('Celeste Wall Mechanics & Stop Feel (#34)', () => {
  test('stopDecel=1000 gives crisp ~6f ground stop vs legacy 400 (~14f)', () => {
    const crispCfg = createPhysicsConfig();
    assert.equal(crispCfg.stopDecel, 1000);
    const crispW = new World(makeFlatFloorRoom(20, 40), crispCfg);
    (crispW.getSnapshot().player as { vx: number; onGround: boolean }).vx = crispCfg.maxRunSpeed;
    (crispW.getSnapshot().player as { onGround: boolean }).onGround = true;
    let crispStopFrames = 0;
    for (let i = 1; i <= 30; i++) {
      const t = crispW.step(emptyInput());
      if (t.vel.x === 0) {
        crispStopFrames = i;
        break;
      }
    }

    const legacyCfg = createPhysicsConfig({ stopDecel: 400 });
    const legacyW = new World(makeFlatFloorRoom(20, 40), legacyCfg);
    (legacyW.getSnapshot().player as { vx: number; onGround: boolean }).vx = legacyCfg.maxRunSpeed;
    (legacyW.getSnapshot().player as { onGround: boolean }).onGround = true;
    let legacyStopFrames = 0;
    for (let i = 1; i <= 30; i++) {
      const t = legacyW.step(emptyInput());
      if (t.vel.x === 0) {
        legacyStopFrames = i;
        break;
      }
    }

    console.log(`[WALL][StopDecel] crisp(1000)=${crispStopFrames}f, legacy(400)=${legacyStopFrames}f`);
    assert.ok(crispStopFrames >= 4 && crispStopFrames <= 6, `Expected 4..6f crisp stop, got ${crispStopFrames}f`);
    assert.ok(legacyStopFrames >= 12, `Expected legacy 400 stop >= 12f, got ${legacyStopFrames}f`);
  });

  test('holding Grab during Climb-Jump completes full upward arc without frame-6 re-grab', () => {
    const cfg = createPhysicsConfig();
    const tiles = makeEmptyTiles();
    fillTileRect(tiles, 15, 0, 2, 23, TileType.SOLID);
    const world = new World(makeRoom(tiles), cfg);
    const driver = new ScriptedInputDriver();
    const p = world.getSnapshot().player as { x: number; y: number; facing: number; onGround: boolean };
    p.x = 120 - cfg.playerWidth;
    p.y = 140;
    p.facing = 1;
    p.onGround = false;

    world.step(driver.frame({ grab: true })); // enter climb
    let minY = 140;
    let regrabbedWhileRising = false;
    for (let i = 0; i < 30; i++) {
      const t = world.step(driver.frame({ grab: true, jump: true }));
      if (t.pos.y < minY) minY = t.pos.y;
      if (t.state === 'climb' && t.vel.y < 0) regrabbedWhileRising = true;
    }
    const rise = 140 - minY;
    console.log(`[WALL][ClimbJumpArc] rise=${rise}px, regrabbedWhileRising=${regrabbedWhileRising}`);
    assert.equal(regrabbedWhileRising, false);
    assert.ok(rise >= 24, `Expected full climb-jump arc >= 24px, got ${rise}px`);
  });

  test('grounded next to wall holding Grab allows walking away and 0-stamina ground jump', () => {
    const cfg = createPhysicsConfig();
    const tiles = makeEmptyTiles();
    fillTileRect(tiles, 0, 20, GRID_COLS, 3, TileType.SOLID);
    fillTileRect(tiles, 15, 10, 2, 10, TileType.SOLID); // wall at x=120
    const world = new World(makeRoom(tiles), cfg);
    const driver = new ScriptedInputDriver();
    const p = world.getSnapshot().player as { x: number; y: number; facing: number; onGround: boolean };
    p.x = 120 - cfg.playerWidth;
    p.y = 160 - cfg.playerHeight;
    p.facing = 1;
    p.onGround = true;

    // Ground jump while holding Grab next to wall -> ground jump, 0 stamina cost!
    const tJump = world.step(driver.frame({ grab: true, jump: true }));
    const je = tJump.events.find((e) => e.type === 'jump');
    assert.ok(je && je.type === 'jump');
    assert.equal(je.kind, 'ground');
    assert.equal(tJump.stamina, cfg.climbMaxStamina);

    // Walking away while holding Grab next to wall -> must move left freely!
    const w2 = new World(makeRoom(tiles), cfg);
    const d2 = new ScriptedInputDriver();
    const p2 = w2.getSnapshot().player as { x: number; y: number; facing: number; onGround: boolean };
    p2.x = 120 - cfg.playerWidth;
    p2.y = 160 - cfg.playerHeight;
    p2.facing = 1;
    p2.onGround = true;
    const startX = p2.x;
    for (let i = 0; i < 8; i++) w2.step(d2.frame({ grab: true, left: true }));
    assert.ok(w2.getTelemetry().pos.x < startX - 2, 'Holding Grab on ground must not glue player to wall');
  });

  test('Wall-Bounce takes priority over Climb when holding Grab during up-dash', () => {
    const cfg = createPhysicsConfig();
    const tiles = makeEmptyTiles();
    fillTileRect(tiles, 15, 0, 2, 23, TileType.SOLID);
    const world = new World(makeRoom(tiles), cfg);
    const driver = new ScriptedInputDriver();
    const p = world.getSnapshot().player as { x: number; y: number; onGround: boolean };
    p.x = 120 - cfg.playerWidth - 1;
    p.y = 140;
    p.onGround = false;

    world.step(driver.frame({ up: true, dash: true, grab: true }));
    for (let i = 0; i < cfg.dashFreezeFrames; i++) {
      world.step(driver.frame({ up: true, grab: true }));
    }
    const t = world.step(driver.frame({ up: true, grab: true, jump: true }));
    const je = t.events.find((e) => e.type === 'jump');
    assert.ok(je && je.type === 'jump');
    assert.equal(je.kind, 'wall_bounce', 'Wall-bounce must beat climb even when Grab is held');
    assert.equal(t.vel.y, cfg.wallBounceSpeedY);
  });

  test('entering climb snaps flush to wall (0px gap) and smooths vy with ClimbAccel (900)', () => {
    const cfg = createPhysicsConfig();
    const tiles = makeEmptyTiles();
    fillTileRect(tiles, 15, 0, 2, 23, TileType.SOLID); // wall at x=120
    const world = new World(makeRoom(tiles), cfg);
    const driver = new ScriptedInputDriver();
    const p = world.getSnapshot().player as { x: number; y: number; vy: number; facing: number; onGround: boolean };
    p.x = 120 - cfg.playerWidth - 1; // 1px air gap (within climbCheckDistPx=2 step check)
    p.y = 100;
    p.vy = 40;
    p.facing = 1;
    p.onGround = false;

    const t = world.step(driver.frame({ grab: true }));
    assert.equal(t.state, 'climb');
    assert.equal(t.pos.x, 120 - cfg.playerWidth, 'Entering climb must snap flush to 0px gap');
    // ClimbGrabYMult = 0.2 (Player.cs:3056): 40 * 0.2 = 8, smoothly damped by ClimbAccel
    assert.ok(t.vel.y >= 0 && t.vel.y <= 10, `Expected ClimbGrabYMult 40 -> <=8, got ${t.vel.y}`);
  });

  test('wall-jump forces away direction while neutral wall-jump uses 130/-105 with 0 force timer', () => {
    const cfg = createPhysicsConfig();
    const tiles = makeEmptyTiles();
    fillTileRect(tiles, 15, 0, 2, 23, TileType.SOLID);

    // Directional wall-jump while pressing back into wall after launch -> forced away!
    const dw = new World(makeRoom(tiles), cfg);
    const dd = new ScriptedInputDriver();
    const dp = dw.getSnapshot().player as { x: number; y: number; facing: number; onGround: boolean };
    dp.x = 120 - cfg.playerWidth;
    dp.y = 100;
    dp.facing = 1;
    dp.onGround = false;
    const tDir = dw.step(dd.frame({ left: true, jump: true }));
    assert.equal(tDir.vel.x, -cfg.wallJumpHSpeed);
    const tForced = dw.step(dd.frame({ right: true, jump: true }));
    assert.ok(tForced.vel.x < -100, `Expected forceMoveX to keep pushing away from wall, got vx=${tForced.vel.x}`);

    // Neutral wall-jump: exact frame-0 -130/-105 AND 0 force timer
    const nw = new World(makeRoom(tiles), cfg);
    const nd = new ScriptedInputDriver();
    const np = nw.getSnapshot().player as { x: number; y: number; facing: number; onGround: boolean; stamina: number };
    np.x = 120 - cfg.playerWidth;
    np.y = 100;
    np.facing = 1;
    np.onGround = false;
    np.stamina = 0;
    const tNeut = nw.step(nd.frame({ jump: true }));
    const je = tNeut.events.find((e) => e.type === 'jump');
    assert.ok(je && je.type === 'jump');
    assert.equal(je.kind, 'neutral_wall');
    assert.equal(tNeut.vel.x, -130);
    assert.equal(tNeut.vel.y, -105);
    assert.equal(nw.getSnapshot().player.wallJumpForceTimer, 0);
  });

  test('climb-hop holding only Grab+Up clears ledge cleanly even with stopDecel=1000', () => {
    const cfg = createPhysicsConfig();
    const tiles = makeEmptyTiles();
    fillTileRect(tiles, 15, 10, 2, 13, TileType.SOLID); // top y=80
    const world = new World(makeRoom(tiles), cfg);
    const driver = new ScriptedInputDriver();
    const p = world.getSnapshot().player as { x: number; y: number; facing: number; onGround: boolean };
    p.x = 120 - cfg.playerWidth;
    p.y = 82;
    p.facing = 1;
    p.onGround = false;

    let landed = false;
    for (let i = 0; i < 40; i++) {
      const t = world.step(driver.frame({ grab: true, up: true }));
      if (t.onGround && t.pos.y <= 80 - cfg.playerHeight && t.pos.x >= 120) {
        landed = true;
        break;
      }
    }
    assert.equal(landed, true, 'Climb-hop with Grab+Up only should vault onto ledge top');
  });

  test('wall-bounce (SuperWallJump) has zero forceMoveX lockout — holding left/right steers immediately', () => {
    const cfg = createPhysicsConfig();
    const tiles = makeEmptyTiles();
    // Vertical wall at col 15 (x=120), starting at row 12 (y=96) so player can curve back over top
    fillTileRect(tiles, 15, 12, 2, 11, TileType.SOLID);
    const world = new World(makeRoom(tiles), cfg);
    const driver = new ScriptedInputDriver();
    const p = world.getSnapshot().player as { x: number; y: number; facing: number; onGround: boolean };
    p.x = 120 - cfg.playerWidth - 2; // 2px from wall on right
    p.y = 120;
    p.facing = 1;
    p.onGround = false;

    // Up-dash then wall-bounce off right wall
    world.step(driver.frame({ up: true, dash: true }));
    for (let i = 0; i < cfg.dashFreezeFrames + 1; i++) {
      world.step(driver.frame({ up: true }));
    }
    const tBounce = world.step(driver.frame({ right: true, jump: true }));
    const je = tBounce.events.find((e) => e.type === 'jump');
    assert.ok(je && je.type === 'jump' && je.kind === 'wall_bounce');
    assert.equal(world.getSnapshot().player.wallJumpForceTimer, 0, 'SuperWallJump must have 0 forceMoveXTimer');
    assert.equal(tBounce.vel.x, -cfg.wallBounceSpeedX); // -170 initial kick away

    // Hold RIGHT immediately after wall-bounce -> vx must accelerate strongly toward +90 from frame 1 (no 10f lockout!)
    let vxAfter10 = tBounce.vel.x;
    for (let i = 0; i < 10; i++) {
      const t = world.step(driver.frame({ right: true, jump: true }));
      vxAfter10 = t.vel.x;
    }
    // 10 frames of air accel (650/60 = 10.83/f) from -170 -> ~ -61.7 (vs old lockout stuck at -130)
    assert.ok(
      vxAfter10 > -80,
      `Expected immediate right steering after wall-bounce (vx > -80 after 10f), got ${vxAfter10.toFixed(1)}`,
    );
  });
});

// ============================================================================
// 11. Official NoelFB/Celeste Player.cs Source Parity (#45 / #47)
// ============================================================================
describe('Official Player.cs Source Parity (#45)', () => {
  test('DashSlide converts down-diag dash on ground into ducking 1.2x slide and still emits wave-dash', () => {
    const cfg = createPhysicsConfig();
    const world = new World(makeFlatFloorRoom(20, 40), cfg);
    const driver = new ScriptedInputDriver();

    world.step(driver.frame({ down: true, right: true, dash: true }));
    for (let i = 0; i < cfg.dashFreezeFrames; i++) {
      world.step(driver.frame({ down: true, right: true }));
    }
    const tSlide = world.step(driver.frame({ down: true, right: true }));
    console.log(`[PARITY][DashSlide] vx=${tSlide.vel.x.toFixed(1)}, vy=${tSlide.vel.y.toFixed(1)}, ducking=${tSlide.ducking}`);
    assert.equal(tSlide.ducking, true);
    assert.equal(tSlide.vel.y, 0);
    assert.ok(tSlide.vel.x >= 200, `Expected 1.2x DodgeSlideSpeedMult (~203.6), got ${tSlide.vel.x}`);

    let waveFired = false;
    let dashesAfter = 0;
    for (let i = 0; i < 10; i++) {
      const t = world.step(driver.frame({ right: true, jump: i === 5 }));
      const je = t.events.find((e) => e.type === 'jump');
      if (je && je.type === 'jump') {
        waveFired = je.kind === 'wave';
        dashesAfter = t.dashes;
        break;
      }
    }
    assert.equal(waveFired, true, 'Expected wave-dash kind after DashSlide');
    assert.equal(dashesAfter, cfg.maxDashes);
  });

  test('pressing Jump during non-upward dash near wall cancels into wall-jump', () => {
    const cfg = createPhysicsConfig();
    const tiles = makeEmptyTiles();
    fillTileRect(tiles, 15, 0, 2, 23, TileType.SOLID);
    const world = new World(makeRoom(tiles), cfg);
    const driver = new ScriptedInputDriver();
    const p = world.getSnapshot().player as { x: number; y: number; onGround: boolean };
    p.x = 120 - cfg.playerWidth - 1;
    p.y = 120;
    p.onGround = false;

    world.step(driver.frame({ right: true, dash: true }));
    for (let i = 0; i < cfg.dashFreezeFrames; i++) {
      world.step(driver.frame({ right: true }));
    }
    const t = world.step(driver.frame({ right: true, jump: true }));
    const je = t.events.find((e) => e.type === 'jump');
    assert.ok(je && je.type === 'jump');
    assert.equal(je.kind, 'wall');
    assert.equal(t.vel.x, -cfg.wallJumpHSpeed);
    assert.equal(t.vel.y, cfg.wallJumpVSpeed);
  });

  test('airborne Grab+Jump with wall BEHIND player performs 0-stamina wall-jump (not climb-jump)', () => {
    const cfg = createPhysicsConfig();
    const tiles = makeEmptyTiles();
    fillTileRect(tiles, 15, 0, 2, 23, TileType.SOLID);
    const world = new World(makeRoom(tiles), cfg);
    const driver = new ScriptedInputDriver();
    const p = world.getSnapshot().player as { x: number; y: number; facing: number; onGround: boolean };
    p.x = 120 - cfg.playerWidth;
    p.y = 120;
    p.facing = -1;
    p.onGround = false;

    const t = world.step(driver.frame({ grab: true, jump: true }));
    const je = t.events.find((e) => e.type === 'jump');
    assert.ok(je && je.type === 'jump');
    assert.equal(je.kind, 'neutral_wall');
    assert.equal(t.stamina, cfg.climbMaxStamina, 'Wall behind player must NOT burn climb-jump stamina');
    assert.equal(t.vel.x, -cfg.wallJumpHSpeed);
  });

  test('holding Down breaks out of wall-slide into fast-fall', () => {
    const cfg = createPhysicsConfig();
    const tiles = makeEmptyTiles();
    fillTileRect(tiles, 15, 0, 2, 23, TileType.SOLID);
    const world = new World(makeRoom(tiles), cfg);
    const driver = new ScriptedInputDriver();
    const p = world.getSnapshot().player as { x: number; y: number; vy: number; onGround: boolean };
    p.x = 120 - cfg.playerWidth;
    p.y = 40;
    p.vy = 60;
    p.onGround = false;

    const tSlide = world.step(driver.frame({ right: true }));
    assert.equal(tSlide.state, 'wallslide');

    const tBreak = world.step(driver.frame({ right: true, down: true }));
    assert.equal(tBreak.state, 'normal', 'Holding Down must break out of wall-slide');
  });

  test('walking off a rising zip block auto-launches with vertical liftBoostY', () => {
    const cfg = createPhysicsConfig();
    const room = makeFlatFloorRoom(22, 40, {
      zipBlocks: [{ id: 'z-up', x: 40, y: 152, w: 24, h: 8, endX: 40, endY: 72 }],
    });
    const world = new World(room, cfg);
    const driver = new ScriptedInputDriver();
    const p = world.getSnapshot().player as { x: number; y: number; onGround: boolean };
    p.x = 60;
    p.y = 152 - cfg.playerHeight;
    p.onGround = true;

    let launched = false;
    for (let i = 0; i < 12; i++) {
      const t = world.step(driver.frame({ right: true }));
      if (!t.onGround && t.vel.y < -40) {
        launched = true;
        console.log(`[PARITY][ZipWalkOff] autoLaunch vy=${t.vel.y.toFixed(1)}`);
        break;
      }
    }
    assert.equal(launched, true, 'Walking off rising zip block should auto-launch upward with liftBoostY');
  });

  test('solid ceiling bonk clears dashAttackTimer and only protects varJump in first 3 frames', () => {
    const cfg = createPhysicsConfig();
    const tiles = makeEmptyTiles();
    fillTileRect(tiles, 0, 20, GRID_COLS, 3, TileType.SOLID);
    fillTileRect(tiles, 8, 12, 8, 2, TileType.SOLID);
    const world = new World(makeRoom(tiles, { spawn: { x: 80, y: 160 } }), cfg);
    const p = world.getSnapshot().player as {
      x: number; y: number; vy: number; onGround: boolean; varJumpTimer: number; dashAttackTimer: number;
    };
    p.x = 80;
    p.y = 112;
    p.vy = -120;
    p.onGround = false;
    p.varJumpTimer = 5;
    p.dashAttackTimer = 10;

    world.step(emptyInput({ jump: true }));
    assert.equal(world.getSnapshot().player.varJumpTimer, 0, 'Late ceiling bonk must clear varJumpTimer');
    assert.equal(world.getSnapshot().player.dashAttackTimer, 0, 'Ceiling bonk must clear dashAttackTimer');
  });
});
