/**
 * Wordless level playability, invariant, and trajectory verification suite.
 * Covers all 8 rooms: gym + ch1-1..ch1-7.
 * Runs via `bun test ./tests/levels.test.ts` and passes `tsc --noEmit`.
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  DEFAULT_ROOM_ID,
  FIRST_CHAPTER_ROOM_ID,
  GYM_ROOM_ID,
  ROOM_IDS,
  ROOMS,
  getNextRoom,
  getRoomById,
  validateRoom,
} from '../src/levels/index';
import { createPhysicsConfig } from '../src/sim/config';
import {
  GRID_COLS,
  GRID_ROWS,
  TILE_SIZE,
  TileType,
  type RoomData,
} from '../src/sim/types';
import { World } from '../src/sim/world';
import {
  ScriptedInputDriver,
  emptyInput,
  isFiniteNumber,
  rectOverlaps,
} from './helpers';

function tileAt(room: RoomData, col: number, row: number): number {
  if (col < 0 || col >= room.cols || row < 0 || row >= room.rows) return TileType.EMPTY;
  return room.tiles[row * room.cols + col];
}

describe('Room Registry & Structural Validation', () => {
  test('contains gym + ch1-1..ch1-7 in order with valid progression links', () => {
    assert.equal(GYM_ROOM_ID, 'gym');
    assert.equal(FIRST_CHAPTER_ROOM_ID, 'ch1-1');
    assert.equal(DEFAULT_ROOM_ID, 'ch1-1');
    assert.deepEqual(ROOM_IDS, [
      'gym',
      'ch1-1',
      'ch1-2',
      'ch1-3',
      'ch1-4',
      'ch1-5',
      'ch1-6',
      'ch1-7',
    ]);

    for (const room of ROOMS) {
      assert.ok(getNextRoom(room.id));
      for (const ex of room.exits) {
        assert.ok(getRoomById(ex.targetRoomId));
      }
    }
  });

  for (const room of ROOMS) {
    test(`room "${room.id}" passes validateRoom, spawn stability, and finite telemetry`, () => {
      assert.deepEqual(validateRoom(room), []);
      assert.equal(room.cols, GRID_COLS);
      assert.equal(room.rows, GRID_ROWS);
      assert.equal(room.tiles.length, GRID_COLS * GRID_ROWS);

      const cfg = createPhysicsConfig();
      const px = Math.round(room.spawn.x - cfg.playerWidth / 2);
      const py = Math.round(room.spawn.y - cfg.playerHeight);

      for (const sp of room.spikes) {
        assert.equal(rectOverlaps(px, py, cfg.playerWidth, cfg.playerHeight, sp.x, sp.y, sp.w, sp.h), false);
      }
      for (const z of room.zipBlocks) {
        assert.equal(rectOverlaps(px, py, cfg.playerWidth, cfg.playerHeight, z.x, z.y, z.w, z.h), false);
      }
      for (const s of room.springs) {
        assert.equal(rectOverlaps(px, py, cfg.playerWidth, cfg.playerHeight, s.x, s.y, TILE_SIZE, TILE_SIZE), false);
      }

      const world = new World(room, cfg);
      for (let i = 0; i < 60; i++) {
        const t = world.step(emptyInput());
        assert.ok(isFiniteNumber(t.pos.x));
        assert.ok(isFiniteNumber(t.pos.y));
        assert.ok(isFiniteNumber(t.vel.x));
        assert.ok(isFiniteNumber(t.vel.y));
        assert.notEqual(t.state, 'dead');
      }
      assert.equal(world.getSnapshot().deaths, 0);
      assert.equal(world.getTelemetry().onGround, true);
    });

    test(`room "${room.id}" exits are unobstructed and not embedded in solids`, () => {
      for (const ex of room.exits) {
        assert.ok(ex.w >= TILE_SIZE);
        assert.ok(ex.h >= TILE_SIZE * 2);

        const c0 = Math.floor(ex.x / TILE_SIZE);
        const c1 = Math.floor((ex.x + ex.w - 1) / TILE_SIZE);
        const r0 = Math.floor(ex.y / TILE_SIZE);
        const r1 = Math.floor((ex.y + ex.h - 1) / TILE_SIZE);
        let emptyCells = 0;
        for (let r = r0; r <= r1; r++) {
          for (let c = c0; c <= c1; c++) {
            if (tileAt(room, c, r) === TileType.EMPTY) emptyCells++;
          }
        }
        assert.ok(emptyCells >= 2);
      }
    });

    test(`room "${room.id}" has solid floor/side containment except exits`, () => {
      const openBottomCols: number[] = [];
      for (let c = 0; c < room.cols; c++) {
        if (tileAt(room, c, room.rows - 1) !== TileType.SOLID) openBottomCols.push(c);
      }
      assert.deepEqual(openBottomCols, []);

      const unguardedSideCells: string[] = [];
      for (const sideCol of [0, room.cols - 1]) {
        for (let r = 0; r < room.rows; r++) {
          if (tileAt(room, sideCol, r) === TileType.SOLID) continue;
          const x = sideCol * TILE_SIZE;
          const y = r * TILE_SIZE;
          const coveredByExit = room.exits.some((ex) =>
            rectOverlaps(x, y, TILE_SIZE, TILE_SIZE, ex.x, ex.y, ex.w, ex.h),
          );
          if (!coveredByExit) unguardedSideCells.push(`(${sideCol},${r})`);
        }
      }
      assert.deepEqual(unguardedSideCells, []);
    });

    test(`room "${room.id}" checkpoints are safe and not overlapping spikes/solids`, () => {
      const cfg = createPhysicsConfig();
      for (const cp of room.checkpoints) {
        const px = Math.round(cp.x - cfg.playerWidth / 2);
        const py = Math.round(cp.y - cfg.playerHeight);
        for (const sp of room.spikes) {
          assert.equal(rectOverlaps(px, py, cfg.playerWidth, cfg.playerHeight, sp.x, sp.y, sp.w, sp.h), false);
        }
        const world = new World(room, cfg);
        world.loadRoom(room, { x: cp.x, y: cp.y });
        for (let i = 0; i < 30; i++) {
          assert.notEqual(world.step(emptyInput()).state, 'dead');
        }
        assert.equal(world.getTelemetry().onGround, true);
      }
    });

    test(`room "${room.id}" spikes do not block exits`, () => {
      for (const sp of room.spikes) {
        for (const ex of room.exits) {
          assert.equal(rectOverlaps(sp.x, sp.y, sp.w, sp.h, ex.x, ex.y, ex.w, ex.h), false);
        }
      }
    });

    test(`room "${room.id}" zip blocks do not start/end embedded in solid tiles`, () => {
      for (const z of room.zipBlocks) {
        const checkPos = (zx: number, zy: number, label: string) => {
          const c0 = Math.floor(zx / TILE_SIZE);
          const c1 = Math.floor((zx + z.w - 1) / TILE_SIZE);
          const r0 = Math.floor(zy / TILE_SIZE);
          const r1 = Math.floor((zy + z.h - 1) / TILE_SIZE);
          for (let r = r0; r <= r1; r++) {
            for (let c = c0; c <= c1; c++) {
              assert.notEqual(
                tileAt(room, c, r),
                TileType.SOLID,
                `Room "${room.id}" zip "${z.id}" ${label} overlaps SOLID tile (${c},${r})`,
              );
            }
          }
        };
        checkPos(z.x, z.y, 'start');
        checkPos(z.endX, z.endY, 'end');
      }
    });
  }
});

describe('Critical Level Trajectory & Feel Audits', () => {
  test('gym: spring launch (row 20 col 1) reaches row 15 even without holding Jump', () => {
    const room = getRoomById('gym')!;
    const cfg = createPhysicsConfig();
    const spring = room.springs[0];

    const runSpring = (holdJump: boolean) => {
      const world = new World(room, cfg);
      const driver = new ScriptedInputDriver();
      const p = world.getSnapshot().player as { x: number; y: number; onGround: boolean };
      p.x = spring.x;
      p.y = spring.y - cfg.playerHeight + 2;
      p.onGround = false;
      let minY = 999;
      for (let i = 0; i < 60; i++) {
        const t = world.step(driver.frame({ jump: holdJump }));
        if (t.pos.y < minY) minY = t.pos.y;
      }
      return minY;
    };

    const need = 15 * TILE_SIZE - cfg.playerHeight;
    const minYHeld = runSpring(true);
    const minYRel = runSpring(false);
    console.log(
      `[LEVEL][gym spring->row15] need<=${need} | held=${minYHeld} | released=${minYRel}`,
    );
    assert.ok(minYHeld <= need);
    assert.ok(minYRel <= need, `gym spring missed row 15 when jump released (${minYRel} > ${need})`);
  });

  test('gym: row 15 -> row 12 (24px) is clearable with pure full jump', () => {
    const cfg = createPhysicsConfig();
    const room = getRoomById('gym')!;
    const world = new World(room, cfg);
    const driver = new ScriptedInputDriver();
    const p = world.getSnapshot().player as { x: number; y: number; onGround: boolean };
    p.x = 24;
    p.y = 15 * TILE_SIZE - cfg.playerHeight;
    p.onGround = true;

    let minY = 999;
    for (let i = 0; i < 50; i++) {
      const t = world.step(driver.frame({ right: true, jump: true }));
      if (t.pos.y < minY) minY = t.pos.y;
    }
    const need = 12 * TILE_SIZE - cfg.playerHeight;
    console.log(`[LEVEL][gym row15->row12] pureJump minY=${minY}, need<=${need}`);
    assert.ok(minY <= need, `gym row15->row12 short by ${minY - need}px`);
  });

  test('ch1-5: right spring R launches cleanly to exit terrace without death', () => {
    const room = getRoomById('ch1-5')!;
    const cfg = createPhysicsConfig();
    const rightSpring = room.springs.find((s) => s.dir === 'right')!;
    assert.ok(rightSpring);

    const world = new World(room, cfg);
    const driver = new ScriptedInputDriver();
    const p = world.getSnapshot().player as { x: number; y: number; onGround: boolean };
    p.x = rightSpring.x;
    p.y = rightSpring.y + TILE_SIZE - cfg.playerHeight;
    p.onGround = true;

    let reachedExitLedge = false;
    let died = false;
    for (let i = 0; i < 60; i++) {
      const t = world.step(driver.frame({ right: true, jump: true }));
      if (t.events.some((e) => e.type === 'death')) {
        died = true;
        break;
      }
      if (t.pos.x >= 35 * TILE_SIZE && t.pos.y <= 14 * TILE_SIZE) {
        reachedExitLedge = true;
        break;
      }
    }
    assert.equal(died, false);
    assert.equal(reachedExitLedge, true);
  });

  test('ch1-5: dropping off right edge of crumble ledge catches R or lands safely (no unfair overshoot)', () => {
    const room = getRoomById('ch1-5')!;
    const cfg = createPhysicsConfig();
    const world = new World(room, cfg);
    const driver = new ScriptedInputDriver();
    const p = world.getSnapshot().player as { x: number; y: number; vx: number; onGround: boolean };
    p.x = 224;
    p.y = 96;
    p.vx = 40;
    p.onGround = false;

    let hitR = false;
    let died = false;
    let safeLand = false;
    for (let i = 0; i < 80; i++) {
      const t = world.step(driver.frame({ right: true }));
      if (t.events.some((e) => e.type === 'spring')) hitR = true;
      if (t.events.some((e) => e.type === 'death')) {
        died = true;
        break;
      }
      if (t.onGround && !died) {
        safeLand = true;
        break;
      }
    }
    console.log(`[LEVEL][ch1-5 crumble->R drop] hitR=${hitR}, safeLand=${safeLand}, died=${died}`);
    assert.equal(died, false, 'Overshooting crumble ledge onto R killed the player');
    assert.ok(hitR || safeLand);
  });

  test('ch1-7: upward spring S reaches zip-0 (row 10) both held and released', () => {
    const room = getRoomById('ch1-7')!;
    const cfg = createPhysicsConfig();
    const spring = room.springs.find((s) => s.dir === 'up')!;
    assert.ok(spring);

    const runSpring = (holdJump: boolean) => {
      const world = new World(room, cfg);
      const driver = new ScriptedInputDriver();
      const p = world.getSnapshot().player as { x: number; y: number; onGround: boolean };
      p.x = spring.x;
      p.y = spring.y - cfg.playerHeight + 2;
      p.onGround = false;
      let minY = 999;
      for (let i = 0; i < 60; i++) {
        const t = world.step(driver.frame({ jump: holdJump }));
        if (t.pos.y < minY) minY = t.pos.y;
      }
      return minY;
    };

    const need = 10 * TILE_SIZE - cfg.playerHeight;
    const minYHeld = runSpring(true);
    const minYRel = runSpring(false);
    console.log(`[LEVEL][ch1-7 spring->zip0] need<=${need} | held=${minYHeld} | released=${minYRel}`);
    assert.ok(minYHeld <= need);
    assert.ok(minYRel <= need, `ch1-7 spring missed zip0 when jump released (${minYRel} > ${need})`);
  });

  test('ch1-4: 40px wall-jump chimney clears top spire with alternating wall jumps', () => {
    const room = getRoomById('ch1-4')!;
    const cfg = createPhysicsConfig();
    const world = new World(room, cfg);
    const driver = new ScriptedInputDriver();
    const p = world.getSnapshot().player as { x: number; y: number; facing: number; onGround: boolean };
    p.x = 120;
    p.y = 140;
    p.facing = -1;
    p.onGround = false;

    let dir: -1 | 1 = 1;
    let hold = 0;
    let jumps = 0;
    let minY = 140;
    let lastJumpWall = 0;
    for (let i = 0; i < 200; i++) {
      const prev = world.getTelemetry();
      let wantJump = hold > 0;
      if (prev.wallDir !== 0 && prev.wallDir !== lastJumpWall && hold === 0) {
        wantJump = true;
        hold = 14;
        dir = (-prev.wallDir) as -1 | 1;
        lastJumpWall = prev.wallDir;
      } else if (hold > 0) {
        hold--;
      }
      const t = world.step(driver.frame({ left: dir === -1, right: dir === 1, jump: wantJump }));
      if (t.events.some((e) => e.type === 'jump')) jumps++;
      if (t.pos.y < minY) minY = t.pos.y;
      if (minY < 56) break;
    }
    console.log(`[LEVEL][ch1-4 chimney] wallJumps=${jumps}, minY=${minY} (top of spire=56)`);
    assert.ok(jumps >= 3);
    assert.ok(minY < 56);
  });

  test('ch1-1: scripted playthrough clears exit with 0 deaths', () => {
    const room = getRoomById('ch1-1')!;
    const cfg = createPhysicsConfig();
    const world = new World(room, cfg);
    const driver = new ScriptedInputDriver();
    let cleared = false;
    let deaths = 0;
    for (let i = 0; i < 400; i++) {
      const t = world.getTelemetry();
      const wantJump = t.onGround
        ? (t.pos.x >= 44 && t.pos.x <= 56) ||
          (t.pos.x >= 76 && t.pos.x <= 88) ||
          (t.pos.x >= 112 && t.pos.x <= 122) ||
          (t.pos.x >= 168 && t.pos.x <= 186) ||
          (t.pos.x >= 234 && t.pos.x <= 252) ||
          t.wallDir === 1
        : t.vel.y < 10;
      const res = world.step(driver.frame({ right: true, jump: wantJump }));
      if (res.events.some((e) => e.type === 'death')) deaths++;
      if (res.events.some((e) => e.type === 'room_clear')) {
        cleared = true;
        console.log(`[LEVEL][ch1-1 clear] tick=${i} (${(i / 60).toFixed(2)}s), deaths=${deaths}`);
        break;
      }
    }
    assert.equal(deaths, 0);
    assert.equal(cleared, true);
  });

  test('ch1-2: scripted jump+dash clears opening 72px gap', () => {
    const room = getRoomById('ch1-2')!;
    const cfg = createPhysicsConfig();
    const world = new World(room, cfg);
    const driver = new ScriptedInputDriver();
    let reached = false;
    let maxX = 0;
    for (let i = 0; i < 120; i++) {
      const p = world.getTelemetry();
      const t = world.step(
        driver.frame({
          right: true,
          jump: p.onGround ? p.pos.x >= 44 && p.pos.x <= 52 : p.vel.y < 0 || i < 45,
          dash: !p.onGround && p.pos.x >= 72 && p.dashes > 0,
        }),
      );
      if (t.pos.x > maxX) maxX = t.pos.x;
      if (t.pos.x >= 16 * TILE_SIZE && t.pos.y <= 17 * TILE_SIZE) {
        reached = true;
        break;
      }
    }
    console.log(`[LEVEL][ch1-2 gap1] maxX=${maxX}, reached=${reached}`);
    assert.equal(reached, true);
  });

  test('ch1-3: scripted crystal chain reaches checkpoint island', () => {
    const room = getRoomById('ch1-3')!;
    const cfg = createPhysicsConfig();
    const world = new World(room, cfg);
    const driver = new ScriptedInputDriver();
    let hitC = false;
    let hitCP = false;
    for (let i = 0; i < 120; i++) {
      const p = world.getTelemetry();
      const res = world.step(
        driver.frame({
          right: true,
          up: !hitC && p.pos.x >= 50 && p.pos.x <= 72 && p.dashes > 0,
          jump: p.onGround ? p.pos.x >= 38 : i < 70,
          dash:
            (!hitC && p.pos.x >= 52 && p.dashes > 0) ||
            (hitC && p.pos.x >= 88 && p.dashes > 0),
        }),
      );
      if (res.events.some((e) => e.type === 'crystal')) hitC = true;
      if (res.events.some((e) => e.type === 'checkpoint')) {
        hitCP = true;
        console.log(`[LEVEL][ch1-3 beat1] checkpoint reached tick=${i}`);
        break;
      }
      if (res.events.some((e) => e.type === 'death')) break;
    }
    assert.equal(hitC, true);
    assert.equal(hitCP, true);
  });

  test('ch1-6: zip block 0 rides player cleanly across gap without falling', () => {
    const room = getRoomById('ch1-6')!;
    const cfg = createPhysicsConfig();
    const world = new World(room, cfg);
    const driver = new ScriptedInputDriver();
    const z0 = room.zipBlocks[0];
    const p = world.getSnapshot().player as { x: number; y: number; onGround: boolean };
    p.x = z0.x + 4;
    p.y = z0.y - cfg.playerHeight;
    p.onGround = true;

    let activated = false;
    let died = false;
    let maxX = 0;
    for (let i = 0; i < 60; i++) {
      const t = world.step(driver.frame({}));
      if (t.events.some((e) => e.type === 'zip_activate')) activated = true;
      if (t.events.some((e) => e.type === 'death')) died = true;
      if (t.pos.x > maxX) maxX = t.pos.x;
    }
    console.log(`[LEVEL][ch1-6 zip0 ride] activated=${activated}, maxX=${maxX}, died=${died}`);
    assert.equal(activated, true);
    assert.equal(died, false);
    assert.ok(maxX >= z0.endX);
  });

  test('ch1-6: zip-1 arrival frame preserves peak liftBoostX (not truncated snap delta)', () => {
    const room = getRoomById('ch1-6')!;
    const cfg = createPhysicsConfig();
    const world = new World(room, cfg);
    const driver = new ScriptedInputDriver();
    const z1 = room.zipBlocks[1];
    const p = world.getSnapshot().player as { x: number; y: number; onGround: boolean; liftBoostX: number };
    p.x = z1.x + 4;
    p.y = z1.y - cfg.playerHeight;
    p.onGround = true;

    let maxLbX = 0;
    let lbOnArrival = 0;
    for (let i = 0; i < 40; i++) {
      world.step(driver.frame({}));
      const zNow = world.getSnapshot().zipBlocks[1];
      const curLbX = world.getSnapshot().player.liftBoostX;
      if (Math.abs(curLbX) > maxLbX) maxLbX = Math.abs(curLbX);
      if (zNow.state === 'pause' && lbOnArrival === 0) {
        lbOnArrival = Math.abs(curLbX);
        break;
      }
    }
    console.log(`[LEVEL][ch1-6 zip1 liftBoost] peak=${maxLbX.toFixed(1)}, onArrival=${lbOnArrival.toFixed(1)}`);
    assert.ok(lbOnArrival >= 150, `Expected zip-1 arrival to preserve peak liftBoostX >= 150, got ${lbOnArrival}`);
  });

  test('ch1-5: right spring R lands on exit terrace even when holding Left briefly', () => {
    const room = getRoomById('ch1-5')!;
    const cfg = createPhysicsConfig();
    const rightSpring = room.springs.find((s) => s.dir === 'right')!;
    const world = new World(room, cfg);
    const driver = new ScriptedInputDriver();
    const p = world.getSnapshot().player as { x: number; y: number; onGround: boolean };
    p.x = rightSpring.x;
    p.y = rightSpring.y + TILE_SIZE - cfg.playerHeight;
    p.onGround = true;

    let died = false;
    let maxX = 0;
    for (let i = 0; i < 40; i++) {
      // Hold left for first 8 ticks (within springSideForceFrames), then right
      const t = world.step(driver.frame({ left: i < 8, right: i >= 8 }));
      if (t.pos.x > maxX) maxX = t.pos.x;
      if (t.events.some((e) => e.type === 'death')) died = true;
    }
    console.log(`[LEVEL][ch1-5 R-spring left-hold] maxX=${maxX}, died=${died}`);
    assert.equal(died, false);
    assert.ok(maxX >= 35 * TILE_SIZE, `Expected R-spring to reach exit terrace col 35, got x=${maxX}`);
  });

  test('ch1-7: checkpoint respawn never auto-triggers adjacent spring S', () => {
    const room = getRoomById('ch1-7')!;
    const cfg = createPhysicsConfig();
    const cp = room.checkpoints[0];
    const world = new World(room, cfg);
    world.loadRoom(room, { x: cp.x, y: cp.y });
    for (let i = 0; i < 30; i++) {
      const t = world.step(emptyInput());
      assert.equal(t.events.some((e) => e.type === 'spring'), false, 'Checkpoint respawn auto-triggered spring!');
    }
    assert.equal(world.getTelemetry().onGround, true);
  });
});
