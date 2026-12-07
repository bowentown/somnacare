// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TOMORROW_NOTE_STORAGE_KEY,
  clearTomorrowNote,
  readTomorrowNote,
  saveTomorrowNote,
  type TomorrowNoteResult,
} from '../../src/features/intervention/tomorrow/tomorrowNoteStorage';

const NOTE_KEY = TOMORROW_NOTE_STORAGE_KEY;
const NOW = Date.parse('2026-12-07T08:00:00.000Z');
const OLD_NOTE = { text: '明天再处理这件事', savedAt: NOW - 60_000 };
const SLEEP_KEY = 'somnacare_sleep_records';
const SLEEP_RECORDS = JSON.stringify([
  { date: '2026-12-06', durationMinutes: 420 },
]);

function createMapStorage(entries: [string, string][] = []) {
  const values = new Map<string, string>(entries);
  const storage = {
    get length() {
      return values.size;
    },
    key: vi.fn((index: number): string | null => {
      return Array.from(values.keys())[index] ?? null;
    }),
    getItem: vi.fn((key: string): string | null => {
      return values.get(String(key)) ?? null;
    }),
    setItem: vi.fn((key: string, value: string): void => {
      values.set(String(key), String(value));
    }),
    removeItem: vi.fn((key: string): void => {
      values.delete(String(key));
    }),
    clear: vi.fn((): void => {
      values.clear();
    }),
  };
  return { values, storage };
}

let local: ReturnType<typeof createMapStorage>;
let session: ReturnType<typeof createMapStorage>;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  local = createMapStorage([[SLEEP_KEY, SLEEP_RECORDS]]);
  session = createMapStorage();
  fetchMock = vi.fn();
  vi.stubGlobal('localStorage', local.storage);
  vi.stubGlobal('sessionStorage', session.storage);
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(Date, 'now').mockReturnValue(NOW);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function seedOldNote() {
  local.values.set(NOTE_KEY, JSON.stringify(OLD_NOTE));
  return new Map(local.values);
}

function expectFailure(result: TomorrowNoteResult) {
  expect(result).toEqual({ ok: false, error: expect.any(String) });
}

function expectNoLocalWrites() {
  expect(local.storage.setItem).not.toHaveBeenCalled();
  expect(local.storage.removeItem).not.toHaveBeenCalled();
  expect(local.storage.clear).not.toHaveBeenCalled();
}

