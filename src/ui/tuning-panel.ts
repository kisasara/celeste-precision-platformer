// Toggleable Feel Debug HUD (F1 or `) with live telemetry bars, corner-correction flash badge,
// apex half-gravity indicator, slow-mo/frame-step controls, live sliders for every PhysicsConfig
// parameter, and JSON/localStorage preset export/import.

import { DEFAULT_PHYSICS_CONFIG } from '../sim/config';
import type { FrameTelemetry, PhysicsConfig } from '../sim/types';

interface ParamMeta {
  key: keyof PhysicsConfig;
  label: string;
  min: number;
  max: number;
  step: number;
}

interface ParamGroup {
  title: string;
  open?: boolean;
  params: ParamMeta[];
}

const PARAM_GROUPS: ParamGroup[] = [
  {
    title: 'Jump & Apex Half-Gravity',
    open: true,
    params: [
      { key: 'jumpSpeed', label: 'Jump Speed', min: -200, max: -50, step: 1 },
      { key: 'jumpHorizontalBoost', label: 'Jump Horiz Boost', min: 0, max: 100, step: 1 },
      { key: 'varJumpFrames', label: 'Var Jump Frames', min: 1, max: 24, step: 1 },
      { key: 'apexThreshold', label: 'Apex |vy| Threshold', min: 0, max: 90, step: 1 },
      { key: 'apexGravityMult', label: 'Apex Gravity Mult', min: 0.1, max: 1, step: 0.05 },
      { key: 'apexHorizontalBoost', label: 'Apex Horiz Boost', min: 0, max: 60, step: 1 },
      { key: 'gravity', label: 'Gravity', min: 300, max: 1600, step: 10 },
      { key: 'maxFallSpeed', label: 'Max Fall Speed', min: 80, max: 300, step: 5 },
      { key: 'fastFallSpeed', label: 'Fast Fall Speed', min: 120, max: 360, step: 5 },
      { key: 'fastFallAccel', label: 'Fast Fall Accel', min: 50, max: 800, step: 10 },
    ],
  },
  {
    title: 'Buffers, Coyote & Corner Correction',
    open: true,
    params: [
      { key: 'coyoteFrames', label: 'Coyote Frames', min: 0, max: 15, step: 1 },
      { key: 'jumpBufferFrames', label: 'Jump Buffer Frames', min: 0, max: 15, step: 1 },
      { key: 'dashBufferFrames', label: 'Dash Buffer Frames', min: 0, max: 12, step: 1 },
      { key: 'wallJumpGracePx', label: 'Wall Jump Grace px', min: 0, max: 8, step: 1 },
      { key: 'wallBounceGracePx', label: 'Wall Bounce Grace px', min: 0, max: 10, step: 1 },
      { key: 'ceilingCornerCorrectionPx', label: 'Ceiling Corner px', min: 0, max: 8, step: 1 },
      { key: 'dashCornerCorrectionPx', label: 'Dash Corner px', min: 0, max: 8, step: 1 },
      { key: 'downwardCornerCorrectionPx', label: 'Downward Corner px', min: 0, max: 8, step: 1 },
      { key: 'ceilingVarJumpGraceFrames', label: 'Ceiling Grace f', min: 0, max: 8, step: 1 },
      { key: 'wallSpeedRetentionFrames', label: 'Wall Speed Ret f', min: 0, max: 10, step: 1 },
    ],
  },
  {
    title: 'Run & Air Control',
    params: [
      { key: 'maxRunSpeed', label: 'Max Run Speed', min: 40, max: 180, step: 1 },
      { key: 'groundAccel', label: 'Ground Accel', min: 200, max: 2000, step: 20 },
      { key: 'stopDecel', label: 'Stop Decel (0-input)', min: 200, max: 1600, step: 20 },
      { key: 'groundDecel', label: 'Overspeed Bleed (Gnd)', min: 100, max: 1600, step: 20 },
      { key: 'airAccelMult', label: 'Air Accel Mult', min: 0.1, max: 1.5, step: 0.05 },
      { key: 'airDecelMult', label: 'Air Decel Mult', min: 0.1, max: 1.5, step: 0.05 },
      { key: 'overSpeedDecel', label: 'Over-Speed Decel', min: 40, max: 800, step: 10 },
      { key: 'playerWidth', label: 'Player Width px', min: 4, max: 12, step: 1 },
      { key: 'playerHeight', label: 'Player Height px', min: 6, max: 16, step: 1 },
      { key: 'duckHeight', label: 'Duck Height px', min: 4, max: 10, step: 1 },
    ],
  },
  {
    title: 'Dash & Advanced Tech',
    params: [
      { key: 'maxDashes', label: 'Max Dashes', min: 0, max: 2, step: 1 },
      { key: 'dashSpeed', label: 'Dash Speed', min: 120, max: 380, step: 5 },
      { key: 'dashEndSpeed', label: 'Dash End Speed', min: 60, max: 260, step: 5 },
      { key: 'dashEndUpMult', label: 'Dash End Up Mult', min: 0.3, max: 1.2, step: 0.05 },
      { key: 'dashFrames', label: 'Dash Frames', min: 3, max: 20, step: 1 },
      { key: 'dashAttackFrames', label: 'Dash Attack Grace f', min: 6, max: 30, step: 1 },
      { key: 'dashFreezeFrames', label: 'Dash Freeze Frames', min: 0, max: 10, step: 1 },
      { key: 'dashCooldownFrames', label: 'Dash Cooldown Frames', min: 0, max: 24, step: 1 },
      { key: 'dashRefillCooldownFrames', label: 'Dash Refill Cooldown', min: 0, max: 15, step: 1 },
      { key: 'superSpeedX', label: 'Super Speed X', min: 140, max: 360, step: 5 },
      { key: 'superSpeedY', label: 'Super Speed Y', min: -180, max: -60, step: 5 },
      { key: 'hyperSpeedX', label: 'Hyper/Wave Speed X', min: 140, max: 420, step: 5 },
      { key: 'hyperSpeedY', label: 'Hyper/Wave Speed Y', min: -160, max: -30, step: 2.5 },
      { key: 'wallBounceSpeedX', label: 'Wall Bounce X', min: 80, max: 280, step: 5 },
      { key: 'wallBounceSpeedY', label: 'Wall Bounce Y', min: -240, max: -100, step: 5 },
      { key: 'wallBounceVarJumpFrames', label: 'Wall Bounce Var f', min: 6, max: 24, step: 1 },
    ],
  },
  {
    title: 'Wall Slide & Stamina Climb',
    params: [
      { key: 'wallSlideMaxSpeed', label: 'Wall Slide Max', min: 5, max: 80, step: 1 },
      { key: 'wallSlideTimeFrames', label: 'Wall Slide Time f', min: 12, max: 150, step: 6 },
      { key: 'wallSlideAccel', label: 'Wall Slide Accel', min: 200, max: 1600, step: 50 },
      { key: 'climbCheckDistPx', label: 'Climb Check px', min: 1, max: 5, step: 1 },
      { key: 'climbMaxStamina', label: 'Max Stamina', min: 20, max: 250, step: 5 },
      { key: 'lowStaminaThreshold', label: 'Low Stamina Warn', min: 5, max: 60, step: 5 },
      { key: 'climbUpSpeed', label: 'Climb Up Speed', min: -100, max: -15, step: 1 },
      { key: 'climbDownSpeed', label: 'Climb Down Speed', min: 20, max: 140, step: 5 },
      { key: 'climbSlipSpeed', label: 'Climb Slip Speed', min: 5, max: 80, step: 1 },
      { key: 'climbHoldCostPerSec', label: 'Climb Hold Cost/s', min: 0, max: 40, step: 1 },
      { key: 'climbUpCostPerSec', label: 'Climb Up Cost/s', min: 0, max: 100, step: 1 },
      { key: 'climbJumpStaminaCost', label: 'Climb Jump Cost', min: 0, max: 60, step: 0.5 },
      { key: 'climbNoMoveFrames', label: 'Climb No-Move f', min: 0, max: 15, step: 1 },
      { key: 'wallBoostFrames', label: 'Wall Boost f', min: 0, max: 24, step: 1 },
      { key: 'climbHopY', label: 'Climb Hop Y', min: -200, max: -60, step: 5 },
      { key: 'climbHopX', label: 'Climb Hop X', min: 40, max: 180, step: 5 },
      { key: 'wallJumpHSpeed', label: 'Wall Jump H', min: 60, max: 220, step: 5 },
      { key: 'wallJumpVSpeed', label: 'Wall Jump V', min: -180, max: -60, step: 5 },
      { key: 'neutralWallJumpHSpeed', label: 'Neutral WJ H', min: 60, max: 200, step: 5 },
      { key: 'neutralWallJumpVSpeed', label: 'Neutral WJ V', min: -180, max: -60, step: 5 },
      { key: 'wallJumpForceFrames', label: 'WJ Force Frames', min: 0, max: 20, step: 1 },
    ],
  },
  {
    title: 'Lift-Boost, Hitstop & Entities',
    params: [
      { key: 'liftBoostMaxX', label: 'Lift Boost Max X', min: 0, max: 400, step: 10 },
      { key: 'liftBoostMaxY', label: 'Lift Boost Max Y', min: -260, max: 0, step: 10 },
      { key: 'liftBoostGraceFrames', label: 'Lift Grace Frames', min: 0, max: 24, step: 1 },
      { key: 'springFreezeFrames', label: 'Spring Hitstop', min: 0, max: 10, step: 1 },
      { key: 'crystalFreezeFrames', label: 'Crystal Hitstop', min: 0, max: 10, step: 1 },
      { key: 'deathFreezeFrames', label: 'Death Hitstop', min: 0, max: 15, step: 1 },
      { key: 'deathRespawnFrames', label: 'Death Respawn', min: 6, max: 60, step: 1 },
      { key: 'crystalRespawnFrames', label: 'Crystal Respawn', min: 30, max: 300, step: 10 },
      { key: 'springUpSpeed', label: 'Spring Up Speed', min: -280, max: -100, step: 5 },
      { key: 'springSideSpeedX', label: 'Spring Side X', min: 120, max: 340, step: 5 },
      { key: 'springSideSpeedY', label: 'Spring Side Y', min: -240, max: -60, step: 5 },
      { key: 'springSideForceFrames', label: 'Spring Side Force f', min: 0, max: 20, step: 1 },
      { key: 'crumbleShakeFrames', label: 'Crumble Shake f', min: 6, max: 90, step: 2 },
      { key: 'crumbleRespawnFrames', label: 'Crumble Respawn f', min: 30, max: 240, step: 10 },
      { key: 'zipMoveSpeed', label: 'Zip Move Speed', min: 60, max: 320, step: 10 },
      { key: 'zipReturnSpeed', label: 'Zip Return Speed', min: 20, max: 140, step: 5 },
      { key: 'zipPauseFrames', label: 'Zip Pause f', min: 5, max: 90, step: 5 },
      { key: 'berryCollectGroundFrames', label: 'Berry Ground f', min: 1, max: 30, step: 1 },
    ],
  },
];

