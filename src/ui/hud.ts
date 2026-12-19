// Minimal HUD overlay + A/B Feel Profile Switcher + Copy Feel Report + localStorage persistence.

import {
  DIFFICULTIES,
  getDifficultyForRoom,
  getRoomsByDifficulty,
  type DifficultyId,
} from '../levels';
import type { PhysicsConfig, RoomData, WorldSnapshot } from '../sim/types';

const SAVE_STORAGE_KEY = 'celeste_summit_save_v1';

export type GrabMode = 'hold' | 'toggle';
export type FeelProfileId = 'A' | 'B' | 'C' | 'D';

export interface FeelProfileDef {
  id: FeelProfileId;
  label: string;
  renderInterpolation: boolean;
  overrides: Partial<PhysicsConfig>;
}

export const FEEL_PROFILES: readonly FeelProfileDef[] = [
  {
    id: 'A',
    label: 'A: Celeste Crisp',
    renderInterpolation: false,
    overrides: {
      stopDecel: 1000,
    },
  },
  {
    id: 'B',
    label: 'B: Celeste Smooth (120Hz+)',
    renderInterpolation: true,
    overrides: {
      stopDecel: 1000,
    },
  },
  {
    id: 'C',
    label: 'C: Ultra-Snappy',
    renderInterpolation: false,
    overrides: {
      stopDecel: 1200,
      groundAccel: 1150,
      dashFreezeFrames: 2,
      jumpBufferFrames: 7,
      coyoteFrames: 7,
    },
  },
  {
    id: 'D',
    label: 'D: Legacy (v1)',
    renderInterpolation: true,
    overrides: {
      stopDecel: 400,
    },
  },
];

export function getFeelProfile(id: FeelProfileId): FeelProfileDef {
  return FEEL_PROFILES.find((p) => p.id === id) ?? FEEL_PROFILES[0];
}

export interface PersistedSave {
  currentRoomId: string;
  collectedBerries: string[];
  bestTimeMs: number | null;
  deaths: number;
  grabMode: GrabMode;
  feelProfile: FeelProfileId;
  presets: Record<string, Partial<PhysicsConfig>>;
}

export function loadPersistedSave(): PersistedSave {
  const fallback: PersistedSave = {
    currentRoomId: 'gym',
    collectedBerries: [],
    bestTimeMs: null,
    deaths: 0,
    grabMode: 'hold',
    feelProfile: 'A',
    presets: {},
  };
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(SAVE_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<PersistedSave>;
    const fp = parsed.feelProfile;
    const validFp: FeelProfileId = fp === 'A' || fp === 'B' || fp === 'C' || fp === 'D' ? fp : 'A';
    return {
      currentRoomId: typeof parsed.currentRoomId === 'string' ? parsed.currentRoomId : fallback.currentRoomId,
      collectedBerries: Array.isArray(parsed.collectedBerries) ? parsed.collectedBerries : [],
      bestTimeMs: typeof parsed.bestTimeMs === 'number' ? parsed.bestTimeMs : null,
      deaths: typeof parsed.deaths === 'number' ? parsed.deaths : 0,
      grabMode: parsed.grabMode === 'toggle' ? 'toggle' : 'hold',
      feelProfile: validFp,
      presets: parsed.presets && typeof parsed.presets === 'object' ? parsed.presets : {},
    };
  } catch {
    return fallback;
  }
}

export function persistSave(save: PersistedSave): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(SAVE_STORAGE_KEY, JSON.stringify(save));
  } catch {
    // ignore storage quota errors
  }
}

export function formatSpeedrunTime(ms: number): string {
  const clamped = Math.max(0, Math.floor(ms));
  const mins = Math.floor(clamped / 60000);
  const secs = Math.floor((clamped % 60000) / 1000);
  const millis = clamped % 1000;
  const mStr = mins < 10 ? `0${mins}` : `${mins}`;
  const sStr = secs < 10 ? `0${secs}` : `${secs}`;
  const msStr = millis < 10 ? `00${millis}` : millis < 100 ? `0${millis}` : `${millis}`;
  return `${mStr}:${sStr}.${msStr}`;
}

