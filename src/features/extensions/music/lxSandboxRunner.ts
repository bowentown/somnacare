import { musicHttpRequest } from './nativeMusicBridge';
import type { LxDeclaredSource, MusicQuality } from './types';

export interface LxScriptMeta {
  name: string;
  description: string;
  version: string;
  author: string;
}

export interface LxInitPayload {
  sources: Record<string, LxDeclaredSource>;
}

/** 从洛雪自定义源头部 JSDoc 注释解析 @name / @description / @version / @author */
export function parseLxScriptMeta(code: string): LxScriptMeta {
  const pick = (tag: string): string => {
    const m = code.match(new RegExp(`@${tag}\\s+([^\\r\\n*]+)`, 'i'));
    return m ? m[1].trim() : '';
  };
  return {
    name: pick('name') || '未命名洛雪音源',
    description: pick('description'),
    version: pick('version') || '1.0.0',
    author: pick('author'),
  };
}

function normalizeDeclaredSources(raw: unknown): Record<string, LxDeclaredSource> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, LxDeclaredSource> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!val || typeof val !== 'object') continue;
    const obj = val as Record<string, unknown>;
    const rawQs = Array.isArray(obj.qualitys) ? obj.qualitys : ['128k', '320k'];
    const qs: MusicQuality[] = [];
    for (const q of rawQs) {
      const s = String(q).toLowerCase();
      if (s === '128k' || s === '320k' || s === 'flac') {
        if (!qs.includes(s)) qs.push(s);
      } else if (s.startsWith('flac') && !qs.includes('flac')) {
        qs.push('flac');
      }
    }
    if (qs.length === 0) qs.push('128k', '320k');
    out[key] = {
      name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : key.toUpperCase(),
      qualitys: qs,
      actions: Array.isArray(obj.actions) ? obj.actions.map(String) : undefined,
    };
  }
  return out;
}

/**
 * 隔离沙箱 Worker 启动代码：
 * - 运行在无 DOM、无 localStorage、无 Capacitor 原生桥访问权的 Web Worker 中；
 * - 完整实现洛雪 globalThis.lx（EVENT_NAMES / on / send / request / utils.buffer / crypto）；
 * - 所有 lx.request 网络调用经 postMessage 委托主线程走原生无 CORS 代理。
 */
