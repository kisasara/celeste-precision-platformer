// 1px integer-snapped AABB collision & 4-way corner correction helpers.
// ZERO DOM/Canvas imports.

import {
  TILE_SIZE,
  TileType,
  type CrumbleState,
  type Rect,
  type RoomData,
  type SpikeDef,
  type TileTypeValue,
  type ZipBlockState,
} from './types';

export function rectsOverlap(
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

export function rectOverlapsRect(a: Rect, b: Rect): boolean {
  return rectsOverlap(a.x, a.y, a.w, a.h, b.x, b.y, b.w, b.h);
}

export function getTileAt(room: RoomData, col: number, row: number): TileTypeValue {
  if (col < 0 || col >= room.cols) {
    // Side room boundaries are solid unless an exit covers them; keep horizontal bounds solid
    // only outside [0, cols) if row is inside vertical bounds.
    return TileType.EMPTY;
  }
  if (row < 0 || row >= room.rows) {
    return TileType.EMPTY;
  }
  return room.tiles[row * room.cols + col] as TileTypeValue;
}

/**
 * Checks whether an integer AABB overlaps any SOLID tile, intact crumble block,
 * or zip block.
 */
export function overlapsSolid(
  room: RoomData,
  crumbles: readonly CrumbleState[],
  zipBlocks: readonly ZipBlockState[],
  x: number,
  y: number,
  w: number,
  h: number,
  ignoreZipId?: string,
): boolean {
  // Check tile grid
  const minCol = Math.floor(x / TILE_SIZE);
  const maxCol = Math.floor((x + w - 1) / TILE_SIZE);
  const minRow = Math.floor(y / TILE_SIZE);
  const maxRow = Math.floor((y + h - 1) / TILE_SIZE);

  for (let row = minRow; row <= maxRow; row++) {
    if (row < 0 || row >= room.rows) continue;
    const rowOffset = row * room.cols;
    for (let col = minCol; col <= maxCol; col++) {
      if (col < 0 || col >= room.cols) continue;
      if (room.tiles[rowOffset + col] === TileType.SOLID) {
        return true;
      }
    }
  }

  // Check intact crumble blocks
  for (let i = 0; i < crumbles.length; i++) {
    const c = crumbles[i];
    if (c.state === 'broken') continue;
    if (rectsOverlap(x, y, w, h, c.x, c.y, c.w, c.h)) {
      return true;
    }
  }

  // Check zip blocks
  for (let i = 0; i < zipBlocks.length; i++) {
    const z = zipBlocks[i];
    if (ignoreZipId && z.id === ignoreZipId) continue;
    if (rectsOverlap(x, y, w, h, z.x, z.y, z.w, z.h)) {
      return true;
    }
  }

  return false;
}

/**
 * Checks whether an AABB at (x, y, w, h) would land on a ONE_WAY platform
 * when stepping 1px downward from y to y + 1.
 * Only triggers when the actor's bottom is flush with the top of a ONE_WAY tile.
 */
export function hitsOneWayFromAbove(
  room: RoomData,
  x: number,
  y: number,
  w: number,
  h: number,
): boolean {
  const bottom = y + h;
  if (bottom % TILE_SIZE !== 0) return false;
  const row = bottom / TILE_SIZE;
  if (row < 0 || row >= room.rows) return false;

  const minCol = Math.floor(x / TILE_SIZE);
  const maxCol = Math.floor((x + w - 1) / TILE_SIZE);
  const rowOffset = row * room.cols;
  for (let col = minCol; col <= maxCol; col++) {
    if (col < 0 || col >= room.cols) continue;
    if (room.tiles[rowOffset + col] === TileType.ONE_WAY) {
      return true;
    }
  }
  return false;
}

/**
 * Checks if the actor at (x, y, w, h) is standing on ground (solid or one-way).
 */
export function isOnGround(
  room: RoomData,
  crumbles: readonly CrumbleState[],
  zipBlocks: readonly ZipBlockState[],
  x: number,
  y: number,
  w: number,
  h: number,
): boolean {
  if (overlapsSolid(room, crumbles, zipBlocks, x, y + 1, w, h)) {
    return true;
  }
  return hitsOneWayFromAbove(room, x, y, w, h);
}

/**
 * Checks if there is a solid wall within [1..maxDistPx] in direction dir (-1 or +1).
 */
export function hasWallWithin(
  room: RoomData,
  crumbles: readonly CrumbleState[],
  zipBlocks: readonly ZipBlockState[],
  x: number,
  y: number,
  w: number,
  h: number,
  dir: -1 | 1,
  maxDistPx: number,
): boolean {
  for (let d = 1; d <= maxDistPx; d++) {
    if (overlapsSolid(room, crumbles, zipBlocks, x + dir * d, y, w, h)) {
      return true;
    }
  }
  return false;
}

/**
 * Computes a forgiving Celeste-style inner hurtbox for directional spikes.
 * Inset along the spike base so near-misses and corner clips feel fair.
 */
export function computeSpikeHurtbox(spike: SpikeDef): Rect {
  const insetLong = spike.w > 8 || spike.h > 8 ? 2 : 1;
  const depth = 3;

  switch (spike.dir) {
    case 'up': {
      const padX = Math.min(insetLong, Math.floor((spike.w - 2) / 2));
      const h = Math.min(depth, spike.h);
      return {
        x: spike.x + padX,
        y: spike.y + spike.h - h,
        w: Math.max(2, spike.w - padX * 2),
        h,
      };
    }
    case 'down': {
      const padX = Math.min(insetLong, Math.floor((spike.w - 2) / 2));
      const h = Math.min(depth, spike.h);
      return {
        x: spike.x + padX,
        y: spike.y,
        w: Math.max(2, spike.w - padX * 2),
        h,
      };
    }
    case 'left': {
      const padY = Math.min(insetLong, Math.floor((spike.h - 2) / 2));
      const w = Math.min(depth, spike.w);
      return {
        x: spike.x + spike.w - w,
        y: spike.y + padY,
        w,
        h: Math.max(2, spike.h - padY * 2),
      };
    }
    case 'right': {
      const padY = Math.min(insetLong, Math.floor((spike.h - 2) / 2));
      const w = Math.min(depth, spike.w);
      return {
        x: spike.x,
        y: spike.y + padY,
        w,
        h: Math.max(2, spike.h - padY * 2),
      };
    }
  }
}

/**
 * Returns true if the player's velocity is moving away from the spike's pointing
 * direction (Celeste's forgiving directional spike rule: e.g. jumping up out of
 * floor spikes does not kill you).
 */
export function isMovingAwayFromSpike(
  dir: SpikeDef['dir'],
  vx: number,
  vy: number,
): boolean {
  switch (dir) {
    case 'up':
      return vy < 0;
    case 'down':
      return vy > 0;
    case 'left':
      return vx < 0;
    case 'right':
      return vx > 0;
  }
}
