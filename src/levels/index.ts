// Public level registry, difficulty metadata, and parser exports.
// ZERO DOM/Canvas imports.

import type { RoomData } from '../sim/types';
import { ROOM_BLUEPRINTS, ROOMS } from './rooms';

export { parseRoom, validateRoom } from './parser';
export type { RoomBlueprint, ZipBlockBlueprint } from './parser';
export { ROOM_BLUEPRINTS, ROOMS };

export const GYM_ROOM_ID = 'gym';
export const FIRST_CHAPTER_ROOM_ID = 'ch1-1';
export const DEFAULT_ROOM_ID = FIRST_CHAPTER_ROOM_ID;

export type DifficultyId = 'gym' | 'a-side' | 'b-side' | 'c-side';

export interface DifficultyInfo {
  id: DifficultyId;
  label: string;
  shortLabel: string;
  description: string;
  accentColor: string;
  roomIds: readonly string[];
}

export const DIFFICULTIES: readonly DifficultyInfo[] = [
  {
    id: 'gym',
    label: 'Movement Gym',
    shortLabel: 'Gym',
    description: 'Spike-free tech & feel calibration playground',
    accentColor: '#38bdf8',
    roomIds: ['gym'],
  },
  {
    id: 'a-side',
    label: 'A-Side (Normal)',
    shortLabel: 'A-Side',
    description: '7-room wordless mountain ascent',
    accentColor: '#60a5fa',
    roomIds: ['ch1-1', 'ch1-2', 'ch1-3', 'ch1-4', 'ch1-5', 'ch1-6', 'ch1-7'],
  },
  {
    id: 'b-side',
    label: 'B-Side (Hard)',
    shortLabel: 'B-Side',
    description: '4 rhythmic wall-bounce, wave-dash & zip gauntlets',
    accentColor: '#f43f5e',
    roomIds: ['b1-1', 'b1-2', 'b1-3', 'b1-4'],
  },
  {
    id: 'c-side',
    label: 'C-Side (Expert)',
    shortLabel: 'C-Side',
    description: '2 intense single-screen precision trials',
    accentColor: '#f59e0b',
    roomIds: ['c1-1', 'c1-2'],
  },
];

export const ROOM_IDS: readonly string[] = ROOMS.map((r) => r.id);

export const ROOM_MAP: ReadonlyMap<string, RoomData> = new Map(
  ROOMS.map((r) => [r.id, r]),
);

const DIFFICULTY_MAP: ReadonlyMap<DifficultyId, DifficultyInfo> = new Map(
  DIFFICULTIES.map((d) => [d.id, d]),
);

const ROOM_TO_DIFFICULTY: ReadonlyMap<string, DifficultyId> = new Map(
  DIFFICULTIES.flatMap((d) => d.roomIds.map((rid) => [rid, d.id] as const)),
);

export function getRoomById(id: string): RoomData | undefined {
  return ROOM_MAP.get(id);
}

export function getDifficultyInfo(diff: DifficultyId): DifficultyInfo {
  return DIFFICULTY_MAP.get(diff) ?? DIFFICULTIES[1];
}

export function getDifficultyForRoom(roomId: string): DifficultyId {
  return ROOM_TO_DIFFICULTY.get(roomId) ?? 'a-side';
}

export function getRoomsByDifficulty(diff: DifficultyId): readonly RoomData[] {
  const info = DIFFICULTY_MAP.get(diff);
  if (!info) return [];
  return info.roomIds
    .map((rid) => ROOM_MAP.get(rid))
    .filter((r): r is RoomData => r !== undefined);
}

/**
 * Returns the next room within the same difficulty (wrapping to the first
 * room of that difficulty after its finale, so finishing A-Side never dumps
 * a player into B-Side unless they explicitly switch difficulties).
 */
export function getNextRoom(id: string): RoomData | undefined {
  const room = ROOM_MAP.get(id);
  if (!room) return undefined;
  const diff = getDifficultyForRoom(id);
  const info = DIFFICULTY_MAP.get(diff);
  if (!info || info.roomIds.length === 0) return undefined;
  const idx = info.roomIds.indexOf(id);
  if (idx === -1) return undefined;
  const nextId = info.roomIds[(idx + 1) % info.roomIds.length];
  return ROOM_MAP.get(nextId);
}