export interface TuningPanelCallbacks {
  getConfig: () => PhysicsConfig;
  onChangeConfig: (partial: Partial<PhysicsConfig>) => void;
  onResetConfig: () => void;
  onSetTimeScale: (scale: number) => void;
  onTogglePause: () => void;
  onStepFrame: () => void;
  onToggleInterpolation: () => void;
  onSavePreset: (name: string, config: PhysicsConfig) => void;
  getSavedPresets: () => Record<string, Partial<PhysicsConfig>>;
}

export class TuningPanel {
  private root: HTMLElement;
  private open = false;
  private callbacks: TuningPanelCallbacks;

  // Telemetry DOM refs
  private stateBadge: HTMLElement;
  private apexBadge: HTMLElement;
  private nudgeBadge: HTMLElement;
  private coyoteBar: HTMLElement;
  private coyoteVal: HTMLElement;
  private jumpBufBar: HTMLElement;
  private jumpBufVal: HTMLElement;
  private dashBufBar: HTMLElement;
  private dashBufVal: HTMLElement;
  private metricsEl: HTMLElement;

  // Playback buttons
  private speedButtons: Map<number, HTMLButtonElement> = new Map();
  private pauseBtn: HTMLButtonElement;
  private interpBtn: HTMLButtonElement;

  // Sliders map
  private sliders: Map<keyof PhysicsConfig, { input: HTMLInputElement; val: HTMLElement }> =
    new Map();
  private presetSelect: HTMLSelectElement;
  private jsonArea: HTMLTextAreaElement;
  private statusEl: HTMLElement;

