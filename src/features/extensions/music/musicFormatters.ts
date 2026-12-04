import type { MusicQuality, MusicSourceKind } from './types';

export const PLATFORM_LABELS: Record<string, string> = {
  wy: '网易云',
  kw: '酷我',
  tx: 'QQ',
  kg: '酷狗',
  mg: '咪咕',
  custom: '自定义',
};

export const SOURCE_KIND_LABELS: Record<MusicSourceKind, string> = {
  lx_script: '洛雪脚本',
  subsonic: 'Subsonic',
  custom_http: 'HTTP 接口',
};

export const QUALITY_LABELS: Record<MusicQuality, string> = {
  '128k': '标准 128k',
  '320k': '高清 320k',
  flac: '无损 FLAC',
};

export const QUALITY_SHORT_LABELS: Record<MusicQuality, string> = {
  '128k': '128k',
  '320k': '320k',
  flac: 'FLAC',
};

export function formatDuration(sec?: number): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return '';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatTimeMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '00:00';
  const totalSec = Math.floor(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function makeSourceId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

/** 归一化「歌名 / 歌手」文本，用于歌单去重与跨平台换源候选匹配 */
export function normalizeTrackText(input: string): string {
  return String(input || '')
    .toLowerCase()
    .replace(/\([^)]*\)|（[^）]*）|\[[^\]]*]|【[^】]*】/g, '')
    .replace(/[\s\-_·.,，。'"`~!@#$%^&*+=|\\/:;?<>《》「」]/g, '');
}

export function buildTrackDedupeKey(title: string, artist: string): string {
  const t = normalizeTrackText(title);
  const a = normalizeTrackText(artist);
  return `${t}|${a}`;
}