const WORKER_BOOTSTRAP = `
(function () {
  var EVENT_NAMES = {
    request: 'request',
    inited: 'inited',
    updateAlert: 'updateAlert',
  };
  var handlers = {};
  var pendingHttp = {};
  var httpSeq = 0;

  function toUtf8Bytes(str) {
    return new TextEncoder().encode(String(str));
  }
  function fromUtf8Bytes(bytes) {
    return new TextDecoder().decode(bytes);
  }
  function toHex(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i++) {
      s += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
    }
    return s;
  }
  function toBase64(bytes) {
    var bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }
  function fromBase64(b64) {
    var bin = atob(String(b64));
    var arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return arr;
  }
  function bufFrom(input, enc) {
    if (input instanceof Uint8Array) return input;
    if (enc === 'base64') return fromBase64(input);
    if (enc === 'hex') {
      var h = String(input);
      var out = new Uint8Array(h.length / 2);
      for (var i = 0; i < out.length; i++) out[i] = parseInt(h.substr(i * 2, 2), 16) || 0;
      return out;
    }
    return toUtf8Bytes(input);
  }
  function bufToString(buf, enc) {
    var bytes = buf instanceof Uint8Array ? buf : toUtf8Bytes(buf);
    if (enc === 'base64') return toBase64(bytes);
    if (enc === 'hex') return toHex(bytes);
    return fromUtf8Bytes(bytes);
  }

  globalThis.lx = {
    EVENT_NAMES: EVENT_NAMES,
    version: '2.0.0',
    env: 'mobile',
    currentScriptInfo: {},
    on: function (eventName, cb) {
      handlers[eventName] = cb;
    },
    send: function (eventName, data) {
      self.postMessage({ kind: 'lx_send', eventName: eventName, data: data });
      return Promise.resolve();
    },
    request: function (url, options, callback) {
      var opts = typeof options === 'function' ? {} : (options || {});
      var cb = typeof options === 'function' ? options : callback;
      var id = ++httpSeq;
      pendingHttp[id] = cb;
      var payload = {
        url: String(url || ''),
        method: (opts.method || 'GET').toUpperCase(),
        headers: opts.headers || {},
        body: opts.body != null ? (typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body)) : undefined,
        timeoutMs: opts.timeout || 12000,
      };
      self.postMessage({ kind: 'http_req', id: id, payload: payload });
      return function cancel() {
        delete pendingHttp[id];
      };
    },
    utils: {
      buffer: {
        from: bufFrom,
        bufToString: bufToString,
      },
      crypto: {
        randomBytes: function (size) {
          var arr = new Uint8Array(size);
          if (globalThis.crypto && globalThis.crypto.getRandomValues) {
            globalThis.crypto.getRandomValues(arr);
          }
          return arr;
        },
      },
    },
  };

  self.onmessage = function (ev) {
    var msg = ev.data || {};
    if (msg.kind === 'boot') {
      try {
        globalThis.lx.currentScriptInfo = msg.meta || {};
        var runner = new Function(msg.code);
        runner();
        self.postMessage({ kind: 'boot_ok' });
      } catch (err) {
        self.postMessage({ kind: 'boot_err', error: String(err && err.message ? err.message : err) });
      }
      return;
    }
    if (msg.kind === 'http_res') {
      var cb = pendingHttp[msg.id];
      delete pendingHttp[msg.id];
      if (typeof cb === 'function') {
        if (msg.error) {
          cb(new Error(msg.error), null, null);
        } else {
          var parsedBody = msg.body;
          try { parsedBody = JSON.parse(msg.body); } catch (_) {}
          cb(null, { statusCode: msg.statusCode, headers: msg.headers || {}, body: parsedBody, raw: msg.body }, parsedBody);
        }
      }
      return;
    }
    if (msg.kind === 'call_request') {
      var fn = handlers[EVENT_NAMES.request];
      if (typeof fn !== 'function') {
        self.postMessage({ kind: 'call_res', id: msg.id, error: '音源脚本未注册 request 处理器' });
        return;
      }
      Promise.resolve()
        .then(function () { return fn(msg.payload); })
        .then(function (result) {
          self.postMessage({ kind: 'call_res', id: msg.id, result: result });
        })
        .catch(function (err) {
          self.postMessage({ kind: 'call_res', id: msg.id, error: String(err && err.message ? err.message : err) });
        });
    }
  };
})();
`;

export interface LxSandboxInstance {
  meta: LxScriptMeta;
  sources: Record<string, LxDeclaredSource>;
  invokeRequest<T = unknown>(payload: {
    source: string;
    action: string;
    info: Record<string, unknown>;
  }): Promise<T>;
  dispose(): void;
}

const activeSandboxes = new Map<string, { codeHash: string; instance: LxSandboxInstance }>();

