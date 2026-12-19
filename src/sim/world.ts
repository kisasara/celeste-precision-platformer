// Decoupled 60Hz deterministic Celeste-style platformer simulation engine.
// Calibrated to real Celeste (Player.cs) benchmark.
// ZERO DOM/Canvas/Browser imports — runs identically in Node and browser.

import {
  computeSpikeHurtbox,
  hasWallWithin,
  hitsOneWayFromAbove,
  isMovingAwayFromSpike,
  isOnGround,
  overlapsSolid,
  rectsOverlap,
} from './collision';
import { createPhysicsConfig } from './config';
import {
  FIXED_DT,
  TILE_SIZE,
  type BerryState,
  type CheckpointState,
  type CornerNudge,
  type CrumbleState,
  type CrystalState,
  type DeathCause,
  type DeathPhase,
  type FrameTelemetry,
  type InputFrame,
  type JumpKind,
  type PhysicsConfig,
  type PlayerRuntime,
  type RoomData,
  type ShakeEvent,
  type SimEvent,
  type SpikeState,
  type SpringState,
  type Vec2,
  type WorldSnapshot,
  type ZipBlockState,
} from './types';

function approach(val: number, target: number, maxDelta: number): number {
  if (val < target) return Math.min(val + maxDelta, target);
  if (val > target) return Math.max(val - maxDelta, target);
  return target;
}

function clamp(val: number, min: number, max: number): number {
  return val < min ? min : val > max ? max : val;
}

const TRAIL_CAPACITY = 24;

export class World {
  private room!: RoomData;
  private config: PhysicsConfig;

  private tick = 0;
  private deaths = 0;
  private readonly collectedBerries = new Set<string>();

  private player!: PlayerRuntime;
  private spikes: SpikeState[] = [];
  private crystals: CrystalState[] = [];
  private springs: SpringState[] = [];
  private crumbles: CrumbleState[] = [];
  private zipBlocks: ZipBlockState[] = [];
  private berries: BerryState[] = [];
  private checkpoints: CheckpointState[] = [];
  private readonly respawnPoint: Vec2 = { x: 0, y: 0 };

  // Hitstop & directional screen shake
  private hitstopFrames = 0;
  private readonly shakeOffset: Vec2 = { x: 0, y: 0 };
  private shakeTimer = 0;
  private shakeDuration = 0;
  private shakeMagnitude = 0;
  private shakeDirX = 0;
  private shakeDirY = 0;

  // Death choreography telemetry
  private deathPhase: DeathPhase = 'alive';
  private deathProgress = 0;
  private readonly deathPos: Vec2 = { x: 0, y: 0 };
  private deathDashes = 1;

  // Internal physics state (Celeste Player.cs parity)
  private autoVarJump = false;
  private currentMaxFall = 160;
  private beforeDashVx = 0;
  private dashAimX = 0;
  private dashAimY = 0;
  private dashLaunchPending = false;
  private hopWaitX: -1 | 0 | 1 = 0;
  private hopWaitXTimer = 0;
  private ceilingGraceTimer = 0;
  private wallSpeedRetained = 0;
  private wallSpeedRetentionTimer = 0;
  private wallJumpForceDir: -1 | 0 | 1 = 0;
  private wasDownDiagDash = false;
  private climbEntryCooldown = 0;

  // Per-frame reusable telemetry structures
  private readonly events: SimEvent[] = [];
  private readonly cornerNudgeBuf: CornerNudge = { axis: 'x', px: 0 };
  private hasCornerNudge = false;
  private safeGroundFrames = 0;

  private readonly telemetry: FrameTelemetry = {
    tick: 0,
    pos: { x: 0, y: 0 },
    vel: { x: 0, y: 0 },
    state: 'normal',
    facing: 1,
    stamina: 0,
    lowStamina: false,
    ducking: false,
    dashes: 0,
    onGround: false,
    wallDir: 0,
    coyoteTimer: 0,
    jumpBufferTimer: 0,
    dashBufferTimer: 0,
    apexActive: false,
    cornerNudge: null,
    hitstopFrames: 0,
    shake: { x: 0, y: 0 },
    deathPhase: 'alive',
    deathProgress: 0,
    deathPos: { x: 0, y: 0 },
    deathDashes: 1,
    events: this.events,
  };

  constructor(room: RoomData, config?: Partial<PhysicsConfig>) {
    this.config = createPhysicsConfig(config);
    this.loadRoom(room);
  }

  public getConfig(): PhysicsConfig {
    return this.config;
  }

  public setConfig(partial: Partial<PhysicsConfig>): void {
    Object.assign(this.config, partial);
    if (this.player) {
      this.player.w = this.config.playerWidth;
      this.player.h = this.player.ducking
        ? this.config.duckHeight
        : this.config.playerHeight;
      this.player.maxDashes = this.config.maxDashes;
      this.player.lowStamina =
        this.player.stamina <= this.config.lowStaminaThreshold;
    }
  }

  public loadRoom(room: RoomData, spawnOverride?: Vec2): void {
    this.room = room;
    const sp = spawnOverride ?? room.spawn;
    this.respawnPoint.x = sp.x;
    this.respawnPoint.y = sp.y;

    this.spikes = room.spikes.map((s) => ({
      ...s,
      hurtbox: computeSpikeHurtbox(s),
    }));

    this.crystals = room.crystals.map((c) => ({
      ...c,
      active: true,
      respawnTimer: 0,
    }));

    this.springs = room.springs.map((s) => ({
      ...s,
      bounceTimer: 0,
    }));

    this.crumbles = room.crumbles.map((c) => ({
      ...c,
      state: 'solid',
      timer: 0,
    }));

    this.zipBlocks = room.zipBlocks.map((z) => ({
      ...z,
      startX: z.x,
      startY: z.y,
      remX: 0,
      remY: 0,
      vx: 0,
      vy: 0,
      state: 'idle',
      timer: 0,
      progress: 0,
    }));

    this.berries = room.berries.map((b) => ({
      ...b,
      homeX: b.x,
      homeY: b.y,
      state: this.collectedBerries.has(b.id) ? 'collected' : 'idle',
      collectTimer: 0,
    }));

    this.checkpoints = room.checkpoints.map((cp) => ({
      ...cp,
      activated: false,
    }));

    this.hitstopFrames = 0;
    this.shakeTimer = 0;
    this.shakeOffset.x = 0;
    this.shakeOffset.y = 0;
    this.safeGroundFrames = 0;

    this.spawnPlayerAtRespawn();
    this.syncTelemetry();
  }

  private spawnPlayerAtRespawn(): void {
    const cfg = this.config;
    this.autoVarJump = false;
    this.currentMaxFall = cfg.maxFallSpeed;
    this.beforeDashVx = 0;
    this.dashAimX = 0;
    this.dashAimY = 0;
    this.dashLaunchPending = false;
    this.hopWaitX = 0;
    this.hopWaitXTimer = 0;
    this.ceilingGraceTimer = 0;
    this.wallSpeedRetained = 0;
    this.wallSpeedRetentionTimer = 0;
    this.wallJumpForceDir = 0;
    this.wasDownDiagDash = false;
    this.climbEntryCooldown = 0;
    this.deathPhase = 'alive';
    this.deathProgress = 0;

    const px = Math.round(this.respawnPoint.x - cfg.playerWidth / 2);
    const py = Math.round(this.respawnPoint.y - cfg.playerHeight);

    const trailHistory: Vec2[] = [];
    for (let i = 0; i < TRAIL_CAPACITY; i++) {
      trailHistory.push({
        x: px + cfg.playerWidth / 2,
        y: py + cfg.playerHeight / 2,
      });
    }

    this.player = {
      x: px,
      y: py,
      w: cfg.playerWidth,
      h: cfg.playerHeight,
      remX: 0,
      remY: 0,
      vx: 0,
      vy: 0,
      facing: 1,
      state: 'normal',
      onGround: false,
      ducking: false,
      lowStamina: false,
      wallDir: 0,
      stamina: cfg.climbMaxStamina,
      dashes: cfg.maxDashes,
      maxDashes: cfg.maxDashes,
      coyoteTimer: 0,
      jumpBufferTimer: 0,
      dashBufferTimer: 0,
      varJumpTimer: 0,
      varJumpSpeed: 0,
      dashTimer: 0,
      dashAttackTimer: 0,
      dashCooldownTimer: 0,
      dashRefillCooldownTimer: 0,
      dashDirX: 0,
      dashDirY: 0,
      wallJumpForceTimer: 0,
      climbNoMoveTimer: 0,
      wallBoostTimer: 0,
      wallBoostDir: 0,
      wallSlideTimer: cfg.wallSlideTimeFrames,
      liftBoostX: 0,
      liftBoostY: 0,
      liftBoostTimer: 0,
      apexActive: false,
      deadTimer: 0,
      trailHistory,
    };

    this.player.onGround = isOnGround(
      this.room,
      this.crumbles,
      this.zipBlocks,
      this.player.x,
      this.player.y,
      this.player.w,
      this.player.h,
    );
  }

  public respawn(): void {
    for (let i = 0; i < this.crystals.length; i++) {
      this.crystals[i].active = true;
      this.crystals[i].respawnTimer = 0;
    }
    for (let i = 0; i < this.crumbles.length; i++) {
      this.crumbles[i].state = 'solid';
      this.crumbles[i].timer = 0;
    }
    for (let i = 0; i < this.zipBlocks.length; i++) {
      const z = this.zipBlocks[i];
      z.x = z.startX;
      z.y = z.startY;
      z.remX = 0;
      z.remY = 0;
      z.vx = 0;
      z.vy = 0;
      z.state = 'idle';
      z.timer = 0;
      z.progress = 0;
    }
    for (let i = 0; i < this.berries.length; i++) {
      const b = this.berries[i];
      if (b.state === 'following') {
        b.state = 'idle';
        b.x = b.homeX;
        b.y = b.homeY;
        b.collectTimer = 0;
      }
    }

    this.safeGroundFrames = 0;
    this.spawnPlayerAtRespawn();
    this.events.push({
      type: 'respawn',
      x: this.player.x + this.player.w / 2,
      y: this.player.y + this.player.h / 2,
    });
  }

