// Pre-baked offscreen pixel-art tiles (with 8-neighbor auto-tiling & ceiling icicles),
// theme palettes, parallax mountain backdrops, and crisp Celeste-grade sprite helpers.

import {
  GAME_HEIGHT,
  GAME_WIDTH,
  TILE_SIZE,
  TileType,
  type CardinalDir,
  type RoomData,
  type RoomTheme,
} from '../sim/types';

export interface ThemePalette {
  skyTop: string;
  skyMid: string;
  skyBottom: string;
  mountainFar: string;
  mountainMid: string;
  mountainNear: string;
  mistColor: string;
  starColor: string;
  snowColor: string;
  tileFill: string;
  tileDark: string;
  tileHighlight: string;
  tileSnowTop: string;
  tileSnowEdge: string;
  oneWayTop: string;
  oneWayBody: string;
  oneWayPost: string;
  spikeLight: string;
  spikeDark: string;
  spikeBase: string;
  accentGlow: string;
}

export const THEME_PALETTES: Record<RoomTheme, ThemePalette> = {
  summit: {
    skyTop: '#0b1026',
    skyMid: '#182449',
    skyBottom: '#2d3f6e',
    mountainFar: '#162142',
    mountainMid: '#1f2d56',
    mountainNear: '#273660',
    mistColor: 'rgba(148, 184, 232, 0.08)',
    starColor: '#dbeafe',
    snowColor: '#e2e8f0',
    tileFill: '#24304a',
    tileDark: '#161f33',
    tileHighlight: '#3b4e74',
    tileSnowTop: '#e8f1ff',
    tileSnowEdge: '#9eb8e0',
    oneWayTop: '#d4a373',
    oneWayBody: '#8d5b3c',
    oneWayPost: '#5c3a25',
    spikeLight: '#e2e8f0',
    spikeDark: '#64748b',
    spikeBase: '#334155',
    accentGlow: '#38bdf8',
  },
  ruins: {
    skyTop: '#140f24',
    skyMid: '#241a3d',
    skyBottom: '#3c2a5e',
    mountainFar: '#1e1635',
    mountainMid: '#2a1f47',
    mountainNear: '#352757',
    mistColor: 'rgba(192, 168, 240, 0.08)',
    starColor: '#f3e8ff',
    snowColor: '#e9d5ff',
    tileFill: '#332c4c',
    tileDark: '#211c33',
    tileHighlight: '#504673',
    tileSnowTop: '#cbd5e1',
    tileSnowEdge: '#8b83a8',
    oneWayTop: '#c4b5fd',
    oneWayBody: '#6d5e99',
    oneWayPost: '#463b66',
    spikeLight: '#f1f5f9',
    spikeDark: '#7c7399',
    spikeBase: '#3b3354',
    accentGlow: '#a78bfa',
  },
  crystal: {
    skyTop: '#071b26',
    skyMid: '#0d2f40',
    skyBottom: '#164b60',
    mountainFar: '#0b2533',
    mountainMid: '#103547',
    mountainNear: '#17465c',
    mistColor: 'rgba(103, 232, 249, 0.08)',
    starColor: '#cffafe',
    snowColor: '#a5f3fc',
    tileFill: '#1e3c4c',
    tileDark: '#112633',
    tileHighlight: '#35657d',
    tileSnowTop: '#a5f3fc',
    tileSnowEdge: '#38bdf8',
    oneWayTop: '#67e8f9',
    oneWayBody: '#155e75',
    oneWayPost: '#0e3f50',
    spikeLight: '#ecfeff',
    spikeDark: '#22d3ee',
    spikeBase: '#155e75',
    accentGlow: '#22d3ee',
  },
  core: {
    skyTop: '#1c0c18',
    skyMid: '#361426',
    skyBottom: '#591d32',
    mountainFar: '#29101f',
    mountainMid: '#3d172b',
    mountainNear: '#4f1d35',
    mistColor: 'rgba(253, 164, 175, 0.08)',
    starColor: '#ffe4e6',
    snowColor: '#fda4af',
    tileFill: '#3b2030',
    tileDark: '#24121d',
    tileHighlight: '#63354e',
    tileSnowTop: '#fecdd3',
    tileSnowEdge: '#fb7185',
    oneWayTop: '#fdba74',
    oneWayBody: '#9a3412',
    oneWayPost: '#5c1d0a',
    spikeLight: '#fff1f2',
    spikeDark: '#fb7185',
    spikeBase: '#881337',
    accentGlow: '#fb7185',
  },
};

function createOffscreenCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/** Deterministic tiny hash for tile surface pixel variation */
function tileHash(cx: number, cy: number, salt: number): number {
  let n = (cx * 374761393 + cy * 668265263 + salt * 1442695041) | 0;
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) & 255;
}

/**
 * Pre-bakes the entire room's static tile grid (8-neighbor auto-tiled solid blocks,
 * concave corner bevels, ceiling icicles, and connected one-way bridges) into 1 offscreen canvas.
 */
export function bakeRoomTiles(room: RoomData): HTMLCanvasElement {
  const w = Math.max(GAME_WIDTH, room.cols * TILE_SIZE);
  const h = Math.max(GAME_HEIGHT, room.rows * TILE_SIZE);
  const canvas = createOffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const pal = THEME_PALETTES[room.theme] ?? THEME_PALETTES.summit;
  const { cols, rows, tiles } = room;

  const isSolid = (c: number, r: number): boolean => {
    if (c < 0 || c >= cols || r < 0 || r >= rows) return true;
    return tiles[r * cols + c] === TileType.SOLID;
  };

  const isBridge = (c: number, r: number): boolean => {
    if (c < 0 || c >= cols || r < 0 || r >= rows) return false;
    return tiles[r * cols + c] === TileType.ONE_WAY;
  };

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const t = tiles[r * cols + c];
      const px = c * TILE_SIZE;
      const py = r * TILE_SIZE;

      if (t === TileType.SOLID) {
        const up = isSolid(c, r - 1);
        const down = isSolid(c, r + 1);
        const left = isSolid(c - 1, r);
        const right = isSolid(c + 1, r);
        const ul = isSolid(c - 1, r - 1);
        const ur = isSolid(c + 1, r - 1);
        const dl = isSolid(c - 1, r + 1);
        const dr = isSolid(c + 1, r + 1);

        // Base fill
        ctx.fillStyle = pal.tileFill;
        ctx.fillRect(px, py, TILE_SIZE, TILE_SIZE);

        // Subtle stone masonry speckle
        const h1 = tileHash(c, r, 1);
        const h2 = tileHash(c, r, 2);
        ctx.fillStyle = pal.tileDark;
        if (h1 < 155) {
          ctx.fillRect(px + 1 + (h1 % 5), py + 2 + ((h1 >> 3) % 4), 2, 1);
        }
        if (h2 < 125) {
          ctx.fillStyle = pal.tileHighlight;
          ctx.fillRect(px + 1 + (h2 % 5), py + 1 + ((h2 >> 3) % 5), 1, 1);
        }

        // Outer edge bevels
        if (!down) {
          ctx.fillStyle = pal.tileDark;
          ctx.fillRect(px, py + TILE_SIZE - 1, TILE_SIZE, 1);
          // Subtle hanging icicle/masonry tooth on exposed ceilings
          if (r < rows - 1 && (h1 & 7) === 0) {
            ctx.fillStyle = pal.tileSnowEdge;
            ctx.fillRect(px + 2 + (h2 % 4), py + TILE_SIZE - 1, 1, 2);
          }
        }
        if (!left) {
          ctx.fillStyle = pal.tileHighlight;
          ctx.fillRect(px, py, 1, TILE_SIZE);
        }
        if (!right) {
          ctx.fillStyle = pal.tileDark;
          ctx.fillRect(px + TILE_SIZE - 1, py, 1, TILE_SIZE);
        }

        // Concave inner corner bevels (8-neighbor auto-tiling)
        if (up && left && !ul) {
          ctx.fillStyle = pal.tileHighlight;
          ctx.fillRect(px, py, 2, 2);
          ctx.fillStyle = pal.tileDark;
          ctx.fillRect(px, py, 1, 1);
        }
        if (up && right && !ur) {
          ctx.fillStyle = pal.tileDark;
          ctx.fillRect(px + TILE_SIZE - 2, py, 2, 2);
        }
        if (down && left && !dl) {
          ctx.fillStyle = pal.tileDark;
          ctx.fillRect(px, py + TILE_SIZE - 2, 2, 2);
        }
        if (down && right && !dr) {
          ctx.fillStyle = pal.tileDark;
          ctx.fillRect(px + TILE_SIZE - 2, py + TILE_SIZE - 2, 2, 2);
        }

        // Crisp snow/frost cap on exposed top surfaces
        if (!up) {
          ctx.fillStyle = pal.tileSnowTop;
          ctx.fillRect(px, py, TILE_SIZE, 2);
          ctx.fillStyle = pal.tileSnowEdge;
          ctx.fillRect(px, py + 2, TILE_SIZE, 1);
          if ((h1 & 3) === 0) {
            ctx.fillStyle = pal.tileSnowTop;
            ctx.fillRect(px + 2 + (h2 % 4), py + 2, 1, 1);
          }
        }
      } else if (t === TileType.ONE_WAY) {
        const leftConn = isBridge(c - 1, r) || isSolid(c - 1, r);
        const rightConn = isBridge(c + 1, r) || isSolid(c + 1, r);

        // Connected wooden bridge deck
        ctx.fillStyle = pal.oneWayTop;
        ctx.fillRect(px, py, TILE_SIZE, 2);
        ctx.fillStyle = pal.oneWayBody;
        ctx.fillRect(px, py + 2, TILE_SIZE, 2);
        // Plank seams
        ctx.fillStyle = pal.oneWayPost;
        ctx.fillRect(px + 3, py, 1, 2);
        ctx.fillRect(px + 7, py + 1, 1, 2);

        // Support brackets at bridge ends or every 2 tiles
        if (!leftConn) {
          ctx.fillRect(px, py + 4, 2, 2);
        } else if ((c & 1) === 0) {
          ctx.fillRect(px + 1, py + 4, 1, 2);
        }
        if (!rightConn) {
          ctx.fillRect(px + TILE_SIZE - 2, py + 4, 2, 2);
        }
      }
    }
  }

  return canvas;
}