  private nudgeDisplayFrames = 0;
  private lastNudgeText = 'NONE';

  constructor(container: HTMLElement, callbacks: TuningPanelCallbacks) {
    this.callbacks = callbacks;

    this.root = document.createElement('aside');
    this.root.className = 'tuning-panel is-hidden';
    this.root.setAttribute('aria-label', 'Feel Debug HUD');

    // Header
    const header = document.createElement('div');
    header.className = 'tp-header';
    const title = document.createElement('h2');
    title.textContent = 'Feel Debug HUD';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'tp-mini-btn';
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', () => this.setOpen(false));
    header.append(title, closeBtn);

    // Telemetry section
    const telBox = document.createElement('div');
    telBox.className = 'tp-card';

    const badgeRow = document.createElement('div');
    badgeRow.className = 'tp-badge-row';
    this.stateBadge = document.createElement('span');
    this.stateBadge.className = 'tp-badge tp-badge-state';
    this.stateBadge.textContent = 'NORMAL';
    this.apexBadge = document.createElement('span');
    this.apexBadge.className = 'tp-badge tp-badge-apex';
    this.apexBadge.textContent = 'APEX ½G';
    this.nudgeBadge = document.createElement('span');
    this.nudgeBadge.className = 'tp-badge tp-badge-nudge';
    this.nudgeBadge.textContent = 'NUDGE --';
    badgeRow.append(this.stateBadge, this.apexBadge, this.nudgeBadge);

    const barsWrap = document.createElement('div');
    barsWrap.className = 'tp-bars';
    const coyote = this.createBarRow('Coyote', 'bar-coyote');
    this.coyoteBar = coyote.fill;
    this.coyoteVal = coyote.val;
    const jumpBuf = this.createBarRow('Jump Buf', 'bar-jump');
    this.jumpBufBar = jumpBuf.fill;
    this.jumpBufVal = jumpBuf.val;
    const dashBuf = this.createBarRow('Dash Buf', 'bar-dash');
    this.dashBufBar = dashBuf.fill;
    this.dashBufVal = dashBuf.val;
    barsWrap.append(coyote.row, jumpBuf.row, dashBuf.row);

    this.metricsEl = document.createElement('div');
    this.metricsEl.className = 'tp-metrics';
    this.metricsEl.textContent = 'pos: 0, 0 | vel: 0, 0';

    telBox.append(badgeRow, barsWrap, this.metricsEl);

    // Playback controls (Slow-mo & Frame Step)
    const playBox = document.createElement('div');
    playBox.className = 'tp-card tp-playback';

    for (const spd of [0.25, 0.5, 1]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `tp-mini-btn${spd === 1 ? ' is-active' : ''}`;
      btn.textContent = `${spd}x`;
      btn.addEventListener('click', () => {
        this.setTimeScaleUI(spd);
        callbacks.onSetTimeScale(spd);
        btn.blur();
      });
      this.speedButtons.set(spd, btn);
      playBox.appendChild(btn);
    }

    this.pauseBtn = document.createElement('button');
    this.pauseBtn.type = 'button';
    this.pauseBtn.className = 'tp-mini-btn';
    this.pauseBtn.textContent = 'Pause';
    this.pauseBtn.addEventListener('click', () => {
      callbacks.onTogglePause();
      this.pauseBtn.blur();
    });

    const stepBtn = document.createElement('button');
    stepBtn.type = 'button';
    stepBtn.className = 'tp-mini-btn';
    stepBtn.textContent = '+1f';
    stepBtn.title = 'Step single 60Hz frame';
    stepBtn.addEventListener('click', () => {
      callbacks.onStepFrame();
      stepBtn.blur();
    });

    this.interpBtn = document.createElement('button');
    this.interpBtn.type = 'button';
    this.interpBtn.className = 'tp-mini-btn';
    this.interpBtn.textContent = '0-Lag';
    this.interpBtn.title = 'Toggle render interpolation (0-Lag raw 60Hz vs Smooth 120Hz+)';
    this.interpBtn.addEventListener('click', () => {
      callbacks.onToggleInterpolation();
      this.interpBtn.blur();
    });

    playBox.append(this.pauseBtn, stepBtn, this.interpBtn);

    // Scrollable sliders container
    const slidersScroll = document.createElement('div');
    slidersScroll.className = 'tp-scroll';

    const cfg = callbacks.getConfig();
    for (const group of PARAM_GROUPS) {
      const details = document.createElement('details');
      details.className = 'tp-group';
      if (group.open) details.open = true;

      const summary = document.createElement('summary');
      summary.textContent = group.title;
      details.appendChild(summary);

      const list = document.createElement('div');
      list.className = 'tp-slider-list';
      for (const meta of group.params) {
        const row = document.createElement('label');
        row.className = 'tp-slider-row';

        const top = document.createElement('div');
        top.className = 'tp-slider-top';
        const lbl = document.createElement('span');
        lbl.textContent = meta.label;
        const val = document.createElement('span');
        val.className = 'tp-slider-val';
        val.textContent = String(cfg[meta.key]);
        top.append(lbl, val);

        const input = document.createElement('input');
        input.type = 'range';
        input.min = String(meta.min);
        input.max = String(meta.max);
        input.step = String(meta.step);
        input.value = String(cfg[meta.key]);
        input.addEventListener('input', () => {
          const num = Number(input.value);
          val.textContent = String(num);
          callbacks.onChangeConfig({ [meta.key]: num } as Partial<PhysicsConfig>);
        });

        this.sliders.set(meta.key, { input, val });
        row.append(top, input);
        list.appendChild(row);
      }

      details.appendChild(list);
      slidersScroll.appendChild(details);
    }

    // Presets & JSON Import/Export
    const presetBox = document.createElement('div');
    presetBox.className = 'tp-card tp-presets';

    const presetRow = document.createElement('div');
    presetRow.className = 'tp-preset-row';
    this.presetSelect = document.createElement('select');
    this.presetSelect.className = 'tp-select';
    this.presetSelect.addEventListener('change', () => {
      const name = this.presetSelect.value;
      if (name === '__default__') {
        callbacks.onResetConfig();
        this.syncSliders(callbacks.getConfig());
      } else {
        const saved = callbacks.getSavedPresets()[name];
        if (saved) {
          callbacks.onChangeConfig(saved);
          this.syncSliders(callbacks.getConfig());
        }
      }
      this.presetSelect.blur();
    });

    const savePresetBtn = document.createElement('button');
    savePresetBtn.type = 'button';
    savePresetBtn.className = 'tp-mini-btn';
    savePresetBtn.textContent = 'Save';
    savePresetBtn.addEventListener('click', () => {
      const count = Object.keys(callbacks.getSavedPresets()).length + 1;
      const name = `Custom ${count}`;
      callbacks.onSavePreset(name, callbacks.getConfig());
      this.refreshPresetSelect(name);
      this.setStatus(`Saved preset "${name}"`);
    });

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'tp-mini-btn';
    resetBtn.textContent = 'Reset';
    resetBtn.addEventListener('click', () => {
      callbacks.onResetConfig();
      this.syncSliders(callbacks.getConfig());
      this.setStatus('Restored default physics');
    });

    presetRow.append(this.presetSelect, savePresetBtn, resetBtn);

    const jsonBtnRow = document.createElement('div');
    jsonBtnRow.className = 'tp-preset-row';
    const exportBtn = document.createElement('button');
    exportBtn.type = 'button';
    exportBtn.className = 'tp-mini-btn';
    exportBtn.textContent = 'Export JSON';
    exportBtn.addEventListener('click', () => {
      const json = JSON.stringify(callbacks.getConfig(), null, 2);
      this.jsonArea.value = json;
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(json).catch(() => {});
      }
      this.setStatus('Exported PhysicsConfig JSON');
    });

