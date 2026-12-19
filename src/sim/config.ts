// Hot-swappable PhysicsConfig presets calibrated to real Celeste (Player.cs) at 320x180 60Hz.
// ZERO DOM/Canvas imports.

import type { PhysicsConfig } from './types';

export const DEFAULT_PHYSICS_CONFIG: PhysicsConfig = {
  // Player hitbox (8x11 standing, 8x6 ducking anchored at feet)
  playerWidth: 8,
  playerHeight: 11,
  duckHeight: 6,

  // Horizontal run (px/s & px/s^2)
  maxRunSpeed: 90,
  groundAccel: 1000,
  stopDecel: 1000,
  groundDecel: 400,
  airAccelMult: 0.65,
  airDecelMult: 0.65,
  overSpeedDecel: 260,

  // Gravity & fall
  gravity: 900,
  maxFallSpeed: 160,
  fastFallSpeed: 240,
  fastFallAccel: 300,

  // Variable jump & Apex Half-Gravity (authentic Celeste Player.cs: 27px feet / 38px head rise)
  jumpSpeed: -105,
  jumpHorizontalBoost: 40,
  varJumpFrames: 12,
  apexThreshold: 40,
  apexGravityMult: 0.5,
  apexHorizontalBoost: 10,

  // Buffering & Coyote & Grace (Celeste 0.1s = 6 frames @ 60Hz)
  coyoteFrames: 6,
  jumpBufferFrames: 6,
  dashBufferFrames: 6,
  wallJumpGracePx: 3,
  wallBounceGracePx: 5,

  // Wall slide & Stamina climb
  wallSlideMaxSpeed: 20,
  wallSlideTimeFrames: 72,
  wallSlideAccel: 900,
  climbCheckDistPx: 2,
  climbMaxStamina: 110,
  lowStaminaThreshold: 20,
  climbUpSpeed: -45,
  climbDownSpeed: 80,
  climbSlipSpeed: 30,
  climbHoldCostPerSec: 10,
  climbUpCostPerSec: 45.45,
  climbJumpStaminaCost: 27.5,
  climbNoMoveFrames: 6,
  wallBoostFrames: 12,
  climbHopY: -120,
  climbHopX: 100,

  // Wall jumps
  wallJumpHSpeed: 130,
  wallJumpVSpeed: -105,
  neutralWallJumpHSpeed: 130,
  neutralWallJumpVSpeed: -105,
  wallJumpForceFrames: 10,

  // 8-dir Dash
  maxDashes: 1,
  dashSpeed: 240,
  dashEndSpeed: 160,
  dashEndUpMult: 0.75,
  dashFrames: 9,
  dashAttackFrames: 18,
  dashFreezeFrames: 3,
  dashCooldownFrames: 12,
  /** Frames after dash start before touching ground refills dash (enables wavedash refill) */
  dashRefillCooldownFrames: 6,

  // Advanced tech: Super / Hyper / Wave-dash / Wall-bounce (Celeste Player.cs)
  superSpeedX: 260,
  superSpeedY: -105,
  hyperSpeedX: 325,
  hyperSpeedY: -52.5,
  wallBounceSpeedX: 170,
  wallBounceSpeedY: -160,
  wallBounceVarJumpFrames: 15,

  // 4-Way Pixel Corner Correction & micro-feel retention
  ceilingCornerCorrectionPx: 4,
  dashCornerCorrectionPx: 4,
  downwardCornerCorrectionPx: 3,
  ceilingVarJumpGraceFrames: 3,
  wallSpeedRetentionFrames: 4,

  // Moving-solid lift-boost
  liftBoostMaxX: 250,
  liftBoostMaxY: -130,
  liftBoostGraceFrames: 10,

  // Hitstop & Shake choreography (exact frames at 60Hz; 4+20=24f = 0.40s snappy death loop)
  springFreezeFrames: 2,
  crystalFreezeFrames: 3,
  deathFreezeFrames: 4,
  deathRespawnFrames: 20,

  // Stage entities (exact frames at 60Hz)
  crystalRespawnFrames: 150,
  springUpSpeed: -185,
  springSideSpeedX: 240,
  springSideSpeedY: -140,
  springSideForceFrames: 8,
  crumbleShakeFrames: 36,
  crumbleRespawnFrames: 120,
  zipMoveSpeed: 180,
  zipReturnSpeed: 55,
  zipPauseFrames: 30,
  berryCollectGroundFrames: 10,
};

export function createPhysicsConfig(
  overrides?: Partial<PhysicsConfig>,
): PhysicsConfig {
  return overrides
    ? { ...DEFAULT_PHYSICS_CONFIG, ...overrides }
    : { ...DEFAULT_PHYSICS_CONFIG };
}