/** Pre-bakes a static parallax mountain backdrop with overscan margin for clean shake */
export const BACKDROP_OVERSCAN = 6;

export function bakeBackdrop(theme: RoomTheme): HTMLCanvasElement {
  const bw = GAME_WIDTH + BACKDROP_OVERSCAN * 2;
  const bh = GAME_HEIGHT + BACKDROP_OVERSCAN * 2;
  const canvas = createOffscreenCanvas(bw, bh);
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const pal = THEME_PALETTES[theme] ?? THEME_PALETTES.summit;

  const grad = ctx.createLinearGradient(0, 0, 0, bh);
  grad.addColorStop(0, pal.skyTop);
  grad.addColorStop(0.55, pal.skyMid);
  grad.addColorStop(1, pal.skyBottom);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, bw, bh);

  // Twinkling pixel stars
  ctx.fillStyle = pal.starColor;
  for (let i = 0; i < 42; i++) {
    const sx = (tileHash(i, 7, 11) * bw) / 256;
    const sy = (tileHash(i, 19, 3) % 90) + 4;
    ctx.globalAlpha = 0.28 + (i % 4) * 0.18;
    ctx.fillRect(Math.floor(sx), Math.floor(sy), 1, 1);
  }
  ctx.globalAlpha = 1;

  // Layered mountain silhouettes
  drawMountainSilhouette(ctx, bw, bh, pal.mountainFar, 122, 36, 0.024, 1.1);
  drawMountainSilhouette(ctx, bw, bh, pal.mountainMid, 138, 28, 0.036, 2.7);
  drawMountainSilhouette(ctx, bw, bh, pal.mountainNear, 156, 20, 0.052, 4.3);

  return canvas;
}

function drawMountainSilhouette(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  color: string,
  baseY: number,
  amp: number,
  freq: number,
  phase: number,
): void {
  ctx.fillStyle = color;
  for (let x = 0; x < w; x += 2) {
    const mh =
      Math.sin(x * freq + phase) * amp * 0.55 +
      Math.sin(x * freq * 2.3 + phase * 1.7) * amp * 0.3 +
      Math.cos(x * freq * 0.6 + phase * 0.5) * amp * 0.25;
    const topY = Math.floor(baseY - Math.abs(mh));
    ctx.fillRect(x, topY, 2, h - topY);
  }
}

