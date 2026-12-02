import type { ThemeMode } from '../../shared/theme/themeStyles';
import type { SleepRecord } from '../../shared/types/sleep';

export type RgbTuple = [number, number, number];

export interface SanctuaryPalette {
  footerBg: string;
  borderColor: string;
  textMain: string;
  textMute: string;
  skyTop: string;
  skyMid: string;
  skyLow: string;
  skyHorizon: string;
  waterTop: string;
  waterMid: string;
  waterBot: string;
  farSilhouette: string;
  stoneTop: string;
  stoneTopDim: string;
  stoneLeft: string;
  stoneRight: string;
  accentTop: string;
  accentLeft: string;
  accentRight: string;
  basinTeal: string;
  waterfall: string;
  archDark: string;
  moonLit: string;
  moonWarm: string;
  clockRing: string;
  sleepArc: string;
  targetArc: string;
  lateAccent: string;
  lantern: string;
}

const PALETTE_RGB_KEYS = [
  'skyTop', 'skyMid', 'skyLow', 'skyHorizon', 'waterTop', 'waterMid', 'waterBot',
  'farSilhouette', 'stoneTop', 'stoneTopDim', 'stoneLeft', 'stoneRight',
  'accentTop', 'accentLeft', 'accentRight', 'basinTeal', 'waterfall', 'archDark',
  'moonLit', 'moonWarm', 'clockRing', 'sleepArc', 'targetArc', 'lateAccent', 'lantern',
] as const;

type PaletteRgbKey = (typeof PALETTE_RGB_KEYS)[number];
type PaletteRgbMap = Record<PaletteRgbKey, RgbTuple>;

/** 四套《纪念碑谷》水宫色境，与 App 四套内置主题一一对应 */
export const SANCTUARY_PALETTES: Record<ThemeMode, SanctuaryPalette> = {
  midnight: {
    footerBg: '#0c0f1d',
    borderColor: 'rgba(255, 246, 236, 0.08)',
    textMain: '#fcf6ee',
    textMute: '#aba6bf',
    skyTop: '#151933',
    skyMid: '#2b2d56',
    skyLow: '#694e6f',
    skyHorizon: '#cc8983',
    waterTop: '#232345',
    waterMid: '#13172e',
    waterBot: '#0c0f1d',
    farSilhouette: '#3d355e',
    stoneTop: '#fbf3ea',
    stoneTopDim: '#ddd3dc',
    stoneLeft: '#aaa7cc',
    stoneRight: '#4c4e7d',
    accentTop: '#f5cdc4',
    accentLeft: '#d98d88',
    accentRight: '#8c4c59',
    basinTeal: '#5eb8b4',
    waterfall: '#d8f6f4',
    archDark: '#191b36',
    moonLit: '#fff7ea',
    moonWarm: '#f4dcc0',
    clockRing: '#f2e2ce',
    sleepArc: '#f7d5a8',
    targetArc: '#7ad4c8',
    lateAccent: '#f08a7e',
    lantern: '#ffe2a8',
  },
  serene_blue: {
    footerBg: '#051018',
    borderColor: 'rgba(210, 248, 244, 0.08)',
    textMain: '#f2fbfa',
    textMute: '#8bb4c2',
    skyTop: '#0a1c2b',
    skyMid: '#15394d',
    skyLow: '#295e6e',
    skyHorizon: '#6ba8ab',
    waterTop: '#123042',
    waterMid: '#0a1e2c',
    waterBot: '#051018',
    farSilhouette: '#1d4757',
    stoneTop: '#f5fcfb',
    stoneTopDim: '#c2dddf',
    stoneLeft: '#8ec4cd',
    stoneRight: '#326375',
    accentTop: '#b7eee9',
    accentLeft: '#5ebdb8',
    accentRight: '#266d73',
    basinTeal: '#7fe3da',
    waterfall: '#e6fffe',
    archDark: '#0b202e',
    moonLit: '#f6fefe',
    moonWarm: '#c8f2ee',
    clockRing: '#d4f2ef',
    sleepArc: '#a8efe8',
    targetArc: '#73dbd1',
    lateAccent: '#f2af79',
    lantern: '#ffe7ad',
  },
  warm_amber: {
    footerBg: '#110b0b',
    borderColor: 'rgba(255, 232, 200, 0.08)',
    textMain: '#fdf5ea',
    textMute: '#bfa18e',
    skyTop: '#201420',
    skyMid: '#432734',
    skyLow: '#874a4a',
    skyHorizon: '#e09d72',
    waterTop: '#311d23',
    waterMid: '#1d1215',
    waterBot: '#110b0b',
    farSilhouette: '#542f3a',
    stoneTop: '#fcf2e4',
    stoneTopDim: '#e0c9b7',
    stoneLeft: '#d2a38d',
    stoneRight: '#6d4446',
    accentTop: '#f8d7b0',
    accentLeft: '#db9369',
    accentRight: '#8c4b41',
    basinTeal: '#75baa8',
    waterfall: '#e9f6ef',
    archDark: '#241317',
    moonLit: '#fff5e0',
    moonWarm: '#f7d5a3',
    clockRing: '#f5dcc0',
    sleepArc: '#fad08e',
    targetArc: '#84c9b8',
    lateAccent: '#ed7d6b',
    lantern: '#ffe4a6',
  },
  pure_dark: {
    footerBg: '#05070d',
    borderColor: 'rgba(235, 240, 255, 0.075)',
    textMain: '#f7f9ff',
    textMute: '#8e96ad',
    skyTop: '#080c18',
    skyMid: '#141c32',
    skyLow: '#2a3552',
    skyHorizon: '#566487',
    waterTop: '#12182b',
    waterMid: '#0a0e1a',
    waterBot: '#05070d',
    farSilhouette: '#1e2740',
    stoneTop: '#f4f6fb',
    stoneTopDim: '#bcc4d9',
    stoneLeft: '#8f9bb8',
    stoneRight: '#3a4461',
    accentTop: '#d7e6f5',
    accentLeft: '#7ba7c7',
    accentRight: '#3b5b7a',
    basinTeal: '#78c7c2',
    waterfall: '#eaf9fc',
    archDark: '#0b0f1c',
    moonLit: '#ffffff',
    moonWarm: '#dce3f5',
    clockRing: '#e1e6f5',
    sleepArc: '#e6ecfa',
    targetArc: '#7ec9c4',
    lateAccent: '#eb9d75',
    lantern: '#fce5b8',
  },
};

export const SCENE_W = 360;
export const SCENE_H = 476;
const WATER_Y = 328;

const CLK_CX = 180;
const CLK_CY = 108;
const CLK_R_OUT = 73;
const CLK_R_TICK = 69;
const CLK_R_ARC = 62;
const CLK_R_IN = 43;
const MOON_R = 33;

const COS30 = 0.8660254;
const SIN30 = 0.5;
const U = 16.4;
const OX = 180;
const OY = 364;

const DEV_THRESHOLD_MIN = 45;
const RESTING_PEDESTAL_H = 0.3;

interface PlatformDef {
  idx: number;
  gx: number;
  gy: number;
  baseZ: number;
  half: number;
  doorFace: 'left' | 'right';
  accent: boolean;
  summit?: boolean;
}

const PLATFORMS: readonly PlatformDef[] = [
  { idx: 0, gx: -4.2, gy: 3.5, baseZ: 1.55, half: 0.52, doorFace: 'left', accent: false },
  { idx: 1, gx: -1.6, gy: 3.6, baseZ: 2.35, half: 0.52, doorFace: 'left', accent: true },
  { idx: 2, gx: -1.8, gy: 0.8, baseZ: 3.35, half: 0.52, doorFace: 'left', accent: false },
  { idx: 3, gx: 0.0, gy: 0.0, baseZ: 4.55, half: 0.58, doorFace: 'left', accent: false, summit: true },
  { idx: 4, gx: 2.2, gy: 0.1, baseZ: 2.45, half: 0.54, doorFace: 'right', accent: true },
  { idx: 5, gx: 2.4, gy: -2.4, baseZ: 3.15, half: 0.52, doorFace: 'right', accent: false },
  { idx: 6, gx: 4.6, gy: -3.0, baseZ: 1.75, half: 0.54, doorFace: 'right', accent: false },
];

