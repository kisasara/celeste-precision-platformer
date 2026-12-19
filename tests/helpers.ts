import {
  GRID_COLS,
  GRID_ROWS,
  TILE_SIZE,
  TileType,
  type BerryDef,
  type CheckpointDef,
  type CrumbleDef,
  type CrystalDef,
  type ExitTrigger,
  type InputFrame,
  type PhysicsConfig,
  type RoomData,
  type SpikeDef,
  type SpringDef,
  type TileTypeValue,
  type Vec2,
  type ZipBlockDef,
} from '../src/sim/types';

export interface RoomBuilderOptions {
  id?: string;
  name?: string;
  spawn?: Vec2;
  spikes?: SpikeDef[];
  crystals?: CrystalDef[];
  springs?: SpringDef[];
  crumbles?: CrumbleDef[];
  zipBlocks?: ZipBlockDef[];
  berries?: BerryDef[];
  checkpoints?: CheckpointDef[];
  exits?: ExitTrigger[];
}

export function makeEmptyTiles(): Uint8Array {
  return new Uint8Array(GRID_COLS * GRID_ROWS);
}

export function setTile(
  tiles: Uint8Array,
  tx: number,
  ty: number,
  type: TileTypeValue,
): void {
  if (tx < 0 || tx >= GRID_COLS || ty < 0 || ty >= GRID_ROWS) return;
  tiles[ty * GRID_COLS + tx] = type;
}

export function fillTileRect(
  tiles: Uint8Array,
  x0: number,
  y0: number,
  w: number,
  h: number,
  type: TileTypeValue = TileType.SOLID,
): void {
  for (let ty = y0; ty < y0 + h; ty++) {
    for (let tx = x0; tx < x0 + w; tx++) {
      setTile(tiles, tx, ty, type);
    }
  }
}

export function makeRoom(
  tiles: Uint8Array,
  opts: RoomBuilderOptions = {},
): RoomData {
  return {
    id: opts.id ?? 'test-room',
    name: opts.name ?? 'Test Room',
    index: 0,
    theme: 'summit',
    cols: GRID_COLS,
    rows: GRID_ROWS,
    tiles,
    spawn: opts.spawn ?? { x: 40, y: 160 },
    spikes: opts.spikes ?? [],
    crystals: opts.crystals ?? [],
    springs: opts.springs ?? [],
    crumbles: opts.crumbles ?? [],
    zipBlocks: opts.zipBlocks ?? [],
    berries: opts.berries ?? [],
    checkpoints: opts.checkpoints ?? [],
    exits: opts.exits ?? [],
  };
}

/** Standard flat floor at row `floorRow` (ground surface Y = floorRow * 8). */
export function makeFlatFloorRoom(
  floorRow = 20,
  spawnX = 48,
  opts: RoomBuilderOptions = {},
): RoomData {
  const tiles = makeEmptyTiles();
  fillTileRect(tiles, 0, floorRow, GRID_COLS, GRID_ROWS - floorRow, TileType.SOLID);
  return makeRoom(tiles, {
    ...opts,
    spawn: opts.spawn ?? { x: spawnX, y: floorRow * TILE_SIZE },
  });
}

export function emptyInput(overrides: Partial<InputFrame> = {}): InputFrame {
  return {
    moveX: 0,
    moveY: 0,
    jump: false,
    jumpPressed: false,
    jumpReleased: false,
    dash: false,
    dashPressed: false,
    grab: false,
    ...overrides,
  };
}

export interface InputScriptFrame {
  left?: boolean;
  right?: boolean;
  up?: boolean;
  down?: boolean;
  jump?: boolean;
  dash?: boolean;
  grab?: boolean;
}

/** Edge-detecting helper matching human press/release semantics for deterministic tests. */
export class ScriptedInputDriver {
  private prevJump = false;
  private prevDash = false;

  reset(): void {
    this.prevJump = false;
    this.prevDash = false;
  }

  frame(s: InputScriptFrame = {}): InputFrame {
    const moveX: -1 | 0 | 1 =
      s.left && !s.right ? -1 : s.right && !s.left ? 1 : 0;
    const moveY: -1 | 0 | 1 =
      s.up && !s.down ? -1 : s.down && !s.up ? 1 : 0;
    const jump = !!s.jump;
    const dash = !!s.dash;
    const out: InputFrame = {
      moveX,
      moveY,
      jump,
      jumpPressed: jump && !this.prevJump,
      jumpReleased: !jump && this.prevJump,
      dash,
      dashPressed: dash && !this.prevDash,
      grab: !!s.grab,
    };
    this.prevJump = jump;
    this.prevDash = dash;
    return out;
  }
}

export function computeTheoreticalFullJumpHeight(cfg: PhysicsConfig): number {
  let vy = cfg.jumpSpeed;
  let y = 0;
  const dt = 1 / 60;
  for (let i = 0; i < 120; i++) {
    if (i < cfg.varJumpFrames) {
      vy = cfg.jumpSpeed;
    } else {
      const g = Math.abs(vy) <= cfg.apexThreshold
        ? cfg.gravity * cfg.apexGravityMult
        : cfg.gravity;
      vy += g * dt;
    }
    if (vy >= 0) break;
    y += vy * dt;
  }
  return -y;
}

export function isFiniteNumber(n: number): boolean {
  return Number.isFinite(n) && !Number.isNaN(n);
}

export function rectOverlaps(
  ax: number,
  ay: number,
  aw: number,
  ah: number,
  bx: number,
  by: number,
  bw: number,
  bh: number,
): boolean {
  return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
}