/** Draws crisp 8px spike strip oriented in `dir` */
export function drawSpikeStrip(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  dir: CardinalDir,
  pal: ThemePalette,
): void {
  const rx = Math.round(x);
  const ry = Math.round(y);

  if (dir === 'up' || dir === 'down') {
    const count = Math.max(1, Math.floor(w / 4));
    for (let i = 0; i < count; i++) {
      const sx = rx + i * 4;
      if (dir === 'up') {
        ctx.fillStyle = pal.spikeBase;
        ctx.fillRect(sx, ry + h - 2, 4, 2);
        ctx.fillStyle = pal.spikeDark;
        ctx.fillRect(sx + 1, ry + h - 5, 2, 3);
        ctx.fillStyle = pal.spikeLight;
        ctx.fillRect(sx + 1, ry + h - 6, 1, 4);
      } else {
        ctx.fillStyle = pal.spikeBase;
        ctx.fillRect(sx, ry, 4, 2);
        ctx.fillStyle = pal.spikeDark;
        ctx.fillRect(sx + 1, ry + 2, 2, 3);
        ctx.fillStyle = pal.spikeLight;
        ctx.fillRect(sx + 1, ry + 2, 1, 4);
      }
    }
  } else {
    const count = Math.max(1, Math.floor(h / 4));
    for (let i = 0; i < count; i++) {
      const sy = ry + i * 4;
      if (dir === 'left') {
        ctx.fillStyle = pal.spikeBase;
        ctx.fillRect(rx + w - 2, sy, 2, 4);
        ctx.fillStyle = pal.spikeDark;
        ctx.fillRect(rx + w - 5, sy + 1, 3, 2);
        ctx.fillStyle = pal.spikeLight;
        ctx.fillRect(rx + w - 6, sy + 1, 4, 1);
      } else {
        ctx.fillStyle = pal.spikeBase;
        ctx.fillRect(rx, sy, 2, 4);
        ctx.fillStyle = pal.spikeDark;
        ctx.fillRect(rx + 2, sy + 1, 3, 2);
        ctx.fillStyle = pal.spikeLight;
        ctx.fillRect(rx + 2, sy + 1, 4, 1);
      }
    }
  }
}

/** Draws a directional spring pad with 2-step coil extension */
export function drawSpring(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  dir: CardinalDir,
  bounceTimer: number,
): void {
  const rx = Math.round(x);
  const ry = Math.round(y);
  const ext = bounceTimer > 6 ? 4 : bounceTimer > 0 ? 2 : 0;

  if (dir === 'up') {
    ctx.fillStyle = '#475569';
    ctx.fillRect(rx, ry + 6, 8, 2);
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(rx + 2, ry + 4 - ext, 1, 2 + ext);
    ctx.fillRect(rx + 5, ry + 4 - ext, 1, 2 + ext);
    ctx.fillStyle = '#f97316';
    ctx.fillRect(rx, ry + 2 - ext, 8, 2);
    ctx.fillStyle = '#fed7aa';
    ctx.fillRect(rx + 1, ry + 2 - ext, 6, 1);
  } else if (dir === 'down') {
    ctx.fillStyle = '#475569';
    ctx.fillRect(rx, ry, 8, 2);
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(rx + 2, ry + 2, 1, 2 + ext);
    ctx.fillRect(rx + 5, ry + 2, 1, 2 + ext);
    ctx.fillStyle = '#f97316';
    ctx.fillRect(rx, ry + 4 + ext, 8, 2);
    ctx.fillStyle = '#fed7aa';
    ctx.fillRect(rx + 1, ry + 5 + ext, 6, 1);
  } else if (dir === 'left') {
    ctx.fillStyle = '#475569';
    ctx.fillRect(rx + 6, ry, 2, 8);
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(rx + 4 - ext, ry + 2, 2 + ext, 1);
    ctx.fillRect(rx + 4 - ext, ry + 5, 2 + ext, 1);
    ctx.fillStyle = '#f97316';
    ctx.fillRect(rx + 2 - ext, ry, 2, 8);
    ctx.fillStyle = '#fed7aa';
    ctx.fillRect(rx + 2 - ext, ry + 1, 1, 6);
  } else {
    ctx.fillStyle = '#475569';
    ctx.fillRect(rx, ry, 2, 8);
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(rx + 2, ry + 2, 2 + ext, 1);
    ctx.fillRect(rx + 2, ry + 5, 2 + ext, 1);
    ctx.fillStyle = '#f97316';
    ctx.fillRect(rx + 4 + ext, ry, 2, 8);
    ctx.fillStyle = '#fed7aa';
    ctx.fillRect(rx + 5 + ext, ry + 1, 1, 6);
  }
}