  public triggerShake(event: ShakeEvent): void {
    this.shakeDirX = event.x;
    this.shakeDirY = event.y;
    this.shakeDuration = Math.max(1, event.duration);
    this.shakeMagnitude = event.magnitude;
    // Apply peak kick synchronously on frame 0 (including hitstop start frame)
    const mag = this.shakeMagnitude;
    if (this.shakeDirX !== 0 || this.shakeDirY !== 0) {
      this.shakeOffset.x = Math.round(this.shakeDirX * mag * 10) / 10;
      this.shakeOffset.y = Math.round(this.shakeDirY * mag * 10) / 10;
    } else {
      const phase = this.tick * 1.7;
      this.shakeOffset.x = Math.round(Math.cos(phase) * mag * 10) / 10;
      this.shakeOffset.y = Math.round(Math.sin(phase * 1.3) * mag * 10) / 10;
    }
    this.shakeTimer = Math.max(0, this.shakeDuration - 1);
  }

  private updateShake(): void {
    if (this.shakeTimer <= 0) {
      this.shakeOffset.x = 0;
      this.shakeOffset.y = 0;
      return;
    }
    const t = this.shakeTimer / this.shakeDuration;
    const mag = this.shakeMagnitude * t;
    // Punchy non-strobing decay: alternate polarity every 2 frames
    const elapsed = this.shakeDuration - this.shakeTimer;
    const sign = Math.floor(elapsed / 2) % 2 === 0 ? -1 : 1;
    if (this.shakeDirX !== 0 || this.shakeDirY !== 0) {
      this.shakeOffset.x = Math.round(this.shakeDirX * mag * sign * 10) / 10;
      this.shakeOffset.y = Math.round(this.shakeDirY * mag * sign * 10) / 10;
    } else {
      const phase = this.tick * 1.7;
      this.shakeOffset.x = Math.round(Math.cos(phase) * mag * 10) / 10;
      this.shakeOffset.y = Math.round(Math.sin(phase * 1.3) * mag * 10) / 10;
    }
    this.shakeTimer--;
  }

  private updateDeathPhase(): void {
    const p = this.player;
    const cfg = this.config;
    if (p.state !== 'dead') {
      this.deathPhase = 'alive';
      this.deathProgress = 0;
      return;
    }
    if (this.hitstopFrames > 0) {
      this.deathPhase = 'freeze';
      this.deathProgress = clamp(
        1 - this.hitstopFrames / Math.max(1, cfg.deathFreezeFrames),
        0,
        1,
      );
      return;
    }
    const total = Math.max(1, cfg.deathRespawnFrames);
    const elapsed = total - p.deadTimer;
    const burstFrames = Math.max(1, Math.round(total * 0.6));
    if (elapsed <= burstFrames) {
      this.deathPhase = 'burst';
      this.deathProgress = clamp(elapsed / burstFrames, 0, 1);
    } else {
      this.deathPhase = 'reform';
      this.deathProgress = clamp(
        (elapsed - burstFrames) / Math.max(1, total - burstFrames),
        0,
        1,
      );
    }
  }

  private setDucking(wantDuck: boolean): void {
    const p = this.player;
    const cfg = this.config;
    const diff = cfg.playerHeight - cfg.duckHeight;
    if (diff <= 0) {
      p.ducking = false;
      return;
    }
    if (wantDuck) {
      if (!p.ducking) {
        p.y += diff;
        p.h = cfg.duckHeight;
        p.ducking = true;
      }
    } else if (p.ducking) {
      // Only un-duck if standing hitbox has headroom
      if (
        !overlapsSolid(
          this.room,
          this.crumbles,
          this.zipBlocks,
          p.x,
          p.y - diff,
          p.w,
          cfg.playerHeight,
        )
      ) {
        p.y -= diff;
        p.h = cfg.playerHeight;
        p.ducking = false;
      }
    }
  }

  /**
   * Advance the simulation by one exact 60Hz tick.
   */
  public step(input: InputFrame): FrameTelemetry {
    this.tick++;
    this.events.length = 0;
    this.hasCornerNudge = false;

    const p = this.player;
    const cfg = this.config;

    // Buffer inputs EVEN during hitstop freeze frames!
    if (input.jumpPressed) {
      p.jumpBufferTimer = cfg.jumpBufferFrames;
    }
    if (input.dashPressed) {
      p.dashBufferTimer = cfg.dashBufferFrames;
    }

    // Update shake every frame (including during hitstop)
    this.updateShake();

    // Hitstop freeze frames: pause simulation while preserving buffers
    if (this.hitstopFrames > 0) {
      // Celeste Player.cs: sample 8-way dash direction ONCE at the end of freeze frames
      if (this.dashLaunchPending && this.hitstopFrames === 1) {
        const hasInput = input.moveX !== 0 || input.moveY !== 0;
        const hasInitial = this.dashAimX !== 0 || this.dashAimY !== 0;
        const finalX = hasInput
          ? input.moveX
          : hasInitial
            ? this.dashAimX
            : p.facing;
        const finalY = hasInput ? input.moveY : hasInitial ? this.dashAimY : 0;
        this.applyDashDirection(finalX, finalY);
        this.dashLaunchPending = false;
      }
      this.hitstopFrames--;
      this.updateDeathPhase();
      this.syncTelemetry();
      return this.telemetry;
    }

    // Dead state countdown -> instant respawn
    if (p.state === 'dead') {
      p.deadTimer--;
      if (p.deadTimer <= 0) {
        this.respawn();
      }
      this.updateDeathPhase();
      this.syncTelemetry();
      return this.telemetry;
    }

    // Decrement timers
    if (p.dashAttackTimer > 0) p.dashAttackTimer--;
    if (p.dashCooldownTimer > 0) p.dashCooldownTimer--;
    if (p.dashRefillCooldownTimer > 0) p.dashRefillCooldownTimer--;
    if (p.wallJumpForceTimer > 0) {
      p.wallJumpForceTimer--;
      if (p.wallJumpForceTimer === 0) {
        this.wallJumpForceDir = 0;
      }
    }
    if (p.climbNoMoveTimer > 0) p.climbNoMoveTimer--;
    if (this.climbEntryCooldown > 0) this.climbEntryCooldown--;
    if (p.liftBoostTimer > 0) {
      p.liftBoostTimer--;
      if (p.liftBoostTimer === 0) {
        p.liftBoostX = 0;
        p.liftBoostY = 0;
      }
    }

    // Wall-boost stamina refund window after a straight-up climb-jump
    if (p.wallBoostTimer > 0) {
      p.wallBoostTimer--;
      if (input.moveX !== 0 && input.moveX === p.wallBoostDir) {
        p.stamina = Math.min(
          cfg.climbMaxStamina,
          p.stamina + cfg.climbJumpStaminaCost,
        );
        p.facing = p.wallBoostDir;
        p.vx = p.wallBoostDir * cfg.wallJumpHSpeed;
        p.wallJumpForceTimer = cfg.wallJumpForceFrames;
        this.wallJumpForceDir = p.wallBoostDir;
        p.wallBoostTimer = 0;
        p.wallBoostDir = 0;
        this.events.push({
          type: 'jump',
          x: p.x + p.w / 2,
          y: p.y + p.h / 2,
          kind: 'wall_boost',
        });
      } else if (p.wallBoostTimer === 0) {
        p.wallBoostDir = 0;
      }
    }

    // Ceiling varJump grace countdown
    if (this.ceilingGraceTimer > 0) {
      this.ceilingGraceTimer--;
      const stillBlocked = overlapsSolid(
        this.room,
        this.crumbles,
        this.zipBlocks,
        p.x,
        p.y - 1,
        p.w,
        p.h,
      );
      if (!stillBlocked) {
        this.ceilingGraceTimer = 0;
      } else if (this.ceilingGraceTimer === 0) {
        p.varJumpTimer = 0;
        this.autoVarJump = false;
      }
    }

    // Wall speed retention (restore pre-bonk vx if player clears wall edge within 4f)
    if (this.wallSpeedRetentionTimer > 0) {
      const dir = this.wallSpeedRetained > 0 ? 1 : -1;
      if (
        Math.sign(p.vx) === -dir ||
        p.state === 'climb' ||
        p.state === 'dash'
      ) {
        this.wallSpeedRetentionTimer = 0;
        this.wallSpeedRetained = 0;
      } else {
        this.wallSpeedRetentionTimer--;
        if (
          !overlapsSolid(
            this.room,
            this.crumbles,
            this.zipBlocks,
            p.x + dir,
            p.y,
            p.w,
            p.h,
          )
        ) {
          p.vx = this.wallSpeedRetained;
          this.wallSpeedRetentionTimer = 0;
          this.wallSpeedRetained = 0;
        } else if (this.wallSpeedRetentionTimer === 0) {
          this.wallSpeedRetained = 0;
        }
      }
    }

    // Update moving zip blocks first so riders carry cleanly & receive lift-boost
    if (this.updateZipBlocks()) {
      this.updateDeathPhase();
      this.syncTelemetry();
      return this.telemetry;
    }

    // Update crumble blocks, crystals, springs
    this.updateCrumbles();
    this.updateCrystals();
    this.updateSprings();

    // Sense ground & wall
    const wasOnGround = p.onGround;
    p.onGround = isOnGround(
      this.room,
      this.crumbles,
      this.zipBlocks,
      p.x,
      p.y,
      p.w,
      p.h,
    );

    const wallLeft = overlapsSolid(
      this.room,
      this.crumbles,
      this.zipBlocks,
      p.x - 1,
      p.y,
      p.w,
      p.h,
    );
    const wallRight = overlapsSolid(
      this.room,
      this.crumbles,
      this.zipBlocks,
      p.x + 1,
      p.y,
      p.w,
      p.h,
    );
    p.wallDir = wallRight ? 1 : wallLeft ? -1 : 0;

    if (p.onGround) {
      p.coyoteTimer = cfg.coyoteFrames;
      p.stamina = cfg.climbMaxStamina;
      p.wallSlideTimer = cfg.wallSlideTimeFrames;
      this.currentMaxFall = cfg.maxFallSpeed;
      if (p.dashRefillCooldownTimer <= 0) {
        p.dashes = p.maxDashes;
      }
      if (!wasOnGround && p.vy >= 0) {
        this.events.push({
          type: 'land',
          x: p.x + p.w / 2,
          y: p.y + p.h,
          impactVy: p.vy,
        });
      }
    }

    // Trigger dash if buffered & available
    if (p.dashBufferTimer > 0 && p.dashes > 0 && p.dashCooldownTimer <= 0) {
      this.startDash(input);
      this.syncTelemetry();
      return this.telemetry;
    }

    // Trigger spring immediately if already overlapping one (prevents wall-jump from canceling spring)
    if (this.checkSprings()) {
      this.syncTelemetry();
      return this.telemetry;
    }

    // Handle active states
    p.apexActive = false;

    if (p.state === 'dash') {
      this.stepDashState(input);
    } else {
      this.stepNormalOrWallState(input);
    }

    // Decrement coyote timer AFTER jump check so full coyoteFrames window is usable
    if (!p.onGround && p.coyoteTimer > 0) {
      p.coyoteTimer--;
    }

    // Climb-hop horizontal wait (Player.cs:814-823, 3309-3310: runs post-StateMachine, pre-MoveH)
    if (this.hopWaitX !== 0) {
      if (Math.sign(p.vx) === -this.hopWaitX || p.vy > 0) {
        this.hopWaitX = 0;
        this.hopWaitXTimer = 0;
      } else {
        this.hopWaitXTimer--;
        if (
          !overlapsSolid(
            this.room,
            this.crumbles,
            this.zipBlocks,
            p.x + this.hopWaitX,
            p.y,
            p.w,
            p.h,
          )
        ) {
          p.vx = this.hopWaitX * cfg.climbHopX;
          p.wallJumpForceTimer = 12; // ClimbHopForceTime = 0.2s
          this.wallJumpForceDir = 0;
          this.hopWaitX = 0;
          this.hopWaitXTimer = 0;
        } else if (this.hopWaitXTimer <= 0) {
          this.hopWaitX = 0;
        }
      }
    }

    // Move player with 1px integer-snapped collision + 4-way corner correction
    this.movePlayerX(p.vx * FIXED_DT);
    this.movePlayerY(p.vy * FIXED_DT);

    // Re-check ground after movement for accurate telemetry & landing event
    const nowOnGround = isOnGround(
      this.room,
      this.crumbles,
      this.zipBlocks,
      p.x,
      p.y,
      p.w,
      p.h,
    );
    const wasOnGroundBeforeMove = p.onGround;
    if (nowOnGround && !wasOnGroundBeforeMove && p.vy >= 0) {
      this.events.push({
        type: 'land',
        x: p.x + p.w / 2,
        y: p.y + p.h,
        impactVy: p.vy,
      });
    }
    p.onGround = nowOnGround;
    if (p.onGround) {
      p.coyoteTimer = cfg.coyoteFrames;
      p.stamina = cfg.climbMaxStamina;
      p.wallSlideTimer = cfg.wallSlideTimeFrames;
      this.currentMaxFall = cfg.maxFallSpeed;
      if (p.dashRefillCooldownTimer <= 0) {
        p.dashes = p.maxDashes;
      }
      // Celeste DashSlide: down-diagonal dash landing on ground converts to ducking slide (*1.2)
      if (
        p.state === 'dash' &&
        p.dashDirY > 0.1 &&
        Math.abs(p.dashDirX) > 0.1
      ) {
        this.convertToDashSlide();
      }
    } else if (
      wasOnGroundBeforeMove &&
      p.vy >= 0 &&
      p.liftBoostTimer > 0 &&
      p.liftBoostY < 0
    ) {
      // Celeste Player.cs:2787-2788: walking off a rising moving solid launches upward
      p.vy = p.liftBoostY;
    }

    // Check entity interactions (springs, crystals, checkpoints, berries, spikes, pit, exits)
    this.checkEntityInteractions();

    // Frame-0 buffered jump on touchdown (prevents off-by-one buffer swallow on landing frame)
    if (p.onGround && p.jumpBufferTimer > 0 && (p.state as string) !== 'dead') {
      if ((p.state === 'dash' || p.dashAttackTimer > 0) && p.dashDirY >= 0) {
        this.performHyperOrWaveDash(input);
        p.onGround = false;
      } else if (p.state !== 'dash') {
        this.performGroundJump(input, 'ground');
        p.onGround = false;
      }
    }

    // Update trail history & trailing berries
    this.updateTrailAndBerries();

    // Decrement input buffers at end of tick (skip on press frame so full window lasts N ticks)
    if (p.jumpBufferTimer > 0 && !input.jumpPressed) p.jumpBufferTimer--;
    if (p.dashBufferTimer > 0 && !input.dashPressed) p.dashBufferTimer--;

    p.lowStamina = p.stamina <= cfg.lowStaminaThreshold;
    this.updateDeathPhase();
    this.syncTelemetry();
    return this.telemetry;
  }

