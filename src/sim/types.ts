// Pure simulation types — ZERO DOM/Canvas/Browser imports.

export const GAME_WIDTH = 320;
export const GAME_HEIGHT = 180;
export const TILE_SIZE = 8;
export const GRID_COLS = 40;
export const GRID_ROWS = 23;
export const FIXED_DT = 1 / 60;

export interface Vec2 {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type CardinalDir = 'up' | 'down' | 'left' | 'right';
export type Facing = -1 | 1;
export type GrabMode = 'hold' | 'toggle';
export type DeathPhase = 'alive' | 'freeze' | 'burst' | 'reform';

export const TileType = {
  EMPTY: 0,
  SOLID: 1,
  ONE_WAY: 2,
} as const;

export type TileTypeValue = (typeof TileType)[keyof typeof TileType];

export type PlayerState = 'normal' | 'wallslide' | 'climb' | 'dash' | 'dead';

export interface RawInput {
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
  jump: boolean;
  dash: boolean;
  grab: boolean;
}

export interface InputFrame {
  moveX: -1 | 0 | 1;
  moveY: -1 | 0 | 1;
  jump: boolean;
  jumpPressed: boolean;
  jumpReleased: boolean;
  dash: boolean;
  dashPressed: boolean;
  grab: boolean;
}

// ---------- Declarative Room Definitions (authored in src/levels/) ----------

export interface SpikeDef {
  id: string;
  /** Top-left pixel X of spike strip */
  x: number;
  /** Top-left pixel Y of spike strip */
  y: number;
  /** Width in pixels (multiple of 8) */
  w: number;
  /** Height in pixels (multiple of 8) */
  h: number;
  /** Direction the spike tips point (e.g. 'up' = floor spikes) */
  dir: CardinalDir;
}

export interface CrystalDef {
  id: string;
  /** Center X in pixels */
  x: number;
  /** Center Y in pixels */
  y: number;
}

export interface SpringDef {
  id: string;
  /** Top-left pixel X of 8x8 tile */
  x: number;
  /** Top-left pixel Y of 8x8 tile */
  y: number;
  /** Launch direction */
  dir: CardinalDir;
}

export interface CrumbleDef {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ZipBlockDef {
  id: string;
  /** Initial top-left pixel X */
  x: number;
  /** Initial top-left pixel Y */
  y: number;
  w: number;
  h: number;
  /** Destination top-left pixel X when activated */
  endX: number;
  /** Destination top-left pixel Y when activated */
  endY: number;
}

export interface BerryDef {
  id: string;
  /** Center X in pixels */
  x: number;
  /** Center Y in pixels */
  y: number;
  winged?: boolean;
}

export interface CheckpointDef {
  id: string;
  /** Feet-center X in pixels */
  x: number;
  /** Feet-center Y in pixels (surface Y where player stands) */
  y: number;
}

export interface ExitTrigger {
  x: number;
  y: number;
  w: number;
  h: number;
  targetRoomId: string;
  /** Optional override feet-center spawn in target room */
  targetSpawn?: Vec2;
}

export type RoomTheme = 'summit' | 'ruins' | 'crystal' | 'core';

export interface RoomData {
  id: string;
  name: string;
  index: number;
  theme: RoomTheme;
  cols: number;
  rows: number;
  /** Row-major tile grid of length cols * rows, values from TileType */
  tiles: Uint8Array | number[];
  /** Feet-center spawn position in pixels (x = horizontal center, y = ground surface) */
  spawn: Vec2;
  spikes: SpikeDef[];
  crystals: CrystalDef[];
  springs: SpringDef[];
  crumbles: CrumbleDef[];
  zipBlocks: ZipBlockDef[];
  berries: BerryDef[];
  checkpoints: CheckpointDef[];
  exits: ExitTrigger[];
  hint?: string;
  parTimeSec?: number;
}

// ---------- Runtime Entity States ----------

export interface SpikeState extends SpikeDef {
  /** Forgiving inner hurtbox computed once at room load */
  hurtbox: Rect;
}

export interface CrystalState extends CrystalDef {
  active: boolean;
  respawnTimer: number;
}

export interface SpringState extends SpringDef {
  bounceTimer: number;
}

export interface CrumbleState extends CrumbleDef {
  state: 'solid' | 'shaking' | 'broken';
  timer: number;
}

export interface ZipBlockState extends ZipBlockDef {
  startX: number;
  startY: number;
  remX: number;
  remY: number;
  vx: number;
  vy: number;
  state: 'idle' | 'moving' | 'pause' | 'returning';
  timer: number;
  progress: number;
}

export interface BerryState extends BerryDef {
  homeX: number;
  homeY: number;
  state: 'idle' | 'following' | 'collected';
  collectTimer: number;
}

export interface CheckpointState extends CheckpointDef {
  activated: boolean;
}

export interface PlayerRuntime {
  /** Integer-snapped top-left X of player hitbox */
  x: number;
  /** Integer-snapped top-left Y of player hitbox */
  y: number;
  /** Hitbox width in pixels */
  w: number;
  /** Hitbox height in pixels */
  h: number;
  /** Subpixel X remainder in [-0.5, 0.5] */
  remX: number;
  /** Subpixel Y remainder in [-0.5, 0.5] */
  remY: number;
  /** Horizontal velocity in px/sec */
  vx: number;
  /** Vertical velocity in px/sec */
  vy: number;
  facing: Facing;
  state: PlayerState;
  onGround: boolean;
  ducking: boolean;
  lowStamina: boolean;
  /** -1 = solid wall on left, +1 = solid wall on right, 0 = none */
  wallDir: -1 | 0 | 1;
  stamina: number;
  dashes: number;
  maxDashes: number;
  coyoteTimer: number;
  jumpBufferTimer: number;
  dashBufferTimer: number;
  varJumpTimer: number;
  varJumpSpeed: number;
  dashTimer: number;
  dashAttackTimer: number;
  dashCooldownTimer: number;
  dashRefillCooldownTimer: number;
  dashDirX: number;
  dashDirY: number;
  wallJumpForceTimer: number;
  climbNoMoveTimer: number;
  wallBoostTimer: number;
  wallBoostDir: -1 | 0 | 1;
  wallSlideTimer: number;
  liftBoostX: number;
  liftBoostY: number;
  liftBoostTimer: number;
  apexActive: boolean;
  deadTimer: number;
  trailHistory: Vec2[];
}

// ---------- Events, Shake, & Telemetry ----------

export type JumpKind =
  | 'ground'
  | 'coyote'
  | 'wall'
  | 'neutral_wall'
  | 'wall_boost'
  | 'wall_bounce'
  | 'super'
  | 'hyper'
  | 'wave';

export type DeathCause = 'spike' | 'pit' | 'crush';

export type SimEvent =
  | { type: 'jump'; x: number; y: number; kind: JumpKind }
  | { type: 'land'; x: number; y: number; impactVy: number }
  | { type: 'dash_start'; x: number; y: number; dirX: number; dirY: number }
  | { type: 'dash_end'; x: number; y: number }
  | { type: 'spring'; x: number; y: number; dir: CardinalDir }
  | { type: 'crystal'; x: number; y: number }
  | { type: 'crumble_shake'; id: string; x: number; y: number }
  | { type: 'crumble_break'; id: string; x: number; y: number }
  | { type: 'zip_activate'; id: string; x: number; y: number }
  | { type: 'berry_pickup'; id: string; x: number; y: number }
  | { type: 'berry_collect'; id: string; x: number; y: number }
  | { type: 'checkpoint'; id: string; x: number; y: number }
  | { type: 'death'; x: number; y: number; cause: DeathCause }
  | { type: 'respawn'; x: number; y: number }
  | { type: 'room_clear'; fromRoomId: string; toRoomId: string }
  | { type: 'corner_nudge'; axis: 'x' | 'y'; px: number };

export interface ShakeEvent {
  x: number;
  y: number;
  duration: number;
  magnitude: number;
}

export interface CornerNudge {
  axis: 'x' | 'y';
  px: number;
}

export interface FrameTelemetry {
  tick: number;
  pos: Vec2;
  vel: Vec2;
  state: PlayerState;
  facing: Facing;
  stamina: number;
  lowStamina: boolean;
  ducking: boolean;
  dashes: number;
  onGround: boolean;
  wallDir: -1 | 0 | 1;
  coyoteTimer: number;
  jumpBufferTimer: number;
  dashBufferTimer: number;
  apexActive: boolean;
  cornerNudge: CornerNudge | null;
  hitstopFrames: number;
  shake: Vec2;
  deathPhase: DeathPhase;
  deathProgress: number;
  deathPos: Vec2;
  deathDashes: number;
  events: SimEvent[];
}

export interface PhysicsConfig {
  // Player hitbox
  playerWidth: number;
  playerHeight: number;
  duckHeight: number;