/** Draws a dash refill crystal with sparkle glow and pre-return blink */
export function drawCrystal(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  active: boolean,
  time: number,
  respawnTimer = 0,
): void {
  const bob = active ? Math.round(Math.sin(time * 4.5 + cx * 0.1) * 1.5) : 0;
  const x = Math.round(cx);
  const y = Math.round(cy + bob);

  if (!active) {
    // Fast blink in final 30 frames before respawning
    const blinkFast = respawnTimer > 0 && respawnTimer <= 30 && ((respawnTimer >> 2) & 1) === 0;
    ctx.fillStyle = blinkFast ? 'rgba(167, 243, 208, 0.72)' : 'rgba(134, 239, 172, 0.32)';
    ctx.fillRect(x - 1, y - 3, 2, 1);
    ctx.fillRect(x - 1, y + 2, 2, 1);
    ctx.fillRect(x - 3, y - 1, 1, 2);
    ctx.fillRect(x + 2, y - 1, 1, 2);
    if (blinkFast) {
      ctx.fillRect(x - 1, y - 1, 2, 2);
    }
    return;
  }

  // Pulsing emerald glow
  const glowA = 0.2 + 0.1 * Math.sin(time * 7 + cx);
  ctx.fillStyle = `rgba(52, 211, 153, ${glowA.toFixed(2)})`;
  ctx.fillRect(x - 5, y - 5, 10, 10);

  // Crisp pixel diamond
  ctx.fillStyle = '#059669';
  ctx.fillRect(x - 1, y - 4, 2, 8);
  ctx.fillRect(x - 3, y - 2, 6, 4);
  ctx.fillStyle = '#34d399';
  ctx.fillRect(x - 1, y - 3, 2, 6);
  ctx.fillRect(x - 2, y - 1, 4, 2);
  ctx.fillStyle = '#ecfdf5';
  ctx.fillRect(x - 1, y - 2, 1, 2);

  // Rotating twinkle pixel
  const spark = Math.floor(time * 6 + cx) & 3;
  ctx.fillStyle = '#ffffff';
  if (spark === 0) ctx.fillRect(x - 3, y - 4, 1, 1);
  else if (spark === 2) ctx.fillRect(x + 3, y + 3, 1, 1);
}

/** Draws a crumble block with escalating shake amplitude and pre-respawn flash */
export function drawCrumbleBlock(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  state: 'solid' | 'shaking' | 'broken',
  time: number,
  timer = 0,
): void {
  const rx = Math.round(x);
  const ry = Math.round(y);

  if (state === 'broken') {
    const aboutToReturn = timer > 0 && timer <= 24 && ((timer >> 2) & 1) === 0;
    ctx.strokeStyle = aboutToReturn ? 'rgba(253, 224, 71, 0.58)' : 'rgba(203, 213, 225, 0.24)';
    ctx.lineWidth = 1;
    ctx.strokeRect(rx + 0.5, ry + 0.5, w - 1, h - 1);
    return;
  }

  let jx = 0;
  let jy = 0;
  if (state === 'shaking') {
    const urgency = timer > 0 ? Math.min(2, 1 + (36 - Math.min(36, timer)) / 24) : 1;
    jx = Math.round(Math.sin(time * 78) * urgency);
    jy = Math.round(Math.cos(time * 92) * urgency * 0.6);
  }
  const dx = rx + jx;
  const dy = ry + jy;

  ctx.fillStyle = state === 'shaking' ? '#7c2d12' : '#57534e';
  ctx.fillRect(dx, dy, w, h);
  ctx.fillStyle = state === 'shaking' ? '#fb923c' : '#a8a29e';
  ctx.fillRect(dx, dy, w, 2);
  ctx.fillStyle = '#292524';
  ctx.fillRect(dx, dy + h - 1, w, 1);

  ctx.fillStyle = state === 'shaking' ? '#fef3c7' : '#292524';
  for (let cx = 3; cx < w - 2; cx += 6) {
    ctx.fillRect(dx + cx, dy + 2, 1, 2);
    ctx.fillRect(dx + cx + 1, dy + 4, 1, 2);
  }
}