  private convertToDashSlide(): void {
    const p = this.player;
    this.wasDownDiagDash = true;
    p.dashDirX = p.dashDirX >= 0 ? 1 : -1;
    p.dashDirY = 0;
    p.vy = 0;
    p.vx *= 1.2; // DodgeSlideSpeedMult
    this.setDucking(true);
  }

  private startDash(input: InputFrame): void {
    const p = this.player;
    const cfg = this.config;

    // Apply liftBoost BEFORE saving beforeDashVx (Player.cs:3450 / dash momentum transfer)
    this.applyLiftBoost();
    this.beforeDashVx = p.vx;
    this.dashAimX = input.moveX;
    this.dashAimY = input.moveY;
    this.wasDownDiagDash = false;

    p.dashBufferTimer = 0;
    p.dashes--;
    p.state = 'dash';
    p.varJumpTimer = 0;
    p.wallSlideTimer = cfg.wallSlideTimeFrames;
    this.autoVarJump = false;
    this.ceilingGraceTimer = 0;
    this.hopWaitX = 0;
    p.dashTimer = cfg.dashFrames;
    p.dashAttackTimer = cfg.dashAttackFrames;
    p.dashCooldownTimer = cfg.dashCooldownFrames;
    p.dashRefillCooldownTimer = cfg.dashRefillCooldownFrames;

    // Un-duck cleanly if headroom allows when dashing upward/horizontally
    if (input.moveY <= 0) {
      this.setDucking(false);
    }

    const initX = input.moveX !== 0 || input.moveY !== 0 ? input.moveX : p.facing;
    const initY = input.moveX !== 0 || input.moveY !== 0 ? input.moveY : 0;
    const initLen = Math.hypot(initX, initY) || 1;
    p.dashDirX = initX / initLen;
    p.dashDirY = initY / initLen;
    if (initX !== 0) {
      p.facing = initX > 0 ? 1 : -1;
    }

    if (cfg.dashFreezeFrames > 0) {
      p.vx = 0;
      p.vy = 0;
      this.dashLaunchPending = true;
      this.hitstopFrames = cfg.dashFreezeFrames;
    } else {
      this.dashLaunchPending = false;
      this.applyDashDirection(initX, initY);
    }

    this.triggerShake({
      x: -p.dashDirX,
      y: -p.dashDirY,
      duration: 6,
      magnitude: 2,
    });

    this.events.push({
      type: 'dash_start',
      x: p.x + p.w / 2,
      y: p.y + p.h / 2,
      dirX: p.dashDirX,
      dirY: p.dashDirY,
    });
  }

  private applyDashDirection(rawX: number, rawY: number): void {
    const p = this.player;
    const cfg = this.config;
    const len = Math.hypot(rawX, rawY) || 1;
    p.dashDirX = rawX / len;
    p.dashDirY = rawY / len;
    this.wasDownDiagDash = p.dashDirY > 0.1 && Math.abs(p.dashDirX) > 0.1;
    if (rawX !== 0) {
      p.facing = rawX > 0 ? 1 : -1;
    }

    const newVx = p.dashDirX * cfg.dashSpeed;
    const newVy = p.dashDirY * cfg.dashSpeed;

    // Preserve pre-dash horizontal speed only when same direction & faster (never compounds with dash speed)
    if (
      Math.sign(this.beforeDashVx) === Math.sign(newVx) &&
      Math.abs(this.beforeDashVx) > Math.abs(newVx)
    ) {
      p.vx = this.beforeDashVx;
    } else {
      p.vx = newVx;
    }
    p.vy = newVy;

    // Celeste DashSlide: starting a down-diagonal dash while already grounded converts immediately
    if (p.onGround && this.wasDownDiagDash) {
      this.convertToDashSlide();
    }
  }

  private tryWallBounce(): boolean {
    const p = this.player;
    const cfg = this.config;
    if (p.dashDirY >= 0 || Math.abs(p.dashDirX) >= 0.1) return false;

    const first: -1 | 1 = p.facing;
    const second: -1 | 1 = (-p.facing) as -1 | 1;
    let wallSide: -1 | 0 | 1 = 0;

    if (
      hasWallWithin(
        this.room,
        this.crumbles,
        this.zipBlocks,
        p.x,
        p.y,
        p.w,
        p.h,
        first,
        cfg.wallBounceGracePx,
      )
    ) {
      wallSide = first;
    } else if (
      hasWallWithin(
        this.room,
        this.crumbles,
        this.zipBlocks,
        p.x,
        p.y,
        p.w,
        p.h,
        second,
        cfg.wallBounceGracePx,
      )
    ) {
      wallSide = second;
    }

    if (wallSide !== 0) {
      this.performWallBounce(wallSide);
      return true;
    }
    return false;
  }