    const importBtn = document.createElement('button');
    importBtn.type = 'button';
    importBtn.className = 'tp-mini-btn';
    importBtn.textContent = 'Import JSON';
    importBtn.addEventListener('click', () => {
      try {
        const parsed = JSON.parse(this.jsonArea.value) as Record<string, unknown>;
        const valid: Partial<PhysicsConfig> = {};
        const defaults = DEFAULT_PHYSICS_CONFIG as unknown as Record<string, number>;
        for (const k of Object.keys(defaults)) {
          if (typeof parsed[k] === 'number' && Number.isFinite(parsed[k] as number)) {
            (valid as Record<string, number>)[k] = parsed[k] as number;
          }
        }
        callbacks.onChangeConfig(valid);
        this.syncSliders(callbacks.getConfig());
        this.setStatus('Imported JSON preset');
      } catch {
        this.setStatus('Invalid JSON');
      }
    });

    jsonBtnRow.append(exportBtn, importBtn);

    this.jsonArea = document.createElement('textarea');
    this.jsonArea.className = 'tp-json';
    this.jsonArea.rows = 3;
    this.jsonArea.placeholder = 'Paste PhysicsConfig JSON to import...';

    this.statusEl = document.createElement('div');
    this.statusEl.className = 'tp-status';

    presetBox.append(presetRow, jsonBtnRow, this.jsonArea, this.statusEl);

