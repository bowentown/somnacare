export const TOMORROW_NOTE_STORAGE_KEY = 'somnacare_tomorrow_note_v1';
export const TOMORROW_NOTE_MAX_LENGTH = 240;

export interface TomorrowNote {
  text: string;
  savedAt: number;
}

export type TomorrowNoteResult =
  | { ok: true; note: TomorrowNote | null }
  | { ok: false; error: string };

export function readTomorrowNote(): TomorrowNoteResult {
  try {
    const raw = localStorage.getItem(TOMORROW_NOTE_STORAGE_KEY);
    if (raw === null) return { ok: true, note: null };
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return { ok: false, error: '暂存内容格式异常，原内容未被修改。' };
    }
    const candidate = value as Record<string, unknown>;
    if (
      typeof candidate.text !== 'string' ||
      !candidate.text.trim() ||
      candidate.text.length > TOMORROW_NOTE_MAX_LENGTH ||
      typeof candidate.savedAt !== 'number' ||
      !Number.isSafeInteger(candidate.savedAt) ||
      candidate.savedAt < 0 ||
      !Number.isFinite(new Date(candidate.savedAt).getTime())
    ) {
      return { ok: false, error: '暂存内容格式异常，原内容未被修改。' };
    }
    return { ok: true, note: { text: candidate.text, savedAt: candidate.savedAt } };
  } catch {
    return { ok: false, error: '暂时无法读取这句话，原内容未被修改。' };
  }
}

export function saveTomorrowNote(text: string): TomorrowNoteResult {
  const normalized = text.trim();
  if (!normalized) return { ok: false, error: '先写下一句话，再把它留给明天。' };
  if (text.length > TOMORROW_NOTE_MAX_LENGTH) {
    return { ok: false, error: `请控制在 ${TOMORROW_NOTE_MAX_LENGTH} 个字符以内。` };
  }
  const note: TomorrowNote = { text: normalized, savedAt: Date.now() };
  try {
    localStorage.setItem(TOMORROW_NOTE_STORAGE_KEY, JSON.stringify(note));
    return { ok: true, note };
  } catch {
    return { ok: false, error: '没有暂存成功，输入内容还在。请稍后重试。' };
  }
}

export function clearTomorrowNote(): TomorrowNoteResult {
  try {
    localStorage.removeItem(TOMORROW_NOTE_STORAGE_KEY);
    return { ok: true, note: null };
  } catch {
    return { ok: false, error: '没有移除成功，这句话仍然保留。请稍后重试。' };
  }
}
