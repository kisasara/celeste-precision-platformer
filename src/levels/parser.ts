// Human- and agent-readable ASCII + JSON room parser.
// Converts 40x23 ASCII tile grids + structured entity definitions into RoomData.
// ZERO DOM/Canvas imports.

import {
  GRID_COLS,
  GRID_ROWS,
  TILE_SIZE,
  TileType,
  type BerryDef,
  type CardinalDir,
  type CheckpointDef,
  type CrumbleDef,
  type CrystalDef,
  type ExitTrigger,
  type RoomData,
  type RoomTheme,
  type SpikeDef,
  type SpringDef,
  type Vec2,
  type ZipBlockDef,
} from '../sim/types';

export interface ZipBlockBlueprint {
  id?: string;
  /** Starting column (tile index) */
  col: number;
  /** Starting row (tile index) */
  row: number;
  /** Width in tiles */
  cols: number;
  /** Height in tiles */
  rows: number;
  /** Destination column (tile index) */
  endCol: number;
  /** Destination row (tile index) */
  endRow: number;
}

export interface RoomBlueprint {
  id: string;
  name: string;
  index: number;
  theme: RoomTheme;
  /** Exactly 23 rows of 40 ASCII characters each */
  grid: readonly string[];
  /** Target room ID when touching 'E' exit tiles in the grid */
  nextRoomId?: string;
  /** Optional feet-center spawn override in the target room */
  nextSpawn?: Vec2;
  /** Optional pixel-exact feet-center spawn override (overrides 'P' tile) */
  spawnOverride?: Vec2;
  /** Moving zip/traffic blocks in tile coordinates */
  zipBlocks?: readonly ZipBlockBlueprint[];
  /** Optional extra pixel-positioned entities */
  extraSpikes?: readonly SpikeDef[];
  extraCrystals?: readonly CrystalDef[];
  extraSprings?: readonly SpringDef[];
  extraCrumbles?: readonly CrumbleDef[];
  extraBerries?: readonly BerryDef[];
  extraCheckpoints?: readonly CheckpointDef[];
  /** Optional explicit exits (appended to any 'E' tile exits) */
  exits?: readonly ExitTrigger[];
  parTimeSec?: number;
}

/**
 * ASCII Tile Legend (40 cols x 23 rows, 8x8 px tiles):
 *   '.' or ' ' : EMPTY
 *   '#'        : SOLID
 *   '-'        : ONE_WAY platform
 *   'P'        : Player spawn (feet-center on bottom edge of cell)
 *   '^'        : Floor spike (dir: 'up', horizontally merged)
 *   'v'        : Ceiling spike (dir: 'down', horizontally merged)
 *   '<'        : Right-wall spike (dir: 'left', vertically merged)
 *   '>'        : Left-wall spike (dir: 'right', vertically merged)
 *   '*'        : Dash refill crystal (centered in cell)
 *   'S'        : Upward spring
 *   'L'        : Leftward spring
 *   'R'        : Rightward spring
 *   'D'        : Downward spring
 *   '='        : Crumble block (horizontally merged)
 *   'B'        : Strawberry (centered in cell)
 *   'W'        : Winged strawberry (centered in cell)
 *   'C'        : Checkpoint (feet-center on bottom edge of cell)
 *   'E'        : Room exit trigger (merged into bounding rects per contiguous region)
 */