  private stepDashState(input: InputFrame): void {
    const p = this.player;
    const cfg = this.config;

    // 1. Check Super / Hyper / Wave-dash (jump during ground/diag-down dash)
    if (p.jumpBufferTimer > 0 && (p.onGround || p.coyoteTimer > 0)) {
      if (p.dashDirY >= 0) {
        this.performHyperOrWaveDash(input);
        return;
      }
    }

    // 2. Check Wall-bounce (jump during straight-up dash near wall)
    if (p.jumpBufferTimer > 0 && this.tryWallBounce()) {
      return;
    }

    // 3. Wall-jump cancel during non-upward dashes (Player.cs:3526-3541)
    if (p.jumpBufferTimer > 0) {
      const wallSide = this.findWallJumpSide();
      if (wallSide !== 0) {
        p.dashTimer = 0;
        p.dashAttackTimer = 0;
        this.performWallJump(wallSide, input.moveX === 0);
        return;
      }
    }

    p.dashTimer--;
    if (p.dashTimer <= 0) {
      p.state = 'normal';
      // Preserve smooth end-speed
      if (p.dashDirY <= 0) {
        p.vx = p.dashDirX * cfg.dashEndSpeed;
        p.vy = p.dashDirY * cfg.dashEndSpeed;
        if (p.dashDirY < 0) {
          p.vy *= cfg.dashEndUpMult;
        }
      }
      this.events.push({
        type: 'dash_end',
        x: p.x + p.w / 2,
        y: p.y + p.h / 2,
      });
    }
  }

  private performHyperOrWaveDash(input: InputFrame): void {
    const p = this.player;
    const cfg = this.config;

    const dir: -1 | 1 =
      input.moveX !== 0
        ? input.moveX
        : p.dashDirX !== 0
          ? p.dashDirX > 0
            ? 1
            : -1
          : p.facing;

    const isDownDiag = p.dashDirY > 0.1 || this.wasDownDiagDash;
    const isDucking = p.ducking || input.moveY > 0;
    const isHyper = isDownDiag || isDucking;

    p.facing = dir;
    if (isHyper) {
      p.vx = dir * cfg.hyperSpeedX;
      p.vy = cfg.hyperSpeedY;
    } else {
      p.vx = dir * cfg.superSpeedX;
      p.vy = cfg.superSpeedY;
    }
    this.applyLiftBoost();

    p.varJumpTimer = cfg.varJumpFrames;
    p.varJumpSpeed = p.vy;
    p.wallSlideTimer = cfg.wallSlideTimeFrames;
    this.autoVarJump = false;
    p.coyoteTimer = 0;
    p.jumpBufferTimer = 0;
    p.state = 'normal';
    p.dashTimer = 0;
    p.dashAttackTimer = 0;
    this.wasDownDiagDash = false;
    this.setDucking(false);

    // Refill dash if past refill cooldown window (extended super/hyper & wavedash!)
    let refunded = false;
    if (p.dashRefillCooldownTimer <= 0) {
      p.dashes = Math.max(p.dashes, p.maxDashes);
      refunded = true;
    }

    const kind: JumpKind =
      isDownDiag && refunded ? 'wave' : isHyper ? 'hyper' : 'super';

    this.events.push({
      type: 'jump',
      x: p.x + p.w / 2,
      y: p.y + p.h,
      kind,
    });
  }

  private performWallBounce(wallSide: -1 | 1): void {
    const p = this.player;
    const cfg = this.config;

    p.facing = (-wallSide) as -1 | 1;
    p.vx = -wallSide * cfg.wallBounceSpeedX;
    p.vy = cfg.wallBounceSpeedY;
    this.applyLiftBoost();

    p.varJumpTimer = cfg.wallBounceVarJumpFrames;
    p.varJumpSpeed = p.vy;
    this.autoVarJump = false;
    p.coyoteTimer = 0;
    p.jumpBufferTimer = 0;
    p.wallSlideTimer = cfg.wallSlideTimeFrames;
    p.wallBoostTimer = 0;
    p.state = 'normal';
    p.dashTimer = 0;
    p.dashAttackTimer = 0;
    // Real Celeste SuperWallJump: NO forceMoveXTimer — immediate full left/right air control!
    p.wallJumpForceTimer = 0;
    this.wallJumpForceDir = 0;
    this.setDucking(false);

    this.events.push({
      type: 'jump',
      x: p.x + p.w / 2,
      y: p.y + p.h / 2,
      kind: 'wall_bounce',
    });
  }

  private findClimbWallDir(): -1 | 0 | 1 {
    const p = this.player;
    const dist = this.config.climbCheckDistPx;
    const first: -1 | 1 = p.facing;
    const second: -1 | 1 = (-p.facing) as -1 | 1;
    if (
      hasWallWithin(
        this.room,
        this.crumbles,
        this.zipBlocks,
        p.x,
        p.y,
        p.w,
        p.h,
        first,
        dist,
      )
    ) {
      return first;
    }
    if (
      hasWallWithin(
        this.room,
        this.crumbles,
        this.zipBlocks,
        p.x,
        p.y,
        p.w,
        p.h,
        second,
        dist,
      )
    ) {
      return second;
    }
    return 0;
  }

  private slipCheck(wallSide: -1 | 1, yOffset = 0): boolean {
    const p = this.player;
    const checkX = wallSide === 1 ? p.x + p.w : p.x - 1;
    const midBlocked = overlapsSolid(
      this.room,
      this.crumbles,
      this.zipBlocks,
      checkX,
      p.y + 4 + yOffset,
      1,
      1,
    );
    const topBlocked = overlapsSolid(
      this.room,
      this.crumbles,
      this.zipBlocks,
      checkX,
      p.y + yOffset,
      1,
      1,
    );
    return !midBlocked && !topBlocked;
  }

  private performClimbHop(wallSide: -1 | 1): void {
    const p = this.player;
    const cfg = this.config;
    p.state = 'normal';
    p.vy = cfg.climbHopY;
    this.climbEntryCooldown = cfg.climbNoMoveFrames;
    this.hopWaitX = wallSide;
    this.hopWaitXTimer = 14;
  }

  private performClimbJump(wallSide: -1 | 1): void {
    const p = this.player;
    const cfg = this.config;

    p.jumpBufferTimer = 0;
    p.state = 'normal';
    p.facing = wallSide;
    p.vx = 0;
    p.vy = cfg.jumpSpeed;
    p.stamina = Math.max(0, p.stamina - cfg.climbJumpStaminaCost);
    this.climbEntryCooldown = cfg.climbNoMoveFrames;
    this.applyLiftBoost();
    p.varJumpTimer = cfg.varJumpFrames;
    p.varJumpSpeed = p.vy;
    this.autoVarJump = false;
    p.wallBoostTimer = cfg.wallBoostFrames;
    p.wallBoostDir = (-wallSide) as -1 | 1;
    this.setDucking(false);

    this.events.push({
      type: 'jump',
      x: p.x + p.w / 2,
      y: p.y + p.h / 2,
      kind: 'wall',
    });
  }