  // Horizontal run
  maxRunSpeed: number;
  groundAccel: number;
  /** Deceleration when releasing horizontal input (Celeste RunAccel=1000; 400 in legacy preset) */
  stopDecel: number;
  groundDecel: number;
  airAccelMult: number;
  airDecelMult: number;
  /** Gentle air bleed rate when exceeding maxRunSpeed (e.g. after hyper/wavedash) */
  overSpeedDecel: number;

  // Gravity & fall
  gravity: number;
  maxFallSpeed: number;
  fastFallSpeed: number;
  fastFallAccel: number;

  // Variable jump & Apex Half-Gravity
  jumpSpeed: number;
  jumpHorizontalBoost: number;
  varJumpFrames: number;
  /** When |vy| <= apexThreshold and holding jump, apply apexGravityMult */
  apexThreshold: number;
  apexGravityMult: number;
  apexHorizontalBoost: number;

  // Buffering & Coyote & Grace
  coyoteFrames: number;
  jumpBufferFrames: number;
  dashBufferFrames: number;
  wallJumpGracePx: number;
  wallBounceGracePx: number;

  // Wall slide & Stamina climb
  wallSlideMaxSpeed: number;
  wallSlideTimeFrames: number;
  wallSlideAccel: number;
  climbCheckDistPx: number;
  climbMaxStamina: number;
  lowStaminaThreshold: number;
  climbUpSpeed: number;
  climbDownSpeed: number;
  climbSlipSpeed: number;
  climbHoldCostPerSec: number;
  climbUpCostPerSec: number;
  climbJumpStaminaCost: number;
  climbNoMoveFrames: number;
  wallBoostFrames: number;
  climbHopY: number;
  climbHopX: number;

