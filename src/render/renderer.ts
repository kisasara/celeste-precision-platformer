// Canvas 2D pixel renderer for 320x180 logical resolution with crisp pixel-art scaling,
// zero per-frame heap allocations, render interpolation, Celeste-grade visual juice,
// 8-orb death/respawn choreography, and Feel Debug HUD overlay.

import {
  GAME_HEIGHT,
  GAME_WIDTH,
  type PhysicsConfig,
  type RoomData,
  type RoomTheme,
  type SimEvent,
  type WorldSnapshot,
} from '../sim/types';
import {
  BACKDROP_OVERSCAN,
  THEME_PALETTES,
  bakeBackdrop,
  bakeRoomTiles,
  drawBerry,
  drawCheckpoint,
  drawCrumbleBlock,
  drawCrystal,
  drawExitPortal,
  drawSpikeStrip,
  drawSpring,
  drawZipBlock,
} from './sprites';

interface Particle {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  gravity: number;
}

interface Afterimage {
  active: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
  facing: -1 | 1;
  life: number;
  maxLife: number;
  scaleX: number;
  scaleY: number;
  color: string;
  isFirst: boolean;
  hx0: number;
  hy0: number;
  hx1: number;
  hy1: number;
  hx2: number;
  hy2: number;
}

interface Shockwave {
  active: boolean;
  x: number;
  y: number;
  dirX: number;
  dirY: number;
  directional: boolean;
  radius: number;
  maxRadius: number;
  life: number;
  maxLife: number;
  color: string;
}

interface Snowflake {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  phase: number;
  foreground: boolean;
}

interface HairNode {
  x: number;
  y: number;
}

const PARTICLE_POOL_SIZE = 224;
const AFTERIMAGE_POOL_SIZE = 12;
const SHOCKWAVE_POOL_SIZE = 6;
const SNOW_COUNT = 54;
const HAIR_NODE_COUNT = 6;
const MAX_ZIP_INTERP = 32;
const DEATH_ORB_COUNT = 8;

const HAIR_RADII = [3.2, 2.8, 2.5, 2.1, 1.7, 1.3];

export class GameRenderer {
  private displayCanvas: HTMLCanvasElement;
  private displayCtx: CanvasRenderingContext2D | null;
  private bufCanvas: HTMLCanvasElement;
  private bufCtx: CanvasRenderingContext2D | null;

  private bakedRoomId = '';
  private bakedTiles: HTMLCanvasElement | null = null;
  private bakedBackdrops: Partial<Record<RoomTheme, HTMLCanvasElement>> = {};

  // Zero-allocation pools
  private particles: Particle[] = [];
  private particleCursor = 0;
  private afterimages: Afterimage[] = [];
  private afterimageCursor = 0;
  private shockwaves: Shockwave[] = [];
  private shockwaveCursor = 0;
  private snow: Snowflake[] = [];
  private hair: HairNode[] = [];

  // Interpolation state (pre-allocated)
  private prevPlayerX = 0;
  private prevPlayerY = 0;
  private hasPrevState = false;
  private prevZipX = new Float32Array(MAX_ZIP_INTERP);
  private prevZipY = new Float32Array(MAX_ZIP_INTERP);

  // Visual juice state
  private scaleX = 1;
  private scaleY = 1;
  private hairFlashFrames = 0;
  private prevDashes = 1;
  private dashTrailTick = 0;
  private runCycle = 0;
  private simTime = 0;
  private sweatCooldown = 0;

  // Respawn inward reform timer (manual R respawn only; death reform is driven by snapshot.deathPhase)
  private wasDead = false;
  private reformTimer = 0;
  private reformMax = 10;
  private reformTargetX = 160;
  private reformTargetY = 90;

  // Quick room-transition curtain wipe
  private roomWipeTimer = 0;
  private roomWipeMax = 10;

  // Debug nudge highlight state
  private nudgeFlashTimer = 0;
  private nudgeAxis: 'x' | 'y' = 'x';
  private nudgePx = 0;
  private nudgeX = 0;
  private nudgeY = 0;
  private persistedBerries: ReadonlySet<string> | null = null;

  public setCollectedBerries(set: ReadonlySet<string>): void {
    this.persistedBerries = set;
  }

  public triggerRoomWipe(): void {
    this.roomWipeTimer = this.roomWipeMax;
  }

  constructor(canvas: HTMLCanvasElement) {
    this.displayCanvas = canvas;
    this.displayCtx = canvas.getContext('2d', { alpha: false });

    this.bufCanvas = document.createElement('canvas');
    this.bufCanvas.width = GAME_WIDTH;
    this.bufCanvas.height = GAME_HEIGHT;
    this.bufCtx = this.bufCanvas.getContext('2d', { alpha: false });

    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
      this.particles.push({
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        life: 0,
        maxLife: 1,
        size: 1,
        color: '#ffffff',
        gravity: 0,
      });
    }

    for (let i = 0; i < AFTERIMAGE_POOL_SIZE; i++) {
      this.afterimages.push({
        active: false,
        x: 0,
        y: 0,
        w: 8,
        h: 11,
        facing: 1,
        life: 0,
        maxLife: 1,
        scaleX: 1,
        scaleY: 1,
        color: '#38bdf8',
        isFirst: false,
        hx0: 0,
        hy0: 0,
        hx1: 0,
        hy1: 0,
        hx2: 0,
        hy2: 0,
      });
    }

    for (let i = 0; i < SHOCKWAVE_POOL_SIZE; i++) {
      this.shockwaves.push({
        active: false,
        x: 0,
        y: 0,
        dirX: 1,
        dirY: 0,
        directional: false,
        radius: 0,
        maxRadius: 18,
        life: 0,
        maxLife: 1,
        color: '#ffffff',
      });
    }

    for (let i = 0; i < SNOW_COUNT; i++) {
      const fg = i % 4 === 0;
      this.snow.push({
        x: (i * 73.13) % GAME_WIDTH,
        y: (i * 41.79) % GAME_HEIGHT,
        vx: fg ? -18 - (i % 4) * 5 : -8 - (i % 4) * 3,
        vy: fg ? 18 + (i % 3) * 6 : 9 + (i % 3) * 4,
        size: fg ? 2 : 1,
        phase: i * 0.7,
        foreground: fg,
      });
    }