const SLOT_PATTERNS: Record<number, readonly number[]> = {
  1: [3],
  2: [2, 4],
  3: [1, 3, 5],
  4: [1, 2, 4, 5],
  5: [0, 1, 3, 5, 6],
  6: [0, 1, 2, 4, 5, 6],
  7: [0, 1, 2, 3, 4, 5, 6],
};

/** 1~7 晚记录在 7 座月台上的对称左至右分布，确保少量记录时圣殿构图依然居中平衡 */
export function slotIndicesForCount(count: number): readonly number[] {
  const clamped = Math.max(0, Math.min(7, Math.floor(count)));
  return SLOT_PATTERNS[clamped] ?? [];
}

export function clockToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

export function toNightMinutes(hhmm: string): number {
  const m = clockToMinutes(hhmm);
  return m < 18 * 60 ? m + 1440 : m;
}

export function minToClockRad(hhmm: string): number {
  return (clockToMinutes(hhmm) / 1440) * Math.PI * 2 - Math.PI / 2;
}

export function shortestAngleDelta(fromRad: number, toRad: number): number {
  const twoPi = Math.PI * 2;
  return ((((toRad - fromRad) % twoPi) + Math.PI * 3) % twoPi) - Math.PI;
}

export function computeMoonPhase(score: number): number {
  const raw = Math.max(0, Math.min(1, (score - 56) / 38));
  return raw < 0.55
    ? 0.16 + raw * 0.42
    : 0.39 + Math.pow((raw - 0.55) / 0.45, 0.85) * 0.61;
}

export function computePedestalHeight(score: number, durationMinutes: number): number {
  const hNorm = Math.max(
    0,
    Math.min(1, ((score - 55) / 45) * 0.62 + ((durationMinutes - 310) / 190) * 0.38),
  );
  return 0.55 + hNorm * 1.2;
}

export function formatShortDuration(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return m === 0 ? `${h}h` : `${h}h ${String(m).padStart(2, '0')}m`;
}

const WEEKDAYS_ZH = ['日', '一', '二', '三', '四', '五', '六'] as const;

export function formatShortDateWithWeekday(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return dateStr.slice(5);
  const dt = new Date(y, m - 1, d);
  const wd = WEEKDAYS_ZH[dt.getDay()] ?? '';
  return `${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')} 周${wd}`;
}

export interface SanctuaryNightSlot {
  record: SleepRecord;
  recordIndex: number;
  platformIdx: number;
  offTarget: boolean;
  pedH: number;
  phase: number;
  hasSpire: boolean;
  bedRad: number;
  wakeRad: number;
}

export interface SanctuarySceneInput {
  slots: SanctuaryNightSlot[];
  activeRecordIndex: number;
  targetBedRad: number | null;
  targetWakeRad: number | null;
  themeMode: ThemeMode;
}

export function buildSanctuarySlots(
  last7Records: SleepRecord[],
  targetBedtime?: string,
  targetWakeTime?: string,
): {
  slots: SanctuaryNightSlot[];
  targetBedRad: number | null;
  targetWakeRad: number | null;
} {
  const capped = last7Records.slice(-7);
  const indices = slotIndicesForCount(capped.length);

  // 若用户未设置目标作息，用近 7 晚入睡/醒来均值作为柔和参考弧
  const avgStartMin = capped.length
    ? Math.round(capped.reduce((sum, r) => sum + toNightMinutes(r.bedtime), 0) / capped.length)
    : null;
  const avgWakeMin = capped.length
    ? Math.round(capped.reduce((sum, r) => sum + clockToMinutes(r.wakeTime), 0) / capped.length)
    : null;

  const targetStartMin = targetBedtime ? toNightMinutes(targetBedtime) : avgStartMin;
  const targetBedRad = targetBedtime
    ? minToClockRad(targetBedtime)
    : avgStartMin !== null
      ? (((avgStartMin % 1440) / 1440) * Math.PI * 2 - Math.PI / 2)
      : null;
  const targetWakeRad = targetWakeTime
    ? minToClockRad(targetWakeTime)
    : avgWakeMin !== null
      ? (((avgWakeMin % 1440) / 1440) * Math.PI * 2 - Math.PI / 2)
      : null;

  const slots: SanctuaryNightSlot[] = capped.map((record, i) => {
    const startMin = toNightMinutes(record.bedtime);
    const offTarget = targetStartMin !== null && Math.abs(startMin - targetStartMin) >= DEV_THRESHOLD_MIN;
    return {
      record,
      recordIndex: i,
      platformIdx: indices[i] ?? 3,
      offTarget,
      pedH: computePedestalHeight(record.sleepScore, record.durationMinutes),
      phase: computeMoonPhase(record.sleepScore),
      hasSpire: record.sleepScore >= 90 && !offTarget,
      bedRad: minToClockRad(record.bedtime),
      wakeRad: minToClockRad(record.wakeTime),
    };
  });

  return { slots, targetBedRad, targetWakeRad };
}