  // Wall jumps
  wallJumpHSpeed: number;
  wallJumpVSpeed: number;
  neutralWallJumpHSpeed: number;
  neutralWallJumpVSpeed: number;
  wallJumpForceFrames: number;

  // 8-dir Dash
  maxDashes: number;
  dashSpeed: number;
  dashEndSpeed: number;
  dashEndUpMult: number;
  dashFrames: number;
  dashAttackFrames: number;
  dashFreezeFrames: number;
  dashCooldownFrames: number;
  /** Frames after dash start before touching ground refills dash (enables wavedash refill) */
  dashRefillCooldownFrames: number;

  // Advanced tech: Super / Hyper / Wave-dash / Wall-bounce
  superSpeedX: number;
  superSpeedY: number;
  hyperSpeedX: number;
  hyperSpeedY: number;
  wallBounceSpeedX: number;
  wallBounceSpeedY: number;
  wallBounceVarJumpFrames: number;

  // 4-Way Pixel Corner Correction & micro-feel retention
  ceilingCornerCorrectionPx: number;
  dashCornerCorrectionPx: number;
  downwardCornerCorrectionPx: number;
  ceilingVarJumpGraceFrames: number;
  wallSpeedRetentionFrames: number;

  // Moving-solid lift-boost
  liftBoostMaxX: number;
  liftBoostMaxY: number;
  liftBoostGraceFrames: number;

  // Hitstop & Shake choreography
  springFreezeFrames: number;
  crystalFreezeFrames: number;
  deathFreezeFrames: number;
  deathRespawnFrames: number;

  // Stage entities
  crystalRespawnFrames: number;
  springUpSpeed: number;
  springSideSpeedX: number;
  springSideSpeedY: number;
  springSideForceFrames: number;
  crumbleShakeFrames: number;
  crumbleRespawnFrames: number;
  zipMoveSpeed: number;
  zipReturnSpeed: number;
  zipPauseFrames: number;
  berryCollectGroundFrames: number;
}

export interface WorldSnapshot {
  room: RoomData;
  roomId: string;
  tick: number;
  deaths: number;
  collectedBerries: ReadonlySet<string>;
  player: Readonly<PlayerRuntime>;
  spikes: readonly SpikeState[];
  crystals: readonly CrystalState[];
  springs: readonly SpringState[];
  crumbles: readonly CrumbleState[];
  zipBlocks: readonly ZipBlockState[];
  berries: readonly BerryState[];
  checkpoints: readonly CheckpointState[];
  respawnPoint: Readonly<Vec2>;
  hitstopFrames: number;
  shakeOffset: Readonly<Vec2>;
  deathPhase: DeathPhase;
  deathProgress: number;
  deathPos: Readonly<Vec2>;
  deathDashes: number;
  maxStamina: number;
  telemetry: Readonly<FrameTelemetry>;
}
