// Main application entry point: fixed 60Hz deterministic loop with rAF delta-snapping,
// render interpolation, keyboard SOCD + Hold/Toggle Grab wiring, audio foley, HUD, Feel Debug HUD, and window.__GAME__ API.

import './style.css';
import { SoundSynth } from './audio/synth';
import {
  DEFAULT_ROOM_ID,
  ROOMS,
  getDifficultyForRoom,
  getDifficultyInfo,
  getRoomById,
  getRoomsByDifficulty,
  type DifficultyId,
} from './levels';
import { GameRenderer } from './render/renderer';
import { DEFAULT_PHYSICS_CONFIG } from './sim/config';
import { InputProcessor, createEmptyRawInput, type InputAction } from './sim/input';
import {
  FIXED_DT,
  type FrameTelemetry,
  type PhysicsConfig,
  type PlayerRuntime,
  type RawInput,
  type Vec2,
  type WorldSnapshot,
} from './sim/types';
import {
  GameHud,
  getFeelProfile,
  loadPersistedSave,
  persistSave,
  type FeelProfileId,
  type GrabMode,
} from './ui/hud';
import { TuningPanel } from './ui/tuning-panel';
import { World } from './sim/world';

const SNAP_TARGETS = [1 / 60, 1 / 120, 1 / 144, 1 / 240];
const SNAP_EPSILON = 0.0015;
const MAX_TELEMETRY_LOG = 1800;

function snapDelta(dt: number): number {
  if (dt <= 0) return 0;
  const clamped = Math.min(dt, 0.1);
  for (let i = 0; i < SNAP_TARGETS.length; i++) {
    const target = SNAP_TARGETS[i];
    if (Math.abs(clamped - target) <= SNAP_EPSILON) {
      return target;
    }
  }
  return clamped;
}

function cloneTelemetry(t: FrameTelemetry): FrameTelemetry {
  return {
    tick: t.tick,
    pos: { x: t.pos.x, y: t.pos.y },
    vel: { x: t.vel.x, y: t.vel.y },
    state: t.state,
    facing: t.facing,
    stamina: t.stamina,
    lowStamina: t.lowStamina,
    ducking: t.ducking,
    dashes: t.dashes,
    onGround: t.onGround,
    wallDir: t.wallDir,
    coyoteTimer: t.coyoteTimer,
    jumpBufferTimer: t.jumpBufferTimer,
    dashBufferTimer: t.dashBufferTimer,
    apexActive: t.apexActive,
    cornerNudge: t.cornerNudge ? { axis: t.cornerNudge.axis, px: t.cornerNudge.px } : null,
    hitstopFrames: t.hitstopFrames,
    shake: { x: t.shake.x, y: t.shake.y },
    deathPhase: t.deathPhase,
    deathProgress: t.deathProgress,
    deathPos: { x: t.deathPos.x, y: t.deathPos.y },
    deathDashes: t.deathDashes,
    events: t.events.length > 0 ? t.events.map((e) => ({ ...e })) : [],
  };
}

export interface GameSwarmAPI {
  step: (frames: number, inputOverride?: Partial<RawInput>) => FrameTelemetry;
  setInput: (input: Partial<RawInput> | null) => void;
  getTelemetry: () => FrameTelemetry;
  getTelemetryLog: () => FrameTelemetry[];
  clearTelemetryLog: () => void;
  getPhysicsConfig: () => PhysicsConfig;
  setPhysicsConfig: (partial: Partial<PhysicsConfig>) => PhysicsConfig;
  loadRoom: (roomId: string, spawnOverride?: Vec2) => boolean;
  setDifficulty: (diffId: DifficultyId) => boolean;
  getDifficulty: () => DifficultyId;
  teleport: (x: number, y: number, resetEntities?: boolean) => void;
  resetRoom: () => void;
  getSnapshot: () => WorldSnapshot;
  setPaused: (paused: boolean) => void;
  setTimeScale: (scale: number) => void;
  setDebugHud: (open: boolean) => void;
  setGrabMode: (mode: GrabMode) => void;
  setInterpolation: (enabled: boolean) => void;
  getInterpolation: () => boolean;
  setFeelProfile: (id: FeelProfileId) => void;
}

declare global {
  interface Window {
    __GAME__?: GameSwarmAPI;
  }
}