describe('readTomorrowNote', () => {
  it('returns a successful empty result when no note exists', () => {
    const before = new Map(local.values);

    expect(readTomorrowNote()).toEqual({ ok: true, note: null });
    expect(local.storage.getItem).toHaveBeenCalledWith(NOTE_KEY);
    expect(local.values).toEqual(before);
    expectNoLocalWrites();
  });

  it.each([0, NOW - 60_000])(
    'reads an existing note without changing its text or timestamp (%i)',
    (savedAt) => {
      const note = { text: '  第一行\n\t第二行  ', savedAt };
      local.values.set(NOTE_KEY, JSON.stringify(note));
      const before = new Map(local.values);

      expect(readTomorrowNote()).toEqual({ ok: true, note });
      expect(local.values).toEqual(before);
      expectNoLocalWrites();
    },
  );

  it('reports a read exception without deleting or overwriting the note', () => {
    const before = seedOldNote();
    local.storage.getItem.mockImplementationOnce(() => {
      throw new Error('Storage access denied');
    });

    expectFailure(readTomorrowNote());
    expect(local.values).toEqual(before);
    expectNoLocalWrites();
    expect(readTomorrowNote()).toEqual({ ok: true, note: OLD_NOTE });
  });

  it.each(['', '{"text":'])('preserves malformed JSON (%j)', (raw) => {
    local.values.set(NOTE_KEY, raw);
    const before = new Map(local.values);

    expectFailure(readTomorrowNote());
    expect(local.values).toEqual(before);
    expectNoLocalWrites();
  });

  it.each([
    ['null', 'null'],
    ['boolean', 'false'],
    ['string', '"a note"'],
    ['number', '123'],
    ['array', JSON.stringify([OLD_NOTE])],
    ['empty object', '{}'],
    ['missing text', JSON.stringify({ savedAt: NOW })],
    ['missing timestamp', JSON.stringify({ text: OLD_NOTE.text })],
    ['non-string text', JSON.stringify({ ...OLD_NOTE, text: 42 })],
    ['empty text', JSON.stringify({ ...OLD_NOTE, text: '' })],
    ['whitespace text', JSON.stringify({ ...OLD_NOTE, text: ' \t\n' })],
    ['overlong text', JSON.stringify({ ...OLD_NOTE, text: '字'.repeat(241) })],
    ['string timestamp', JSON.stringify({ ...OLD_NOTE, savedAt: String(NOW) })],
    ['null timestamp', JSON.stringify({ ...OLD_NOTE, savedAt: null })],
    ['negative timestamp', JSON.stringify({ ...OLD_NOTE, savedAt: -1 })],
    ['fractional timestamp', JSON.stringify({ ...OLD_NOTE, savedAt: 1.5 })],
    [
      'unsafe integer timestamp',
      JSON.stringify({ ...OLD_NOTE, savedAt: Number.MAX_SAFE_INTEGER + 1 }),
    ],
    [
      'out-of-range date timestamp',
      JSON.stringify({ ...OLD_NOTE, savedAt: 8_640_000_000_000_001 }),
    ],
    ['infinite timestamp', '{"text":"明天再说","savedAt":1e309}'],
  ])('rejects %s without replacing the stored value', (_label, raw) => {
    local.values.set(NOTE_KEY, raw);
    const before = new Map(local.values);

    expectFailure(readTomorrowNote());
    expect(local.values).toEqual(before);
    expectNoLocalWrites();
  });
});

describe('saveTomorrowNote', () => {
  it('persists trimmed text and the save timestamp before reporting success', () => {
    const note = { text: '明天再想一想', savedAt: NOW };

    const result = saveTomorrowNote(' \t明天再想一想\n ');

    expect(result).toEqual({ ok: true, note });
    expect(local.storage.setItem).toHaveBeenCalledTimes(1);
    expect(JSON.parse(local.values.get(NOTE_KEY) ?? 'null')).toEqual(note);
    expect(local.values.get(SLEEP_KEY)).toBe(SLEEP_RECORDS);

    vi.mocked(Date.now).mockReturnValue(NOW + 60_000);
    expect(readTomorrowNote()).toEqual({ ok: true, note });
  });

  it.each([
    ['multiline text', '第一行\n\n第二行  保留空格\r\n\t第三行'],
    ['literal HTML', '<script>alert("明天")</script>\n<b>原样文字</b> &amp;'],
  ])('round-trips %s unchanged', (_label, text) => {
    const note = { text, savedAt: NOW };

    expect(saveTomorrowNote(text)).toEqual({ ok: true, note });
    expect(JSON.parse(local.values.get(NOTE_KEY) ?? 'null')).toEqual(note);
    expect(readTomorrowNote()).toEqual({ ok: true, note });
  });

  it('accepts exactly 240 characters', () => {
    const text = '字'.repeat(240);
    const note = { text, savedAt: NOW };

    expect(saveTomorrowNote(text)).toEqual({ ok: true, note });
    expect(JSON.parse(local.values.get(NOTE_KEY) ?? 'null')).toEqual(note);
    expect(readTomorrowNote()).toEqual({ ok: true, note });
  });

  it.each(['', ' ', '\t\r\n', '\u3000\u00a0'])(
    'rejects blank input (%j) without changing the old note',
    (text) => {
      const before = seedOldNote();

      expectFailure(saveTomorrowNote(text));
      expect(local.values).toEqual(before);
      expectNoLocalWrites();
      expect(readTomorrowNote()).toEqual({ ok: true, note: OLD_NOTE });
    },
  );

  it.each([
    ['241 characters', '字'.repeat(241)],
    ['241 characters before trimming', ` ${'字'.repeat(239)} `],
  ])('rejects %s without changing the old note', (_label, text) => {
    const before = seedOldNote();

    expectFailure(saveTomorrowNote(text));
    expect(local.values).toEqual(before);
    expectNoLocalWrites();
    expect(readTomorrowNote()).toEqual({ ok: true, note: OLD_NOTE });
  });

  it('does not report success or replace the old note when the quota is exceeded', () => {
    const before = seedOldNote();
    local.storage.setItem.mockImplementationOnce(() => {
      throw new DOMException('Storage quota exceeded', 'QuotaExceededError');
    });

    expectFailure(saveTomorrowNote('这是未能保存的新内容'));
    expect(local.storage.setItem).toHaveBeenCalledTimes(1);
    expect(local.storage.removeItem).not.toHaveBeenCalled();
    expect(local.storage.clear).not.toHaveBeenCalled();
    expect(local.values).toEqual(before);
    expect(readTomorrowNote()).toEqual({ ok: true, note: OLD_NOTE });
  });
});

