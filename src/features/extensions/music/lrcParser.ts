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

/**
 * 合并主歌词与双语翻译歌词（±0.35s 时间窗就近对齐；若译文与原文完全相同则自动跳过避免重复展示）。
 */
export function mergeBilingualLrc(mainRaw: string, transRaw?: string): LyricLine[] {
  const mainLines = parseLrc(mainRaw);
  if (!transRaw || !transRaw.trim() || mainLines.length === 0 || mainLines[0].timeSec < 0) {
    return mainLines;
  }
  const transLines = parseLrc(transRaw).filter((l) => l.timeSec >= 0 && l.text.trim());
  if (transLines.length === 0) return mainLines;

  let tIdx = 0;
  return mainLines.map((line) => {
    while (tIdx + 1 < transLines.length && transLines[tIdx + 1].timeSec <= line.timeSec + 0.35) {
      if (Math.abs(transLines[tIdx + 1].timeSec - line.timeSec) <= Math.abs(transLines[tIdx].timeSec - line.timeSec)) {
        tIdx += 1;
      } else {
        break;
      }
    }
    const cand = transLines[tIdx];
    if (cand && Math.abs(cand.timeSec - line.timeSec) <= 0.35 && cand.text !== line.text) {
      return { ...line, translation: cand.text };
    }
    return line;
  });
}

/** 二分查找当前播放秒数（叠加偏移秒数 offsetSec）对应的歌词行下标；纯文本歌词返回 -1 */
export function findActiveLyricIndex(lines: LyricLine[], currentSec: number, offsetSec = 0): number {
  if (lines.length === 0 || lines[0].timeSec < 0) return -1;
  const effectiveSec = currentSec + offsetSec;
  if (effectiveSec < lines[0].timeSec) return 0;

  let lo = 0;
  let hi = lines.length - 1;
  let ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].timeSec <= effectiveSec) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}