    this.root.append(header, telBox, playBox, slidersScroll, presetBox);
    container.appendChild(this.root);
    this.refreshPresetSelect();
  }

  private createBarRow(label: string, fillClass: string): {
    row: HTMLElement;
    fill: HTMLElement;
    val: HTMLElement;
  } {
    const row = document.createElement('div');
    row.className = 'tp-bar-row';
    const lbl = document.createElement('span');
    lbl.className = 'tp-bar-lbl';
    lbl.textContent = label;
    const track = document.createElement('div');
    track.className = 'tp-bar-track';
    const fill = document.createElement('div');
    fill.className = `tp-bar-fill ${fillClass}`;
    track.appendChild(fill);
    const val = document.createElement('span');
    val.className = 'tp-bar-val';
    val.textContent = '0f';
    row.append(lbl, track, val);
    return { row, fill, val };
  }

  private setStatus(msg: string): void {
    this.statusEl.textContent = msg;
  }

  public refreshPresetSelect(selected?: string): void {
    this.presetSelect.innerHTML = '';
    const defOpt = document.createElement('option');
    defOpt.value = '__default__';
    defOpt.textContent = 'Default Feel';
    this.presetSelect.appendChild(defOpt);

    const presets = this.callbacks.getSavedPresets();
    for (const name of Object.keys(presets)) {
      const opt = document.createElement('option');
      opt.value = name;
      opt.textContent = name;
      this.presetSelect.appendChild(opt);
    }
    if (selected) {
      this.presetSelect.value = selected;
    }
  }

  public isOpen(): boolean {
    return this.open;
  }

  public setOpen(open: boolean): void {
    this.open = open;
    this.root.classList.toggle('is-hidden', !open);
    if (open) {
      this.syncSliders(this.callbacks.getConfig());
    }
  }

  public toggle(): boolean {
    this.setOpen(!this.open);
    return this.open;
  }

  public setPausedUI(paused: boolean): void {
    this.pauseBtn.textContent = paused ? 'Resume' : 'Pause';
    this.pauseBtn.classList.toggle('is-active', paused);
  }

  public setTimeScaleUI(scale: number): void {
    for (const [spd, btn] of this.speedButtons.entries()) {
      btn.classList.toggle('is-active', Math.abs(spd - scale) < 0.01);
    }
  }

  public setInterpolationUI(enabled: boolean): void {
    this.interpBtn.textContent = enabled ? 'Interp' : '0-Lag';
    this.interpBtn.classList.toggle('is-active', enabled);
  }

  public syncSliders(config: PhysicsConfig): void {
    for (const [key, entry] of this.sliders.entries()) {
      const v = config[key];
      entry.input.value = String(v);
      entry.val.textContent = String(v);
    }
  }

  public updateTelemetry(tel: FrameTelemetry, config: PhysicsConfig): void {
    if (!this.open) return;

    this.stateBadge.textContent = tel.state.toUpperCase();
    this.apexBadge.classList.toggle('is-lit', tel.apexActive);

    if (tel.cornerNudge) {
      this.nudgeDisplayFrames = 36;
      const sign = tel.cornerNudge.px > 0 ? '+' : '';
      this.lastNudgeText = `NUDGE ${tel.cornerNudge.axis.toUpperCase()}${sign}${tel.cornerNudge.px}px`;
    } else if (this.nudgeDisplayFrames > 0) {
      this.nudgeDisplayFrames--;
    }
    this.nudgeBadge.textContent = this.nudgeDisplayFrames > 0 ? this.lastNudgeText : 'NUDGE --';
    this.nudgeBadge.classList.toggle('is-lit', this.nudgeDisplayFrames > 0);

    const coyoteMax = Math.max(1, config.coyoteFrames);
    const jumpBufMax = Math.max(1, config.jumpBufferFrames);
    const dashBufMax = Math.max(1, config.dashBufferFrames);

    this.coyoteBar.style.width = `${Math.min(100, (tel.coyoteTimer / coyoteMax) * 100)}%`;
    this.coyoteVal.textContent = `${tel.coyoteTimer}f`;

    this.jumpBufBar.style.width = `${Math.min(100, (tel.jumpBufferTimer / jumpBufMax) * 100)}%`;
    this.jumpBufVal.textContent = `${tel.jumpBufferTimer}f`;

    this.dashBufBar.style.width = `${Math.min(100, (tel.dashBufferTimer / dashBufMax) * 100)}%`;
    this.dashBufVal.textContent = `${tel.dashBufferTimer}f`;

    this.metricsEl.textContent =
      `pos:(${tel.pos.x},${tel.pos.y}) vel:(${Math.round(tel.vel.x)},${Math.round(tel.vel.y)}) ` +
      `stam:${Math.round(tel.stamina)} dash:${tel.dashes} hs:${tel.hitstopFrames}`;
  }
}