describe('clearTomorrowNote', () => {
  it('removes the note before reporting success and preserves sleep records', () => {
    seedOldNote();

    expect(clearTomorrowNote()).toEqual({ ok: true, note: null });
    expect(local.storage.removeItem).toHaveBeenCalledWith(NOTE_KEY);
    expect(local.values).toEqual(new Map([[SLEEP_KEY, SLEEP_RECORDS]]));
    expect(readTomorrowNote()).toEqual({ ok: true, note: null });
    expect(local.storage.setItem).not.toHaveBeenCalled();
    expect(local.storage.clear).not.toHaveBeenCalled();
  });

  it('succeeds when the note is already absent', () => {
    const before = new Map(local.values);

    expect(clearTomorrowNote()).toEqual({ ok: true, note: null });
    expect(local.values).toEqual(before);
    expect(readTomorrowNote()).toEqual({ ok: true, note: null });
    expect(local.storage.setItem).not.toHaveBeenCalled();
    expect(local.storage.clear).not.toHaveBeenCalled();
  });

  it('keeps the old note when removal fails', () => {
    const before = seedOldNote();
    local.storage.removeItem.mockImplementationOnce(() => {
      throw new Error('Storage removal denied');
    });

    expectFailure(clearTomorrowNote());
    expect(local.storage.removeItem).toHaveBeenCalledTimes(1);
    expect(local.storage.setItem).not.toHaveBeenCalled();
    expect(local.storage.clear).not.toHaveBeenCalled();
    expect(local.values).toEqual(before);
    expect(readTomorrowNote()).toEqual({ ok: true, note: OLD_NOTE });
  });
});

describe('storage isolation', () => {
  it('only uses the dedicated key, replaces the single note, and creates no backup', () => {
    local.values.set('somnacare_settings', '{"theme":"dark"}');
    const unrelated = new Map(local.values);
    const texts = ['第一条便签', '替换后的唯一便签'];

    for (const [index, text] of texts.entries()) {
      const note = { text, savedAt: NOW + index };
      vi.mocked(Date.now).mockReturnValue(note.savedAt);

      expect(saveTomorrowNote(text)).toEqual({ ok: true, note });
      expect(readTomorrowNote()).toEqual({ ok: true, note });
      expect(local.values).toEqual(
        new Map([...unrelated, [NOTE_KEY, JSON.stringify(note)]]),
      );
    }

    expect(clearTomorrowNote()).toEqual({ ok: true, note: null });
    expect(readTomorrowNote()).toEqual({ ok: true, note: null });
    expect(local.values).toEqual(unrelated);

    for (const method of ['getItem', 'setItem', 'removeItem'] as const) {
      for (const [key] of local.storage[method].mock.calls) {
        expect(key).toBe(NOTE_KEY);
      }
    }
    expect(local.storage.key).not.toHaveBeenCalled();
    expect(local.storage.clear).not.toHaveBeenCalled();
    expect(session.values.size).toBe(0);
    for (const method of ['getItem', 'setItem', 'removeItem', 'key', 'clear'] as const) {
      expect(session.storage[method]).not.toHaveBeenCalled();
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