  private stepNormalOrWallState(input: InputFrame): void {
    const p = this.player;
    const cfg = this.config;

    // Ducking state on ground (shrinks hitbox to 8x6 anchored at feet)
    // + DuckCorrectSlide (Player.cs:2840-2855): slide out from ceiling lip if trying to stand at vx=0
    if (p.onGround) {
      this.setDucking(input.moveY > 0);
      if (p.ducking && input.moveY <= 0 && p.vx === 0) {
        const diff = cfg.playerHeight - cfg.duckHeight;
        for (let d = 1; d <= 4; d++) {
          if (
            !overlapsSolid(
              this.room,
              this.crumbles,
              this.zipBlocks,
              p.x + d,
              p.y - diff,
              p.w,
              cfg.playerHeight,
            )
          ) {
            p.vx = 50;
            break;
          }
          if (
            !overlapsSolid(
              this.room,
              this.crumbles,
              this.zipBlocks,
              p.x - d,
              p.y - diff,
              p.w,
              cfg.playerHeight,
            )
          ) {
            p.vx = -50;
            break;
          }
        }
      }
    } else if (p.ducking) {
      this.setDucking(false);
    }

    // Priority 1: Dash-attack Wall-Bounce ALWAYS beats Climb (even when holding Grab!)
    if (p.jumpBufferTimer > 0 && p.dashAttackTimer > 0 && this.tryWallBounce()) {
      return;
    }

    // Priority 2: Ground / Coyote Jump or Super/Hyper/Wave-dash ALWAYS beats Climb (0 stamina!)
    if (p.jumpBufferTimer > 0 && (p.onGround || p.coyoteTimer > 0)) {
      if (p.dashAttackTimer > 0 && p.dashDirY >= 0) {
        this.performHyperOrWaveDash(input);
        return;
      }
      const kind: JumpKind = p.onGround ? 'ground' : 'coyote';
      this.performGroundJump(input, kind);
      return;
    }

    // Priority 3: Stamina Wall-Climb entry / continuation (Player.cs:3056-3250)
    let climbWall = this.findClimbWallDir();
    const wasClimbing = p.state === 'climb';

    // ClimbUpCheckDist=2: when grabbing near a wall lip, nudge up 1..2px to latch
    if (
      !wasClimbing &&
      input.grab &&
      climbWall === 0 &&
      p.vy >= 0 &&
      p.varJumpTimer <= 0 &&
      this.climbEntryCooldown <= 0 &&
      !p.ducking
    ) {
      for (let up = 1; up <= 2; up++) {
        if (
          !overlapsSolid(this.room, this.crumbles, this.zipBlocks, p.x, p.y - up, p.w, p.h) &&
          hasWallWithin(
            this.room,
            this.crumbles,
            this.zipBlocks,
            p.x,
            p.y - up,
            p.w,
            p.h,
            p.facing,
            cfg.climbCheckDistPx,
          )
        ) {
          p.y -= up;
          climbWall = p.facing;
          break;
        }
      }
    }

    // Top-of-wall auto-hop (Player.cs:3137-3149): climbing off top of wall while vy < 0
    if (wasClimbing && climbWall === 0 && p.vy < 0 && input.grab) {
      this.performClimbHop(p.facing);
      return;
    }

    const baseClimbEligible =
      input.grab &&
      climbWall !== 0 &&
      p.stamina > 0 &&
      this.hopWaitX === 0 &&
      !p.ducking;

    const canClimbWall = baseClimbEligible
      ? wasClimbing
        ? !(p.onGround && input.moveY >= 0)
        : this.climbEntryCooldown <= 0 &&
          p.vy >= 0 &&
          p.varJumpTimer <= 0 &&
          (!p.onGround || input.moveY < 0) &&
          (p.facing === climbWall || input.moveX === climbWall)
      : false;

    if (canClimbWall) {
      p.state = 'climb';
      p.facing = climbWall as -1 | 1;
      p.vx = 0;

      // ClimbBegin (Player.cs:3056-3063): flush snap, vy *= 0.2, reset timers, climbNoMoveTimer=6
      if (!wasClimbing) {
        this.movePlayerX(climbWall * cfg.climbCheckDistPx);
        p.vy *= 0.2; // ClimbGrabYMult
        p.wallSlideTimer = cfg.wallSlideTimeFrames;
        p.wallBoostTimer = 0;
        p.wallBoostDir = 0;
        p.climbNoMoveTimer = cfg.climbNoMoveFrames;
      }

      // Jump out of climb (always allowed even during climbNoMoveTimer!)
      if (p.jumpBufferTimer > 0) {
        this.climbEntryCooldown = cfg.climbNoMoveFrames;
        if (input.moveX === -climbWall) {
          // Wall-jump away from wall (zero stamina cost)
          this.performWallJump(climbWall as -1 | 1, false);
        } else {
          // Climb-jump straight up (eligible for wall-boost stamina refund!)
          this.performClimbJump(climbWall as -1 | 1);
        }
        return;
      }

      // During climbNoMoveTimer (0.1s), smoothly arrest vy to 0 without climb move/drain
      if (p.climbNoMoveTimer > 0) {
        p.vy = approach(p.vy, 0, 900 * FIXED_DT);
        return;
      }

      let targetVy = 0;
      if (input.moveY < 0) {
        if (this.slipCheck(climbWall as -1 | 1, -2)) {
          this.performClimbHop(climbWall as -1 | 1);
          return;
        }
        targetVy = cfg.climbUpSpeed;
        p.stamina = Math.max(0, p.stamina - cfg.climbUpCostPerSec * FIXED_DT);
      } else if (input.moveY > 0) {
        targetVy = cfg.climbDownSpeed;
      } else {
        // Holding Grab at wall top with SlipCheck -> slip down at climbSlipSpeed (30)
        if (this.slipCheck(climbWall as -1 | 1, 0)) {
          targetVy = cfg.climbSlipSpeed;
        } else {
          targetVy = 0;
          p.stamina = Math.max(0, p.stamina - cfg.climbHoldCostPerSec * FIXED_DT);
        }
      }

      // Smooth Celeste ClimbAccel (900 px/s^2)
      p.vy = approach(p.vy, targetVy, 900 * FIXED_DT);

      if (p.stamina <= 0) {
        p.vy = approach(p.vy, cfg.climbSlipSpeed, 900 * FIXED_DT);
        p.state = 'normal';
      }
      return;
    }

    // Exit climb if no longer grabbing or wall gone (transfer liftBoost on exit)
    if (p.state === 'climb') {
      p.state = 'normal';
      this.applyLiftBoost();
    }

    // Priority 4: Airborne Wall-Jump / Grab Climb-Jump / Neutral Wall-Jump
    // Player.cs:2982,2991: ClimbJump ONLY when facing === wallSide; wall behind player = 0-stamina WallJump!
    if (p.jumpBufferTimer > 0) {
      if (
        input.grab &&
        climbWall !== 0 &&
        p.facing === climbWall &&
        p.stamina > 0
      ) {
        if (input.moveX === -climbWall) {
          this.performWallJump(climbWall as -1 | 1, false);
        } else {
          this.performClimbJump(climbWall as -1 | 1);
        }
        return;
      } else {
        const wallSide = this.findWallJumpSide();
        if (wallSide !== 0) {
          const isNeutral = input.moveX === 0;
          this.performWallJump(wallSide, isNeutral);
          return;
        }
      }
    }

    // Variable jump height sustain/cutoff
    let varJumpSustained = false;
    if (p.varJumpTimer > 0) {
      if (input.jump || this.autoVarJump) {
        if (this.ceilingGraceTimer <= 0) {
          p.vy = Math.min(p.vy, p.varJumpSpeed);
        }
        p.varJumpTimer--;
        varJumpSustained = true;
        if (p.varJumpTimer <= 0) {
          this.autoVarJump = false;
        }
      } else {
        p.varJumpTimer = 0;
        this.autoVarJump = false;
      }
    }

    // Apex Half-Gravity detection
    const inApex =
      !p.onGround && input.jump && Math.abs(p.vy) <= cfg.apexThreshold;
    p.apexActive = inApex;

    // Horizontal acceleration / friction (Celeste Player.cs forceMoveX & RunAccel stop)
    const moveDir: -1 | 0 | 1 =
      p.wallJumpForceTimer > 0
        ? this.wallJumpForceDir
        : p.ducking && p.onGround
          ? 0
          : input.moveX;
    if (moveDir !== 0) {
      p.facing = moveDir;
    }

    const maxSpeed = cfg.maxRunSpeed + (inApex ? cfg.apexHorizontalBoost : 0);
    const accelMult = p.onGround ? 1 : cfg.airAccelMult;

    if (moveDir !== 0) {
      const targetVx = moveDir * maxSpeed;
      if (Math.sign(p.vx) === moveDir && Math.abs(p.vx) > maxSpeed) {
        // Preserve exact frame-0 launch speed on wall-jump/wall-boost; bleed smoothly thereafter
        if (p.wallJumpForceTimer < cfg.wallJumpForceFrames) {
          const bleed = p.onGround ? cfg.groundDecel : cfg.overSpeedDecel;
          p.vx = approach(p.vx, targetVx, bleed * FIXED_DT);
        }
      } else {
        p.vx = approach(p.vx, targetVx, cfg.groundAccel * accelMult * FIXED_DT);
      }
    } else if (p.ducking && p.onGround) {
      // Celeste Player.cs DuckFriction = 500 px/s^2 for smooth crouch slides
      p.vx = approach(p.vx, 0, 500 * FIXED_DT);
    } else {
      // Stopping deceleration when releasing input: Celeste stopDecel (1000 ground, 650 air)
      p.vx = approach(p.vx, 0, cfg.stopDecel * accelMult * FIXED_DT);
    }

    // Wall-slide check (Player.cs:2933-2949: holding Down breaks out into fast-fall!)
    const isWallSliding =
      !p.onGround &&
      p.wallDir !== 0 &&
      p.wallDir === p.facing &&
      (input.moveX === p.facing || (input.moveX === 0 && input.grab)) &&
      input.moveY !== 1 &&
      p.vy >= 0 &&
      p.wallSlideTimer > 0 &&
      !p.ducking;

    p.state = isWallSliding ? 'wallslide' : 'normal';

    // Gravity (skipped during sustained variable-jump frames so jump holds true jumpSpeed)
    if (!p.onGround && !varJumpSustained) {
      let maxFall: number;
      if (isWallSliding) {
        if (p.wallSlideTimer > 0) p.wallSlideTimer--;
        const wear =
          1 - p.wallSlideTimer / Math.max(1, cfg.wallSlideTimeFrames);
        maxFall =
          cfg.wallSlideMaxSpeed +
          (cfg.maxFallSpeed - cfg.wallSlideMaxSpeed) * wear;
      } else {
        // Smooth Celeste fast-fall ramp between maxFallSpeed (160) and fastFallSpeed (240)
        const targetMaxFall =
          input.moveY > 0 ? cfg.fastFallSpeed : cfg.maxFallSpeed;
        this.currentMaxFall = approach(
          this.currentMaxFall,
          targetMaxFall,
          cfg.fastFallAccel * FIXED_DT,
        );
        maxFall = this.currentMaxFall;
      }

      const grav = cfg.gravity * (inApex ? cfg.apexGravityMult : 1);
      if (p.vy > maxFall) {
        const decel = isWallSliding ? cfg.wallSlideAccel : cfg.fastFallAccel;
        p.vy = approach(p.vy, maxFall, decel * FIXED_DT);
      } else {
        p.vy = approach(p.vy, maxFall, grav * FIXED_DT);
      }
    }
  }

  private performGroundJump(input: InputFrame, kind: JumpKind): void {
    const p = this.player;
    const cfg = this.config;

    p.jumpBufferTimer = 0;
    p.coyoteTimer = 0;
    p.vy = cfg.jumpSpeed;
    if (input.moveX !== 0) {
      p.vx += input.moveX * cfg.jumpHorizontalBoost;
    }
    this.applyLiftBoost();
    p.varJumpTimer = cfg.varJumpFrames;
    p.varJumpSpeed = p.vy;
    p.wallSlideTimer = cfg.wallSlideTimeFrames;
    this.autoVarJump = false;
    p.state = 'normal';
    this.setDucking(false);

    this.events.push({
      type: 'jump',
      x: p.x + p.w / 2,
      y: p.y + p.h,
      kind,
    });
  }