/** Draws a zip/traffic mover track rail (with directional chevron) and glowing traffic block */
export function drawZipBlock(
  ctx: CanvasRenderingContext2D,
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  x: number,
  y: number,
  w: number,
  h: number,
  state: 'idle' | 'moving' | 'pause' | 'returning',
  timer = 0,
): void {
  const scx = Math.round(startX + w * 0.5);
  const scy = Math.round(startY + h * 0.5);
  const ecx = Math.round(endX + w * 0.5);
  const ecy = Math.round(endY + h * 0.5);

  // Track rail
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(scx, scy);
  ctx.lineTo(ecx, ecy);
  ctx.stroke();

  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(scx, scy);
  ctx.lineTo(ecx, ecy);
  ctx.stroke();

  // Midpoint directional rail chevron
  const mx = Math.round((scx + ecx) * 0.5);
  const my = Math.round((scy + ecy) * 0.5);
  ctx.fillStyle = '#94a3b8';
  ctx.fillRect(mx - 1, my - 1, 2, 2);

  // Track end cog nodes
  ctx.fillStyle = '#334155';
  ctx.fillRect(scx - 2, scy - 2, 4, 4);
  ctx.fillRect(ecx - 2, ecy - 2, 4, 4);
  ctx.fillStyle = '#94a3b8';
  ctx.fillRect(scx - 1, scy - 1, 2, 2);
  ctx.fillRect(ecx - 1, ecy - 1, 2, 2);

  // Moving block body
  const rx = Math.round(x);
  const ry = Math.round(y);
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(rx, ry, w, h);
  ctx.fillStyle = '#334155';
  ctx.fillRect(rx + 1, ry + 1, w - 2, h - 2);

  // Rivets
  ctx.fillStyle = '#94a3b8';
  ctx.fillRect(rx + 1, ry + 1, 1, 1);
  ctx.fillRect(rx + w - 2, ry + 1, 1, 1);
  ctx.fillRect(rx + 1, ry + h - 2, 1, 1);
  ctx.fillRect(rx + w - 2, ry + h - 2, 1, 1);

  // Traffic light indicator (blinks yellow at end of pause before returning)
  const pauseBlink = state === 'pause' && timer > 0 && timer <= 12 && ((timer >> 1) & 1) === 0;
  const lightColor =
    state === 'moving'
      ? '#4ade80'
      : state === 'pause'
        ? pauseBlink
          ? '#fb923c'
          : '#facc15'
        : state === 'returning'
          ? '#f97316'
          : '#ef4444';

  const lx = rx + Math.floor(w * 0.5) - 2;
  const ly = ry + Math.floor(h * 0.5) - 2;
  // Glow halo
  ctx.save();
  ctx.globalAlpha = state === 'moving' ? 0.38 : 0.22;
  ctx.fillStyle = lightColor;
  ctx.fillRect(lx - 2, ly - 2, 8, 8);
  ctx.restore();

  ctx.fillStyle = '#0f172a';
  ctx.fillRect(lx - 1, ly - 1, 6, 6);
  ctx.fillStyle = lightColor;
  ctx.fillRect(lx, ly, 4, 4);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(lx, ly, 1, 1);
}

