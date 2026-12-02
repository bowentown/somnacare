import type { LyricLine } from './types';

const TIME_TAG_RE = /\[(\d{1,3}):(\d{1,2})(?:\.(\d{1,3}))?\]/g;

/**
 * 容错解析标准 LRC（支持单行多时间戳 `[00:12.00][01:02.50]文本`）与纯文本歌词。
 */
export function parseLrc(raw: string): LyricLine[] {
  if (!raw || !raw.trim()) return [];
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const timed: LyricLine[] = [];
  const plain: LyricLine[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    TIME_TAG_RE.lastIndex = 0;
    const timestamps: number[] = [];
    let match: RegExpExecArray | null;
    while ((match = TIME_TAG_RE.exec(trimmed)) !== null) {
      const min = Number(match[1]);
      const sec = Number(match[2]);
      const fracRaw = match[3] || '0';
      const frac = Number(fracRaw) / (fracRaw.length === 3 ? 1000 : fracRaw.length === 2 ? 100 : 10);
      if (Number.isFinite(min) && Number.isFinite(sec) && Number.isFinite(frac)) {
        timestamps.push(min * 60 + sec + frac);
      }
    }

    const text = trimmed.replace(TIME_TAG_RE, '').trim();
    if (timestamps.length > 0) {
      if (!text) continue;
      for (const ts of timestamps) {
        timed.push({ timeSec: ts, text });
      }
    } else if (!/^\[[a-zA-Z]+:.*\]$/.test(trimmed)) {
      plain.push({ timeSec: -1, text: trimmed });
    }
  }

  if (timed.length > 0) {
    timed.sort((a, b) => a.timeSec - b.timeSec);
    return timed;
  }
  return plain;
}

/** 二分查找当前播放秒数对应的歌词行下标；纯文本歌词返回 -1 */
export function findActiveLyricIndex(lines: LyricLine[], currentSec: number): number {
  if (lines.length === 0 || lines[0].timeSec < 0) return -1;
  if (currentSec < lines[0].timeSec) return 0;

  let lo = 0;
  let hi = lines.length - 1;
  let ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].timeSec <= currentSec) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}