export interface PlatformHitRect {
  recordIndex: number;
  platformIdx: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SanctuaryAnimState {
  pal: PaletteRgbMap;
  bedRad: number;
  wakeRad: number;
  moonPhase: number;
  lateBlend: number;
  beamX: number;
  pedHs: number[];
  lifts: number[];
  dialSpin: number;
}

function hexToRgb(hex: string): RgbTuple {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbStr(rgb: RgbTuple, a = 1): string {
  return a >= 0.999
    ? `rgb(${Math.round(rgb[0])},${Math.round(rgb[1])},${Math.round(rgb[2])})`
    : `rgba(${Math.round(rgb[0])},${Math.round(rgb[1])},${Math.round(rgb[2])},${a.toFixed(3)})`;
}

function mixRgb(a: RgbTuple, b: RgbTuple, t: number): RgbTuple {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

function paletteToRgbMap(mode: ThemeMode): PaletteRgbMap {
  const p = SANCTUARY_PALETTES[mode] ?? SANCTUARY_PALETTES.midnight;
  const out = {} as PaletteRgbMap;
  for (const k of PALETTE_RGB_KEYS) out[k] = hexToRgb(p[k]);
  return out;
}

function iso(gx: number, gy: number, gz: number): [number, number] {
  return [
    OX + (gx - gy) * U * COS30,
    OY + (gx + gy) * U * SIN30 - gz * U,
  ];
}

export function createSanctuaryAnimState(input: SanctuarySceneInput): SanctuaryAnimState {
  const active = input.slots[input.activeRecordIndex] ?? input.slots[input.slots.length - 1];
  const byPlatform = new Map(input.slots.map((s) => [s.platformIdx, s]));
  const activePlat = PLATFORMS[active?.platformIdx ?? 3] ?? PLATFORMS[3];

  return {
    pal: paletteToRgbMap(input.themeMode),
    bedRad: active ? active.bedRad : minToClockRad('23:30'),
    wakeRad: active ? active.wakeRad : minToClockRad('07:30'),
    moonPhase: active ? active.phase : 0.85,
    lateBlend: active?.offTarget ? 1 : 0,
    beamX: iso(activePlat.gx, activePlat.gy, 0)[0],
    pedHs: PLATFORMS.map((pl) => byPlatform.get(pl.idx)?.pedH ?? RESTING_PEDESTAL_H),
    lifts: PLATFORMS.map((pl) => (active && pl.idx === active.platformIdx ? 0.34 : 0)),
    dialSpin: (active?.platformIdx ?? 3) * 0.42,
  };
}

export function stepSanctuaryAnim(
  anim: SanctuaryAnimState,
  input: SanctuarySceneInput,
  dt: number,
  instant = false,
): void {
  const active = input.slots[input.activeRecordIndex] ?? input.slots[input.slots.length - 1];
  if (!active) return;

  const kColor = instant ? 1 : 1 - Math.exp(-5.5 * dt);
  const kFast = instant ? 1 : 1 - Math.exp(-8.5 * dt);
  const kMed = instant ? 1 : 1 - Math.exp(-6.5 * dt);

  const targetPal = paletteToRgbMap(input.themeMode);
  for (const key of PALETTE_RGB_KEYS) {
    anim.pal[key] = mixRgb(anim.pal[key], targetPal[key], kColor);
  }

  anim.bedRad += shortestAngleDelta(anim.bedRad, active.bedRad) * kFast;
  anim.wakeRad += shortestAngleDelta(anim.wakeRad, active.wakeRad) * kFast;
  anim.moonPhase += (active.phase - anim.moonPhase) * kMed;
  anim.lateBlend += ((active.offTarget ? 1 : 0) - anim.lateBlend) * kMed;
  anim.dialSpin += (active.platformIdx * 0.42 - anim.dialSpin) * kMed;

  const actPlat = PLATFORMS[active.platformIdx] ?? PLATFORMS[3];
  const targetBeamX = iso(actPlat.gx, actPlat.gy, 0)[0];
  anim.beamX += (targetBeamX - anim.beamX) * kFast;

  const byPlatform = new Map(input.slots.map((s) => [s.platformIdx, s]));
  for (let i = 0; i < PLATFORMS.length; i += 1) {
    const slot = byPlatform.get(i);
    const targetH = slot ? slot.pedH : RESTING_PEDESTAL_H;
    const targetLift = i === active.platformIdx ? 0.34 : 0;
    anim.pedHs[i] += (targetH - anim.pedHs[i]) * kMed;
    anim.lifts[i] += (targetLift - anim.lifts[i]) * kFast;
  }
}

const STARS = [
  { x: 34, y: 48, r: 1.15, ph: 0.4, sp: 1.5, star4: true },
  { x: 326, y: 56, r: 1.05, ph: 2.1, sp: 1.2, star4: true },
  { x: 60, y: 112, r: 0.85, ph: 1.1, sp: 1.8, star4: false },
  { x: 304, y: 118, r: 0.85, ph: 3.4, sp: 1.4, star4: false },
  { x: 26, y: 170, r: 0.75, ph: 4.0, sp: 1.1, star4: false },
  { x: 332, y: 176, r: 0.8, ph: 0.9, sp: 1.7, star4: false },
  { x: 84, y: 62, r: 0.7, ph: 2.8, sp: 1.6, star4: false },
  { x: 280, y: 74, r: 0.7, ph: 5.1, sp: 1.3, star4: false },
] as const;

const MOTES = Array.from({ length: 16 }, (_, i) => ({
  x: 34 + ((i * 53) % 292),
  y: 52 + ((i * 71) % 280),
  r: 0.65 + (i % 3) * 0.35,
  vy: 3.0 + (i % 4) * 1.3,
  sway: 5 + (i % 3) * 3.5,
  phase: i * 1.37,
}));

let cachedGrainCanvas: HTMLCanvasElement | null = null;
function getGrainCanvas(): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  if (cachedGrainCanvas) return cachedGrainCanvas;
  const c = document.createElement('canvas');
  c.width = 96;
  c.height = 96;
  const g = c.getContext('2d');
  if (!g) return null;
  const img = g.createImageData(96, 96);
  // 确定性伪随机噪声，保证跨帧与跨设备纸纹质感一致
  let seed = 4219;
  for (let i = 0; i < img.data.length; i += 4) {
    seed = (seed * 16807) % 2147483647;
    const v = seed & 255;
    img.data[i] = v;
    img.data[i + 1] = v;
    img.data[i + 2] = v;
    img.data[i + 3] = 10;
  }
  g.putImageData(img, 0, 0);
  cachedGrainCanvas = c;
  return c;
}

function poly(
  ctx: CanvasRenderingContext2D,
  pts: Array<[number, number]>,
  fill: string | CanvasGradient | null,
  stroke: string | null = null,
  lw = 0.7,
): void {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw;
    ctx.stroke();
  }
}

function drawIsoBox(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  cTop: string,
  cLeft: string,
  cRight: string,
  opts: { noTop?: boolean; crease?: boolean } = {},
): void {
  const pTop: Array<[number, number]> = [iso(x0, y0, z1), iso(x1, y0, z1), iso(x1, y1, z1), iso(x0, y1, z1)];
  const pLeft: Array<[number, number]> = [iso(x0, y1, z1), iso(x1, y1, z1), iso(x1, y1, z0), iso(x0, y1, z0)];
  const pRight: Array<[number, number]> = [iso(x1, y1, z1), iso(x1, y0, z1), iso(x1, y0, z0), iso(x1, y1, z0)];

  poly(ctx, pLeft, cLeft);
  poly(ctx, pRight, cRight);
  if (!opts.noTop) poly(ctx, pTop, cTop);

  if (opts.crease !== false) {
    const ft = iso(x1, y1, z1);
    const fb = iso(x1, y1, z0);
    const lt = iso(x0, y1, z1);
    const rt = iso(x1, y0, z1);
    ctx.beginPath();
    ctx.moveTo(ft[0], ft[1]);
    ctx.lineTo(fb[0], fb[1]);
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 0.7;
    ctx.stroke();

    if (!opts.noTop) {
      ctx.beginPath();
      ctx.moveTo(lt[0], lt[1]);
      ctx.lineTo(ft[0], ft[1]);
      ctx.lineTo(rt[0], rt[1]);
      ctx.strokeStyle = 'rgba(255,255,255,0.34)';
      ctx.lineWidth = 0.65;
      ctx.stroke();
    }
  }
}

function drawIsoPyramid(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  half: number,
  zBase: number,
  hPeak: number,
  cLeft: string,
  cRight: string,
): void {
  const pPeak = iso(cx, cy, zBase + hPeak);
  const pBL = iso(cx - half, cy + half, zBase);
  const pFront = iso(cx + half, cy + half, zBase);
  const pBR = iso(cx + half, cy - half, zBase);
  poly(ctx, [pPeak, pBL, pFront], cLeft);
  poly(ctx, [pPeak, pFront, pBR], cRight);
  ctx.beginPath();
  ctx.moveTo(pPeak[0], pPeak[1]);
  ctx.lineTo(pFront[0], pFront[1]);
  ctx.strokeStyle = 'rgba(255,255,255,0.32)';
  ctx.lineWidth = 0.65;
  ctx.stroke();
}

function drawIsoArch(
  ctx: CanvasRenderingContext2D,
  face: 'left' | 'right',
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  zBase: number,
  h: number,
  fill: string,
  opts: { span?: number; glowRgb?: RgbTuple | null; glowR?: number; innerWall?: string } = {},
): void {
  const halfSpan = opts.span ?? 0.25;
  const zArch = zBase + h * 0.58;
  const zPeak = zBase + h;
  let pBL: [number, number];
  let pBR: [number, number];
  let pML: [number, number];
  let pMR: [number, number];
  let pTop: [number, number];

  if (face === 'left') {
    const xa = x0 + (x1 - x0) * (0.5 - halfSpan);
    const xb = x0 + (x1 - x0) * (0.5 + halfSpan);
    const xm = (xa + xb) / 2;
    pBL = iso(xa, y1, zBase);
    pBR = iso(xb, y1, zBase);
    pML = iso(xa, y1, zArch);
    pMR = iso(xb, y1, zArch);
    pTop = iso(xm, y1, zPeak);
  } else {
    const ya = y0 + (y1 - y0) * (0.5 - halfSpan);
    const yb = y0 + (y1 - y0) * (0.5 + halfSpan);
    const ym = (ya + yb) / 2;
    pBL = iso(x1, yb, zBase);
    pBR = iso(x1, ya, zBase);
    pML = iso(x1, yb, zArch);
    pMR = iso(x1, ya, zArch);
    pTop = iso(x1, ym, zPeak);
  }

  if (opts.glowRgb) {
    const cx = (pBL[0] + pBR[0]) / 2;
    const cy = (pBL[1] + pTop[1]) / 2;
    const gr = opts.glowR ?? 15;
    const rg = ctx.createRadialGradient(cx, cy, 1, cx, cy, gr);
    rg.addColorStop(0, rgbStr(opts.glowRgb, 0.44));
    rg.addColorStop(1, rgbStr(opts.glowRgb, 0));
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.arc(cx, cy, gr, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.beginPath();
  ctx.moveTo(pBL[0], pBL[1]);
  ctx.lineTo(pML[0], pML[1]);
  ctx.quadraticCurveTo(pTop[0], pTop[1], pMR[0], pMR[1]);
  ctx.lineTo(pBR[0], pBR[1]);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();

  if (opts.innerWall) {
    ctx.save();
    ctx.clip();
    ctx.beginPath();
    if (face === 'left') {
      ctx.moveTo(pBL[0], pBL[1]);
      ctx.lineTo(pML[0], pML[1]);
      ctx.quadraticCurveTo(pTop[0], pTop[1], pMR[0], pMR[1]);
      ctx.lineTo(pMR[0] - 4.5, pMR[1] + 2.2);
      ctx.lineTo(pBL[0] + 5.5, pBL[1]);
    } else {
      ctx.moveTo(pBR[0], pBR[1]);
      ctx.lineTo(pMR[0], pMR[1]);
      ctx.quadraticCurveTo(pTop[0], pTop[1], pML[0], pML[1]);
      ctx.lineTo(pML[0] + 4.5, pML[1] + 2.2);
      ctx.lineTo(pBR[0] - 5.5, pBR[1]);
    }
    ctx.closePath();
    ctx.fillStyle = opts.innerWall;
    ctx.fill();
    ctx.restore();
  }
}

function drawMonumentStairs(
  ctx: CanvasRenderingContext2D,
  axis: 'x' | 'y',
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  zStart: number,
  zEnd: number,
  steps: number,
  cTop: string,
  cLeft: string,
  cRight: string,
  thickness = 0.26,
): void {
  const order: number[] = [];
  for (let s = 0; s < steps; s += 1) order.push(s);
  if (axis === 'y' && y1 < y0) order.reverse();

  for (const s of order) {
    const f0 = s / steps;
    const f1 = (s + 1) / steps;
    const zs = zStart + (zEnd - zStart) * f1;
    const zb = zs - thickness;
    if (axis === 'x') {
      const xa = x0 + (x1 - x0) * f0;
      const xb = x0 + (x1 - x0) * f1;
      drawIsoBox(ctx, Math.min(xa, xb), y0, zb, Math.max(xa, xb), y1, zs, cTop, cLeft, cRight, { crease: false });
    } else {
      const ya = y0 + (y1 - y0) * f0;
      const yb = y0 + (y1 - y0) * f1;
      drawIsoBox(ctx, x0, Math.min(ya, yb), zb, x1, Math.max(ya, yb), zs, cTop, cLeft, cRight, { crease: false });
    }
  }
}

function drawFourPointStar(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, fill: string): void {
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.quadraticCurveTo(cx, cy, cx + r, cy);
  ctx.quadraticCurveTo(cx, cy, cx, cy + r);
  ctx.quadraticCurveTo(cx, cy, cx - r, cy);
  ctx.quadraticCurveTo(cx, cy, cx, cy - r);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function drawMiniCrescent(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  fill: string,
  cutFill: string,
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(r * 0.45, -r * 0.2, r * 0.82, 0, Math.PI * 2);
  ctx.fillStyle = cutFill;
  ctx.fill();
  ctx.restore();
}

function drawPillRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  const r = h / 2;
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arc(x + w - r, y + r, r, -Math.PI / 2, Math.PI / 2);
  ctx.lineTo(x + r, y + h);
  ctx.arc(x + r, y + r, r, Math.PI / 2, -Math.PI / 2);
  ctx.closePath();
  ctx.fill();
}

function drawLunarClock(
  ctx: CanvasRenderingContext2D,
  anim: SanctuaryAnimState,
  input: SanctuarySceneInput,
  actColorRgb: RgbTuple,
): void {
  const pal = anim.pal;

  const halo = ctx.createRadialGradient(CLK_CX, CLK_CY, MOON_R * 0.4, CLK_CX, CLK_CY, CLK_R_OUT + 38);
  halo.addColorStop(0, rgbStr(pal.moonLit, 0.2));
  halo.addColorStop(0.45, rgbStr(pal.moonWarm, 0.08));
  halo.addColorStop(1, rgbStr(pal.moonLit, 0));
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(CLK_CX, CLK_CY, CLK_R_OUT + 38, 0, Math.PI * 2);
  ctx.fill();

  ctx.beginPath();
  ctx.arc(CLK_CX, CLK_CY, CLK_R_OUT, 0, Math.PI * 2);
  ctx.strokeStyle = rgbStr(pal.clockRing, 0.24);
  ctx.lineWidth = 0.95;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(CLK_CX, CLK_CY, CLK_R_IN, 0, Math.PI * 2);
  ctx.strokeStyle = rgbStr(pal.clockRing, 0.14);
  ctx.lineWidth = 0.75;
  ctx.stroke();

  // 内星轨旋转微弧
  ctx.save();
  ctx.translate(CLK_CX, CLK_CY);
  ctx.rotate(anim.dialSpin);
  ctx.beginPath();
  ctx.arc(0, 0, CLK_R_IN, -0.45, 0.45);
  ctx.strokeStyle = rgbStr(pal.clockRing, 0.36);
  ctx.lineWidth = 1.2;
  ctx.lineCap = 'round';
  ctx.stroke();
  for (let k = 0; k < 2; k += 1) {
    const ang = k * Math.PI;
    const dx = Math.cos(ang) * CLK_R_IN;
    const dy = Math.sin(ang) * CLK_R_IN;
    poly(ctx, [[dx, dy - 2.3], [dx + 1.9, dy], [dx, dy + 2.3], [dx - 1.9, dy]], rgbStr(pal.clockRing, 0.54));
  }
  ctx.restore();

  // 目标作息参考弧
  if (input.targetBedRad !== null && input.targetWakeRad !== null) {
    const tSpan = ((input.targetWakeRad - input.targetBedRad) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
    ctx.beginPath();
    ctx.arc(CLK_CX, CLK_CY, CLK_R_OUT, input.targetBedRad, input.targetBedRad + tSpan);
    ctx.strokeStyle = rgbStr(pal.targetArc, 0.6);
    ctx.lineWidth = 1.9;
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  // 当晚睡眠柔光扇面
  const sSpan = ((anim.wakeRad - anim.bedRad) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
  const endRad = anim.bedRad + sSpan;
  const wedgeGrad = ctx.createRadialGradient(CLK_CX, CLK_CY, CLK_R_IN, CLK_CX, CLK_CY, CLK_R_ARC);
  wedgeGrad.addColorStop(0, rgbStr(actColorRgb, 0.03));
  wedgeGrad.addColorStop(1, rgbStr(actColorRgb, 0.25));
  ctx.beginPath();
  ctx.arc(CLK_CX, CLK_CY, CLK_R_ARC, anim.bedRad, endRad);
  ctx.arc(CLK_CX, CLK_CY, CLK_R_IN, endRad, anim.bedRad, true);
  ctx.closePath();
  ctx.fillStyle = wedgeGrad;
  ctx.fill();

  // 外环 24h 刻度与 00 / 06 / 12 / 18
  for (let h = 0; h < 24; h += 2) {
    const a = (h / 24) * Math.PI * 2 - Math.PI / 2;
    const isCard = h % 6 === 0;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    if (isCard) {
      ctx.beginPath();
      ctx.moveTo(CLK_CX + ca * (CLK_R_TICK - 2), CLK_CY + sa * (CLK_R_TICK - 2));
      ctx.lineTo(CLK_CX + ca * (CLK_R_OUT - 0.5), CLK_CY + sa * (CLK_R_OUT - 0.5));
      ctx.strokeStyle = rgbStr(h === 0 ? pal.moonLit : pal.clockRing, h === 0 ? 0.94 : 0.62);
      ctx.lineWidth = h === 0 ? 1.45 : 1.05;
      ctx.lineCap = 'round';
      ctx.stroke();

      ctx.save();
      ctx.font = `${h === 0 ? '600 9px' : '500 8px'} "SF Pro Display", -apple-system, sans-serif`;
      ctx.fillStyle = rgbStr(h === 0 ? pal.moonLit : pal.clockRing, h === 0 ? 0.94 : 0.56);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const lr = CLK_R_OUT + 10.5;
      ctx.fillText(String(h).padStart(2, '0'), CLK_CX + ca * lr, CLK_CY + sa * lr);
      ctx.restore();
    } else {
      ctx.beginPath();
      ctx.arc(CLK_CX + ca * CLK_R_TICK, CLK_CY + sa * CLK_R_TICK, 0.95, 0, Math.PI * 2);
      ctx.fillStyle = rgbStr(pal.clockRing, 0.34);
      ctx.fill();
    }
  }

  // 液态月光睡眠弧带
  ctx.beginPath();
  ctx.arc(CLK_CX, CLK_CY, CLK_R_ARC, anim.bedRad, endRad);
  ctx.strokeStyle = rgbStr(actColorRgb, 0.24);
  ctx.lineWidth = 7.5;
  ctx.lineCap = 'round';
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(CLK_CX, CLK_CY, CLK_R_ARC, anim.bedRad, endRad);
  ctx.strokeStyle = rgbStr(actColorRgb, 0.96);
  ctx.lineWidth = 2.8;
  ctx.lineCap = 'round';
  ctx.stroke();

  // 双雕塑指针（入睡月牙 / 醒来晨星）
  const drawPointer = (rad: number, colorRgb: RgbTuple, isBed: boolean) => {
    const ca = Math.cos(rad);
    const sa = Math.sin(rad);
    const px = -sa;
    const py = ca;

    ctx.beginPath();
    ctx.moveTo(CLK_CX + ca * (MOON_R + 3.5), CLK_CY + sa * (MOON_R + 3.5));
    ctx.lineTo(CLK_CX + ca * (CLK_R_IN + 1), CLK_CY + sa * (CLK_R_IN + 1));
    ctx.strokeStyle = rgbStr(colorRgb, 0.22);
    ctx.lineWidth = 0.75;
    ctx.stroke();

    const r0 = CLK_R_IN - 1.5;
    const r1 = CLK_R_ARC - 4.8;
    const w0 = isBed ? 1.9 : 1.4;
    poly(
      ctx,
      [
        [CLK_CX + ca * r0 + px * w0, CLK_CY + sa * r0 + py * w0],
        [CLK_CX + ca * r1, CLK_CY + sa * r1],
        [CLK_CX + ca * r0 - px * w0, CLK_CY + sa * r0 - py * w0],
      ],
      rgbStr(colorRgb, isBed ? 0.96 : 0.92),
    );

    const tipX = CLK_CX + ca * CLK_R_ARC;
    const tipY = CLK_CY + sa * CLK_R_ARC;
    if (isBed) {
      ctx.beginPath();
      ctx.arc(tipX, tipY, 4.7, 0, Math.PI * 2);
      ctx.fillStyle = rgbStr(pal.skyTop, 0.94);
      ctx.fill();
      ctx.strokeStyle = rgbStr(colorRgb, 0.96);
      ctx.lineWidth = 1.3;
      ctx.stroke();
      drawMiniCrescent(ctx, tipX - 0.25, tipY, 2.35, rgbStr(pal.moonLit, 0.98), rgbStr(pal.skyTop, 0.96));
    } else {
      ctx.beginPath();
      ctx.arc(tipX, tipY, 4.0, 0, Math.PI * 2);
      ctx.fillStyle = rgbStr(pal.skyTop, 0.88);
      ctx.fill();
      drawFourPointStar(ctx, tipX, tipY, 3.9, rgbStr(pal.moonLit, 0.98));
    }
  };

  drawPointer(anim.bedRad, actColorRgb, true);
  drawPointer(anim.wakeRad, pal.moonLit, false);

  // 中心立体珠光大月相
  ctx.save();
  ctx.translate(CLK_CX, CLK_CY);
  ctx.rotate(-0.28);

  const mGlow = ctx.createRadialGradient(8, -6, 3, 0, 0, MOON_R + 16);
  mGlow.addColorStop(0, rgbStr(pal.moonLit, 0.22 + anim.moonPhase * 0.16));
  mGlow.addColorStop(0.6, rgbStr(pal.moonWarm, 0.08));
  mGlow.addColorStop(1, rgbStr(pal.moonLit, 0));
  ctx.fillStyle = mGlow;
  ctx.beginPath();
  ctx.arc(0, 0, MOON_R + 16, 0, Math.PI * 2);
  ctx.fill();

  const darkMoon = ctx.createRadialGradient(10, -8, 3, 0, 0, MOON_R);
  darkMoon.addColorStop(0, rgbStr(pal.skyMid, 0.22));
  darkMoon.addColorStop(1, rgbStr(pal.skyTop, 0.5));
  ctx.beginPath();
  ctx.arc(0, 0, MOON_R, 0, Math.PI * 2);
  ctx.fillStyle = darkMoon;
  ctx.fill();

  const p = anim.moonPhase;
  const rx = Math.max(0.35, Math.abs(1 - 2 * p) * MOON_R);
  ctx.beginPath();
  if (p >= 0.98) {
    ctx.arc(0, 0, MOON_R, 0, Math.PI * 2);
  } else {
    ctx.arc(0, 0, MOON_R, -Math.PI / 2, Math.PI / 2, false);
    const steps = 48;
    for (let s = 0; s <= steps; s += 1) {
      const theta = Math.PI / 2 - (s / steps) * Math.PI;
      const x = (p >= 0.5 ? -1 : 1) * Math.cos(theta) * rx;
      const y = Math.sin(theta) * MOON_R;
      ctx.lineTo(x, y);
    }
  }
  ctx.closePath();

  const moonGrad = ctx.createRadialGradient(MOON_R * 0.36, -MOON_R * 0.28, 2, 0, 0, MOON_R * 1.15);
  moonGrad.addColorStop(0, '#ffffff');
  moonGrad.addColorStop(0.55, rgbStr(pal.moonLit, 0.98));
  moonGrad.addColorStop(0.88, rgbStr(pal.moonWarm, 0.9));
  moonGrad.addColorStop(1, rgbStr(pal.stoneLeft, 0.52));
  ctx.fillStyle = moonGrad;
  ctx.fill();

  ctx.save();
  ctx.clip();
  const limbShade = ctx.createRadialGradient(MOON_R * 0.45, -MOON_R * 0.3, MOON_R * 0.15, 0, 0, MOON_R * 1.05);
  limbShade.addColorStop(0, 'rgba(255,255,255,0)');
  limbShade.addColorStop(0.75, 'rgba(255,255,255,0)');
  limbShade.addColorStop(1, rgbStr(pal.skyMid, 0.25));
  ctx.fillStyle = limbShade;
  ctx.fillRect(-MOON_R, -MOON_R, MOON_R * 2, MOON_R * 2);
  ctx.restore();

  ctx.beginPath();
  ctx.arc(0, 0, MOON_R - 0.45, -Math.PI / 2, Math.PI / 2, false);
  ctx.strokeStyle = 'rgba(255,255,255,0.68)';
  ctx.lineWidth = 0.95;
  ctx.stroke();
  ctx.restore();
}

function drawWaterPalaceMonument(
  ctx: CanvasRenderingContext2D,
  t: number,
  anim: SanctuaryAnimState,
  input: SanctuarySceneInput,
  actColorRgb: RgbTuple,
): PlatformHitRect[] {
  const pal = anim.pal;
  const cTop = rgbStr(pal.stoneTop);
  const cTopDim = rgbStr(pal.stoneTopDim);
  const cLeft = rgbStr(pal.stoneLeft);
  const cRight = rgbStr(pal.stoneRight);
  const cAccTop = rgbStr(pal.accentTop);
  const cAccLeft = rgbStr(pal.accentLeft);
  const cAccRight = rgbStr(pal.accentRight);
  const cArch = rgbStr(pal.archDark);
  const cWaterSurf = rgbStr(pal.waterTop);

  const byPlatform = new Map(input.slots.map((s) => [s.platformIdx, s]));
  const activeSlot = input.slots[input.activeRecordIndex] ?? input.slots[input.slots.length - 1];
  const actPlatIdx = activeSlot?.platformIdx ?? 3;
  const actPlat = PLATFORMS[actPlatIdx] ?? PLATFORMS[3];

  // 1. 远山晨雾台地
  ctx.save();
  const mistMount = ctx.createLinearGradient(0, WATER_Y - 82, 0, WATER_Y);
  mistMount.addColorStop(0, rgbStr(pal.farSilhouette, 0.24));
  mistMount.addColorStop(1, rgbStr(pal.skyHorizon, 0.04));
  ctx.fillStyle = mistMount;
  ctx.beginPath();
  ctx.moveTo(0, WATER_Y);
  ctx.lineTo(0, WATER_Y - 38);
  ctx.lineTo(44, WATER_Y - 64);
  ctx.lineTo(94, WATER_Y - 30);
  ctx.lineTo(154, WATER_Y - 48);
  ctx.lineTo(222, WATER_Y - 30);
  ctx.lineTo(304, WATER_Y - 68);
  ctx.lineTo(SCENE_W, WATER_Y - 36);
  ctx.lineTo(SCENE_W, WATER_Y);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // 2. 柔光月柱（垂落至当前选中月台）
  const actCrownZ = actPlat.baseZ + anim.pedHs[actPlatIdx] + anim.lifts[actPlatIdx];
  const actTopPt = iso(actPlat.gx, actPlat.gy, actCrownZ);
  const beamTopY = CLK_CY + CLK_R_OUT + 14;
  const beamGrad = ctx.createLinearGradient(0, beamTopY, 0, actTopPt[1] + 6);
  beamGrad.addColorStop(0, rgbStr(actColorRgb, 0));
  beamGrad.addColorStop(0.55, rgbStr(pal.moonLit, 0.08));
  beamGrad.addColorStop(1, rgbStr(actColorRgb, 0.2));
  poly(
    ctx,
    [
      [anim.beamX - 18, beamTopY],
      [anim.beamX + 18, beamTopY],
      [anim.beamX + 10, actTopPt[1] + 4],
      [anim.beamX - 10, actTopPt[1] + 4],
    ],
    beamGrad,
  );

  // 3. 镜面静湖与微霞倒影
  const waterGrad = ctx.createLinearGradient(0, WATER_Y, 0, SCENE_H);
  waterGrad.addColorStop(0, rgbStr(pal.waterTop));
  waterGrad.addColorStop(0.45, rgbStr(pal.waterMid));
  waterGrad.addColorStop(1, rgbStr(pal.waterBot));
  ctx.fillStyle = waterGrad;
  ctx.fillRect(0, WATER_Y, SCENE_W, SCENE_H - WATER_Y);

  const horGlow = ctx.createLinearGradient(0, WATER_Y, 0, WATER_Y + 28);
  horGlow.addColorStop(0, rgbStr(pal.skyHorizon, 0.24));
  horGlow.addColorStop(1, rgbStr(pal.skyHorizon, 0));
  ctx.fillStyle = horGlow;
  ctx.fillRect(0, WATER_Y, SCENE_W, 28);

  const horLine = ctx.createLinearGradient(0, 0, SCENE_W, 0);
  horLine.addColorStop(0, rgbStr(pal.moonLit, 0.02));
  horLine.addColorStop(0.5, rgbStr(pal.moonLit, 0.28));
  horLine.addColorStop(1, rgbStr(pal.moonLit, 0.02));
  ctx.fillStyle = horLine;
  ctx.fillRect(0, WATER_Y, SCENE_W, 1);

  const reflColumns = [
    { gx: -4.2, gy: 3.5, w: 18, h: 48, col: pal.stoneTopDim, a: 0.14 },
    { gx: -1.6, gy: 3.6, w: 20, h: 52, col: pal.accentTop, a: 0.15 },
    { gx: 0.0, gy: 0.0, w: 34, h: 86, col: pal.stoneTop, a: 0.2 },
    { gx: 2.2, gy: 0.1, w: 24, h: 56, col: pal.basinTeal, a: 0.18 },
    { gx: 4.6, gy: -3.0, w: 20, h: 52, col: pal.stoneTopDim, a: 0.15 },
  ];
  reflColumns.forEach((rc, k) => {
    const bp = iso(rc.gx, rc.gy, 0);
    const topY = Math.max(WATER_Y + 3, bp[1] + 2);
    for (let row = 0; row < rc.h; row += 3.0) {
      const frac = row / rc.h;
      const sway = Math.sin(t * 1.8 + row * 0.2 + k * 1.3) * (1.0 + frac * 2.8);
      const sw = rc.w * (1 - frac * 0.34);
      ctx.fillStyle = rgbStr(rc.col, rc.a * (1 - frac) * (1 - frac));
      ctx.fillRect(bp[0] - sw + sway, topY + row, sw * 2, 2.1);
    }
  });

  // 瀑布入水处持续荡开的银色涟漪
  const fallSplashPt = iso(1.73, 0.86, -0.35);
  for (let k = 0; k < 2; k += 1) {
    const fp = (t * 0.58 + k * 0.5) % 1;
    ctx.beginPath();
    ctx.ellipse(fallSplashPt[0], fallSplashPt[1] + 2, 5 + fp * 16, 1.8 + fp * 5.2, 0, 0, Math.PI * 2);
    ctx.strokeStyle = rgbStr(pal.waterfall, (1 - fp) * 0.62);
    ctx.lineWidth = 0.95;
    ctx.stroke();
  }

  // 选中月台对应的湖面扩散光漪
  const actBasePt = iso(actPlat.gx, actPlat.gy, 0);
  for (let k = 0; k < 2; k += 1) {
    const rp = (t * 0.28 + k * 0.5) % 1;
    ctx.beginPath();
    ctx.ellipse(actBasePt[0], Math.max(WATER_Y + 12, actBasePt[1] + 12), 10 + rp * 26, 3.2 + rp * 8.2, 0, 0, Math.PI * 2);
    ctx.strokeStyle = rgbStr(actColorRgb, (1 - rp) * 0.45);
    ctx.lineWidth = 1.0;
    ctx.stroke();
  }

  // 4. 封装「机关月台石柱」绘制函数（无记录的空月台保持低矮静谧，已记录月台按得分与时长实时升降）
  const hitRects: PlatformHitRect[] = [];

  const drawPedestal = (idx: number) => {
    const pl = PLATFORMS[idx];
    const slot = byPlatform.get(idx);
    const isAct = slot !== undefined && idx === actPlatIdx;
    const h = anim.pedHs[idx];
    const lift = anim.lifts[idx];
    const z0 = pl.baseZ;
    const zTop = z0 + h + lift;
    const hf = pl.half;
    const x0 = pl.gx - hf;
    const y0 = pl.gy - hf;
    const x1 = pl.gx + hf;
    const y1 = pl.gy + hf;

    drawIsoBox(ctx, x0 - 0.14, y0 - 0.14, z0 - 0.16, x1 + 0.14, y1 + 0.14, z0 + 0.14, cTopDim, cLeft, cRight, { crease: false });

    const baseTop = pl.accent ? pal.accentTop : pal.stoneTop;
    const baseLeft = pl.accent ? pal.accentLeft : pal.stoneLeft;
    const baseRight = pl.accent ? pal.accentRight : pal.stoneRight;

    const pTop = isAct
      ? rgbStr(slot.offTarget ? mixRgb(baseTop, pal.lateAccent, 0.25) : mixRgb(baseTop, pal.moonLit, 0.35))
      : rgbStr(pl.accent ? baseTop : pal.stoneTopDim);
    const pLeft = isAct ? rgbStr(mixRgb(baseLeft, pal.stoneTop, 0.2)) : rgbStr(baseLeft);
    const pRight = isAct ? rgbStr(mixRgb(baseRight, pal.stoneLeft, 0.15)) : rgbStr(baseRight);

    drawIsoBox(ctx, x0, y0, z0 + 0.12, x1, y1, zTop, pTop, pLeft, pRight);
    drawIsoBox(ctx, x0 - 0.08, y0 - 0.08, zTop - 0.12, x1 + 0.08, y1 + 0.08, zTop + 0.08, pTop, pLeft, pRight);

    if (slot) {
      const lanternRgb = slot.offTarget ? pal.lateAccent : pal.lantern;
      const litDoor = isAct || slot.offTarget;
      drawIsoArch(
        ctx,
        pl.doorFace,
        x0,
        y0,
        x1,
        y1,
        z0 + 0.18,
        Math.min(0.62, (zTop - z0) * 0.56),
        litDoor ? rgbStr(lanternRgb, isAct ? 0.96 : 0.72) : cArch,
        { span: 0.26, glowRgb: litDoor ? lanternRgb : null, glowR: isAct ? 17 : 11 },
      );
    } else if (zTop - z0 > 0.38) {
      drawIsoArch(ctx, pl.doorFace, x0, y0, x1, y1, z0 + 0.16, Math.min(0.45, (zTop - z0) * 0.5), cArch, { span: 0.24 });
    }

    let crownZ = zTop + 0.08;
    if (pl.summit) {
      drawIsoBox(ctx, pl.gx - 0.42, pl.gy - 0.42, crownZ, pl.gx + 0.42, pl.gy + 0.42, crownZ + 0.26, cTop, cLeft, cRight);
      crownZ += 0.26;
      drawIsoPyramid(ctx, pl.gx, pl.gy, 0.36, crownZ, 1.12, pTop, pRight);
      const tip = iso(pl.gx, pl.gy, crownZ + 1.12);
      ctx.beginPath();
      ctx.moveTo(tip[0], tip[1]);
      ctx.lineTo(tip[0], tip[1] - 7);
      ctx.strokeStyle = rgbStr(pal.moonLit, 0.78);
      ctx.lineWidth = 0.9;
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(tip[0], tip[1] - 8.2, 1.35, 0, Math.PI * 2);
      ctx.fillStyle = rgbStr(pal.moonLit, 0.92);
      ctx.fill();
      crownZ += 1.45;
    } else if (slot && (idx === 2 || idx === 5) && slot.hasSpire) {
      drawIsoBox(ctx, pl.gx - 0.34, pl.gy - 0.34, crownZ, pl.gx + 0.34, pl.gy + 0.34, crownZ + 0.22, pTop, pLeft, pRight);
      crownZ += 0.22;
      drawIsoPyramid(ctx, pl.gx, pl.gy, 0.28, crownZ, 0.62, pTop, pRight);
      crownZ += 0.62;
    } else if (slot) {
      const rc = iso(pl.gx, pl.gy, crownZ + 0.02);
      const gemCol = slot.offTarget ? pal.lateAccent : slot.hasSpire ? pal.targetArc : pal.stoneLeft;
      poly(
        ctx,
        [
          [rc[0], rc[1] - 3.4],
          [rc[0] + 6.0, rc[1]],
          [rc[0], rc[1] + 3.4],
          [rc[0] - 6.0, rc[1]],
        ],
        rgbStr(gemCol, isAct ? 0.82 : 0.42),
      );
    }

    if (slot) {
      const ptTop = iso(pl.gx, pl.gy, crownZ);
      const ptBot = iso(pl.gx, pl.gy, Math.max(0, z0 - 0.4));
      hitRects.push({
        recordIndex: slot.recordIndex,
        platformIdx: idx,
        x: ptTop[0] - 18,
        y: ptTop[1] - 24,
        w: 36,
        h: Math.max(46, ptBot[1] - ptTop[1] + 28),
      });
    }

    if (isAct && slot) {
      const bob = Math.sin(t * 2.15) * 3.6;
      const pc = iso(pl.gx, pl.gy, crownZ);
      const px = pc[0];
      const py = pc[1] - 15 + bob;
      const colA = slot.offTarget ? pal.lateAccent : pal.moonLit;
      const colB = slot.offTarget ? pal.lantern : pal.targetArc;

      const pg = ctx.createRadialGradient(px, py, 1, px, py, 14);
      pg.addColorStop(0, rgbStr(colA, 0.4));
      pg.addColorStop(1, rgbStr(colA, 0));
      ctx.fillStyle = pg;
      ctx.beginPath();
      ctx.arc(px, py, 14, 0, Math.PI * 2);
      ctx.fill();

      poly(ctx, [[px, py - 8.5], [px - 4.4, py], [px, py + 7.2]], rgbStr(colA));
      poly(ctx, [[px, py - 8.5], [px + 4.4, py], [px, py + 7.2]], rgbStr(colB, 0.92));
      ctx.beginPath();
      ctx.moveTo(px, py - 8.5);
      ctx.lineTo(px, py + 7.2);
      ctx.strokeStyle = 'rgba(255,255,255,0.65)';
      ctx.lineWidth = 0.65;
      ctx.stroke();

      ctx.beginPath();
      ctx.ellipse(pc[0], pc[1] - 1, 4.6, 1.8, 0, 0, Math.PI * 2);
      ctx.fillStyle = rgbStr(colA, 0.25);
      ctx.fill();
    }
  };

  // 5. 严格按等距景深筑起整座单体《水上圣殿》
  // 层 1 · 左远亲水亭与左空中悬廊
  drawIsoBox(ctx, -5.0, 2.7, -0.35, -3.4, 4.3, 1.55, cTopDim, cLeft, cRight);
  drawIsoArch(ctx, 'left', -5.0, 2.7, -3.4, 4.3, -0.35, 1.25, cWaterSurf, { span: 0.3, innerWall: rgbStr(pal.stoneRight, 0.7) });
  drawPedestal(0);

  drawIsoBox(ctx, -2.55, 0.05, -0.35, -1.05, 1.55, 3.35, cTopDim, cLeft, cRight);
  drawIsoArch(ctx, 'left', -2.55, 0.05, -1.05, 1.55, -0.35, 1.85, cWaterSurf, { span: 0.3, innerWall: rgbStr(pal.accentRight, 0.65) });
  drawIsoBox(ctx, -1.12, 0.15, 2.76, -0.82, 1.05, 3.3, cTop, cLeft, cRight);
  drawPedestal(2);

  // 层 2 · 宏伟中央主圣殿水拱大厅 + 镂空四柱光廊 + 尖塔主月台
  drawIsoBox(ctx, -1.15, -1.15, -0.35, 1.15, 1.15, 2.95, cTop, cLeft, cRight);
  drawIsoArch(ctx, 'left', -1.15, -1.15, 1.15, 1.15, -0.35, 2.15, cArch, { span: 0.32, innerWall: rgbStr(pal.accentLeft, 0.72) });
  drawIsoArch(ctx, 'right', -1.15, -1.15, 1.15, 1.15, -0.35, 1.95, cArch, { span: 0.3, innerWall: rgbStr(pal.basinTeal, 0.52) });
  drawIsoBox(ctx, -1.24, -1.24, 2.78, 1.24, 1.24, 3.04, cAccTop, cAccLeft, cAccRight);
  drawIsoArch(ctx, 'right', -1.15, -1.15, 1.15, 1.15, 2.52, 0.38, cArch, { span: 0.14 });

  const colW = 0.25;
  const colCoords: Array<[number, number]> = [
    [-1.08, -1.08],
    [-1.08, 0.83],
    [0.83, -1.08],
    [0.83, 0.83],
  ];
  for (let c = 0; c < 3; c += 1) {
    const [cx, cy] = colCoords[c];
    drawIsoBox(ctx, cx, cy, 3.04, cx + colW, cy + colW, 4.35, cTop, cLeft, cRight);
  }
  drawMonumentStairs(ctx, 'x', -1.42, 0.05, -0.68, 0.62, 3.35, 4.32, 4, cTop, cLeft, cRight, 0.2);

  const heartPt = iso(0, 0, 3.65);
  const heartGlow = ctx.createRadialGradient(heartPt[0], heartPt[1], 1, heartPt[0], heartPt[1], 16);
  heartGlow.addColorStop(0, rgbStr(pal.lantern, 0.38));
  heartGlow.addColorStop(1, rgbStr(pal.lantern, 0));
  ctx.fillStyle = heartGlow;
  ctx.beginPath();
  ctx.arc(heartPt[0], heartPt[1], 16, 0, Math.PI * 2);
  ctx.fill();

  drawIsoBox(ctx, colCoords[3][0], colCoords[3][1], 3.04, colCoords[3][0] + colW, colCoords[3][1] + colW, 4.35, cTop, cLeft, cRight);
  drawIsoBox(ctx, -1.22, -1.22, 4.3, 1.22, 1.22, 4.58, cTop, cLeft, cRight);
  drawPedestal(3);

  // 右翼高架观瀑桥阁
  drawIsoBox(ctx, 1.65, -3.15, -0.35, 3.15, -1.65, 3.15, cTopDim, cLeft, cRight);
  drawIsoArch(ctx, 'right', 1.65, -3.15, 3.15, -1.65, -0.35, 1.85, cWaterSurf, { span: 0.3, innerWall: rgbStr(pal.stoneRight, 0.8) });
  drawIsoBox(ctx, 1.05, -2.55, 2.55, 1.8, -1.05, 3.1, cTop, cLeft, cRight);
  drawIsoArch(ctx, 'right', 1.05, -2.55, 1.8, -1.05, 2.15, 0.65, rgbStr(pal.skyLow, 0.55), { span: 0.36 });
  drawPedestal(5);

  // 层 3 · 左前盘旋长阶与珊瑚转角台
  drawMonumentStairs(ctx, 'x', -3.55, 3.18, -2.28, 3.92, 1.5, 2.38, 6, cTop, cLeft, cRight, 0.26);
  drawIsoBox(ctx, -2.35, 2.85, -0.35, -0.85, 4.35, 2.35, cAccTop, cAccLeft, cAccRight);
  drawIsoArch(ctx, 'left', -2.35, 2.85, -0.85, 4.35, -0.35, 1.45, cWaterSurf, { span: 0.28, innerWall: rgbStr(pal.accentRight, 0.85) });
  drawMonumentStairs(ctx, 'y', -2.18, 2.9, -1.48, 1.52, 2.35, 3.36, 6, cTop, cLeft, cRight, 0.24);
  drawPedestal(1);

  // 中右碧水池与动态银瀑
  drawIsoBox(ctx, 1.15, -0.65, -0.35, 3.05, 1.05, 2.45, cTop, cLeft, cRight);
  drawIsoArch(ctx, 'right', 1.15, -0.65, 3.05, 1.05, -0.35, 1.35, cWaterSurf, { span: 0.28, innerWall: rgbStr(pal.stoneRight, 0.78) });
  poly(
    ctx,
    [iso(1.24, -0.45, 2.47), iso(2.06, -0.45, 2.47), iso(2.06, 1.05, 2.47), iso(1.24, 1.05, 2.47)],
    rgbStr(pal.basinTeal, 0.88),
    rgbStr(pal.waterfall, 0.58),
    0.7,
  );

  const drawWaterfallRibbon = (
    pTopL: [number, number],
    pTopR: [number, number],
    pBotL: [number, number],
    pBotR: [number, number],
    speed: number,
  ) => {
    const wg = ctx.createLinearGradient(0, pTopL[1], 0, pBotL[1]);
    wg.addColorStop(0, rgbStr(pal.waterfall, 0.92));
    wg.addColorStop(0.55, rgbStr(pal.basinTeal, 0.78));
    wg.addColorStop(1, rgbStr(pal.waterfall, 0.42));
    poly(ctx, [pTopL, pTopR, pBotR, pBotL], wg);

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(pTopL[0], pTopL[1]);
    ctx.lineTo(pTopR[0], pTopR[1]);
    ctx.lineTo(pBotR[0], pBotR[1]);
    ctx.lineTo(pBotL[0], pBotL[1]);
    ctx.closePath();
    ctx.clip();
    for (let k = 0; k < 4; k += 1) {
      const frac = (k + 0.5) / 4;
      const sx = pTopL[0] + (pTopR[0] - pTopL[0]) * frac;
      const len = pBotL[1] - pTopL[1];
      const off = ((t * speed + k * 17) % (len + 14)) - 14;
      ctx.beginPath();
      ctx.moveTo(sx, pTopL[1] + off);
      ctx.lineTo(sx, pTopL[1] + off + 11);
      ctx.strokeStyle = 'rgba(255,255,255,0.74)';
      ctx.lineWidth = 0.85;
      ctx.lineCap = 'round';
      ctx.stroke();
    }
    ctx.restore();
  };

  drawWaterfallRibbon(
    iso(1.16, -0.18, 2.86),
    iso(1.16, 0.22, 2.86),
    iso(1.34, -0.18, 2.47),
    iso(1.34, 0.22, 2.47),
    28,
  );
  drawWaterfallRibbon(
    iso(1.48, 1.06, 2.47),
    iso(1.96, 1.06, 2.47),
    iso(1.48, 1.06, -0.35),
    iso(1.96, 1.06, -0.35),
    44,
  );

  const foamPt = iso(1.72, 1.06, -0.35);
  const foamG = ctx.createRadialGradient(foamPt[0], foamPt[1], 1, foamPt[0], foamPt[1], 10);
  foamG.addColorStop(0, rgbStr(pal.waterfall, 0.72));
  foamG.addColorStop(1, rgbStr(pal.waterfall, 0));
  ctx.fillStyle = foamG;
  ctx.beginPath();
  ctx.ellipse(foamPt[0], foamPt[1], 10, 3.6, 0, 0, Math.PI * 2);
  ctx.fill();

  drawMonumentStairs(ctx, 'y', 2.02, -0.6, 2.66, -1.7, 2.46, 3.16, 5, cTop, cLeft, cRight, 0.24);
  drawPedestal(4);

  // 右前水门圣坛与亲水石阶
  drawMonumentStairs(ctx, 'x', 3.08, -2.95, 4.1, -2.25, 3.12, 1.82, 6, cTop, cLeft, cRight, 0.26);
  drawIsoBox(ctx, 3.85, -3.75, -0.35, 5.35, -2.25, 1.75, cTop, cLeft, cRight);
  drawIsoArch(ctx, 'right', 3.85, -3.75, 5.35, -2.25, -0.35, 1.25, cWaterSurf, { span: 0.3, innerWall: rgbStr(pal.stoneRight, 0.82) });
  drawMonumentStairs(ctx, 'x', 5.3, -3.35, 5.95, -2.65, 1.05, 0.05, 4, cTopDim, cLeft, cRight, 0.22);
  drawPedestal(6);

  // 前景湖面极轻微波
  const waves: ReadonlyArray<[number, number, number, number]> = [
    [34, 424, 68, 0.11],
    [244, 430, 74, 0.1],
    [120, 448, 114, 0.08],
    [72, 460, 48, 0.06],
  ];
  waves.forEach(([x, y, len, a], k) => {
    const dx = Math.sin(t * 0.9 + k * 1.7) * 5;
    ctx.beginPath();
    ctx.moveTo(x + dx, y);
    ctx.lineTo(x + len + dx, y);
    ctx.strokeStyle = rgbStr(pal.moonLit, a);
    ctx.lineWidth = 0.85;
    ctx.lineCap = 'round';
    ctx.stroke();
  });

  return hitRects;
}

export function renderSanctuaryFrame(
  ctx: CanvasRenderingContext2D,
  anim: SanctuaryAnimState,
  input: SanctuarySceneInput,
  tSeconds: number,
): PlatformHitRect[] {
  const pal = anim.pal;
  const actColorRgb = mixRgb(pal.sleepArc, pal.lateAccent, anim.lateBlend);

  // 1. 暮色天空四段渐变
  const sky = ctx.createLinearGradient(0, 0, 0, WATER_Y);
  sky.addColorStop(0, rgbStr(pal.skyTop));
  sky.addColorStop(0.42, rgbStr(pal.skyMid));
  sky.addColorStop(0.76, rgbStr(pal.skyLow));
  sky.addColorStop(1, rgbStr(pal.skyHorizon));
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, SCENE_W, WATER_Y + 2);

  // 2. 漂浮几何云带
  const cloudShift = Math.sin(tSeconds * 0.16) * 8;
  ctx.fillStyle = rgbStr(pal.moonLit, 0.065);
  drawPillRect(ctx, 18 + cloudShift, 206, 70, 5.5);
  drawPillRect(ctx, 268 - cloudShift * 0.8, 198, 66, 5);
  drawPillRect(ctx, 286 + cloudShift * 0.5, 228, 46, 4.2);

  // 3. 星芒与光尘
  for (const s of STARS) {
    const a = 0.22 + 0.56 * (0.5 + 0.5 * Math.sin(tSeconds * s.sp + s.ph));
    if (s.star4) {
      drawFourPointStar(ctx, s.x, s.y, s.r * 3.0, rgbStr(pal.moonLit, a));
    } else {
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fillStyle = rgbStr(pal.moonLit, a);
      ctx.fill();
    }
  }
  for (const m of MOTES) {
    const yy = (((m.y - tSeconds * m.vy) % 290) + 290) % 290 + 44;
    const xx = m.x + Math.sin(tSeconds * 0.7 + m.phase) * m.sway;
    const fade = Math.sin(((yy - 44) / 290) * Math.PI);
    ctx.beginPath();
    ctx.arc(xx, yy, m.r, 0, Math.PI * 2);
    ctx.fillStyle = rgbStr(pal.moonLit, 0.22 * fade);
    ctx.fill();
  }

  // 4. 上半：月蚀日晷时钟
  drawLunarClock(ctx, anim, input, actColorRgb);

  // 5. 下半：单体《水上圣殿》
  const hitRects = drawWaterPalaceMonument(ctx, tSeconds, anim, input, actColorRgb);

  // 6. 细微版画纸纹
  const grain = getGrainCanvas();
  if (grain) {
    const pat = ctx.createPattern(grain, 'repeat');
    if (pat) {
      ctx.fillStyle = pat;
      ctx.fillRect(0, 0, SCENE_W, SCENE_H);
    }
  }

  return hitRects;
}