export interface HudCallbacks {
  onSelectDifficulty: (diffId: DifficultyId) => void;
  onSelectRoom: (roomId: string) => void;
  onSelectFeelProfile: (id: FeelProfileId) => void;
  onCopyFeelReport: () => string;
  onToggleMute: () => void;
  onToggleDebug: () => void;
  onResetRoom: () => void;
  onToggleGrabMode: () => void;
}

export class GameHud {
  private root: HTMLElement;
  private timerEl: HTMLElement;
  private bestEl: HTMLElement;
  private berriesEl: HTMLElement;
  private deathsEl: HTMLElement;
  private diffButtons: Map<DifficultyId, HTMLButtonElement> = new Map();
  private feelSelect: HTMLSelectElement;
  private copyBtn: HTMLButtonElement;
  private roomSelect: HTMLSelectElement;
  private grabBtn: HTMLButtonElement;
  private muteBtn: HTMLButtonElement;
  private debugBtn: HTMLButtonElement;
  private controlsHint: HTMLElement;
  private toastEl: HTMLElement;
  private totalBerries: number;

  private activeDifficulty: DifficultyId = 'a-side';
  private lastTimerText = '';
  private lastBerryCount = -1;
  private lastDeathCount = -1;
  private lastRoomId = '';
  private hintFaded = false;
  private toastTimeout: number | null = null;