    for (let i = 0; i < HAIR_NODE_COUNT; i++) {
      this.hair.push({ x: 0, y: 0 });
    }
  }

  public onRoomLoaded(room: RoomData, snapshot: WorldSnapshot): void {
    this.bakedRoomId = room.id;
    this.bakedTiles = bakeRoomTiles(room);
    if (!this.bakedBackdrops[room.theme]) {
      this.bakedBackdrops[room.theme] = bakeBackdrop(room.theme);
    }

    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) this.particles[i].active = false;
    for (let i = 0; i < AFTERIMAGE_POOL_SIZE; i++) this.afterimages[i].active = false;
    for (let i = 0; i < SHOCKWAVE_POOL_SIZE; i++) this.shockwaves[i].active = false;

    const hx = snapshot.player.x + snapshot.player.w * 0.5;
    const hy = snapshot.player.y + 2;
    for (let i = 0; i < HAIR_NODE_COUNT; i++) {
      this.hair[i].x = hx;
      this.hair[i].y = hy;
    }

    this.scaleX = 1;
    this.scaleY = 1;
    this.hairFlashFrames = 0;
    this.prevDashes = snapshot.player.dashes;
    this.nudgeFlashTimer = 0;
    this.wasDead = false;
    this.reformTimer = 0;
    this.capturePrevState(snapshot);
  }

  /** Capture pre-step positions for smooth render interpolation */
  public capturePrevState(snapshot: WorldSnapshot): void {
    this.prevPlayerX = snapshot.player.x;
    this.prevPlayerY = snapshot.player.y;
    const zips = snapshot.zipBlocks;
    const n = Math.min(zips.length, MAX_ZIP_INTERP);
    for (let i = 0; i < n; i++) {
      this.prevZipX[i] = zips[i].x;
      this.prevZipY[i] = zips[i].y;
    }
    this.hasPrevState = true;
  }

  /** Advance visual effects once per 60Hz simulation tick */
  public stepVisuals(snapshot: WorldSnapshot, dt: number): void {
    const p = snapshot.player;
    const tel = snapshot.telemetry;

    if (this.bakedRoomId !== snapshot.roomId) {
      this.onRoomLoaded(snapshot.room, snapshot);
    }

    // Room transition wipe advances smoothly even during hitstop
    if (this.roomWipeTimer > 0) this.roomWipeTimer--;

    // Always consume events immediately on the tick they occur (including hitstop frame 0)
    this.consumeEvents(tel.events, p.x + p.w * 0.5, p.y + p.h * 0.5, p.dashes);

    if (tel.cornerNudge) {
      this.nudgeFlashTimer = 22;
      this.nudgeAxis = tel.cornerNudge.axis;
      this.nudgePx = tel.cornerNudge.px;
      this.nudgeX = p.x;
      this.nudgeY = p.y;
    } else if (this.nudgeFlashTimer > 0) {
      this.nudgeFlashTimer--;
    }

    // During hitstop freeze, pause squash/particles/afterimages so impact frames feel crisp & locked
    if (snapshot.hitstopFrames > 0) {
      // Gently advance shockwaves at 35% rate during hitstop for punchy ripple readability
      for (let i = 0; i < SHOCKWAVE_POOL_SIZE; i++) {
        const sw = this.shockwaves[i];
        if (!sw.active) continue;
        sw.life -= dt * 0.35;
        if (sw.life <= 0) {
          sw.active = false;
        } else {
          const t = 1 - sw.life / sw.maxLife;
          sw.radius = sw.maxRadius * (1 - (1 - t) * (1 - t));
        }
      }
      return;
    }

    this.simTime += dt;

    // Advance respawn reform timer
    if (this.reformTimer > 0) this.reformTimer--;

    // Detect dash refill for white hair flash
    if (p.dashes > this.prevDashes && p.state !== 'dead') {
      this.hairFlashFrames = 6;
    }
    this.prevDashes = p.dashes;
    if (this.hairFlashFrames > 0) this.hairFlashFrames--;

    // Relax squash & stretch smoothly back to (1, 1)
    this.scaleX += (1 - this.scaleX) * 0.24;
    this.scaleY += (1 - this.scaleY) * 0.24;

    // Low-stamina sweat droplets in any airborne/wall/climb state
    const isLowStam =
      ((p as { lowStamina?: boolean }).lowStamina ?? p.stamina <= 20) &&
      (!p.onGround || p.state === 'climb' || p.state === 'wallslide') &&
      p.state !== 'dead';
    if (isLowStam) {
      if (this.sweatCooldown <= 0) {
        this.sweatCooldown = 10;
        const side = (snapshot.tick & 1) === 0 ? 1 : -1;
        this.spawnParticle(
          p.x + p.w * 0.5 + side * 3,
          p.y + 1,
          side * 16,
          -26,
          0.32,
          1,
          '#bae6fd',
          140,
        );
      } else {
        this.sweatCooldown--;
      }
    } else {
      this.sweatCooldown = 0;
    }

    // Run cycle & snow dust
    if (p.onGround && Math.abs(p.vx) > 20 && p.state === 'normal') {
      this.runCycle += dt * 14;
      if ((snapshot.tick & 7) === 0) {
        this.spawnParticle(
          p.x + p.w * 0.5 - p.facing * 2,
          p.y + p.h - 1,
          -p.facing * (8 + (snapshot.tick % 7)),
          -8 - (snapshot.tick % 5),
          0.22,
          1,
          '#e2e8f0',
          20,
        );
      }
    } else {
      this.runCycle = 0;
    }

    if (p.state === 'wallslide' && (snapshot.tick & 3) === 0) {
      this.spawnParticle(
        p.wallDir > 0 ? p.x + p.w : p.x,
        p.y + 3 + (snapshot.tick % 6),
        -p.wallDir * 12,
        -10,
        0.24,
        1,
        '#cbd5e1',
        25,
      );
    }

    // Shaking crumble block falling pebbles
    const crumbles = snapshot.crumbles;
    for (let i = 0; i < crumbles.length; i++) {
      const cb = crumbles[i];
      if (cb.state === 'shaking' && ((snapshot.tick + i * 3) & 3) === 0) {
        this.spawnParticle(
          cb.x + ((snapshot.tick * 7 + i * 5) % Math.max(4, cb.w)),
          cb.y + cb.h,
          ((snapshot.tick & 2) - 1) * 10,
          15,
          0.28,
          1,
          '#a8a29e',
          180,
        );
      }
    }

    // Subtle trailing sparkle on following berries
    const berries = snapshot.berries;
    for (let i = 0; i < berries.length; i++) {
      const b = berries[i];
      if (b.state === 'following' && ((snapshot.tick + i * 5) & 7) === 0) {
        this.spawnParticle(
          b.x + ((snapshot.tick % 5) - 2),
          b.y + (((snapshot.tick >> 1) % 5) - 2),
          0,
          -10,
          0.26,
          1,
          '#fda4af',
          0,
        );
      }
    }

    // Dash afterimages (crisp silhouette + hair) & trail sparks
    if (p.state === 'dash') {
      this.dashTrailTick++;
      if ((this.dashTrailTick & 1) === 1) {
        this.spawnAfterimage(
          p.x,
          p.y,
          p.w,
          p.h,
          p.facing,
          this.scaleX,
          this.scaleY,
          p.dashes > 0 ? '#f43f5e' : '#38bdf8',
          this.dashTrailTick === 1,
        );
      }
      this.spawnParticle(
        p.x + p.w * 0.5 + ((snapshot.tick * 7) % 5) - 2,
        p.y + p.h * 0.5 + ((snapshot.tick * 11) % 5) - 2,
        -p.dashDirX * 28,
        -p.dashDirY * 28,
        0.18,
        1,
        '#bae6fd',
        0,
      );
    } else {
      this.dashTrailTick = 0;
    }

    // Update hair physics chain (streams up on fast fall, behind -dashDir on dash)
    this.updateHair(
      p.x + p.w * 0.5,
      p.y + 2.5,
      p.facing,
      p.vx,
      p.vy,
      p.state === 'dash',
      p.dashDirX,
      p.dashDirY,
      dt,
    );

    // Update particles
    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
      const pt = this.particles[i];
      if (!pt.active) continue;
      pt.life -= dt;
      if (pt.life <= 0) {
        pt.active = false;
        continue;
      }
      pt.vy += pt.gravity * dt;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
    }

    // Update afterimages
    for (let i = 0; i < AFTERIMAGE_POOL_SIZE; i++) {
      const ai = this.afterimages[i];
      if (!ai.active) continue;
      ai.life -= dt;
      if (ai.life <= 0) ai.active = false;
    }

    // Update shockwaves
    for (let i = 0; i < SHOCKWAVE_POOL_SIZE; i++) {
      const sw = this.shockwaves[i];
      if (!sw.active) continue;
      sw.life -= dt;
      if (sw.life <= 0) {
        sw.active = false;
      } else {
        const t = 1 - sw.life / sw.maxLife;
        sw.radius = sw.maxRadius * (1 - (1 - t) * (1 - t));
      }
    }

    // Update 2-layer snow
    for (let i = 0; i < SNOW_COUNT; i++) {
      const sf = this.snow[i];
      sf.x += (sf.vx + Math.sin(this.simTime * 1.4 + sf.phase) * 5) * dt;
      sf.y += sf.vy * dt;
      if (sf.x < -2) sf.x += GAME_WIDTH + 4;
      if (sf.y > GAME_HEIGHT + 2) {
        sf.y = -2;
        sf.x = (sf.x + 37) % GAME_WIDTH;
      }
    }
  }

  private consumeEvents(
    events: readonly SimEvent[],
    px: number,
    py: number,
    dashes: number,
  ): void {
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      switch (ev.type) {
        case 'jump': {
          this.scaleX = 0.72;
          this.scaleY = 1.32;
          const k = ev.kind as string;
          const isSuper = k === 'wave' || k === 'hyper' || k === 'super' || k === 'wall_bounce';
          const isWallBounce = k === 'wall_bounce';
          const count = isSuper ? 10 : 5;
          for (let j = 0; j < count; j++) {
            const ang = Math.PI + (j / Math.max(1, count - 1)) * Math.PI;
            this.spawnParticle(
              ev.x,
              ev.y,
              Math.cos(ang) * (isSuper ? 58 : 32),
              Math.sin(ang) * 18 - 10,
              isSuper ? 0.34 : 0.24,
              isSuper ? 2 : 1,
              isWallBounce ? '#38bdf8' : isSuper ? '#fde047' : '#e2e8f0',
              50,
            );
          }
          if (isSuper) {
            this.spawnShockwave(
              ev.x,
              ev.y - 4,
              0,
              -1,
              isWallBounce,
              22,
              0.22,
              isWallBounce ? '#38bdf8' : '#fde047',
            );
          }
          break;
        }
        case 'land': {
          const squash = Math.min(0.42, Math.max(0.18, ev.impactVy / 450));
          this.scaleX = 1 + squash;
          this.scaleY = 1 - squash * 0.85;
          for (let k = -2; k <= 2; k++) {
            this.spawnParticle(
              ev.x + k * 2,
              ev.y,
              k * 16,
              -14 - Math.abs(k) * 4,
              0.24,
              1,
              '#e2e8f0',
              60,
            );
          }
          break;
        }
        case 'dash_start': {
          this.hairFlashFrames = 4;
          if (Math.abs(ev.dirX) > Math.abs(ev.dirY)) {
            this.scaleX = 1.38;
            this.scaleY = 0.7;
          } else if (Math.abs(ev.dirY) > Math.abs(ev.dirX)) {
            this.scaleX = 0.7;
            this.scaleY = 1.38;
          } else {
            this.scaleX = 1.24;
            this.scaleY = 0.82;
          }
          // Directional shockwave ellipse perpendicular to dash vector
          this.spawnShockwave(ev.x, ev.y, ev.dirX, ev.dirY, true, 19, 0.2, '#ffffff');
          // Tight directional particle cone opposite dash vector + speed streaks
          const baseAng = Math.atan2(-ev.dirY, -ev.dirX);
          for (let k = 0; k < 10; k++) {
            const spread = ((k / 9) - 0.5) * 1.15;
            const a = baseAng + spread;
            const spd = 48 + (k % 3) * 22;
            this.spawnParticle(
              ev.x,
              ev.y,
              Math.cos(a) * spd,
              Math.sin(a) * spd,
              0.24 + (k % 2) * 0.06,
              k % 3 === 0 ? 2 : 1,
              k % 2 === 0 ? '#ffffff' : '#38bdf8',
              12,
            );
          }
          break;
        }
        case 'spring': {
          this.scaleX = 0.7;
          this.scaleY = 1.36;
          this.spawnShockwave(ev.x, ev.y, 0, -1, true, 16, 0.18, '#fb923c');
          for (let k = 0; k < 7; k++) {
            const a = (k / 7) * Math.PI * 2;
            this.spawnParticle(ev.x, ev.y, Math.cos(a) * 42, Math.sin(a) * 42, 0.26, 1, '#fed7aa', 40);
          }
          break;
        }
        case 'crystal': {
          this.hairFlashFrames = 8;
          this.spawnShockwave(ev.x, ev.y, 1, 0, false, 18, 0.22, '#6ee7b7');
          for (let k = 0; k < 10; k++) {
            const a = (k / 10) * Math.PI * 2;
            this.spawnParticle(ev.x, ev.y, Math.cos(a) * 48, Math.sin(a) * 48, 0.32, 2, '#34d399', 15);
          }
          break;
        }
        case 'crumble_break': {
          for (let k = 0; k < 8; k++) {
            this.spawnParticle(
              ev.x + (k % 4) * 3,
              ev.y + Math.floor(k / 4) * 3,
              ((k % 4) - 1.5) * 26,
              -25 - (k % 3) * 14,
              0.42,
              2,
              '#a8a29e',
              220,
            );
          }
          break;
        }
        case 'berry_collect': {
          this.spawnShockwave(ev.x, ev.y, 1, 0, false, 20, 0.26, '#fb7185');
          for (let k = 0; k < 12; k++) {
            const a = (k / 12) * Math.PI * 2;
            this.spawnParticle(ev.x, ev.y, Math.cos(a) * 52, Math.sin(a) * 52, 0.4, 2, '#fda4af', 30);
          }
          break;
        }
        case 'death': {
          this.hairFlashFrames = 0;
          this.wasDead = true;
          const orbColor = dashes > 0 ? '#f43f5e' : '#38bdf8';
          this.spawnShockwave(ev.x, ev.y, 1, 0, false, 24, 0.26, orbColor);
          break;
        }
        case 'respawn': {
          // Snap interpolation so zip-blocks & player never teleport-interpolate across respawn
          this.hasPrevState = false;
          if (!this.wasDead) {
            // Manual quick-respawn (R): play brief inward reform
            this.reformTargetX = px;
            this.reformTargetY = py;
            this.reformTimer = this.reformMax;
          }
          this.wasDead = false;
          this.scaleX = 0.8;
          this.scaleY = 1.24;
          this.spawnShockwave(px, py, 1, 0, false, 15, 0.18, '#38bdf8');
          for (let j = 0; j < HAIR_NODE_COUNT; j++) {
            this.hair[j].x = px;
            this.hair[j].y = py - 3;
          }
          break;
        }
        default:
          break;
      }
    }
  }

  private updateHair(
    anchorX: number,
    anchorY: number,
    facing: -1 | 1,
    vx: number,
    vy: number,
    dashing: boolean,
    dashDirX: number,
    dashDirY: number,
    dt: number,
  ): void {
    const h0 = this.hair[0];
    h0.x = anchorX - facing * 1;
    h0.y = anchorY;

    // Hair streams strictly behind -dashDir during dash, and clearly upward on fast fall
    let windX: number;
    let windY: number;
    if (dashing) {
      windX = -dashDirX * 3.4;
      windY = -dashDirY * 3.4;
    } else if (vy > 130) {
      windX = -facing * 1.1 - vx * 0.01;
      windY = -2.4 - (vy - 130) * 0.012;
    } else {
      windX = -facing * 2.1 - vx * 0.012;
      windY = 1.1 - vy * 0.009;
    }

    for (let i = 1; i < HAIR_NODE_COUNT; i++) {
      const prev = this.hair[i - 1];
      const curr = this.hair[i];
      const targetX = prev.x + windX * 0.72;
      const targetY = prev.y + windY * 0.72 + Math.sin(this.simTime * 8 + i * 0.9) * 0.32;

      curr.x += (targetX - curr.x) * Math.min(1, dt * 28);
      curr.y += (targetY - curr.y) * Math.min(1, dt * 28);

      const dx = curr.x - prev.x;
      const dy = curr.y - prev.y;
      const dist = Math.hypot(dx, dy);
      const maxDist = 2.4;
      if (dist > maxDist && dist > 0.0001) {
        const s = maxDist / dist;
        curr.x = prev.x + dx * s;
        curr.y = prev.y + dy * s;
      }
    }
  }

  private spawnParticle(
    x: number,
    y: number,
    vx: number,
    vy: number,
    life: number,
    size: number,
    color: string,
    gravity: number,
  ): void {
    const pt = this.particles[this.particleCursor];
    this.particleCursor = (this.particleCursor + 1) % PARTICLE_POOL_SIZE;
    pt.active = true;
    pt.x = x;
    pt.y = y;
    pt.vx = vx;
    pt.vy = vy;
    pt.life = life;
    pt.maxLife = life;
    pt.size = size;
    pt.color = color;
    pt.gravity = gravity;
  }

  private spawnAfterimage(
    x: number,
    y: number,
    w: number,
    h: number,
    facing: -1 | 1,
    scaleX: number,
    scaleY: number,
    color: string,
    isFirst: boolean,
  ): void {
    const ai = this.afterimages[this.afterimageCursor];
    this.afterimageCursor = (this.afterimageCursor + 1) % AFTERIMAGE_POOL_SIZE;
    ai.active = true;
    ai.x = x;
    ai.y = y;
    ai.w = w;
    ai.h = h;
    ai.facing = facing;
    ai.life = 0.2;
    ai.maxLife = 0.2;
    ai.scaleX = scaleX;
    ai.scaleY = scaleY;
    ai.color = color;
    ai.isFirst = isFirst;
    ai.hx0 = this.hair[0].x;
    ai.hy0 = this.hair[0].y;
    ai.hx1 = this.hair[2].x;
    ai.hy1 = this.hair[2].y;
    ai.hx2 = this.hair[4].x;
    ai.hy2 = this.hair[4].y;
  }

  private spawnShockwave(
    x: number,
    y: number,
    dirX: number,
    dirY: number,
    directional: boolean,
    maxRadius: number,
    life: number,
    color: string,
  ): void {
    const sw = this.shockwaves[this.shockwaveCursor];
    this.shockwaveCursor = (this.shockwaveCursor + 1) % SHOCKWAVE_POOL_SIZE;
    sw.active = true;
    sw.x = x;
    sw.y = y;
    sw.dirX = dirX;
    sw.dirY = dirY;
    sw.directional = directional;
    sw.radius = 2;
    sw.maxRadius = maxRadius;
    sw.life = life;
    sw.maxLife = life;
    sw.color = color;
  }

  /** Resize display canvas to crisp DPR-aware dimensions */
  public resize(cssWidth: number, cssHeight: number): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.max(GAME_WIDTH, Math.round(cssWidth * dpr));
    const targetH = Math.max(GAME_HEIGHT, Math.round(cssHeight * dpr));
    if (this.displayCanvas.width !== targetW || this.displayCanvas.height !== targetH) {
      this.displayCanvas.width = targetW;
      this.displayCanvas.height = targetH;
    }
  }

  /** Render the current simulation snapshot with interpolation factor `alpha` in [0, 1] */
  public render(
    snapshot: WorldSnapshot,
    alpha: number,
    debugOverlay: boolean,
    config?: PhysicsConfig,
  ): void {
    const ctx = this.bufCtx;
    const out = this.displayCtx;
    if (!ctx || !out) return;

    if (this.bakedRoomId !== snapshot.roomId) {
      this.onRoomLoaded(snapshot.room, snapshot);
    }

    const pal = THEME_PALETTES[snapshot.room.theme] ?? THEME_PALETTES.summit;
    const backdrop = this.bakedBackdrops[snapshot.room.theme];
    const t = this.simTime;
    const p = snapshot.player;
    const maxStamina = snapshot.maxStamina || config?.climbMaxStamina || 110;

    ctx.imageSmoothingEnabled = false;

    // Dark overscan edge fill so shake never reveals unpainted canvas
    ctx.fillStyle = pal.tileDark;
    ctx.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT);

    // Pure integer-snapped directional screen shake on 320x180 logical canvas (zero swimming)
    const shakeX = Math.round(snapshot.shakeOffset.x);
    const shakeY = Math.round(snapshot.shakeOffset.y);
    ctx.save();
    ctx.translate(shakeX, shakeY);

    // 1. Overscanned parallax backdrop with subtle player-coupled shift + drifting mist
    const parallaxX = Math.round(((p.x / GAME_WIDTH) - 0.5) * -4);
    const parallaxY = Math.round(((p.y / GAME_HEIGHT) - 0.5) * -2);
    if (backdrop) {
      ctx.drawImage(
        backdrop,
        -BACKDROP_OVERSCAN + parallaxX,
        -BACKDROP_OVERSCAN + parallaxY,
      );
    } else {
      ctx.fillStyle = pal.skyMid;
      ctx.fillRect(-BACKDROP_OVERSCAN, -BACKDROP_OVERSCAN, GAME_WIDTH + 12, GAME_HEIGHT + 12);
    }

    // Subtle drifting mist bands across mountain silhouettes
    ctx.fillStyle = pal.mistColor;
    const mistDrift = Math.round((t * 7) % GAME_WIDTH);
    ctx.fillRect(-mistDrift, 118, GAME_WIDTH, 10);
    ctx.fillRect(GAME_WIDTH - mistDrift, 118, GAME_WIDTH, 10);
    ctx.fillRect(-((mistDrift * 2) % GAME_WIDTH), 146, GAME_WIDTH, 14);
    ctx.fillRect(GAME_WIDTH - ((mistDrift * 2) % GAME_WIDTH), 146, GAME_WIDTH, 14);

    // 2. Far background snowfall (behind tiles)
    ctx.fillStyle = pal.snowColor;
    for (let i = 0; i < SNOW_COUNT; i++) {
      const sf = this.snow[i];
      if (sf.foreground) continue;
      ctx.globalAlpha = 0.34;
      ctx.fillRect(Math.round(sf.x), Math.round(sf.y), sf.size, sf.size);
    }
    ctx.globalAlpha = 1;

    // 3. Exit portals
    const exits = snapshot.room.exits;
    for (let i = 0; i < exits.length; i++) {
      const ex = exits[i];
      drawExitPortal(ctx, ex.x, ex.y, ex.w, ex.h, pal, t);
    }

    // 4. Pre-baked static tiles
    if (this.bakedTiles) {
      ctx.drawImage(this.bakedTiles, 0, 0);
    }

    // 5. Spikes
    const spikes = snapshot.spikes;
    for (let i = 0; i < spikes.length; i++) {
      const sp = spikes[i];
      drawSpikeStrip(ctx, sp.x, sp.y, sp.w, sp.h, sp.dir, pal);
    }

    // 6. Checkpoints
    const checkpoints = snapshot.checkpoints;
    for (let i = 0; i < checkpoints.length; i++) {
      const cp = checkpoints[i];
      drawCheckpoint(ctx, cp.x, cp.y, cp.activated, t);
    }

    // 7. Crumble blocks
    const crumbles = snapshot.crumbles;
    for (let i = 0; i < crumbles.length; i++) {
      const cb = crumbles[i];
      drawCrumbleBlock(ctx, cb.x, cb.y, cb.w, cb.h, cb.state, t, cb.timer);
    }

    // 8. Zip blocks (interpolated)
    const zips = snapshot.zipBlocks;
    for (let i = 0; i < zips.length; i++) {
      const zb = zips[i];
      let zx = zb.x;
      let zy = zb.y;
      if (this.hasPrevState && i < MAX_ZIP_INTERP) {
        zx = this.prevZipX[i] + (zb.x - this.prevZipX[i]) * alpha;
        zy = this.prevZipY[i] + (zb.y - this.prevZipY[i]) * alpha;
      }
      drawZipBlock(
        ctx,
        zb.startX,
        zb.startY,
        zb.endX,
        zb.endY,
        zx,
        zy,
        zb.w,
        zb.h,
        zb.state,
        zb.timer,
      );
    }

    // 9. Springs
    const springs = snapshot.springs;
    for (let i = 0; i < springs.length; i++) {
      const sp = springs[i];
      drawSpring(ctx, sp.x, sp.y, sp.dir, sp.bounceTimer);
    }

    // 10. Dash crystals
    const crystals = snapshot.crystals;
    for (let i = 0; i < crystals.length; i++) {
      const cr = crystals[i];
      drawCrystal(ctx, cr.x, cr.y, cr.active, t, cr.respawnTimer);
    }

    // 11. Strawberries (collected/persisted berries render as ghostly blue at home)
    const berries = snapshot.berries;
    for (let i = 0; i < berries.length; i++) {
      const b = berries[i];
      const isGhost = this.persistedBerries !== null && this.persistedBerries.has(b.id);
      const bx = b.state === 'collected' ? b.homeX : b.x;
      const by = b.state === 'collected' ? b.homeY : b.y;
      drawBerry(ctx, bx, by, b.winged, b.state === 'collected', t, isGhost);
    }

    // 12. Dash afterimages (crisp head+hair+body ghosts)
    for (let i = 0; i < AFTERIMAGE_POOL_SIZE; i++) {
      const ai = this.afterimages[i];
      if (!ai.active) continue;
      const frac = ai.life / ai.maxLife;
      ctx.save();
      ctx.globalAlpha = frac * (ai.isFirst ? 0.78 : 0.52);
      const tint = ai.isFirst && frac > 0.75 ? '#ffffff' : ai.color;
      this.drawPlayerSilhouette(ctx, ai, tint);
      ctx.restore();
    }

    // 13. Player (interpolated) + death freeze flash
    const interpX = this.hasPrevState
      ? this.prevPlayerX + (p.x - this.prevPlayerX) * alpha
      : p.x;
    const interpY = this.hasPrevState
      ? this.prevPlayerY + (p.y - this.prevPlayerY) * alpha
      : p.y;
    const hairOffsetX = interpX - p.x;
    const hairOffsetY = interpY - p.y;

    const isLowStam =
      snapshot.telemetry.lowStamina &&
      (!p.onGround || p.state === 'climb' || p.state === 'wallslide');
    const isDucking = snapshot.telemetry.ducking;

    if (p.state !== 'dead') {
      this.drawPlayer(
        ctx,
        interpX,
        interpY,
        hairOffsetX,
        hairOffsetY,
        p.w,
        p.h,
        p.facing,
        p.dashes,
        p.state,
        p.wallDir,
        p.onGround,
        p.vy,
        p.stamina,
        maxStamina,
        isLowStam,
        isDucking,
        false,
      );
    } else if (snapshot.deathPhase === 'freeze' || snapshot.hitstopFrames > 0) {
      // Death freeze flash: solid white silhouette right before bursting into 8 orbs
      this.drawPlayer(
        ctx,
        p.x,
        p.y,
        0,
        0,
        p.w,
        p.h,
        p.facing,
        p.dashes,
        p.state,
        p.wallDir,
        p.onGround,
        p.vy,
        p.stamina,
        maxStamina,
        false,
        isDucking,
        true,
      );
    }

    // 14. 8-orb Celeste death ring & inward respawn reform (synced to snapshot.deathPhase)
    const deathColor = snapshot.deathDashes > 0 ? '#f43f5e' : '#38bdf8';
    if (snapshot.deathPhase === 'burst') {
      this.drawDeathOrbs(
        ctx,
        snapshot.deathPos.x,
        snapshot.deathPos.y,
        snapshot.deathProgress,
        deathColor,
        false,
      );
    } else if (snapshot.deathPhase === 'reform') {
      this.drawDeathOrbs(
        ctx,
        snapshot.respawnPoint.x,
        snapshot.respawnPoint.y - p.h * 0.5,
        snapshot.deathProgress,
        '#e63946',
        true,
      );
    } else if (this.reformTimer > 0) {
      const prog = 1 - this.reformTimer / this.reformMax;
      this.drawDeathOrbs(ctx, this.reformTargetX, this.reformTargetY, prog, '#e63946', true);
    }

    // 15. Directional & radial shockwaves
    for (let i = 0; i < SHOCKWAVE_POOL_SIZE; i++) {
      const sw = this.shockwaves[i];
      if (!sw.active) continue;
      ctx.save();
      ctx.globalAlpha = (sw.life / sw.maxLife) * 0.82;
      ctx.strokeStyle = sw.color;
      ctx.lineWidth = 1;
      const sx = Math.round(sw.x);
      const sy = Math.round(sw.y);
      const r = Math.max(2, Math.round(sw.radius));
      if (sw.directional) {
        const ang = Math.atan2(sw.dirY, sw.dirX);
        ctx.translate(sx, sy);
        ctx.rotate(ang);
        ctx.beginPath();
        ctx.ellipse(0, 0, Math.max(2, Math.round(r * 0.45)), r, 0, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 16. Particles
    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
      const pt = this.particles[i];
      if (!pt.active) continue;
      ctx.globalAlpha = Math.min(1, (pt.life / pt.maxLife) * 1.3);
      ctx.fillStyle = pt.color;
      ctx.fillRect(Math.round(pt.x), Math.round(pt.y), pt.size, pt.size);
    }
    ctx.globalAlpha = 1;

    // 17. Foreground snowfall (in front of tiles for depth)
    ctx.fillStyle = pal.snowColor;
    for (let i = 0; i < SNOW_COUNT; i++) {
      const sf = this.snow[i];
      if (!sf.foreground) continue;
      ctx.globalAlpha = 0.62;
      ctx.fillRect(Math.round(sf.x), Math.round(sf.y), sf.size, sf.size);
    }
    ctx.globalAlpha = 1;

    // 18. Feel Debug Overlay
    if (debugOverlay) {
      this.drawDebugOverlay(ctx, snapshot, interpX, interpY);
    }

    ctx.restore();

    // 19. Fast Celeste iris wipe during death/reform & quick curtain wipe on room change
    if (snapshot.deathPhase === 'burst' && snapshot.deathProgress > 0.55) {
      const wipeFrac = (snapshot.deathProgress - 0.55) / 0.45;
      this.drawIrisWipe(ctx, snapshot.deathPos.x, snapshot.deathPos.y, 1 - wipeFrac);
    } else if (snapshot.deathPhase === 'reform') {
      this.drawIrisWipe(
        ctx,
        snapshot.respawnPoint.x,
        snapshot.respawnPoint.y - p.h * 0.5,
        snapshot.deathProgress,
      );
    } else if (this.reformTimer > 0) {
      const openFrac = 1 - this.reformTimer / this.reformMax;
      this.drawIrisWipe(ctx, this.reformTargetX, this.reformTargetY, openFrac);
    }

    if (this.roomWipeTimer > 0) {
      const f = this.roomWipeTimer / this.roomWipeMax;
      const bandW = Math.ceil(GAME_WIDTH * f);
      ctx.fillStyle = '#050814';
      ctx.fillRect(GAME_WIDTH - bandW, 0, bandW, GAME_HEIGHT);
    }

    // 20. Blit logical 320x180 buffer to display canvas with crisp pixel-art scaling (ZERO subpixel swim)
    out.imageSmoothingEnabled = false;
    out.fillStyle = '#050814';
    out.fillRect(0, 0, this.displayCanvas.width, this.displayCanvas.height);

    const sx = this.displayCanvas.width / GAME_WIDTH;
    const sy = this.displayCanvas.height / GAME_HEIGHT;
    const scale = Math.min(sx, sy);
    const drawW = Math.floor(GAME_WIDTH * scale);
    const drawH = Math.floor(GAME_HEIGHT * scale);
    const offsetX = Math.floor((this.displayCanvas.width - drawW) * 0.5);
    const offsetY = Math.floor((this.displayCanvas.height - drawH) * 0.5);

    out.drawImage(
      this.bufCanvas,
      0,
      0,
      GAME_WIDTH,
      GAME_HEIGHT,
      offsetX,
      offsetY,
      drawW,
      drawH,
    );
  }

  private drawDeathOrbs(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    prog: number,
    color: string,
    inward: boolean,
  ): void {
    const ease = 1 - (1 - prog) * (1 - prog) * (1 - prog);
    const dist = inward ? (1 - ease) * 30 : 4 + ease * 34;
    const spin = prog * 0.9;
    const size = inward ? Math.max(2, Math.round(2 + prog * 2)) : Math.max(1, Math.round(4 * (1 - prog * 0.75)));

    for (let i = 0; i < DEATH_ORB_COUNT; i++) {
      const a = (i / DEATH_ORB_COUNT) * Math.PI * 2 + spin;
      const ox = Math.round(cx + Math.cos(a) * dist);
      const oy = Math.round(cy + Math.sin(a) * dist);
      const half = Math.floor(size * 0.5);

      // 1px dark outline + colored orb + bright core
      ctx.fillStyle = '#090d1a';
      ctx.fillRect(ox - half - 1, oy - half, size + 2, size);
      ctx.fillRect(ox - half, oy - half - 1, size, size + 2);
      ctx.fillStyle = color;
      ctx.fillRect(ox - half, oy - half, size, size);
      if (size >= 3) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(ox - half, oy - half, 1, 1);
      }
    }
  }

  private drawIrisWipe(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    openRatio: number,
  ): void {
    const clamped = Math.max(0, Math.min(1, openRatio));
    const maxR = Math.hypot(GAME_WIDTH, GAME_HEIGHT) * 0.75;
    const r = clamped * maxR;
    ctx.save();
    ctx.fillStyle = '#050814';
    ctx.beginPath();
    ctx.rect(0, 0, GAME_WIDTH, GAME_HEIGHT);
    ctx.arc(Math.round(cx), Math.round(cy), Math.max(0, r), 0, Math.PI * 2, true);
    ctx.fill('evenodd');
    ctx.restore();
  }

  private drawPlayerSilhouette(
    ctx: CanvasRenderingContext2D,
    ai: Afterimage,
    color: string,
  ): void {
    ctx.fillStyle = color;
    // Hair puffs
    ctx.fillRect(Math.round(ai.hx0) - 2, Math.round(ai.hy0) - 2, 5, 5);
    ctx.fillRect(Math.round(ai.hx1) - 2, Math.round(ai.hy1) - 2, 4, 4);
    ctx.fillRect(Math.round(ai.hx2) - 1, Math.round(ai.hy2) - 1, 3, 3);

    // Head + body silhouette
    const cx = Math.round(ai.x + ai.w * 0.5);
    const by = Math.round(ai.y + ai.h);
    ctx.save();
    ctx.translate(cx, by);
    ctx.scale(ai.scaleX, ai.scaleY);
    ctx.fillRect(-3, -11, 6, 4);
    ctx.fillRect(-4, -7, 8, 4);
    ctx.fillRect(-3, -3, 2, 3);
    ctx.fillRect(1, -3, 2, 3);
    ctx.restore();
  }

  private drawPlayer(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    hairOffsetX: number,
    hairOffsetY: number,
    w: number,
    h: number,
    facing: -1 | 1,
    dashes: number,
    state: string,
    wallDir: -1 | 0 | 1,
    onGround: boolean,
    vy: number,
    stamina: number,
    maxStamina: number,
    lowStamina: boolean,
    ducking: boolean,
    deathFlash: boolean,
  ): void {
    const lowFlash = lowStamina && (Math.floor(this.simTime * 22) & 1) === 0;

    const hairMain = deathFlash
      ? '#ffffff'
      : this.hairFlashFrames > 0
        ? '#ffffff'
        : lowFlash
          ? '#ef4444'
          : dashes > 0
            ? '#e63946'
            : '#38bdf8';
    const hairHi = deathFlash
      ? '#ffffff'
      : this.hairFlashFrames > 0
        ? '#ffffff'
        : lowFlash
          ? '#fca5a5'
          : dashes > 0
            ? '#ff758f'
            : '#bae6fd';

    // Hair chain (locked to interpolated body offset for silky 120/144/240Hz rendering)
    for (let i = HAIR_NODE_COUNT - 1; i >= 0; i--) {
      const node = this.hair[i];
      const r = HAIR_RADII[i];
      const d = Math.max(2, Math.round(r * 2));
      const nx = Math.round(node.x + hairOffsetX - d * 0.5);
      const ny = Math.round(node.y + hairOffsetY - d * 0.5);
      ctx.fillStyle = '#090d1a';
      ctx.fillRect(nx - 1, ny, d + 2, d);
      ctx.fillRect(nx, ny - 1, d, d + 2);
      ctx.fillStyle = hairMain;
      ctx.fillRect(nx, ny, d, d);
      if (i <= 1) {
        ctx.fillStyle = hairHi;
        ctx.fillRect(nx, ny, Math.max(1, d - 1), 1);
      }
    }

    // Body anchored at feet-center with squash & stretch + subtle idle breathing
    const cx = Math.round(x + w * 0.5);
    const by = Math.round(y + h);
    const idleBob = onGround && this.runCycle === 0 && !ducking && state === 'normal'
      ? Math.sin(this.simTime * 4) > 0.65 ? 1 : 0
      : 0;

    ctx.save();
    ctx.translate(cx, by);
    ctx.scale(this.scaleX, this.scaleY);

    if (ducking) {
      // Crouched / ducking pose (6px tall silhouette with 1px dark outline)
      ctx.fillStyle = '#090d1a';
      ctx.fillRect(-5, -7, 10, 7);
      ctx.fillStyle = deathFlash ? '#ffffff' : lowFlash ? '#f87171' : '#2563eb';
      ctx.fillRect(-4, -4, 8, 3);
      ctx.fillStyle = '#fde2c8';
      ctx.fillRect(-3, -6, 6, 3);
      ctx.fillStyle = hairMain;
      ctx.fillRect(-4, -7, 8, 2);
      ctx.fillStyle = '#090d1a';
      ctx.fillRect(facing > 0 ? 1 : -2, -5, 1, 1);
      ctx.restore();
      return;
    }

    // 1px dark silhouette outline around body & head for high contrast against dark tiles
    ctx.fillStyle = '#090d1a';
    ctx.fillRect(-5, -8 + idleBob, 10, 6);
    ctx.fillRect(-4, -12 + idleBob, 8, 5);
    ctx.fillRect(-4, -3, 8, 3);

    // Legs (pose-aware: stride on run, tucked on jump rise, splayed on fall)
    ctx.fillStyle = deathFlash ? '#ffffff' : '#1e293b';
    if (!onGround && state !== 'climb' && state !== 'wallslide') {
      if (vy < -20) {
        // Tucked legs while rising
        ctx.fillRect(-3, -3, 2, 2);
        ctx.fillRect(1, -2, 2, 2);
      } else {
        // Splayed legs while falling / dashing
        ctx.fillRect(-4, -3, 2, 3);
        ctx.fillRect(2, -3, 2, 3);
      }
    } else {
      const stride = this.runCycle > 0 ? Math.round(Math.sin(this.runCycle) * 1.5) : 0;
      ctx.fillRect(-3 + stride, -3, 2, 3);
      ctx.fillRect(1 - stride, -3, 2, 3);
    }

    // Jacket torso (deep indigo Celeste jacket, flashes crimson on low stamina)
    ctx.fillStyle = deathFlash ? '#ffffff' : lowFlash ? '#f87171' : '#2563eb';
    ctx.fillRect(-4, -7 + idleBob, 8, 4);
    ctx.fillStyle = deathFlash ? '#ffffff' : lowFlash ? '#ef4444' : '#1d4ed8';
    ctx.fillRect(-4, -4 + idleBob, 8, 1);

    // Backpack accent (opposite facing)
    ctx.fillStyle = deathFlash ? '#ffffff' : '#92400e';
    ctx.fillRect(facing > 0 ? -5 : 3, -7 + idleBob, 2, 4);

    // Wall-slide / climb reaching arm
    if ((state === 'climb' || state === 'wallslide') && wallDir !== 0) {
      ctx.fillStyle = deathFlash ? '#ffffff' : '#fde2c8';
      ctx.fillRect(wallDir > 0 ? 3 : -4, -9 + idleBob, 2, 2);
    }

    // Head & face
    ctx.fillStyle = deathFlash ? '#ffffff' : '#fde2c8';
    ctx.fillRect(-3, -11 + idleBob, 6, 4);

    // Hair bangs on top of head
    ctx.fillStyle = hairMain;
    ctx.fillRect(-4, -12 + idleBob, 8, 2);
    ctx.fillStyle = hairHi;
    ctx.fillRect(-3, -12 + idleBob, 5, 1);

    // Expressive eyes
    if (!deathFlash) {
      ctx.fillStyle = '#090d1a';
      const eyeX = facing > 0 ? 1 : -2;
      ctx.fillRect(eyeX, -10 + idleBob, 1, 2);
      ctx.fillRect(eyeX - facing * 2, -10 + idleBob, 1, 2);
    }

    ctx.restore();

    // Stamina micro-bar scaled by actual config.climbMaxStamina
    if (state === 'climb' || stamina < maxStamina * 0.85) {
      const ratio = Math.max(0, Math.min(1, stamina / Math.max(1, maxStamina)));
      const bx = Math.round(x - 1);
      const byBar = Math.round(y - 5);
      ctx.fillStyle = 'rgba(9, 13, 26, 0.8)';
      ctx.fillRect(bx, byBar, 10, 2);
      ctx.fillStyle = ratio > 0.35 ? '#4ade80' : ratio > 0.18 ? '#facc15' : '#f43f5e';
      ctx.fillRect(bx, byBar, Math.round(10 * ratio), 2);
    }
  }

  private drawDebugOverlay(
    ctx: CanvasRenderingContext2D,
    snapshot: WorldSnapshot,
    px: number,
    py: number,
  ): void {
    const p = snapshot.player;
    const tel = snapshot.telemetry;

    // Spike hurtboxes
    ctx.strokeStyle = 'rgba(244, 63, 94, 0.85)';
    ctx.lineWidth = 1;
    for (let i = 0; i < snapshot.spikes.length; i++) {
      const hb = snapshot.spikes[i].hurtbox;
      ctx.strokeRect(hb.x + 0.5, hb.y + 0.5, hb.w - 1, hb.h - 1);
    }

    // Exit triggers
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.7)';
    for (let i = 0; i < snapshot.room.exits.length; i++) {
      const ex = snapshot.room.exits[i];
      ctx.strokeRect(ex.x + 0.5, ex.y + 0.5, ex.w - 1, ex.h - 1);
    }

    // Player hitbox
    ctx.strokeStyle = tel.apexActive ? '#fde047' : '#4ade80';
    ctx.strokeRect(Math.round(px) + 0.5, Math.round(py) + 0.5, p.w - 1, p.h - 1);

    // Apex half-gravity ring
    if (tel.apexActive) {
      ctx.strokeStyle = '#fde047';
      ctx.beginPath();
      ctx.arc(px + p.w * 0.5, py + p.h * 0.5, 9, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Velocity vector
    const cx = px + p.w * 0.5;
    const cy = py + p.h * 0.5;
    const vxEnd = cx + p.vx * 0.12;
    const vyEnd = cy + p.vy * 0.12;
    ctx.strokeStyle = '#facc15';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(vxEnd, vyEnd);
    ctx.stroke();
    ctx.fillStyle = '#facc15';
    ctx.fillRect(Math.round(vxEnd) - 1, Math.round(vyEnd) - 1, 2, 2);

    // Corner-correction nudge highlight flash
    if (this.nudgeFlashTimer > 0) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, this.nudgeFlashTimer / 12);
      ctx.strokeStyle = '#f0abfc';
      ctx.strokeRect(this.nudgeX - 1.5, this.nudgeY - 1.5, p.w + 3, p.h + 3);
      ctx.fillStyle = '#f0abfc';
      ctx.font = '6px monospace';
      const sign = this.nudgePx > 0 ? '+' : '';
      ctx.fillText(
        `NUDGE ${this.nudgeAxis.toUpperCase()}${sign}${this.nudgePx}px`,
        Math.max(2, Math.min(GAME_WIDTH - 48, Math.round(this.nudgeX) - 10)),
        Math.max(8, Math.round(this.nudgeY) - 4),
      );
      ctx.restore();
    }
  }
}
