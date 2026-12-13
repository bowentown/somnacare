/**
 * Fisher-Yates 真洗牌牌堆（与原生 MusicPlayerLogic 洗牌算法完全同口径）：
 * - 整张歌单洗完一轮绝不重复；
 * - 跨轮重洗时保证新轮首曲与旧轮末曲不撞歌；
 * - 「上一首」严格按当前牌堆逆序回退真实听歌历史；
 * - 队列增删时尽量保留已有顺序，新加曲目随机插入当前曲之后。
 */

export interface ShuffleStepResult {
  nextId: string;
  deck: string[];
  reshuffled: boolean;
}

export function buildShuffleOrder(
  queueIds: readonly string[],
  anchorTrackId?: string | null,
  avoidFirstId?: string | null,
  rng: () => number = Math.random,
): string[] {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const raw of queueIds) {
    const id = typeof raw === 'string' ? raw.trim() : '';
    if (id && !seen.has(id)) {
      seen.add(id);
      unique.push(id);
    }
  }
  if (unique.length === 0) return [];

  const anchor = anchorTrackId && seen.has(anchorTrackId.trim()) ? anchorTrackId.trim() : null;
  const rest = anchor ? unique.filter((id) => id !== anchor) : [...unique];

  for (let i = rest.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = rest[i];
    rest[i] = rest[j];
    rest[j] = tmp;
  }

  if (anchor) {
    return [anchor, ...rest];
  }
  if (rest.length > 1 && avoidFirstId && rest[0] === avoidFirstId) {
    const swapIdx = 1 + Math.floor(rng() * (rest.length - 1));
    const tmp = rest[0];
    rest[0] = rest[swapIdx];
    rest[swapIdx] = tmp;
  }
  return rest;
}

export function reconcileShuffleOrder(
  existingOrder: readonly string[],
  queueIds: readonly string[],
  anchorTrackId?: string | null,
  rng: () => number = Math.random,
): string[] {
  const validList: string[] = [];
  const validSet = new Set<string>();
  for (const raw of queueIds) {
    const id = typeof raw === 'string' ? raw.trim() : '';
    if (id && !validSet.has(id)) {
      validSet.add(id);
      validList.push(id);
    }
  }
  if (validList.length === 0) return [];
  if (!existingOrder || existingOrder.length === 0) {
    return buildShuffleOrder(validList, anchorTrackId, null, rng);
  }

  const kept: string[] = [];
  const keptSet = new Set<string>();
  for (const raw of existingOrder) {
    const id = typeof raw === 'string' ? raw.trim() : '';
    if (id && validSet.has(id) && !keptSet.has(id)) {
      keptSet.add(id);
      kept.push(id);
    }
  }
  if (kept.length === 0) {
    return buildShuffleOrder(validList, anchorTrackId, null, rng);
  }
  if (kept.length === validList.length) {
    return kept;
  }

  const added = validList.filter((id) => !keptSet.has(id));
  const curIdx = anchorTrackId ? kept.indexOf(anchorTrackId) : -1;
  const minInsert = curIdx >= 0 ? curIdx + 1 : 0;
  for (const id of added) {
    const span = Math.max(1, kept.length - minInsert + 1);
    const pos = Math.min(kept.length, minInsert + Math.floor(rng() * span));
    kept.splice(pos, 0, id);
  }
  return kept;
}

export function moveTrackAfterCurrentInShuffle(
  deck: readonly string[],
  currentId: string | null | undefined,
  targetId: string,
): string[] {
  const out = [...deck];
  if (!targetId || targetId === currentId) return out;
  const existingIdx = out.indexOf(targetId);
  if (existingIdx >= 0) out.splice(existingIdx, 1);
  const curIdx = currentId ? out.indexOf(currentId) : -1;
  const insertAt = curIdx >= 0 ? Math.min(out.length, curIdx + 1) : 0;
  out.splice(insertAt, 0, targetId);
  return out;
}

export function stepShuffleNext(
  deck: readonly string[],
  currentId: string | null | undefined,
  rng: () => number = Math.random,
): ShuffleStepResult {
  if (deck.length === 0) return { nextId: '', deck: [], reshuffled: false };
  if (deck.length === 1) return { nextId: deck[0], deck: [...deck], reshuffled: false };
  const curIdx = currentId ? deck.indexOf(currentId) : -1;
  if (curIdx >= 0 && curIdx + 1 < deck.length) {
    return { nextId: deck[curIdx + 1], deck: [...deck], reshuffled: false };
  }
  const fresh = buildShuffleOrder(deck, null, currentId, rng);
  return { nextId: fresh[0] ?? '', deck: fresh, reshuffled: true };
}

export function stepShufflePrev(
  deck: readonly string[],
  currentId: string | null | undefined,
): string {
  if (deck.length === 0) return '';
  if (deck.length === 1) return deck[0];
  const curIdx = currentId ? deck.indexOf(currentId) : -1;
  if (curIdx > 0) return deck[curIdx - 1];
  return deck[deck.length - 1];
}

export interface ShufflePrevResult {
  prevId: string;
  remainingHistory: string[];
  fromHistory: boolean;
}

/**
 * 跨轮随机「上一首」（M19）：
 * 优先逆序弹出仍在当前队列内且非当前曲的真实已听历史，确保跨轮重洗后「上一首」仍精确退回刚刚听完的那一首；
 * 仅当真实历史栈为空时才退化为牌堆逆序。
 */
