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