  constructor(container: HTMLElement, rooms: readonly RoomData[], callbacks: HudCallbacks) {
    this.totalBerries = rooms.reduce((acc, r) => acc + r.berries.length, 0);

    this.root = document.createElement('div');
    this.root.className = 'hud-overlay';

    // Top-left stats pill
    const leftGroup = document.createElement('div');
    leftGroup.className = 'hud-group';

    const timerWrap = document.createElement('div');
    timerWrap.className = 'hud-pill hud-timer-pill';
    this.timerEl = document.createElement('span');
    this.timerEl.className = 'hud-timer';
    this.timerEl.textContent = '00:00.000';
    this.bestEl = document.createElement('span');
    this.bestEl.className = 'hud-best';
    timerWrap.append(this.timerEl, this.bestEl);

    const berryPill = document.createElement('div');
    berryPill.className = 'hud-pill';
    berryPill.title = 'Strawberries collected';
    berryPill.innerHTML = '<span class="hud-icon hud-icon-berry" aria-hidden="true">🍓</span>';
    this.berriesEl = document.createElement('span');
    this.berriesEl.className = 'hud-value';
    this.berriesEl.textContent = `0/${this.totalBerries}`;
    berryPill.appendChild(this.berriesEl);

    const deathPill = document.createElement('div');
    deathPill.className = 'hud-pill';
    deathPill.title = 'Deaths';
    deathPill.innerHTML = '<span class="hud-icon hud-icon-death" aria-hidden="true">✕</span>';
    this.deathsEl = document.createElement('span');
    this.deathsEl.className = 'hud-value';
    this.deathsEl.textContent = '0';
    deathPill.appendChild(this.deathsEl);

    leftGroup.append(timerWrap, berryPill, deathPill);

    // Top-right Difficulty Switcher + Feel Profile A/B switcher + room & controls
    const rightGroup = document.createElement('div');
    rightGroup.className = 'hud-group';

    const diffGroup = document.createElement('div');
    diffGroup.className = 'hud-diff-group';
    diffGroup.setAttribute('role', 'group');
    diffGroup.setAttribute('aria-label', 'Difficulty');
    for (const diff of DIFFICULTIES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'hud-diff-btn';
      btn.textContent = diff.shortLabel;
      btn.title = `${diff.label} — ${diff.description}`;
      btn.style.setProperty('--diff-accent', diff.accentColor);
      btn.addEventListener('click', () => {
        callbacks.onSelectDifficulty(diff.id);
        btn.blur();
      });
      this.diffButtons.set(diff.id, btn);
      diffGroup.appendChild(btn);
    }

    this.feelSelect = document.createElement('select');
    this.feelSelect.className = 'hud-select hud-feel-select';
    this.feelSelect.setAttribute('aria-label', 'Feel profile preset');
    this.feelSelect.title = 'Switch A/B Feel Profile live';
    for (const profile of FEEL_PROFILES) {
      const opt = document.createElement('option');
      opt.value = profile.id;
      opt.textContent = profile.label;
      this.feelSelect.appendChild(opt);
    }
    this.feelSelect.addEventListener('change', () => {
      callbacks.onSelectFeelProfile(this.feelSelect.value as FeelProfileId);
      this.feelSelect.blur();
    });

    this.copyBtn = document.createElement('button');
    this.copyBtn.type = 'button';
    this.copyBtn.className = 'hud-btn';
    this.copyBtn.textContent = 'Copy Feel';
    this.copyBtn.title = 'Copy 1-line Feel Report to clipboard';
    this.copyBtn.addEventListener('click', () => {
      const summary = callbacks.onCopyFeelReport();
      this.copyToClipboard(summary);
      this.showToast('Copied Feel Report!');
      this.copyBtn.blur();
    });

    this.roomSelect = document.createElement('select');
    this.roomSelect.className = 'hud-select';
    this.roomSelect.setAttribute('aria-label', 'Select room');
    this.roomSelect.addEventListener('change', () => {
      callbacks.onSelectRoom(this.roomSelect.value);
      this.roomSelect.blur();
    });

    this.grabBtn = document.createElement('button');
    this.grabBtn.type = 'button';
    this.grabBtn.className = 'hud-btn';
    this.grabBtn.textContent = 'Grab: Hold';
    this.grabBtn.title = 'Switch between Hold Grab and Toggle Grab';
    this.grabBtn.addEventListener('click', () => {
      callbacks.onToggleGrabMode();
      this.grabBtn.blur();
    });

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'hud-btn';
    resetBtn.textContent = 'R';
    resetBtn.title = 'Respawn / Reset Room (R)';
    resetBtn.addEventListener('click', () => {
      callbacks.onResetRoom();
      resetBtn.blur();
    });

    this.muteBtn = document.createElement('button');
    this.muteBtn.type = 'button';
    this.muteBtn.className = 'hud-btn';
    this.muteBtn.textContent = 'SFX';
    this.muteBtn.title = 'Toggle Audio (M)';
    this.muteBtn.addEventListener('click', () => {
      callbacks.onToggleMute();
      this.muteBtn.blur();
    });

    this.debugBtn = document.createElement('button');
    this.debugBtn.type = 'button';
    this.debugBtn.className = 'hud-btn';
    this.debugBtn.textContent = 'Feel HUD (F1)';
    this.debugBtn.title = 'Toggle Feel Debug HUD (F1 or `)';
    this.debugBtn.addEventListener('click', () => {
      callbacks.onToggleDebug();
      this.debugBtn.blur();
    });

    rightGroup.append(
      diffGroup,
      this.roomSelect,
      this.feelSelect,
      this.copyBtn,
      this.grabBtn,
      resetBtn,
      this.muteBtn,
      this.debugBtn,
    );

    const topBar = document.createElement('div');
    topBar.className = 'hud-topbar';
    topBar.append(leftGroup, rightGroup);

    // Toast notification for "Copied!"
    this.toastEl = document.createElement('div');
    this.toastEl.className = 'hud-toast';
    this.toastEl.setAttribute('role', 'status');
    this.toastEl.setAttribute('aria-live', 'polite');

    // Subtle bottom-left control hints (fades cleanly after initial movement)
    this.controlsHint = document.createElement('div');
    this.controlsHint.className = 'hud-controls-hint';
    this.controlsHint.textContent =
      'Move: Arrows/WASD · Jump: C/Space/J · Dash: X/K · Grab: Z/L/Shift · Respawn: R · Debug: F1 · Mute: M';

    this.root.append(topBar, this.toastEl, this.controlsHint);
    container.appendChild(this.root);
    this.setDifficulty('a-side');
  }