  private findWallJumpSide(): -1 | 0 | 1 {
    const p = this.player;
    const grace = this.config.wallJumpGracePx;
    const first: -1 | 1 = p.facing;
    const second: -1 | 1 = (-p.facing) as -1 | 1;

    if (
      hasWallWithin(
        this.room,
        this.crumbles,
        this.zipBlocks,
        p.x,
        p.y,
        p.w,
        p.h,
        first,
        grace,
      )
    ) {
      return first;
    }
    if (
      hasWallWithin(
        this.room,
        this.crumbles,
        this.zipBlocks,
        p.x,
        p.y,
        p.w,
        p.h,
        second,
        grace,
      )
    ) {
      return second;
    }
    return 0;
  }

  private performWallJump(wallSide: -1 | 1, isNeutral: boolean): void {
    const p = this.player;
    const cfg = this.config;

    p.jumpBufferTimer = 0;
    p.facing = (-wallSide) as -1 | 1;
    p.wallSlideTimer = cfg.wallSlideTimeFrames;

    if (isNeutral) {
      // Neutral wall-jump: full wall-jump speed (130/-105), 0 stamina, 0 forceMoveX timer
      p.vx = -wallSide * cfg.neutralWallJumpHSpeed;
      p.vy = cfg.neutralWallJumpVSpeed;
      p.wallJumpForceTimer = 0;
      this.wallJumpForceDir = 0;
    } else {
      // Directional wall-jump: forces moveDir = -wallSide for wallJumpForceFrames (10f)
      p.vx = -wallSide * cfg.wallJumpHSpeed;
      p.vy = cfg.wallJumpVSpeed;
      p.wallJumpForceTimer = cfg.wallJumpForceFrames;
      this.wallJumpForceDir = (-wallSide) as -1 | 1;
    }

    this.applyLiftBoost();
    p.varJumpTimer = cfg.varJumpFrames;
    p.varJumpSpeed = p.vy;
    this.autoVarJump = false;
    p.state = 'normal';
    this.setDucking(false);

    this.events.push({
      type: 'jump',
      x: p.x + p.w / 2,
      y: p.y + p.h / 2,
      kind: isNeutral ? 'neutral_wall' : 'wall',
    });
  }

  private applyLiftBoost(): void {
    const p = this.player;
    if (p.liftBoostTimer > 0) {
      p.vx += p.liftBoostX;
      p.vy += p.liftBoostY;
      p.liftBoostTimer = 0;
      p.liftBoostX = 0;
      p.liftBoostY = 0;
    }
  }

  // ---------- 1px Integer-Snapped Movement + 4-Way Corner Correction ----------

  private recordCornerNudge(axis: 'x' | 'y', px: number): void {
    this.cornerNudgeBuf.axis = axis;
    this.cornerNudgeBuf.px = px;
    this.hasCornerNudge = true;
    this.events.push({ type: 'corner_nudge', axis, px });
  }

  private movePlayerX(amount: number): void {
    const p = this.player;
    const cfg = this.config;

    p.remX += amount;
    let move = Math.round(p.remX);
    if (move === 0) return;
    p.remX -= move;

    const sign = move > 0 ? 1 : -1;
    while (move !== 0) {
      if (
        !overlapsSolid(
          this.room,
          this.crumbles,
          this.zipBlocks,
          p.x + sign,
          p.y,
          p.w,
          p.h,
        )
      ) {
        p.x += sign;
        move -= sign;
      } else {
        // Horizontal dash (full 4px UP/DN) or falling air ledge lip (capped 2px UP)
        const isHorizDash = p.state === 'dash' && Math.abs(p.dashDirY) < 0.1;
        const maxNudge = isHorizDash
          ? cfg.dashCornerCorrectionPx
          : !p.onGround && p.vy >= 0
            ? Math.min(2, cfg.dashCornerCorrectionPx)
            : 0;

        let nudged = false;
        if (maxNudge > 0) {
          for (let d = 1; d <= maxNudge; d++) {
            // Try nudging up first (clearing a floor/ledge lip)
            if (
              !overlapsSolid(
                this.room,
                this.crumbles,
                this.zipBlocks,
                p.x + sign,
                p.y - d,
                p.w,
                p.h,
              )
            ) {
              p.y -= d;
              p.x += sign;
              this.recordCornerNudge('y', -d);
              nudged = true;
              break;
            }
            // During horizontal dash, also try nudging down (clearing a ceiling lip)
            if (
              isHorizDash &&
              !overlapsSolid(
                this.room,
                this.crumbles,
                this.zipBlocks,
                p.x + sign,
                p.y + d,
                p.w,
                p.h,
              )
            ) {
              p.y += d;
              p.x += sign;
              this.recordCornerNudge('y', d);
              nudged = true;
              break;
            }
          }
        }

        if (nudged) {
          move -= sign;
        } else {
          // Activate zip block if dashed directly into it & clear dashAttackTimer on horiz wall bonk
          if (p.state === 'dash') {
            this.activateAdjacentZipBlock(sign, 0);
            if (Math.abs(p.dashDirX) > 0.1) {
              p.dashAttackTimer = 0;
            }
          } else if (
            Math.abs(p.vx) > 0 &&
            cfg.wallSpeedRetentionFrames > 0
          ) {
            // Save pre-bonk horizontal speed for brief wall-speed retention
            this.wallSpeedRetained = p.vx;
            this.wallSpeedRetentionTimer = cfg.wallSpeedRetentionFrames;
          }
          p.vx = 0;
          p.remX = 0;
          break;
        }
      }
    }
  }

  private movePlayerY(amount: number): void {
    const p = this.player;
    const cfg = this.config;

    p.remY += amount;
    let move = Math.round(p.remY);
    if (move === 0) return;
    p.remY -= move;

    const sign = move > 0 ? 1 : -1;
    while (move !== 0) {
      const blockedBySolid = overlapsSolid(
        this.room,
        this.crumbles,
        this.zipBlocks,
        p.x,
        p.y + sign,
        p.w,
        p.h,
      );
      const blockedByOneWay =
        sign > 0 && hitsOneWayFromAbove(this.room, p.x, p.y, p.w, p.h);

      if (!blockedBySolid && !blockedByOneWay) {
        p.y += sign;
        move -= sign;
      } else if (sign < 0 && cfg.ceilingCornerCorrectionPx > 0) {
        // Upward ceiling bonk corner correction:
        // Real Celeste: when vx !== 0, only nudge in sign(vx) (never yank backward!);
        // when vx === 0, try both sides.
        let nudged = false;
        const dirSign = p.vx > 0 ? 1 : p.vx < 0 ? -1 : 0;
        for (let d = 1; d <= cfg.ceilingCornerCorrectionPx; d++) {
          if (dirSign !== 0) {
            const offset = dirSign * d;
            if (
              !overlapsSolid(
                this.room,
                this.crumbles,
                this.zipBlocks,
                p.x + offset,
                p.y + sign,
                p.w,
                p.h,
              )
            ) {
              p.x += offset;
              p.y += sign;
              this.recordCornerNudge('x', offset);
              nudged = true;
              break;
            }
          } else {
            if (
              !overlapsSolid(
                this.room,
                this.crumbles,
                this.zipBlocks,
                p.x - d,
                p.y + sign,
                p.w,
                p.h,
              )
            ) {
              p.x -= d;
              p.y += sign;
              this.recordCornerNudge('x', -d);
              nudged = true;
              break;
            }
            if (
              !overlapsSolid(
                this.room,
                this.crumbles,
                this.zipBlocks,
                p.x + d,
                p.y + sign,
                p.w,
                p.h,
              )
            ) {
              p.x += d;
              p.y += sign;
              this.recordCornerNudge('x', d);
              nudged = true;
              break;
            }
          }
        }
        if (nudged) {
          move -= sign;
        } else {
          // Activate zip block on upward bonk / up-dash & clear dashAttackTimer (Player.cs:2631)
          this.activateAdjacentZipBlock(0, sign);
          p.dashAttackTimer = 0;
          p.vy = 0;
          p.remY = 0;
          // Player.cs:2614: CeilingVarJumpGrace only protects the first 3 frames of the jump
          if (
            cfg.ceilingVarJumpGraceFrames > 0 &&
            p.varJumpTimer >= cfg.varJumpFrames - cfg.ceilingVarJumpGraceFrames
          ) {
            this.ceilingGraceTimer = cfg.ceilingVarJumpGraceFrames;
          } else {
            p.varJumpTimer = 0;
            this.autoVarJump = false;
          }
          break;
        }
      } else if (
        sign > 0 &&
        blockedBySolid &&
        p.state === 'dash' &&
        p.dashDirY > 0 &&
        Math.abs(p.dashDirX) < 0.1 &&
        cfg.downwardCornerCorrectionPx > 0
      ) {
        // Downward dash ledge corner correction
        let nudged = false;
        for (let d = 1; d <= cfg.downwardCornerCorrectionPx; d++) {
          if (
            !overlapsSolid(
              this.room,
              this.crumbles,
              this.zipBlocks,
              p.x - d,
              p.y + sign,
              p.w,
              p.h,
            )
          ) {
            p.x -= d;
            p.y += sign;
            this.recordCornerNudge('x', -d);
            nudged = true;
            break;
          }
          if (
            !overlapsSolid(
              this.room,
              this.crumbles,
              this.zipBlocks,
              p.x + d,
              p.y + sign,
              p.w,
              p.h,
            )
          ) {
            p.x += d;
            p.y += sign;
            this.recordCornerNudge('x', d);
            nudged = true;
            break;
          }
        }
        if (nudged) {
          move -= sign;
        } else {
          this.activateAdjacentZipBlock(0, sign);
          p.vy = 0;
          p.remY = 0;
          break;
        }
      } else {
        if (p.state === 'dash') {
          this.activateAdjacentZipBlock(0, sign);
        }
        p.vy = 0;
        p.remY = 0;
        break;
      }
    }
  }

  // ---------- Stage Entities ----------

