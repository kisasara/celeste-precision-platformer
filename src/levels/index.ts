// Public level registry and parser exports.
// ZERO DOM/Canvas imports.

import type { RoomData } from '../sim/types';
import { ROOM_BLUEPRINTS, ROOMS } from './rooms';

export { parseRoom, validateRoom } from './parser';
export type { RoomBlueprint, ZipBlockBlueprint } from './parser';
export { ROOM_BLUEPRINTS, ROOMS };

export const GYM_ROOM_ID = 'gym';
export const FIRST_CHAPTER_ROOM_ID = 'ch1-1';
export const DEFAULT_ROOM_ID = FIRST_CHAPTER_ROOM_ID;

export const ROOM_IDS: readonly string[] = ROOMS.map((r) => r.id);

export const ROOM_MAP: ReadonlyMap<string, RoomData> = new Map(
  ROOMS.map((r) => [r.id, r]),
);

export function getRoomById(id: string): RoomData | undefined {
  return ROOM_MAP.get(id);
}

export function getNextRoom(id: string): RoomData | undefined {
  const room = ROOM_MAP.get(id);
  if (!room || room.exits.length === 0) return undefined;
  return ROOM_MAP.get(room.exits[0].targetRoomId);
}