export function parseRoom(bp: RoomBlueprint): RoomData {
  if (bp.grid.length !== GRID_ROWS) {
    throw new Error(
      `Room "${bp.id}": expected ${GRID_ROWS} rows, got ${bp.grid.length}`,
    );
  }

  const tiles = new Uint8Array(GRID_COLS * GRID_ROWS);
  const spikes: SpikeDef[] = [];
  const crystals: CrystalDef[] = [];
  const springs: SpringDef[] = [];
  const crumbles: CrumbleDef[] = [];
  const berries: BerryDef[] = [];
  const checkpoints: CheckpointDef[] = [];
  const exits: ExitTrigger[] = [];

  let spawn: Vec2 | null = bp.spawnOverride ? { ...bp.spawnOverride } : null;

  // Validate row widths first
  for (let r = 0; r < GRID_ROWS; r++) {
    const line = bp.grid[r];
    if (line.length !== GRID_COLS) {
      throw new Error(
        `Room "${bp.id}" row ${r}: expected ${GRID_COLS} cols, got ${line.length}`,
      );
    }
  }

  const charAt = (c: number, r: number): string => bp.grid[r][c];

  // Track visited cells for merged runs/regions
  const visitedHSpike = new Uint8Array(GRID_COLS * GRID_ROWS);
  const visitedVSpike = new Uint8Array(GRID_COLS * GRID_ROWS);
  const visitedCrumble = new Uint8Array(GRID_COLS * GRID_ROWS);
  const visitedExit = new Uint8Array(GRID_COLS * GRID_ROWS);

  let spikeIdx = 0;
  let crystalIdx = 0;
  let springIdx = 0;
  let crumbleIdx = 0;
  let berryIdx = 0;
  let checkpointIdx = 0;

  for (let r = 0; r < GRID_ROWS; r++) {
    for (let c = 0; c < GRID_COLS; c++) {
      const ch = charAt(c, r);
      const idx = r * GRID_COLS + c;
      const px = c * TILE_SIZE;
      const py = r * TILE_SIZE;

      switch (ch) {
        case '.':
        case ' ':
          tiles[idx] = TileType.EMPTY;
          break;
        case '#':
          tiles[idx] = TileType.SOLID;
          break;
        case '-':
          tiles[idx] = TileType.ONE_WAY;
          break;
        case 'P':
          tiles[idx] = TileType.EMPTY;
          if (!bp.spawnOverride) {
            spawn = {
              x: px + TILE_SIZE / 2,
              y: py + TILE_SIZE,
            };
          }
          break;
        case '^':
        case 'v': {
          tiles[idx] = TileType.EMPTY;
          if (!visitedHSpike[idx]) {
            let endC = c;
            while (endC + 1 < GRID_COLS && charAt(endC + 1, r) === ch) {
              endC++;
              visitedHSpike[r * GRID_COLS + endC] = 1;
            }
            visitedHSpike[idx] = 1;
            const dir: CardinalDir = ch === '^' ? 'up' : 'down';
            spikes.push({
              id: `${bp.id}-spike-${spikeIdx++}`,
              x: px,
              y: py,
              w: (endC - c + 1) * TILE_SIZE,
              h: TILE_SIZE,
              dir,
            });
          }
          break;
        }
        case '<':
        case '>': {
          tiles[idx] = TileType.EMPTY;
          if (!visitedVSpike[idx]) {
            let endR = r;
            while (endR + 1 < GRID_ROWS && charAt(c, endR + 1) === ch) {
              endR++;
              visitedVSpike[endR * GRID_COLS + c] = 1;
            }
            visitedVSpike[idx] = 1;
            const dir: CardinalDir = ch === '<' ? 'left' : 'right';
            spikes.push({
              id: `${bp.id}-spike-${spikeIdx++}`,
              x: px,
              y: py,
              w: TILE_SIZE,
              h: (endR - r + 1) * TILE_SIZE,
              dir,
            });
          }
          break;
        }
        case '*':
          tiles[idx] = TileType.EMPTY;
          crystals.push({
            id: `${bp.id}-crystal-${crystalIdx++}`,
            x: px + TILE_SIZE / 2,
            y: py + TILE_SIZE / 2,
          });
          break;
        case 'S':
        case 'L':
        case 'R':
        case 'D': {
          tiles[idx] = TileType.EMPTY;
          const dir: CardinalDir =
            ch === 'S'
              ? 'up'
              : ch === 'L'
                ? 'left'
                : ch === 'R'
                  ? 'right'
                  : 'down';
          springs.push({
            id: `${bp.id}-spring-${springIdx++}`,
            x: px,
            y: py,
            dir,
          });
          break;
        }
        case '=':
          tiles[idx] = TileType.EMPTY;
          if (!visitedCrumble[idx]) {
            let endC = c;
            while (endC + 1 < GRID_COLS && charAt(endC + 1, r) === '=') {
              endC++;
              visitedCrumble[r * GRID_COLS + endC] = 1;
            }
            visitedCrumble[idx] = 1;
            crumbles.push({
              id: `${bp.id}-crumble-${crumbleIdx++}`,
              x: px,
              y: py,
              w: (endC - c + 1) * TILE_SIZE,
              h: TILE_SIZE,
            });
          }
          break;
        case 'B':
        case 'W':
          tiles[idx] = TileType.EMPTY;
          berries.push({
            id: `${bp.id}-berry-${berryIdx++}`,
            x: px + TILE_SIZE / 2,
            y: py + TILE_SIZE / 2,
            winged: ch === 'W' ? true : undefined,
          });
          break;
        case 'C':
          tiles[idx] = TileType.EMPTY;
          checkpoints.push({
            id: `${bp.id}-cp-${checkpointIdx++}`,
            x: px + TILE_SIZE / 2,
            y: py + TILE_SIZE,
          });
          break;
        case 'E': {
          tiles[idx] = TileType.EMPTY;
          if (!visitedExit[idx] && bp.nextRoomId) {
            // Flood-fill contiguous 'E' region into its bounding rect
            let minC = c;
            let maxC = c;
            let minR = r;
            let maxR = r;
            const queue: Array<[number, number]> = [[c, r]];
            visitedExit[idx] = 1;
            while (queue.length > 0) {
              const [qc, qr] = queue.pop()!;
              if (qc < minC) minC = qc;
              if (qc > maxC) maxC = qc;
              if (qr < minR) minR = qr;
              if (qr > maxR) maxR = qr;
              const neighbors: Array<[number, number]> = [
                [qc + 1, qr],
                [qc - 1, qr],
                [qc, qr + 1],
                [qc, qr - 1],
              ];
              for (const [nc, nr] of neighbors) {
                if (
                  nc >= 0 &&
                  nc < GRID_COLS &&
                  nr >= 0 &&
                  nr < GRID_ROWS &&
                  !visitedExit[nr * GRID_COLS + nc] &&
                  charAt(nc, nr) === 'E'
                ) {
                  visitedExit[nr * GRID_COLS + nc] = 1;
                  queue.push([nc, nr]);
                }
              }
            }
            exits.push({
              x: minC * TILE_SIZE,
              y: minR * TILE_SIZE,
              w: (maxC - minC + 1) * TILE_SIZE,
              h: (maxR - minR + 1) * TILE_SIZE,
              targetRoomId: bp.nextRoomId,
              targetSpawn: bp.nextSpawn ? { ...bp.nextSpawn } : undefined,
            });
          }
          break;
        }
        default:
          throw new Error(
            `Room "${bp.id}" (${c},${r}): unknown grid char "${ch}"`,
          );
      }
    }
  }

  if (!spawn) {
    throw new Error(
      `Room "${bp.id}": missing spawn ('P' in grid or spawnOverride)`,
    );
  }

  const zipBlocks: ZipBlockDef[] = (bp.zipBlocks ?? []).map((z, i) => ({
    id: z.id ?? `${bp.id}-zip-${i}`,
    x: z.col * TILE_SIZE,
    y: z.row * TILE_SIZE,
    w: z.cols * TILE_SIZE,
    h: z.rows * TILE_SIZE,
    endX: z.endCol * TILE_SIZE,
    endY: z.endRow * TILE_SIZE,
  }));

  if (bp.extraSpikes) spikes.push(...bp.extraSpikes);
  if (bp.extraCrystals) crystals.push(...bp.extraCrystals);
  if (bp.extraSprings) springs.push(...bp.extraSprings);
  if (bp.extraCrumbles) crumbles.push(...bp.extraCrumbles);
  if (bp.extraBerries) berries.push(...bp.extraBerries);
  if (bp.extraCheckpoints) checkpoints.push(...bp.extraCheckpoints);
  if (bp.exits) exits.push(...bp.exits);

  return {
    id: bp.id,
    name: bp.name,
    index: bp.index,
    theme: bp.theme,
    cols: GRID_COLS,
    rows: GRID_ROWS,
    tiles,
    spawn,
    spikes,
    crystals,
    springs,
    crumbles,
    zipBlocks,
    berries,
    checkpoints,
    exits,
    parTimeSec: bp.parTimeSec,
  };
}