  private activateAdjacentZipBlock(dx: number, dy: number): void {
    const p = this.player;
    for (let i = 0; i < this.zipBlocks.length; i++) {
      const z = this.zipBlocks[i];
      if (z.state !== 'idle') continue;
      if (rectsOverlap(p.x + dx, p.y + dy, p.w, p.h, z.x, z.y, z.w, z.h)) {
        z.state = 'moving';
        this.events.push({ type: 'zip_activate', id: z.id, x: z.x, y: z.y });
      }
    }
  }

  private updateZipBlocks(): boolean {
    const p = this.player;
    const cfg = this.config;

    for (let i = 0; i < this.zipBlocks.length; i++) {
      const z = this.zipBlocks[i];

      const playerRiding = rectsOverlap(
        p.x,
        p.y + 1,
        p.w,
        p.h,
        z.x,
        z.y,
        z.w,
        z.h,
      );
      const climbDist = cfg.climbCheckDistPx;
      const playerClinging =
        (p.state === 'climb' || p.state === 'wallslide') &&
        (rectsOverlap(p.x + climbDist, p.y, p.w, p.h, z.x, z.y, z.w, z.h) ||
          rectsOverlap(p.x - climbDist, p.y, p.w, p.h, z.x, z.y, z.w, z.h));

      if (z.state === 'idle' && (playerRiding || playerClinging)) {
        z.state = 'moving';
        this.events.push({ type: 'zip_activate', id: z.id, x: z.x, y: z.y });
      }

      let targetX = z.x;
      let targetY = z.y;
      let speed = 0;

      if (z.state === 'moving') {
        targetX = z.endX;
        targetY = z.endY;
        speed = cfg.zipMoveSpeed;
      } else if (z.state === 'pause') {
        z.vx = 0;
        z.vy = 0;
        z.timer--;
        if (z.timer <= 0) {
          z.state = 'returning';
        }
        continue;
      } else if (z.state === 'returning') {
        targetX = z.startX;
        targetY = z.startY;
        speed = cfg.zipReturnSpeed;
      } else {
        z.vx = 0;
        z.vy = 0;
        continue;
      }

      const toX = targetX - z.x;
      const toY = targetY - z.y;
      const dist = Math.hypot(toX, toY);
      const stepDist = speed * FIXED_DT;

      if (dist <= stepDist || dist < 0.01) {
        const dx = Math.round(targetX - z.x);
        const dy = Math.round(targetY - z.y);
        // Keep nominal full move velocity on arrival frame so peak lift-boost is never truncated!
        if (dist >= 0.01) {
          z.vx = (toX / dist) * speed;
          z.vy = (toY / dist) * speed;
        }
        if (this.moveZipBlock(z, dx, dy, playerRiding || playerClinging)) {
          return true;
        }
        z.x = Math.round(targetX);
        z.y = Math.round(targetY);
        z.remX = 0;
        z.remY = 0;

        if (z.state === 'moving') {
          z.state = 'pause';
          z.timer = cfg.zipPauseFrames;
          z.progress = 1;
        } else if (z.state === 'returning') {
          z.state = 'idle';
          z.progress = 0;
        }
      } else {
        z.vx = (toX / dist) * speed;
        z.vy = (toY / dist) * speed;
        z.remX += z.vx * FIXED_DT;
        z.remY += z.vy * FIXED_DT;
        const dx = Math.round(z.remX);
        const dy = Math.round(z.remY);
        z.remX -= dx;
        z.remY -= dy;

        if (this.moveZipBlock(z, dx, dy, playerRiding || playerClinging)) {
          return true;
        }

        const totalDist =
          Math.hypot(z.endX - z.startX, z.endY - z.startY) || 1;
        const curDist = Math.hypot(z.x - z.startX, z.y - z.startY);
        z.progress = clamp(curDist / totalDist, 0, 1);
      }
    }
    return false;
  }

  private moveZipBlock(
    z: ZipBlockState,
    dx: number,
    dy: number,
    carryPlayer: boolean,
  ): boolean {
    const p = this.player;
    const cfg = this.config;

    z.x += dx;
    z.y += dy;

    const overlappingNow = rectsOverlap(p.x, p.y, p.w, p.h, z.x, z.y, z.w, z.h);

    if (carryPlayer || overlappingNow) {
      // Preserve peak lift-boost within grace window
      const newLbX = clamp(z.vx, -cfg.liftBoostMaxX, cfg.liftBoostMaxX);
      const newLbY = clamp(z.vy, cfg.liftBoostMaxY, 0);
      if (
        p.liftBoostTimer <= 0 ||
        Math.abs(newLbX) >= Math.abs(p.liftBoostX)
      ) {
        p.liftBoostX = newLbX;
      }
      if (
        p.liftBoostTimer <= 0 ||
        Math.abs(newLbY) >= Math.abs(p.liftBoostY)
      ) {
        p.liftBoostY = newLbY;
      }
      p.liftBoostTimer = cfg.liftBoostGraceFrames;

      // Carry / push player 1px at a time
      if (dx !== 0) {
        const sx = dx > 0 ? 1 : -1;
        for (let step = 0; step < Math.abs(dx); step++) {
          if (
            !overlapsSolid(
              this.room,
              this.crumbles,
              this.zipBlocks,
              p.x + sx,
              p.y,
              p.w,
              p.h,
              z.id,
            )
          ) {
            p.x += sx;
          } else if (rectsOverlap(p.x, p.y, p.w, p.h, z.x, z.y, z.w, z.h)) {
            this.killPlayer('crush');
            return true;
          }
        }
      }
      if (dy !== 0) {
        const sy = dy > 0 ? 1 : -1;
        for (let step = 0; step < Math.abs(dy); step++) {
          if (
            !overlapsSolid(
              this.room,
              this.crumbles,
              this.zipBlocks,
              p.x,
              p.y + sy,
              p.w,
              p.h,
              z.id,
            )
          ) {
            p.y += sy;
          } else if (rectsOverlap(p.x, p.y, p.w, p.h, z.x, z.y, z.w, z.h)) {
            this.killPlayer('crush');
            return true;
          }
        }
      }
    }
    return false;
  }

  private updateCrumbles(): void {
    const p = this.player;
    const cfg = this.config;

    for (let i = 0; i < this.crumbles.length; i++) {
      const c = this.crumbles[i];
      if (c.state === 'solid') {
        const standing = rectsOverlap(
          p.x,
          p.y + 1,
          p.w,
          p.h,
          c.x,
          c.y,
          c.w,
          c.h,
        );
        const clinging =
          (p.state === 'climb' || p.state === 'wallslide') &&
          (rectsOverlap(p.x + 1, p.y, p.w, p.h, c.x, c.y, c.w, c.h) ||
            rectsOverlap(p.x - 1, p.y, p.w, p.h, c.x, c.y, c.w, c.h));
        if (standing || clinging) {
          c.state = 'shaking';
          c.timer = cfg.crumbleShakeFrames;
          this.events.push({ type: 'crumble_shake', id: c.id, x: c.x, y: c.y });
        }
      } else if (c.state === 'shaking') {
        c.timer--;
        if (c.timer <= 0) {
          c.state = 'broken';
          c.timer = cfg.crumbleRespawnFrames;
          this.events.push({ type: 'crumble_break', id: c.id, x: c.x, y: c.y });
        }
      } else if (c.state === 'broken') {
        c.timer--;
        if (
          c.timer <= 0 &&
          !rectsOverlap(p.x, p.y, p.w, p.h, c.x, c.y, c.w, c.h)
        ) {
          c.state = 'solid';
        }
      }
    }
  }

  private updateCrystals(): void {
    for (let i = 0; i < this.crystals.length; i++) {
      const c = this.crystals[i];
      if (!c.active) {
        c.respawnTimer--;
        if (c.respawnTimer <= 0) {
          c.active = true;
        }
      }
    }
  }

  private updateSprings(): void {
    for (let i = 0; i < this.springs.length; i++) {
      if (this.springs[i].bounceTimer > 0) {
        this.springs[i].bounceTimer--;
      }
    }
  }

  private checkSprings(): boolean {
    const p = this.player;
    const cfg = this.config;
    let triggered = false;

    for (let i = 0; i < this.springs.length; i++) {
      const s = this.springs[i];
      if (s.bounceTimer > 12) continue; // brief re-trigger guard

      // Generous Celeste spring trigger boxes (12x7 floor/ceiling, 7x12 wall)
      let sx = s.x;
      let sy = s.y;
      let sw = TILE_SIZE;
      let sh = TILE_SIZE;
      if (s.dir === 'up') {
        sx = s.x - 2;
        sy = s.y + 1;
        sw = 12;
        sh = 7;
      } else if (s.dir === 'down') {
        sx = s.x - 2;
        sy = s.y;
        sw = 12;
        sh = 7;
      } else if (s.dir === 'left') {
        sx = s.x + 1;
        sy = s.y - 2;
        sw = 7;
        sh = 12;
      } else {
        sx = s.x;
        sy = s.y - 2;
        sw = 7;
        sh = 12;
      }

      if (rectsOverlap(p.x, p.y, p.w, p.h, sx, sy, sw, sh)) {
        p.dashes = p.maxDashes;
        p.stamina = cfg.climbMaxStamina;
        p.wallSlideTimer = cfg.wallSlideTimeFrames;
        p.state = 'normal';
        p.dashTimer = 0;
        p.dashAttackTimer = 0;
        p.coyoteTimer = 0;
        p.onGround = false;
        p.jumpBufferTimer = 0;
        this.setDucking(false);

        let shakeX = 0;
        let shakeY = 0;
        if (s.dir === 'up') {
          p.vy = cfg.springUpSpeed;
          p.varJumpTimer = cfg.varJumpFrames;
          p.varJumpSpeed = p.vy;
          p.wallJumpForceTimer = 0;
          this.wallJumpForceDir = 0;
          this.autoVarJump = true;
          shakeY = -1;
        } else if (s.dir === 'down') {
          p.vy = -cfg.springUpSpeed;
          p.wallJumpForceTimer = 0;
          this.wallJumpForceDir = 0;
          this.autoVarJump = false;
          shakeY = 1;
        } else if (s.dir === 'left') {
          p.vx = -cfg.springSideSpeedX;
          p.vy = cfg.springSideSpeedY;
          p.facing = -1;
          p.wallJumpForceTimer = cfg.springSideForceFrames;
          this.wallJumpForceDir = -1;
          this.autoVarJump = false;
          shakeX = -1;
        } else {
          p.vx = cfg.springSideSpeedX;
          p.vy = cfg.springSideSpeedY;
          p.facing = 1;
          p.wallJumpForceTimer = cfg.springSideForceFrames;
          this.wallJumpForceDir = 1;
          this.autoVarJump = false;
          shakeX = 1;
        }

        s.bounceTimer = 18;
        this.hitstopFrames = cfg.springFreezeFrames;
        this.triggerShake({ x: shakeX, y: shakeY, duration: 5, magnitude: 1.5 });
        this.events.push({ type: 'spring', x: s.x + 4, y: s.y + 4, dir: s.dir });
        triggered = true;
      }
    }

    return triggered;
  }