function bootstrap(): void {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
  const uiRoot = document.getElementById('ui-root') as HTMLElement | null;
  if (!canvas || !uiRoot) return;

  const save = loadPersistedSave();
  const collectedSet = new Set<string>(save.collectedBerries);

  const initialRoom = getRoomById(save.currentRoomId) ?? getRoomById(DEFAULT_ROOM_ID) ?? ROOMS[0];
  const world = new World(initialRoom);
  const input = new InputProcessor();
  const renderer = new GameRenderer(canvas);
  const audio = new SoundSynth();

  let paused = false;
  let timeScale = 1;
  let renderInterpolation = false;
  let currentFeelProfile: FeelProfileId = save.feelProfile;
  let accumulator = 0;
  let lastRafTime = performance.now();
  let runElapsedMs = 0;
  let syntheticInput: RawInput | null = null;
  let grabMode: GrabMode = save.grabMode;
  let prevPlayerState = 'normal';
  let footstepCooldown = 0;
  let movedFrames = 0;
  const telemetryLog: FrameTelemetry[] = [];

  const handleResize = (): void => {
    renderer.resize(window.innerWidth, window.innerHeight);
  };
  handleResize();
  window.addEventListener('resize', handleResize);

  const applyGrabMode = (mode: GrabMode): void => {
    grabMode = mode;
    save.grabMode = mode;
    persistSave(save);
    input.setGrabMode(mode);
    hud.setGrabMode(grabMode, input.isGrabLatched());
  };

  const setRenderInterpolation = (enabled: boolean): void => {
    renderInterpolation = enabled;
    tuningPanel.setInterpolationUI(enabled);
  };

  const applyFeelProfile = (id: FeelProfileId, persist = true): void => {
    const profile = getFeelProfile(id);
    currentFeelProfile = profile.id;
    world.setConfig({ ...DEFAULT_PHYSICS_CONFIG, ...profile.overrides });
    setRenderInterpolation(profile.renderInterpolation);
    hud.setFeelProfile(profile.id);
    tuningPanel.syncSliders(world.getConfig());
    if (persist) {
      save.feelProfile = profile.id;
      persistSave(save);
    }
  };

  const buildFeelReport = (): string => {
    const profile = getFeelProfile(currentFeelProfile);
    const cfg = world.getConfig();
    const roomId = world.getSnapshot().roomId;
    const diffId = getDifficultyForRoom(roomId);
    return (
      `Feel Profile: ${profile.label} | diff=${diffId} | interp=${renderInterpolation ? 'ON' : 'OFF'} | ` +
      `stopDecel=${cfg.stopDecel} groundAccel=${cfg.groundAccel} dashFreeze=${cfg.dashFreezeFrames}f ` +
      `jumpBuf=${cfg.jumpBufferFrames}f coyote=${cfg.coyoteFrames}f | grab=${grabMode} | room=${roomId}`
    );
  };

  const loadRoomById = (roomId: string, spawnOverride?: Vec2, withWipe = false): boolean => {
    const target = getRoomById(roomId);
    if (!target) return false;
    world.loadRoom(target, spawnOverride);
    const snap = world.getSnapshot();
    renderer.onRoomLoaded(target, snap);
    if (withWipe) {
      renderer.triggerRoomWipe();
    }
    audio.setWallSlide(false);
    audio.resetCrystalChain();
    save.currentRoomId = target.id;
    persistSave(save);
    const diff = getDifficultyForRoom(target.id);
    hud.setDifficulty(diff);
    const diffRooms = getRoomsByDifficulty(diff);
    if (diff !== 'gym' && diffRooms[0]?.id === target.id && !spawnOverride) {
      runElapsedMs = 0;
    }
    return true;
  };

  const selectDifficulty = (diffId: DifficultyId, withWipe = true): boolean => {
    const diffRooms = getRoomsByDifficulty(diffId);
    if (diffRooms.length === 0) return false;
    hud.setDifficulty(diffId);
    const ok = loadRoomById(diffRooms[0].id, undefined, withWipe);
    if (ok && withWipe) {
      hud.showToast(getDifficultyInfo(diffId).label);
    }
    return ok;
  };

  const resetCurrentRoom = (): void => {
    world.respawn();
    const snap = world.getSnapshot();
    renderer.capturePrevState(snap);
    audio.setWallSlide(false);
    audio.resetCrystalChain();
  };

  const toggleMute = (): void => {
    audio.unlock();
    const m = audio.toggleMute();
    hud.setMuted(m);
  };

  const setDebugOpen = (open: boolean): void => {
    tuningPanel.setOpen(open);
    hud.setDebugOpen(open);
  };

  const toggleDebug = (): void => {
    setDebugOpen(!tuningPanel.isOpen());
  };

  const hud = new GameHud(uiRoot, ROOMS, {
    onSelectDifficulty: (diffId) => {
      audio.unlock();
      selectDifficulty(diffId, true);
    },
    onSelectRoom: (roomId) => {
      audio.unlock();
      loadRoomById(roomId, undefined, true);
    },
    onSelectFeelProfile: (id) => {
      audio.unlock();
      applyFeelProfile(id, true);
      hud.showToast(`Switched to ${getFeelProfile(id).label}`);
    },
    onCopyFeelReport: () => buildFeelReport(),
    onToggleMute: toggleMute,
    onToggleDebug: toggleDebug,
    onResetRoom: () => {
      audio.unlock();
      resetCurrentRoom();
    },
    onToggleGrabMode: () => {
      applyGrabMode(grabMode === 'hold' ? 'toggle' : 'hold');
    },
  });
  hud.setMuted(audio.isMuted());
  hud.setBestTime(save.bestTimeMs);
  hud.setGrabMode(grabMode, input.isGrabLatched());

  const tuningPanel = new TuningPanel(uiRoot, {
    getConfig: () => world.getConfig(),
    onChangeConfig: (partial) => {
      world.setConfig(partial);
    },
    onResetConfig: () => {
      applyFeelProfile('A', true);
    },
    onSetTimeScale: (scale) => {
      timeScale = Math.max(0.05, Math.min(4, scale));
    },
    onTogglePause: () => {
      paused = !paused;
      tuningPanel.setPausedUI(paused);
    },
    onStepFrame: () => {
      if (!paused) {
        paused = true;
        tuningPanel.setPausedUI(true);
      }
      stepOnce();
      const snap = world.getSnapshot();
      renderer.render(snap, 1, tuningPanel.isOpen(), world.getConfig());
    },
    onToggleInterpolation: () => {
      setRenderInterpolation(!renderInterpolation);
    },
    onSavePreset: (name, cfg) => {
      save.presets[name] = { ...cfg };
      persistSave(save);
    },
    getSavedPresets: () => save.presets,
  });

  // Initialize renderer with starting room, persisted berries, grab mode, difficulty, and active feel profile
  renderer.setCollectedBerries(collectedSet);
  renderer.onRoomLoaded(initialRoom, world.getSnapshot());
  hud.setDifficulty(getDifficultyForRoom(initialRoom.id));
  applyGrabMode(grabMode);
  applyFeelProfile(currentFeelProfile, false);

  // Advance exactly 1 deterministic 60Hz tick
  const stepOnce = (override?: Partial<RawInput>): FrameTelemetry => {
    const preSnap = world.getSnapshot();
    renderer.capturePrevState(preSnap);

    let frameInput;
    if (override) {
      const merged: RawInput = { ...createEmptyRawInput(), ...override };
      frameInput = input.sample(merged);
    } else if (syntheticInput) {
      frameInput = input.sample(syntheticInput);
    } else {
      frameInput = input.sample();
      if (grabMode === 'toggle') {
        hud.setGrabMode(grabMode, input.isGrabLatched());
      }
    }

    const tel = world.step(frameInput);
    const snap = world.getSnapshot();
    const p = snap.player;

    // Fade bottom control hints smoothly after player has moved ~3 seconds
    if (movedFrames < 200 && (Math.abs(p.vx) > 5 || Math.abs(p.vy) > 5)) {
      movedFrames++;
      if (movedFrames >= 180) {
        hud.fadeControlsHint();
      }
    }

    // Update speedrun timer on chapter rooms (non-gym)
    if (snap.roomId !== 'gym') {
      runElapsedMs += FIXED_DT * 1000;
    }

    // Record telemetry log (capped ring)
    if (telemetryLog.length >= MAX_TELEMETRY_LOG) {
      telemetryLog.shift();
    }
    telemetryLog.push(cloneTelemetry(tel));

    // Audio events + tactile foley (wall-slide hiss, grab pat, snow footsteps)
    audio.handleEvents(tel.events);
    audio.setWallSlide(p.state === 'wallslide' && snap.hitstopFrames === 0);
    if (p.state === 'climb' && prevPlayerState !== 'climb') {
      audio.playGrab();
    }
    prevPlayerState = p.state;

    if (p.onGround && Math.abs(p.vx) > 25 && p.state === 'normal' && snap.hitstopFrames === 0) {
      if (footstepCooldown <= 0) {
        audio.playFootstep();
        footstepCooldown = 14;
      } else {
        footstepCooldown--;
      }
    } else {
      footstepCooldown = 0;
    }

    renderer.stepVisuals(snap, FIXED_DT);

    // Handle persistence & room transitions
    let dirtySave = false;
    for (let i = 0; i < tel.events.length; i++) {
      const ev = tel.events[i];
      if (ev.type === 'berry_collect') {
        if (!collectedSet.has(ev.id)) {
          collectedSet.add(ev.id);
          save.collectedBerries = Array.from(collectedSet);
          dirtySave = true;
        }
      } else if (ev.type === 'death') {
        save.deaths = Math.max(save.deaths + 1, snap.deaths);
        dirtySave = true;
      } else if (ev.type === 'room_clear') {
        if (ev.fromRoomId === 'ch1-7' && runElapsedMs > 0) {
          if (save.bestTimeMs === null || runElapsedMs < save.bestTimeMs) {
            save.bestTimeMs = Math.round(runElapsedMs);
            hud.setBestTime(save.bestTimeMs);
            dirtySave = true;
          }
        }
        const exitDef = snap.room.exits.find((ex) => ex.targetRoomId === ev.toRoomId);
        loadRoomById(ev.toRoomId, exitDef?.targetSpawn, true);
        break;
      }
    }
    if (dirtySave) {
      persistSave(save);
    }

    // Update HUD & Debug HUD
    const latestSnap = world.getSnapshot();
    hud.update(latestSnap, runElapsedMs, collectedSet.size);
    tuningPanel.updateTelemetry(latestSnap.telemetry, world.getConfig());

    return latestSnap.telemetry;
  };

  // Keyboard listeners
  const isTypingTarget = (target: EventTarget | null): boolean => {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  };

  const clearInputs = (): void => {
    input.reset();
    audio.setWallSlide(false);
    hud.setGrabMode(grabMode, false);
  };

  window.addEventListener('keydown', (e) => {
    audio.unlock();

    if (e.code === 'F1' || e.code === 'Backquote') {
      e.preventDefault();
      if (!e.repeat) toggleDebug();
      return;
    }

    if (e.code === 'Escape' && tuningPanel.isOpen()) {
      e.preventDefault();
      setDebugOpen(false);
      return;
    }

    if (isTypingTarget(e.target)) return;

    if (e.code === 'KeyM' && !e.repeat) {
      e.preventDefault();
      toggleMute();
      return;
    }

    if (e.code === 'KeyR' && !e.repeat) {
      e.preventDefault();
      resetCurrentRoom();
      return;
    }

    const bound = input.setKey(e.code, true);
    if (bound) {
      e.preventDefault();
    }
  });

  // Never swallow keyup on typing targets so held keys can never get stuck
  window.addEventListener('keyup', (e) => {
    const bound = input.setKey(e.code, false);
    if (bound && !isTypingTarget(e.target)) {
      e.preventDefault();
    }
  });

  window.addEventListener('focusin', (e) => {
    if (isTypingTarget(e.target)) {
      clearInputs();
    }
  });

  window.addEventListener('blur', () => {
    clearInputs();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      clearInputs();
    } else {
      lastRafTime = performance.now();
      accumulator = 0;
    }
  });

  window.addEventListener(
    'pointerdown',
    () => {
      audio.unlock();
    },
    { passive: true },
  );

  // Main fixed-timestep rAF loop with delta snapping & render interpolation
  const loop = (now: number): void => {
    const rawDt = (now - lastRafTime) / 1000;
    lastRafTime = now;

    if (!paused) {
      const snappedDt = snapDelta(rawDt) * timeScale;
      accumulator += snappedDt;

      let steps = 0;
      while (accumulator >= FIXED_DT && steps < 6) {
        stepOnce();
        accumulator -= FIXED_DT;
        steps++;
      }
      if (steps >= 6) {
        accumulator = 0;
      }
    }

    const alpha =
      paused || !renderInterpolation ? 1 : Math.max(0, Math.min(1, accumulator / FIXED_DT));
    renderer.render(world.getSnapshot(), alpha, tuningPanel.isOpen(), world.getConfig());
    requestAnimationFrame(loop);
  };

  requestAnimationFrame(loop);

  // Expose window.__GAME__ Swarm API for live Helium browser testing
  const api: GameSwarmAPI = {
    step(frames: number, inputOverride?: Partial<RawInput>): FrameTelemetry {
      const count = Math.max(1, Math.floor(frames));
      let last = world.getTelemetry();
      for (let i = 0; i < count; i++) {
        last = stepOnce(inputOverride);
      }
      renderer.render(world.getSnapshot(), 1, tuningPanel.isOpen(), world.getConfig());
      return cloneTelemetry(last);
    },
    setInput(next: Partial<RawInput> | null): void {
      if (!next) {
        syntheticInput = null;
        input.reset();
        return;
      }
      const merged: RawInput = { ...createEmptyRawInput(), ...next };
      syntheticInput = merged;
      const actions: InputAction[] = ['left', 'right', 'up', 'down', 'jump', 'dash', 'grab'];
      for (let i = 0; i < actions.length; i++) {
        const a = actions[i];
        input.setAction(a, merged[a]);
      }
    },
    getTelemetry(): FrameTelemetry {
      return cloneTelemetry(world.getTelemetry());
    },
    getTelemetryLog(): FrameTelemetry[] {
      return telemetryLog.slice();
    },
    clearTelemetryLog(): void {
      telemetryLog.length = 0;
    },
    getPhysicsConfig(): PhysicsConfig {
      return world.getConfig();
    },
    setPhysicsConfig(partial: Partial<PhysicsConfig>): PhysicsConfig {
      world.setConfig(partial);
      const updated = world.getConfig();
      tuningPanel.syncSliders(updated);
      return updated;
    },
    loadRoom(roomId: string, spawnOverride?: Vec2): boolean {
      const ok = loadRoomById(roomId, spawnOverride, false);
      if (ok) {
        renderer.render(world.getSnapshot(), 1, tuningPanel.isOpen(), world.getConfig());
      }
      return ok;
    },
    setDifficulty(diffId: DifficultyId): boolean {
      const ok = selectDifficulty(diffId, false);
      if (ok) {
        renderer.render(world.getSnapshot(), 1, tuningPanel.isOpen(), world.getConfig());
      }
      return ok;
    },
    getDifficulty(): DifficultyId {
      return getDifficultyForRoom(world.getSnapshot().roomId);
    },
    teleport(x: number, y: number, resetEntities = false): void {
      const snap = world.getSnapshot();
      if (resetEntities) {
        world.loadRoom(snap.room, { x, y });
        const next = world.getSnapshot();
        renderer.onRoomLoaded(next.room, next);
        renderer.render(next, 1, tuningPanel.isOpen(), world.getConfig());
        return;
      }
      const p = snap.player as PlayerRuntime;
      p.x = Math.round(x - p.w * 0.5);
      p.y = Math.round(y - p.h);
      p.remX = 0;
      p.remY = 0;
      p.vx = 0;
      p.vy = 0;
      p.state = 'normal';
      p.dashTimer = 0;
      p.deadTimer = 0;
      renderer.capturePrevState(snap);
      renderer.render(snap, 1, tuningPanel.isOpen(), world.getConfig());
    },
    resetRoom(): void {
      resetCurrentRoom();
      renderer.render(world.getSnapshot(), 1, tuningPanel.isOpen(), world.getConfig());
    },
    getSnapshot(): WorldSnapshot {
      return world.getSnapshot();
    },
    setPaused(nextPaused: boolean): void {
      paused = nextPaused;
      tuningPanel.setPausedUI(paused);
    },
    setTimeScale(scale: number): void {
      timeScale = Math.max(0.05, Math.min(4, scale));
      tuningPanel.setTimeScaleUI(timeScale);
    },
    setDebugHud(open: boolean): void {
      setDebugOpen(open);
    },
    setGrabMode(mode: GrabMode): void {
      applyGrabMode(mode);
    },
    setInterpolation(enabled: boolean): void {
      setRenderInterpolation(enabled);
    },
    getInterpolation(): boolean {
      return renderInterpolation;
    },
    setFeelProfile(id: FeelProfileId): void {
      applyFeelProfile(id, true);
    },
  };

  window.__GAME__ = api;
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap);
} else {
  bootstrap();
}