export function stepShufflePrevWithHistory(
  historyStack: readonly string[],
  deck: readonly string[],
  validQueueIds: ReadonlySet<string> | null,
  currentId: string | null | undefined,
): ShufflePrevResult {
  if (historyStack.length > 0) {
    const copy = [...historyStack];
    while (copy.length > 0) {
      const cand = copy.pop() ?? '';
      if (!cand) continue;
      if (currentId && cand === currentId) continue;
      if (validQueueIds && validQueueIds.size > 0 && !validQueueIds.has(cand)) continue;
      return { prevId: cand, remainingHistory: copy, fromHistory: true };
    }
  }
  return {
    prevId: stepShufflePrev(deck, currentId),
    remainingHistory: [],
    fromHistory: false,
  };
}

/** 原生后台队列同步窗口上限（与 Android MusicPlaybackService.MAX_SYNCED_QUEUE_SIZE 严格对齐） */
export const NATIVE_QUEUE_WINDOW_SIZE = 2000;

export interface NativeQueueWindowResult<T extends { id: string }> {
  tracks: T[];
  shuffleOrder: string[];
  windowed: boolean;
}

/**
 * M03：基于完整歌单与完整洗牌牌堆，构造同步给原生后台引擎的队列与牌堆窗口：
 * - 队列总数 ≤ maxWindowSize（默认 2000）：100% 全量同步，零截断；
 * - 队列总数 > maxWindowSize：以当前曲目为锚点沿完整顺序/洗牌牌堆截取滑动窗口（前留历史尾、后留大量待播余量），
 *   保障 501 / 1000 / 2000 乃至超大规模歌单都能覆盖完整曲库且不突破 Android 存储/解析承载上限。
 */
export function selectNativeQueueWindow<T extends { id: string }>(
  queue: readonly T[],
  loopMode: 'list' | 'single' | 'shuffle',
  fullShuffleDeck: readonly string[],
  currentTrackId?: string | null,
  maxWindowSize = NATIVE_QUEUE_WINDOW_SIZE,
): NativeQueueWindowResult<T> {
  const cap = Math.max(1, Math.floor(maxWindowSize));
  if (queue.length === 0) {
    return { tracks: [], shuffleOrder: [], windowed: false };
  }
  if (queue.length <= cap) {
    const shuf = loopMode === 'shuffle' ? [...fullShuffleDeck] : [];
    return { tracks: [...queue], shuffleOrder: shuf, windowed: false };
  }

  const historyTail = Math.min(100, Math.floor(cap / 5));

  if (loopMode === 'shuffle' && fullShuffleDeck.length > 0) {
    const byId = new Map<string, T>();
    for (const item of queue) {
      if (!byId.has(item.id)) byId.set(item.id, item);
    }
    const validDeck = fullShuffleDeck.filter((id) => byId.has(id));
    if (validDeck.length > 0) {
      const len = validDeck.length;
      const curIdx = currentTrackId ? validDeck.indexOf(currentTrackId) : -1;
      const anchorIdx = curIdx >= 0 ? curIdx : 0;
      // M4：随机窗口仅前置本轮内真正位于当前曲之前的曲目（绝不把轮末未听曲目回卷塞到首曲前面冒充历史）
      const prefixCount = Math.min(historyTail, anchorIdx);
      const start = anchorIdx - prefixCount;
      const windowSize = Math.min(cap, len);
      const tracks: T[] = [];
      const shuffleOrder: string[] = [];
      for (let i = 0; i < windowSize; i += 1) {
        const id = validDeck[(start + i) % len];
        const track = byId.get(id);
        if (track) {
          tracks.push(track);
          shuffleOrder.push(id);
        }
      }
      return { tracks, shuffleOrder, windowed: true };
    }
  }

  const len = queue.length;
  const curIdx = currentTrackId ? queue.findIndex((t) => t.id === currentTrackId) : -1;
  const anchorIdx = curIdx >= 0 ? curIdx : 0;
  const start = ((anchorIdx - historyTail) % len + len) % len;
  const windowSize = Math.min(cap, len);
  const tracks: T[] = [];
  for (let i = 0; i < windowSize; i += 1) {
    tracks.push(queue[(start + i) % len]);
  }
  return { tracks, shuffleOrder: [], windowed: true };
}

/**
 * 将原生后台回传的（可能是滑动窗口的）洗牌顺序无损合并回前端完整歌单牌堆：
 * - 完整牌堆绝不丢弃任何窗口外曲目；
 * - 原生窗口内已播前缀与当前锚点精确前置保留，供前台「上一首」与下一首无缝接续。
 */
export function mergeNativeShuffleWindow(
  fullDeck: readonly string[],
  nativeWindowOrder: readonly string[],
  fullQueueIds: readonly string[],
  anchorTrackId?: string | null,
  rng: () => number = Math.random,
): string[] {
  const base = reconcileShuffleOrder(fullDeck, fullQueueIds, anchorTrackId, rng);
  if (base.length === 0) return [];
  const validSet = new Set(base);
  const validNative: string[] = [];
  const nativeSet = new Set<string>();
  for (const raw of nativeWindowOrder) {
    const id = typeof raw === 'string' ? raw.trim() : '';
    if (id && validSet.has(id) && !nativeSet.has(id)) {
      nativeSet.add(id);
      validNative.push(id);
    }
  }
  if (validNative.length === 0) return base;
  if (validNative.length === base.length) return validNative;
  // M4：若原生窗口本身已是当前完整牌堆的连续子序列（后台未重洗），原样保持完整牌堆顺序，不漂移当前曲索引
  const firstPos = base.indexOf(validNative[0]);
  if (firstPos >= 0) {
    let contiguous = true;
    for (let i = 1; i < validNative.length; i += 1) {
      if (base[(firstPos + i) % base.length] !== validNative[i]) {
        contiguous = false;
        break;
      }
    }
    if (contiguous) return base;
  }
  const rest = base.filter((id) => !nativeSet.has(id));
  return [...validNative, ...rest];
}