  private checkEntityInteractions(): void {
    const p = this.player;
    const cfg = this.config;

    // 1. Springs (same-frame save: skip spike check if spring launched player)
    if (this.checkSprings()) {
      return;
    }

    // 2. Dash refill crystals (generous 16x16 Celeste hitbox + same-frame save)
    let crystalActivated = false;
    for (let i = 0; i < this.crystals.length; i++) {
      const c = this.crystals[i];
      if (!c.active) continue;
      if (rectsOverlap(p.x, p.y, p.w, p.h, c.x - 8, c.y - 8, 16, 16)) {
        if (p.dashes < p.maxDashes || p.stamina < cfg.climbMaxStamina) {
          p.dashes = p.maxDashes;
          p.stamina = cfg.climbMaxStamina;
          c.active = false;
          c.respawnTimer = cfg.crystalRespawnFrames;
          this.hitstopFrames = cfg.crystalFreezeFrames;
          this.triggerShake({ x: 0, y: 0, duration: 4, magnitude: 1.5 });
          this.events.push({ type: 'crystal', x: c.x, y: c.y });
          crystalActivated = true;
        }
      }
    }
    if (crystalActivated) {
      return;
    }

    // 3. Checkpoints
    for (let i = 0; i < this.checkpoints.length; i++) {
      const cp = this.checkpoints[i];
      if (cp.activated) continue;
      if (rectsOverlap(p.x, p.y, p.w, p.h, cp.x - 8, cp.y - 20, 16, 20)) {
        cp.activated = true;
        this.respawnPoint.x = cp.x;
        this.respawnPoint.y = cp.y;
        this.events.push({ type: 'checkpoint', id: cp.id, x: cp.x, y: cp.y });
      }
    }

    // 4. Spikes (Celeste 8x9 top-anchored player hurtbox + 3px spike hurtbox + directional rule)
    const hurtH = Math.max(4, p.h - 2);
    for (let i = 0; i < this.spikes.length; i++) {
      const s = this.spikes[i];
      const hb = s.hurtbox;
      if (
        rectsOverlap(p.x, p.y, p.w, hurtH, hb.x, hb.y, hb.w, hb.h) &&
        !isMovingAwayFromSpike(s.dir, p.vx, p.vy)
      ) {
        this.killPlayer('spike');
        return;
      }
    }

    // 5. Pit death
    if (p.y > this.room.rows * TILE_SIZE + 8) {
      this.killPlayer('pit');
      return;
    }

    // 6. Room exits (auto-collect any trailing strawberries before transitioning!)
    for (let i = 0; i < this.room.exits.length; i++) {
      const ex = this.room.exits[i];
      if (rectsOverlap(p.x, p.y, p.w, p.h, ex.x, ex.y, ex.w, ex.h)) {
        for (let bIdx = 0; bIdx < this.berries.length; bIdx++) {
          const b = this.berries[bIdx];
          if (b.state === 'following') {
            b.state = 'collected';
            this.collectedBerries.add(b.id);
            this.events.push({
              type: 'berry_collect',
              id: b.id,
              x: b.x,
              y: b.y,
            });
          }
        }
        this.events.push({
          type: 'room_clear',
          fromRoomId: this.room.id,
          toRoomId: ex.targetRoomId,
        });
        break;
      }
    }
  }

  private updateTrailAndBerries(): void {
    const p = this.player;
    const cfg = this.config;

    // Shift trail history without reallocating array
    const cx = p.x + p.w / 2;
    const cy = p.y + p.h / 2;
    const hist = p.trailHistory;
    for (let i = hist.length - 1; i > 0; i--) {
      hist[i].x = hist[i - 1].x;
      hist[i].y = hist[i - 1].y;
    }
    hist[0].x = cx;
    hist[0].y = cy;

    // Check safe ground (standing on static tile, not crumble or zip block)
    let onTransientSolid = false;
    if (p.onGround) {
      for (let i = 0; i < this.crumbles.length; i++) {
        const c = this.crumbles[i];
        if (
          c.state !== 'broken' &&
          rectsOverlap(p.x, p.y + 1, p.w, p.h, c.x, c.y, c.w, c.h)
        ) {
          onTransientSolid = true;
          break;
        }
      }
      if (!onTransientSolid) {
        for (let i = 0; i < this.zipBlocks.length; i++) {
          const z = this.zipBlocks[i];
          if (rectsOverlap(p.x, p.y + 1, p.w, p.h, z.x, z.y, z.w, z.h)) {
            onTransientSolid = true;
            break;
          }
        }
      }
    }

    if (p.onGround && !onTransientSolid) {
      this.safeGroundFrames++;
    } else {
      this.safeGroundFrames = 0;
    }

    // Update strawberries (generous 14x14 pickup box)
    let followIdx = 0;
    for (let i = 0; i < this.berries.length; i++) {
      const b = this.berries[i];
      if (b.state === 'collected') continue;

      if (b.state === 'idle') {
        if (rectsOverlap(p.x, p.y, p.w, p.h, b.x - 7, b.y - 7, 14, 14)) {
          b.state = 'following';
          b.collectTimer = 0;
          this.events.push({ type: 'berry_pickup', id: b.id, x: b.x, y: b.y });
        }
      } else if (b.state === 'following') {
        const slot = Math.min(hist.length - 1, (followIdx + 1) * 8);
        followIdx++;
        const target = hist[slot];
        b.x += (target.x - p.facing * 6 - b.x) * 0.25;
        b.y += (target.y - 4 - b.y) * 0.25;

        if (this.safeGroundFrames >= cfg.berryCollectGroundFrames) {
          b.state = 'collected';
          this.collectedBerries.add(b.id);
          this.events.push({ type: 'berry_collect', id: b.id, x: b.x, y: b.y });
        }
      }
    }
  }

  private killPlayer(cause: DeathCause): void {
    const p = this.player;
    const cfg = this.config;
    if (p.state === 'dead') return;

    this.deathPos.x = p.x + p.w / 2;
    this.deathPos.y = p.y + p.h / 2;
    this.deathDashes = p.dashes;
    this.autoVarJump = false;
    this.dashLaunchPending = false;
    this.hopWaitX = 0;
    p.dashAttackTimer = 0;

    p.state = 'dead';
    p.deadTimer = cfg.deathRespawnFrames;
    p.vx = 0;
    p.vy = 0;
    this.deaths++;

    this.hitstopFrames = cfg.deathFreezeFrames;
    this.triggerShake({ x: 0, y: 0, duration: 10, magnitude: 3 });
    this.events.push({
      type: 'death',
      x: this.deathPos.x,
      y: this.deathPos.y,
      cause,
    });
  }

  private syncTelemetry(): void {
    const p = this.player;
    const t = this.telemetry;
    t.tick = this.tick;
    t.pos.x = p.x;
    t.pos.y = p.y;
    t.vel.x = p.vx;
    t.vel.y = p.vy;
    t.state = p.state;
    t.facing = p.facing;
    t.stamina = p.stamina;
    t.lowStamina = p.lowStamina;
    t.ducking = p.ducking;
    t.dashes = p.dashes;
    t.onGround = p.onGround;
    t.wallDir = p.wallDir;
    t.coyoteTimer = p.coyoteTimer;
    t.jumpBufferTimer = p.jumpBufferTimer;
    t.dashBufferTimer = p.dashBufferTimer;
    t.apexActive = p.apexActive;
    t.cornerNudge = this.hasCornerNudge ? this.cornerNudgeBuf : null;
    t.hitstopFrames = this.hitstopFrames;
    t.shake.x = this.shakeOffset.x;
    t.shake.y = this.shakeOffset.y;
    t.deathPhase = this.deathPhase;
    t.deathProgress = this.deathProgress;
    t.deathPos.x = this.deathPos.x;
    t.deathPos.y = this.deathPos.y;
    t.deathDashes = this.deathDashes;
  }

  public getTelemetry(): FrameTelemetry {
    return this.telemetry;
  }

  public getSnapshot(): WorldSnapshot {
    return {
      room: this.room,
      roomId: this.room.id,
      tick: this.tick,
      deaths: this.deaths,
      collectedBerries: this.collectedBerries,
      player: this.player,
      spikes: this.spikes,
      crystals: this.crystals,
      springs: this.springs,
      crumbles: this.crumbles,
      zipBlocks: this.zipBlocks,
      berries: this.berries,
      checkpoints: this.checkpoints,
      respawnPoint: this.respawnPoint,
      hitstopFrames: this.hitstopFrames,
      shakeOffset: this.shakeOffset,
      deathPhase: this.deathPhase,
      deathProgress: this.deathProgress,
      deathPos: this.deathPos,
      deathDashes: this.deathDashes,
      maxStamina: this.config.climbMaxStamina,
      telemetry: this.telemetry,
    };
  }
}