/**
 * Validates room geometry invariants (dimensions, spawn safety, entity bounds).
 * Returns an array of error messages (empty array = valid).
 */
export function validateRoom(room: RoomData): string[] {
  const errors: string[] = [];

  if (room.cols !== GRID_COLS || room.rows !== GRID_ROWS) {
    errors.push(
      `Room "${room.id}": expected ${GRID_COLS}x${GRID_ROWS}, got ${room.cols}x${room.rows}`,
    );
  }
  if (room.tiles.length !== GRID_COLS * GRID_ROWS) {
    errors.push(
      `Room "${room.id}": tile array length ${room.tiles.length} !== ${GRID_COLS * GRID_ROWS}`,
    );
  }

  const isSolidAtPixel = (px: number, py: number): boolean => {
    const c = Math.floor(px / TILE_SIZE);
    const r = Math.floor(py / TILE_SIZE);
    if (c < 0 || c >= room.cols || r < 0 || r >= room.rows) return false;
    return room.tiles[r * room.cols + c] === TileType.SOLID;
  };

  // Player hitbox at spawn: 8x11 anchored at feet-center (spawn.x, spawn.y)
  const px0 = room.spawn.x - 4;
  const py0 = room.spawn.y - 11;
  const px1 = room.spawn.x + 3;
  const py1 = room.spawn.y - 1;

  if (
    px0 < 0 ||
    px1 >= GRID_COLS * TILE_SIZE ||
    py0 < 0 ||
    py1 >= GRID_ROWS * TILE_SIZE
  ) {
    errors.push(`Room "${room.id}": spawn hitbox out of bounds`);
  }

  // Check corners & center of player spawn hitbox against solid tiles
  const samplePoints: Array<[number, number]> = [
    [px0, py0],
    [px1, py0],
    [px0, py1],
    [px1, py1],
    [room.spawn.x, py0 + 5],
  ];
  for (const [sx, sy] of samplePoints) {
    if (isSolidAtPixel(sx, sy)) {
      errors.push(
        `Room "${room.id}": spawn overlaps SOLID tile at (${sx}, ${sy})`,
      );
      break;
    }
  }

  // Check spawn against spikes
  for (const sp of room.spikes) {
    const overlapX = px0 < sp.x + sp.w && px1 + 1 > sp.x;
    const overlapY = py0 < sp.y + sp.h && py1 + 1 > sp.y;
    if (overlapX && overlapY) {
      errors.push(`Room "${room.id}": spawn overlaps spike "${sp.id}"`);
    }
  }

  // Check crystals & berries not embedded in SOLID tiles
  for (const cr of room.crystals) {
    if (isSolidAtPixel(cr.x, cr.y)) {
      errors.push(`Room "${room.id}": crystal "${cr.id}" is inside SOLID tile`);
    }
  }
  for (const b of room.berries) {
    if (isSolidAtPixel(b.x, b.y)) {
      errors.push(`Room "${room.id}": berry "${b.id}" is inside SOLID tile`);
    }
  }

  // Check zipBlocks bounds
  const maxW = GRID_COLS * TILE_SIZE;
  const maxH = GRID_ROWS * TILE_SIZE;
  for (const z of room.zipBlocks) {
    if (
      z.x < 0 ||
      z.y < 0 ||
      z.x + z.w > maxW ||
      z.y + z.h > maxH ||
      z.endX < 0 ||
      z.endY < 0 ||
      z.endX + z.w > maxW ||
      z.endY + z.h > maxH
    ) {
      errors.push(`Room "${room.id}": zipBlock "${z.id}" out of bounds`);
    }
  }

  if (room.exits.length === 0) {
    errors.push(`Room "${room.id}": has no exit triggers`);
  }

  return errors;
}