/** Draws a collectible strawberry (ghostly blue if already collected or persisted) */
export function drawBerry(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  winged: boolean | undefined,
  collected: boolean,
  time: number,
  ghost = false,
): void {
  const isGhost = ghost || collected;
  const bob = Math.round(Math.sin(time * 5 + cx * 0.1) * 1.2);
  const x = Math.round(cx);
  const y = Math.round(cy + bob);

  if (isGhost) {
    ctx.save();
    ctx.globalAlpha = 0.52;
  }

  if (winged) {
    const flap = Math.sin(time * 16) > 0 ? -1 : 1;
    ctx.fillStyle = isGhost ? '#bae6fd' : '#f8fafc';
    ctx.fillRect(x - 7, y - 2 + flap, 4, 2);
    ctx.fillRect(x - 6, y + flap, 3, 1);
    ctx.fillRect(x + 3, y - 2 + flap, 4, 2);
    ctx.fillRect(x + 3, y + flap, 3, 1);
  }

  // Leaf crown
  ctx.fillStyle = isGhost ? '#38bdf8' : '#22c55e';
  ctx.fillRect(x - 2, y - 4, 5, 1);
  ctx.fillRect(x - 1, y - 5, 3, 1);

  // Berry body
  ctx.fillStyle = isGhost ? '#0284c7' : '#e11d48';
  ctx.fillRect(x - 3, y - 3, 6, 4);
  ctx.fillRect(x - 2, y + 1, 4, 2);
  ctx.fillRect(x - 1, y + 3, 2, 1);

  // Specular & seeds
  ctx.fillStyle = isGhost ? '#e0f2fe' : '#fda4af';
  ctx.fillRect(x - 2, y - 2, 1, 1);
  ctx.fillRect(x + 1, y - 1, 1, 1);
  ctx.fillRect(x - 1, y + 1, 1, 1);

  if (isGhost) {
    ctx.restore();
  }
}

/** Draws a checkpoint lantern / pennant */
export function drawCheckpoint(
  ctx: CanvasRenderingContext2D,
  feetX: number,
  feetY: number,
  activated: boolean,
  time: number,
): void {
  const x = Math.round(feetX);
  const y = Math.round(feetY);

  ctx.fillStyle = '#94a3b8';
  ctx.fillRect(x, y - 12, 1, 12);
  ctx.fillStyle = '#475569';
  ctx.fillRect(x - 1, y - 1, 3, 1);

  const wave = Math.sin(time * 7 + x) > 0 ? 1 : 0;
  ctx.fillStyle = activated ? '#38bdf8' : '#64748b';
  ctx.fillRect(x + 1, y - 11, 5, 3);
  ctx.fillRect(x + 5, y - 11 + wave, 2, 2);

  if (activated) {
    ctx.fillStyle = 'rgba(56, 189, 248, 0.35)';
    ctx.fillRect(x - 2, y - 14, 5, 5);
    ctx.fillStyle = '#e0f2fe';
    ctx.fillRect(x, y - 13, 1, 1);
  }
}

/** Draws a glowing room exit portal shimmer with pulsing directional chevron */
export function drawExitPortal(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  pal: ThemePalette,
  time: number,
): void {
  const rx = Math.round(x);
  const ry = Math.round(y);
  const pulse = 0.22 + 0.14 * Math.sin(time * 5);

  ctx.save();
  ctx.globalAlpha = pulse;
  ctx.fillStyle = pal.accentGlow;
  ctx.fillRect(rx, ry, w, h);

  // Floating shimmer motes
  ctx.globalAlpha = 0.7;
  ctx.fillStyle = '#ffffff';
  for (let i = 0; i < 4; i++) {
    const my = ry + ((Math.floor(time * 18 + i * 7) % Math.max(4, h - 2)) + 1);
    const mx = rx + ((i * 3 + Math.floor(time * 8)) % Math.max(2, w - 1));
    ctx.fillRect(mx, my, 1, 2);
  }

  // Pulsing directional arrow chevron (points right if near right edge, up if near top, etc.)
  const cx = Math.round(rx + w * 0.5);
  const cy = Math.round(ry + h * 0.5);
  const drift = Math.round(Math.sin(time * 6) * 1.5);
  ctx.globalAlpha = 0.55 + 0.3 * Math.sin(time * 6);
  ctx.fillStyle = '#ffffff';
  if (ry <= 12) {
    // Up chevron
    ctx.fillRect(cx, cy - 2 + drift, 1, 1);
    ctx.fillRect(cx - 1, cy - 1 + drift, 3, 1);
    ctx.fillRect(cx - 2, cy + drift, 1, 1);
    ctx.fillRect(cx + 2, cy + drift, 1, 1);
  } else {
    // Right chevron
    ctx.fillRect(cx + 1 + drift, cy, 1, 1);
    ctx.fillRect(cx + drift, cy - 1, 1, 3);
    ctx.fillRect(cx - 1 + drift, cy - 2, 1, 1);
    ctx.fillRect(cx - 1 + drift, cy + 2, 1, 1);
  }
  ctx.restore();
}
