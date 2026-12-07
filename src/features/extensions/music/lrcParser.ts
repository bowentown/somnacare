import type { LyricLine } from './types';

const TIME_TAG_RE = /\[(\d{1,3}):(\d{1,2})(?:\.(\d{1,3}))?\]/g;
const PLACEHOLDER_TRANS_RE = /^[/\\\-—_·•.\s]+$/;
const CREDIT_LINE_RE =
  /^(作词|作曲|编曲|词|曲|制作人?|混音|录音|和声|吉他|贝斯|鼓|弦乐|监制|出品|发行|演唱|原唱|翻唱|lyricist|composer|arranger|producer|mixed|mastered)\s*[:：]/i;

/** 判定译文行是否为 QQ/网易云常见的纯占位标记（如 //、///、-），避免冒充真实中文译文 */
export function isPlaceholderTranslation(text: string | null | undefined): boolean {
  if (!text) return true;
  const trimmed = text.trim();
  if (!trimmed) return true;
  return PLACEHOLDER_TRANS_RE.test(trimmed);
}

/** 统计包含有效中文/双语译文的歌词行数 */
export function countTranslatedLines(lines: readonly LyricLine[]): number {
  let count = 0;
  for (const line of lines) {
    if (line.translation && !isPlaceholderTranslation(line.translation) && line.translation !== line.text) {
      count += 1;
    }
  }
  return count;
}

/**
 * 判定主歌词是否为需要中文译文的外语歌曲（英/日/韩/欧语等）：
 * - 含日文假名（≥3 字）或韩文谚文（≥3 字）直接判为外语（兼顾日文歌词常混排汉字）；
 * - 拉丁/西里尔字母 ≥20 且中文汉字占比 < 35% 判为外语；
 * - 纯中文歌曲返回 false，避免不必要的跨平台译文查询。
 */
export function isForeignLyricText(mainLrc: string): boolean {
  const lines = parseLrc(mainLrc);
  if (lines.length === 0) return false;
  let kanaCount = 0;
  let hangulCount = 0;
  let foreignLetters = 0;
  let hanCount = 0;

  for (const line of lines) {
    const t = line.text.trim();
    if (!t || CREDIT_LINE_RE.test(t)) continue;
    for (const ch of t) {
      const code = ch.codePointAt(0) ?? 0;
      if ((code >= 0x3040 && code <= 0x30ff) || (code >= 0x31f0 && code <= 0x31ff)) {
        kanaCount += 1;
      } else if ((code >= 0xac00 && code <= 0xd7af) || (code >= 0x1100 && code <= 0x11ff)) {
        hangulCount += 1;
      } else if (
        (code >= 0x4e00 && code <= 0x9fff) ||
        (code >= 0x3400 && code <= 0x4dbf)
      ) {
        hanCount += 1;
      } else if (
        (code >= 0x41 && code <= 0x5a) ||
        (code >= 0x61 && code <= 0x7a) ||
        (code >= 0x00c0 && code <= 0x024f) ||
        (code >= 0x0400 && code <= 0x04ff)
      ) {
        foreignLetters += 1;
      }
    }
  }

  if (kanaCount >= 3 || hangulCount >= 3) return true;
  if (foreignLetters >= 20) {
    const total = foreignLetters + hanCount;
    return total > 0 && hanCount / total < 0.35;
  }
  return false;
}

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
 * 合并主歌词与双语翻译歌词（±0.55s 时间窗就近对齐；自动过滤 // 占位行及与原文完全相同的重复译文）。
 */
export function mergeBilingualLrc(mainRaw: string, transRaw?: string): LyricLine[] {
  const mainLines = parseLrc(mainRaw);
  if (!transRaw || !transRaw.trim() || mainLines.length === 0 || mainLines[0].timeSec < 0) {
    return mainLines;
  }
  const transLines = parseLrc(transRaw).filter(
    (l) => l.timeSec >= 0 && !isPlaceholderTranslation(l.text),
  );
  if (transLines.length === 0) return mainLines;

  let tIdx = 0;
  return mainLines.map((line) => {
    while (tIdx + 1 < transLines.length && transLines[tIdx + 1].timeSec <= line.timeSec + 0.55) {
      if (Math.abs(transLines[tIdx + 1].timeSec - line.timeSec) <= Math.abs(transLines[tIdx].timeSec - line.timeSec)) {
        tIdx += 1;
      } else {
        break;
      }
    }
    const cand = transLines[tIdx];
    if (cand && Math.abs(cand.timeSec - line.timeSec) <= 0.55 && cand.text !== line.text) {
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