function hashCode(str: string): string {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${str.length}:${h >>> 0}`;
}

/**
 * 在隔离 Web Worker 中加载并握手一个洛雪自定义源 `.js` 脚本。
 * 若运行环境无 Worker（如纯 Node 单测），自动走受限沙箱降级验证（同样阻断 DOM 访问）。
 */
export async function bootLxSandbox(
  code: string,
  timeoutMs = 8000,
): Promise<LxSandboxInstance> {
  const meta = parseLxScriptMeta(code);

  if (typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return bootFallbackSandbox(code, meta);
  }

  const blob = new Blob([WORKER_BOOTSTRAP], { type: 'application/javascript' });
  const blobUrl = URL.createObjectURL(blob);
  const worker = new Worker(blobUrl);
  URL.revokeObjectURL(blobUrl);

  let callSeq = 0;
  const pendingCalls = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  let disposed = false;

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    worker.terminate();
    pendingCalls.forEach((p) => {
      clearTimeout(p.timer);
      p.reject(new Error('音源沙箱已释放'));
    });
    pendingCalls.clear();
  };

  return new Promise<LxSandboxInstance>((resolveBoot, rejectBoot) => {
    let settled = false;
    const bootTimer = setTimeout(() => {
      if (settled) return;
      settled = true;
      dispose();
      rejectBoot(new Error('音源脚本初始化超时（未收到 lx.send(inited)）'));
    }, timeoutMs);

    const finishInit = (sources: Record<string, LxDeclaredSource>) => {
      if (settled) return;
      settled = true;
      clearTimeout(bootTimer);
      resolveBoot({
        meta,
        sources,
        invokeRequest<T = unknown>(payload: { source: string; action: string; info: Record<string, unknown> }) {
          if (disposed) return Promise.reject(new Error('音源沙箱已关闭'));
          const id = ++callSeq;
          return new Promise<T>((res, rej) => {
            const timer = setTimeout(() => {
              pendingCalls.delete(id);
              rej(new Error('音源脚本响应超时'));
            }, 7500);
            pendingCalls.set(id, {
              resolve: (v) => res(v as T),
              reject: rej,
              timer,
            });
            worker.postMessage({ kind: 'call_request', id, payload });
          });
        },
        dispose,
      });
    };

    worker.onerror = (ev) => {
      if (!settled) {
        settled = true;
        clearTimeout(bootTimer);
        dispose();
        rejectBoot(new Error(`音源脚本运行错误：${ev.message || '未知异常'}`));
      }
    };

    worker.onmessage = (ev) => {
      const msg = ev.data as Record<string, any>;
      if (!msg) return;

      if (msg.kind === 'boot_err') {
        if (!settled) {
          settled = true;
          clearTimeout(bootTimer);
          dispose();
          rejectBoot(new Error(`音源脚本语法或启动失败：${msg.error}`));
        }
        return;
      }

      if (msg.kind === 'lx_send' && msg.eventName === 'inited') {
        const data = (msg.data || {}) as Record<string, unknown>;
        finishInit(normalizeDeclaredSources(data.sources));
        return;
      }

      if (msg.kind === 'http_req') {
        if (disposed) return;
        void musicHttpRequest(msg.payload)
          .then((res) => {
            if (!disposed) {
              worker.postMessage({
                kind: 'http_res',
                id: msg.id,
                statusCode: res.statusCode,
                headers: res.headers,
                body: res.body,
              });
            }
          })
          .catch((err) => {
            if (!disposed) {
              worker.postMessage({
                kind: 'http_res',
                id: msg.id,
                error: err instanceof Error ? err.message : String(err),
              });
            }
          });
        return;
      }

      if (msg.kind === 'call_res') {
        const pending = pendingCalls.get(msg.id);
        if (!pending) return;
        pendingCalls.delete(msg.id);
        clearTimeout(pending.timer);
        if (msg.error) pending.reject(new Error(String(msg.error)));
        else pending.resolve(msg.result);
      }
    };

    worker.postMessage({ kind: 'boot', code, meta });
  });
}

/** Node 测试环境降级沙箱（无 Worker 时支持单元测试验证脚本协议解析与执行） */
async function bootFallbackSandbox(code: string, meta: LxScriptMeta): Promise<LxSandboxInstance> {
  const EVENT_NAMES = { request: 'request', inited: 'inited', updateAlert: 'updateAlert' } as const;
  let reqHandler: ((p: any) => Promise<unknown>) | null = null;
  let declared: Record<string, LxDeclaredSource> | null = null;

  const lxObj = {
    EVENT_NAMES,
    version: '2.0.0',
    env: 'mobile',
    currentScriptInfo: meta,
    on: (name: string, cb: (p: any) => Promise<unknown>) => {
      if (name === EVENT_NAMES.request) reqHandler = cb;
    },
    send: (name: string, data: Record<string, unknown>) => {
      if (name === EVENT_NAMES.inited) {
        declared = normalizeDeclaredSources(data?.sources);
      }
      return Promise.resolve();
    },
    request: (
      url: string,
      options: any,
      callback?: (err: Error | null, resp: any, body: any) => void,
    ) => {
      const opts = typeof options === 'function' ? {} : (options || {});
      const cb = typeof options === 'function' ? options : callback;
      void musicHttpRequest({
        url,
        method: opts.method || 'GET',
        headers: opts.headers,
        body: typeof opts.body === 'string' ? opts.body : opts.body ? JSON.stringify(opts.body) : undefined,
        timeoutMs: opts.timeout || 12000,
      })
        .then((res) => {
          let parsed: unknown = res.body;
          try {
            parsed = JSON.parse(res.body);
          } catch {
            // keep text
          }
          cb?.(null, { statusCode: res.statusCode, headers: res.headers, body: parsed, raw: res.body }, parsed);
        })
        .catch((e) => cb?.(e instanceof Error ? e : new Error(String(e)), null, null));
      return () => {};
    },
    utils: {
      buffer: {
        from: (s: string) => new TextEncoder().encode(s),
        bufToString: (b: Uint8Array) => new TextDecoder().decode(b),
      },
      crypto: {
        randomBytes: (size: number) => new Uint8Array(size),
      },
    },
  };

  const prevLx = (globalThis as any).lx;
  (globalThis as any).lx = lxObj;
  try {
    const fn = new Function('lx', code);
    fn(lxObj);
  } finally {
    if (prevLx === undefined) delete (globalThis as any).lx;
    else (globalThis as any).lx = prevLx;
  }

  // 允许异步微任务触发 send(inited)
  await Promise.resolve();
  if (!declared) {
    throw new Error('音源脚本未调用 lx.send(EVENT_NAMES.inited, { sources })');
  }
  const sources = declared;
  return {
    meta,
    sources,
    async invokeRequest<T = unknown>(payload: { source: string; action: string; info: Record<string, unknown> }) {
      if (!reqHandler) throw new Error('音源脚本未注册 request 处理器');
      return (await reqHandler(payload)) as T;
    },
    dispose() {
      reqHandler = null;
    },
  };
}

const inflightSandboxes = new Map<
  string,
  { codeHash: string; version: number; promise: Promise<LxSandboxInstance> }
>();
const sourceVersions = new Map<string, number>();

export async function getOrBootLxSandbox(sourceId: string, scriptCode: string): Promise<LxSandboxInstance> {
  const digest = hashCode(scriptCode);
  const existing = activeSandboxes.get(sourceId);
  if (existing && existing.codeHash === digest) {
    return existing.instance;
  }
  const inflight = inflightSandboxes.get(sourceId);
  if (inflight && inflight.codeHash === digest) {
    return inflight.promise;
  }

  if (existing) {
    existing.instance.dispose();
    activeSandboxes.delete(sourceId);
  }
  const version = (sourceVersions.get(sourceId) ?? 0) + 1;
  sourceVersions.set(sourceId, version);

  const promise = bootLxSandbox(scriptCode)
    .then((instance) => {
      // 启动期间若该音源被删除或覆盖，立即释放孤儿沙箱并拒绝，绝不回写缓存
      if (sourceVersions.get(sourceId) !== version) {
        instance.dispose();
        throw new Error('音源已移除或已更新');
      }
      inflightSandboxes.delete(sourceId);
      activeSandboxes.set(sourceId, { codeHash: digest, instance });
      return instance;
    })
    .catch((err) => {
      const cur = inflightSandboxes.get(sourceId);
      if (cur && cur.version === version) {
        inflightSandboxes.delete(sourceId);
      }
      throw err;
    });

  inflightSandboxes.set(sourceId, { codeHash: digest, version, promise });
  return promise;
}

export function disposeLxSandbox(sourceId: string): void {
  // 推进版本号：令任何正在初始化中的旧沙箱完成后自动自我释放
  sourceVersions.set(sourceId, (sourceVersions.get(sourceId) ?? 0) + 1);
  inflightSandboxes.delete(sourceId);
  const existing = activeSandboxes.get(sourceId);
  if (existing) {
    existing.instance.dispose();
    activeSandboxes.delete(sourceId);
  }
}