  public setDifficulty(diffId: DifficultyId): void {
    this.activeDifficulty = diffId;
    for (const [id, btn] of this.diffButtons.entries()) {
      btn.classList.toggle('is-active', id === diffId);
    }
    const diffRooms = getRoomsByDifficulty(diffId);
    this.roomSelect.innerHTML = '';
    for (let i = 0; i < diffRooms.length; i++) {
      const room = diffRooms[i];
      const opt = document.createElement('option');
      opt.value = room.id;
      opt.textContent = diffId === 'gym' ? `Gym — ${room.name}` : `${i + 1}. ${room.name}`;
      this.roomSelect.appendChild(opt);
    }
    if (this.lastRoomId && diffRooms.some((r) => r.id === this.lastRoomId)) {
      this.roomSelect.value = this.lastRoomId;
    }
  }

  private copyToClipboard(text: string): void {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(text).catch(() => {});
        return;
      }
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    } catch {
      // ignore clipboard errors in headless environments
    }
  }

  public showToast(msg: string): void {
    this.toastEl.textContent = msg;
    this.toastEl.classList.add('is-visible');
    if (this.toastTimeout !== null) {
      window.clearTimeout(this.toastTimeout);
    }
    this.toastTimeout = window.setTimeout(() => {
      this.toastEl.classList.remove('is-visible');
      this.toastTimeout = null;
    }, 1500);
  }

  public setFeelProfile(id: FeelProfileId): void {
    this.feelSelect.value = id;
  }

  public setMuted(muted: boolean): void {
    this.muteBtn.textContent = muted ? 'Muted' : 'SFX';
    this.muteBtn.classList.toggle('is-active', muted);
  }

  public setGrabMode(mode: GrabMode, latched = false): void {
    this.grabBtn.textContent = mode === 'toggle' ? (latched ? 'Grab: ON' : 'Grab: Toggle') : 'Grab: Hold';
    this.grabBtn.classList.toggle('is-active', mode === 'toggle' && latched);
  }

  public setDebugOpen(open: boolean): void {
    this.debugBtn.classList.toggle('is-active', open);
  }

  public setBestTime(bestTimeMs: number | null): void {
    this.bestEl.textContent = bestTimeMs !== null ? `PB ${formatSpeedrunTime(bestTimeMs)}` : '';
  }

  public fadeControlsHint(): void {
    if (this.hintFaded) return;
    this.hintFaded = true;
    this.controlsHint.classList.add('is-faded');
  }

  public update(snapshot: WorldSnapshot, elapsedMs: number, totalCollectedBerries: number): void {
    const tStr = formatSpeedrunTime(elapsedMs);
    if (tStr !== this.lastTimerText) {
      this.timerEl.textContent = tStr;
      this.lastTimerText = tStr;
    }

    if (totalCollectedBerries !== this.lastBerryCount) {
      this.berriesEl.textContent = `${totalCollectedBerries}/${this.totalBerries}`;
      this.lastBerryCount = totalCollectedBerries;
    }

    if (snapshot.deaths !== this.lastDeathCount) {
      this.deathsEl.textContent = String(snapshot.deaths);
      this.lastDeathCount = snapshot.deaths;
    }

    if (snapshot.roomId !== this.lastRoomId) {
      const roomDiff = getDifficultyForRoom(snapshot.roomId);
      if (roomDiff !== this.activeDifficulty) {
        this.setDifficulty(roomDiff);
      }
      this.roomSelect.value = snapshot.roomId;
      this.lastRoomId = snapshot.roomId;
    }
  }
}
