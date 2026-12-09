package com.somnacare.musicplayer;

import com.whl.quickjs.android.QuickJSLoader;
import com.whl.quickjs.wrapper.JSCallFunction;
import com.whl.quickjs.wrapper.JSObject;
import com.whl.quickjs.wrapper.QuickJSContext;

import org.json.JSONArray;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 进程内原生 QuickJS 洛雪音源沙箱引擎：
 * - 直接运行在 MusicPlaybackService 前台服务自身进程内（100% 脱离 WebView / 外部隔离进程），
 *   彻底免疫国产 ROM（ColorOS / OriginOS / HyperOS）熄屏冻结外部 WebView 沙箱进程，兼容全部 Android 7–16 机型；
 * - 完整支持 ES2023 async/await + Promise 自动微任务排空，完整实现洛雪 globalThis.lx（EVENT_NAMES / on / send /
 *   request / utils.buffer / utils.crypto.{randomBytes, md5}）与纯 JS UTF-8 / Base64 / URLSearchParams / setTimeout 垫片；
 * - 所有 lx.request 经受控 MusicHttpClient（仅 HTTPS + SSRF 拦截 + 4MB 上限）并发执行，零 Binder IPC 延迟。
 */
public final class NativeLxEngine {
    private static final int BOOT_TIMEOUT_MS = 9000;
    private static final int QJS_MAX_STACK_BYTES = 512 * 1024;
    private static final int QJS_MEMORY_LIMIT_BYTES = 32 * 1024 * 1024;
    private static volatile boolean sLibLoaded = false;

    public static final class ResolvedStream {
        public final String url;
        public final Map<String, String> headers;
        public final String quality;
        public final String ext;

        public ResolvedStream(String url, Map<String, String> headers, String quality, String ext) {
            this.url = url;
            this.headers = headers != null ? headers : Collections.emptyMap();
            this.quality = quality;
            this.ext = ext;
        }
    }

    private static final String BOOTSTRAP_JS =
            "(function(){\n"
            + "  var EVENT_NAMES = { request: 'request', inited: 'inited', updateAlert: 'updateAlert' };\n"
            + "  var handlers = {};\n"
            + "  var pendingHttp = {};\n"
            + "  var httpSeq = 0;\n"
            + "  var timers = {};\n"
            + "  var intervals = {};\n"
            + "  var timerSeq = 0;\n"
            + "  var __bootEpoch = Date.now();\n"
            + "  var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';\n"
            + "  if (typeof globalThis.self === 'undefined') globalThis.self = globalThis;\n"
            + "  if (typeof globalThis.window === 'undefined') globalThis.window = globalThis;\n"
            + "  function swallowRejection(ret) {\n"
            + "    if (ret && typeof ret.catch === 'function') { try { ret.catch(function(){}); } catch (_) {} }\n"
            + "  }\n"
            + "  function emit(obj) { globalThis.__somnaEmit(JSON.stringify(obj)); }\n"
            + "  function utf8Encode(str) {\n"
            + "    var s = String(str == null ? '' : str);\n"
            + "    var out = [];\n"
            + "    for (var i = 0; i < s.length; i++) {\n"
            + "      var c = s.charCodeAt(i);\n"
            + "      if (c < 0x80) { out.push(c); }\n"
            + "      else if (c < 0x800) { out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f)); }\n"
            + "      else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {\n"
            + "        var c2 = s.charCodeAt(++i);\n"
            + "        var cp = 0x10000 + (((c & 0x3ff) << 10) | (c2 & 0x3ff));\n"
            + "        out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));\n"
            + "      } else {\n"
            + "        out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));\n"
            + "      }\n"
            + "    }\n"
            + "    return new Uint8Array(out);\n"
            + "  }\n"
            + "  function utf8Decode(bytes) {\n"
            + "    var arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);\n"
            + "    var out = '';\n"
            + "    for (var i = 0; i < arr.length; ) {\n"
            + "      var b0 = arr[i++];\n"
            + "      if (b0 < 0x80) { out += String.fromCharCode(b0); }\n"
            + "      else if ((b0 & 0xe0) === 0xc0 && i < arr.length) {\n"
            + "        out += String.fromCharCode(((b0 & 0x1f) << 6) | (arr[i++] & 0x3f));\n"
            + "      } else if ((b0 & 0xf0) === 0xe0 && i + 1 < arr.length) {\n"
            + "        out += String.fromCharCode(((b0 & 0x0f) << 12) | ((arr[i++] & 0x3f) << 6) | (arr[i++] & 0x3f));\n"
            + "      } else if ((b0 & 0xf8) === 0xf0 && i + 2 < arr.length) {\n"
            + "        var cp = ((b0 & 0x07) << 18) | ((arr[i++] & 0x3f) << 12) | ((arr[i++] & 0x3f) << 6) | (arr[i++] & 0x3f);\n"
            + "        cp -= 0x10000;\n"
            + "        out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));\n"
            + "      }\n"
            + "    }\n"
            + "    return out;\n"
            + "  }\n"
            + "  function toBase64(bytes) {\n"
            + "    var out = '';\n"
            + "    for (var i = 0; i < bytes.length; i += 3) {\n"
            + "      var b0 = bytes[i];\n"
            + "      var b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;\n"
            + "      var b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;\n"
            + "      out += B64[b0 >> 2] + B64[((b0 & 3) << 4) | (b1 >> 4)];\n"
            + "      out += i + 1 < bytes.length ? B64[((b1 & 15) << 2) | (b2 >> 6)] : '=';\n"
            + "      out += i + 2 < bytes.length ? B64[b2 & 63] : '=';\n"
            + "    }\n"
            + "    return out;\n"
            + "  }\n"
            + "  function fromBase64(str) {\n"
            + "    var clean = String(str || '').replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/]/g, '');\n"
            + "    var out = [];\n"
            + "    for (var i = 0; i < clean.length; i += 4) {\n"
            + "      var c0 = B64.indexOf(clean[i]);\n"
            + "      var c1 = i + 1 < clean.length ? B64.indexOf(clean[i + 1]) : 0;\n"
            + "      var c2 = i + 2 < clean.length ? B64.indexOf(clean[i + 2]) : -1;\n"
            + "      var c3 = i + 3 < clean.length ? B64.indexOf(clean[i + 3]) : -1;\n"
            + "      out.push((c0 << 2) | (c1 >> 4));\n"
            + "      if (c2 >= 0) out.push(((c1 & 15) << 4) | (c2 >> 2));\n"
            + "      if (c3 >= 0) out.push(((c2 & 3) << 6) | c3);\n"
            + "    }\n"
            + "    return new Uint8Array(out);\n"
            + "  }\n"
            + "  function toHex(bytes) {\n"
            + "    var s = '';\n"
            + "    for (var i = 0; i < bytes.length; i++) s += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);\n"
            + "    return s;\n"
            + "  }\n"
            + "  function bufFrom(input, enc) {\n"
            + "    if (input instanceof Uint8Array) return input;\n"
            + "    if (typeof ArrayBuffer !== 'undefined') {\n"
            + "      if (input instanceof ArrayBuffer) return new Uint8Array(input);\n"
            + "      if (ArrayBuffer.isView && ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);\n"
            + "    }\n"
            + "    if (Array.isArray(input)) return new Uint8Array(input);\n"
            + "    if (enc === 'base64') return fromBase64(input);\n"
            + "    if (enc === 'hex') {\n"
            + "      var h = String(input || '');\n"
            + "      var arr = new Uint8Array(Math.floor(h.length / 2));\n"
            + "      for (var i = 0; i < arr.length; i++) arr[i] = parseInt(h.substr(i * 2, 2), 16) || 0;\n"
            + "      return arr;\n"
            + "    }\n"
            + "    return utf8Encode(input);\n"
            + "  }\n"
            + "  function bufToString(buf, enc) {\n"
            + "    var bytes = buf instanceof Uint8Array ? buf : bufFrom(buf);\n"
            + "    if (enc === 'base64') return toBase64(bytes);\n"
            + "    if (enc === 'hex') return toHex(bytes);\n"
            + "    return utf8Decode(bytes);\n"
            + "  }\n"
            + "  function encodeForm(obj) {\n"
            + "    if (typeof obj === 'string') return obj;\n"
            + "    if (!obj || typeof obj !== 'object') return '';\n"
            + "    var parts = [];\n"
            + "    for (var k in obj) {\n"
            + "      if (Object.prototype.hasOwnProperty.call(obj, k) && obj[k] != null) {\n"
            + "        parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(String(obj[k])));\n"
            + "      }\n"
            + "    }\n"
            + "    return parts.join('&');\n"
            + "  }\n"
            + "  if (typeof globalThis.btoa !== 'function') {\n"
            + "    globalThis.btoa = function(s) {\n"
            + "      var a = new Uint8Array(s.length);\n"
            + "      for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i) & 0xff;\n"
            + "      return toBase64(a);\n"
            + "    };\n"
            + "  }\n"
            + "  if (typeof globalThis.atob !== 'function') {\n"
            + "    globalThis.atob = function(b) {\n"
            + "      var a = fromBase64(b); var s = '';\n"
            + "      for (var i = 0; i < a.length; i++) s += String.fromCharCode(a[i]);\n"
            + "      return s;\n"
            + "    };\n"
            + "  }\n"
            + "  if (typeof globalThis.TextEncoder !== 'function') {\n"
            + "    globalThis.TextEncoder = function(){};\n"
            + "    globalThis.TextEncoder.prototype.encode = utf8Encode;\n"
            + "  }\n"
            + "  if (typeof globalThis.TextDecoder !== 'function') {\n"
            + "    globalThis.TextDecoder = function(){};\n"
            + "    globalThis.TextDecoder.prototype.decode = utf8Decode;\n"
            + "  }\n"
            + "  if (typeof globalThis.URLSearchParams !== 'function') {\n"
            + "    globalThis.URLSearchParams = function(init) {\n"
            + "      this._entries = [];\n"
            + "      if (typeof init === 'string') {\n"
            + "        var raw = init.charAt(0) === '?' ? init.slice(1) : init;\n"
            + "        if (raw) {\n"
            + "          var segs = raw.split('&');\n"
            + "          for (var i = 0; i < segs.length; i++) {\n"
            + "            var idx = segs[i].indexOf('=');\n"
            + "            var k = idx >= 0 ? segs[i].slice(0, idx) : segs[i];\n"
            + "            var v = idx >= 0 ? segs[i].slice(idx + 1) : '';\n"
            + "            this._entries.push([decodeURIComponent(k.replace(/\\+/g, ' ')), decodeURIComponent(v.replace(/\\+/g, ' '))]);\n"
            + "          }\n"
            + "        }\n"
            + "      } else if (init && typeof init === 'object') {\n"
            + "        for (var key in init) {\n"
            + "          if (Object.prototype.hasOwnProperty.call(init, key)) this._entries.push([String(key), String(init[key])]);\n"
            + "        }\n"
            + "      }\n"
            + "    };\n"
            + "    globalThis.URLSearchParams.prototype.append = function(k, v) { this._entries.push([String(k), String(v)]); };\n"
            + "    globalThis.URLSearchParams.prototype.set = function(k, v) {\n"
            + "      var ks = String(k), vs = String(v), replaced = false;\n"
            + "      var next = [];\n"
            + "      for (var i = 0; i < this._entries.length; i++) {\n"
            + "        if (this._entries[i][0] === ks) {\n"
            + "          if (!replaced) { next.push([ks, vs]); replaced = true; }\n"
            + "        } else { next.push(this._entries[i]); }\n"
            + "      }\n"
            + "      if (!replaced) next.push([ks, vs]);\n"
            + "      this._entries = next;\n"
            + "    };\n"
            + "    globalThis.URLSearchParams.prototype.get = function(k) {\n"
            + "      var ks = String(k);\n"
            + "      for (var i = 0; i < this._entries.length; i++) { if (this._entries[i][0] === ks) return this._entries[i][1]; }\n"
            + "      return null;\n"
            + "    };\n"
            + "    globalThis.URLSearchParams.prototype.toString = function() {\n"
            + "      var out = [];\n"
            + "      for (var i = 0; i < this._entries.length; i++) {\n"
            + "        out.push(encodeURIComponent(this._entries[i][0]) + '=' + encodeURIComponent(this._entries[i][1]));\n"
            + "      }\n"
            + "      return out.join('&');\n"
            + "    };\n"
            + "  }\n"
            + "  if (typeof globalThis.URL !== 'function') {\n"
            + "    globalThis.URL = function(input, base) {\n"
            + "      var raw = String(input == null ? '' : input).trim();\n"
            + "      if (base != null && !/^[a-zA-Z][a-zA-Z0-9+.-]*:\\/\\//.test(raw)) {\n"
            + "        var b = new globalThis.URL(String(base));\n"
            + "        if (raw.charAt(0) === '/') raw = b.origin + raw;\n"
            + "        else if (raw.charAt(0) === '?') raw = b.origin + b.pathname + raw;\n"
            + "        else if (raw.charAt(0) === '#') raw = b.origin + b.pathname + b.search + raw;\n"
            + "        else raw = b.origin + b.pathname.replace(/\\/[^\\/]*$/, '/') + raw;\n"
            + "      }\n"
            + "      var m = /^([a-zA-Z][a-zA-Z0-9+.-]*:)\\/\\/([^\\/?#]+)([^?#]*)(\\?[^#]*)?(#.*)?$/.exec(raw);\n"
            + "      if (!m) throw new TypeError('Invalid URL: ' + raw);\n"
            + "      this.protocol = m[1].toLowerCase();\n"
            + "      var authority = m[2];\n"
            + "      var atIdx = authority.lastIndexOf('@');\n"
            + "      var hostPart = atIdx >= 0 ? authority.slice(atIdx + 1) : authority;\n"
            + "      var colonIdx = hostPart.lastIndexOf(':');\n"
            + "      if (colonIdx > 0 && hostPart.indexOf(']') < colonIdx) {\n"
            + "        this.hostname = hostPart.slice(0, colonIdx);\n"
            + "        this.port = hostPart.slice(colonIdx + 1);\n"
            + "      } else {\n"
            + "        this.hostname = hostPart;\n"
            + "        this.port = '';\n"
            + "      }\n"
            + "      this.host = this.port ? (this.hostname + ':' + this.port) : this.hostname;\n"
            + "      this.origin = this.protocol + '//' + this.host;\n"
            + "      this.pathname = m[3] || '/';\n"
            + "      this.search = m[4] || '';\n"
            + "      this.hash = m[5] || '';\n"
            + "      this.searchParams = new globalThis.URLSearchParams(this.search);\n"
            + "      this.href = this.origin + this.pathname + this.search + this.hash;\n"
            + "    };\n"
            + "    globalThis.URL.prototype.toString = function() {\n"
            + "      var qs = this.searchParams ? this.searchParams.toString() : '';\n"
            + "      var s = qs ? ('?' + qs) : this.search;\n"
            + "      return this.origin + this.pathname + s + this.hash;\n"
            + "    };\n"
            + "  }\n"
            + "  if (typeof globalThis.crypto !== 'object' || !globalThis.crypto) {\n"
            + "    globalThis.crypto = {\n"
            + "      getRandomValues: function(arr) {\n"
            + "        if (arr && typeof arr.length === 'number') {\n"
            + "          for (var i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256);\n"
            + "        }\n"
            + "        return arr;\n"
            + "      },\n"
            + "      randomUUID: function() {\n"
            + "        var b = new Uint8Array(16);\n"
            + "        globalThis.crypto.getRandomValues(b);\n"
            + "        b[6] = (b[6] & 0x0f) | 0x40;\n"
            + "        b[8] = (b[8] & 0x3f) | 0x80;\n"
            + "        var h = toHex(b);\n"
            + "        return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20);\n"
            + "      }\n"
            + "    };\n"
            + "  }\n"
            + "  if (typeof globalThis.performance !== 'object' || !globalThis.performance) {\n"
            + "    globalThis.performance = { now: function() { return Date.now() - __bootEpoch; } };\n"
            + "  }\n"
            + "  if (typeof globalThis.queueMicrotask !== 'function') {\n"
            + "    globalThis.queueMicrotask = function(fn) {\n"
            + "      Promise.resolve().then(function() { if (typeof fn === 'function') fn(); }).catch(function(){});\n"
            + "    };\n"
            + "  }\n"
            + "  if (typeof globalThis.setTimeout !== 'function') {\n"
            + "    globalThis.setTimeout = function(fn, ms) {\n"
            + "      var id = ++timerSeq;\n"
            + "      timers[id] = fn;\n"
            + "      emit({ kind: 'timer_set', id: id, ms: Math.max(0, Math.min(30000, Number(ms) || 0)) });\n"
            + "      return id;\n"
            + "    };\n"
            + "  }\n"
            + "  if (typeof globalThis.clearTimeout !== 'function') {\n"
            + "    globalThis.clearTimeout = function(id) {\n"
            + "      delete timers[id];\n"
            + "      delete intervals[id];\n"
            + "      emit({ kind: 'timer_clear', id: Number(id) || 0 });\n"
            + "    };\n"
            + "  }\n"
            + "  if (typeof globalThis.setInterval !== 'function') {\n"
            + "    globalThis.setInterval = function(fn, ms) {\n"
            + "      var id = ++timerSeq;\n"
            + "      var delay = Math.max(50, Math.min(30000, Number(ms) || 1000));\n"
            + "      timers[id] = fn;\n"
            + "      intervals[id] = delay;\n"
            + "      emit({ kind: 'timer_set', id: id, ms: delay });\n"
            + "      return id;\n"
            + "    };\n"
            + "  }\n"
            + "  if (typeof globalThis.clearInterval !== 'function') {\n"
            + "    globalThis.clearInterval = globalThis.clearTimeout;\n"
            + "  }\n"
            + "  globalThis.__lxTimerFire = function(id) {\n"
            + "    var fn = timers[id];\n"
            + "    var repeatMs = intervals[id];\n"
            + "    if (repeatMs == null) { delete timers[id]; }\n"
            + "    else if (typeof fn === 'function') { emit({ kind: 'timer_set', id: id, ms: repeatMs }); }\n"
            + "    if (typeof fn === 'function') { try { swallowRejection(fn()); } catch (_) {} }\n"
            + "  };\n"
            + "  globalThis.lx = {\n"
            + "    EVENT_NAMES: EVENT_NAMES,\n"
            + "    version: '2.0.0',\n"
            + "    env: 'mobile',\n"
            + "    currentScriptInfo: {},\n"
            + "    on: function(name, cb) { handlers[name] = cb; },\n"
            + "    send: function(name, data) { emit({ kind: 'lx_send', eventName: name, data: data }); return Promise.resolve(); },\n"
            + "    request: function(url, options, callback) {\n"
            + "      var opts = typeof options === 'function' ? {} : (options || {});\n"
            + "      var cb = typeof options === 'function' ? options : callback;\n"
            + "      var id = ++httpSeq;\n"
            + "      pendingHttp[id] = cb;\n"
            + "      var hdrs = {};\n"
            + "      if (opts.headers && typeof opts.headers === 'object') {\n"
            + "        for (var hk in opts.headers) {\n"
            + "          if (Object.prototype.hasOwnProperty.call(opts.headers, hk) && opts.headers[hk] != null) {\n"
            + "            hdrs[hk] = String(opts.headers[hk]);\n"
            + "          }\n"
            + "        }\n"
            + "      }\n"
            + "      var rawBody = '';\n"
            + "      if (opts.body != null) {\n"
            + "        rawBody = typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body);\n"
            + "      } else if (opts.data != null) {\n"
            + "        rawBody = typeof opts.data === 'string' ? opts.data : JSON.stringify(opts.data);\n"
            + "      } else if (opts.form != null) {\n"
            + "        rawBody = encodeForm(opts.form);\n"
            + "        if (!hdrs['Content-Type'] && !hdrs['content-type']) {\n"
            + "          hdrs['Content-Type'] = 'application/x-www-form-urlencoded';\n"
            + "        }\n"
            + "      }\n"
            + "      emit({\n"
            + "        kind: 'http_req', id: id,\n"
            + "        payload: {\n"
            + "          url: String(url || ''),\n"
            + "          method: String(opts.method || 'GET').toUpperCase(),\n"
            + "          headers: hdrs,\n"
            + "          body: rawBody,\n"
            + "          timeoutMs: Number(opts.timeout) || 12000\n"
            + "        }\n"
            + "      });\n"
            + "      return function cancel() { delete pendingHttp[id]; };\n"
            + "    },\n"
            + "    utils: {\n"
            + "      buffer: { from: bufFrom, bufToString: bufToString },\n"
            + "      crypto: {\n"
            + "        md5: function(str) { return String(globalThis.__somnaMd5(String(str == null ? '' : str))); },\n"
            + "        randomBytes: function(size) {\n"
            + "          var a = new Uint8Array(size);\n"
            + "          for (var i = 0; i < size; i++) a[i] = Math.floor(Math.random() * 256);\n"
            + "          return a;\n"
            + "        }\n"
            + "      }\n"
            + "    }\n"
            + "  };\n"
            + "  globalThis.__lxHttpRes = function(id, statusCode, headersObj, bodyStr, errStr) {\n"
            + "    var cb = pendingHttp[id];\n"
            + "    delete pendingHttp[id];\n"
            + "    if (typeof cb !== 'function') return;\n"
            + "    if (errStr) {\n"
            + "      try { swallowRejection(cb(new Error(errStr), null, null)); } catch (_) {}\n"
            + "      return;\n"
            + "    }\n"
            + "    var parsed = bodyStr;\n"
            + "    try { parsed = JSON.parse(bodyStr); } catch (_) {}\n"
            + "    try {\n"
            + "      swallowRejection(cb(null, { statusCode: statusCode, headers: headersObj || {}, body: parsed, raw: bodyStr }, parsed));\n"
            + "    } catch (_) {}\n"
            + "  };\n"
            + "  if (typeof globalThis.fetch !== 'function') {\n"
            + "    globalThis.fetch = function(url, init) {\n"
            + "      return new Promise(function(resolve, reject) {\n"
            + "        var o = init || {};\n"
            + "        globalThis.lx.request(String(url || ''), {\n"
            + "          method: o.method || 'GET',\n"
            + "          headers: o.headers || {},\n"
            + "          body: o.body,\n"
            + "          timeout: o.timeout || 12000\n"
            + "        }, function(err, resp) {\n"
            + "          if (err) { reject(err); return; }\n"
            + "          var rawText = resp && typeof resp.raw === 'string' ? resp.raw : '';\n"
            + "          var hdrs = (resp && resp.headers) || {};\n"
            + "          var code = (resp && resp.statusCode) || 0;\n"
            + "          resolve({\n"
            + "            ok: code >= 200 && code < 300,\n"
            + "            status: code,\n"
            + "            statusText: '',\n"
            + "            headers: { get: function(k) { return hdrs[String(k || '').toLowerCase()] || hdrs[k] || null; } },\n"
            + "            text: function() { return Promise.resolve(rawText); },\n"
            + "            json: function() { try { return Promise.resolve(JSON.parse(rawText)); } catch (e) { return Promise.reject(e); } }\n"
            + "          });\n"
            + "        });\n"
            + "      });\n"
            + "    };\n"
            + "  }\n"
            + "  globalThis.__lxRunUserScript = function(code) {\n"
            + "    var runner = new Function(String(code || ''));\n"
            + "    swallowRejection(runner());\n"
            + "  };\n"
            + "  globalThis.__lxInvoke = function(callId, payloadJson) {\n"
            + "    var fn = handlers[EVENT_NAMES.request];\n"
            + "    if (typeof fn !== 'function') { emit({ kind: 'call_res', id: callId, error: '音源脚本未注册 request 处理器' }); return; }\n"
            + "    var payload = JSON.parse(payloadJson);\n"
            + "    Promise.resolve()\n"
            + "      .then(function() { return fn(payload); })\n"
            + "      .then(function(res) { emit({ kind: 'call_res', id: callId, result: res }); })\n"
            + "      .catch(function(err) { emit({ kind: 'call_res', id: callId, error: String(err && err.message ? err.message : err) }); });\n"
            + "  };\n"
            + "  'ok';\n"
            + "})();";

    private final ExecutorService jsThread = Executors.newSingleThreadExecutor();
    // 预热与 HTTP 池严格隔离：避免多次 prewarmAsync 阻塞在 bootLock 上饿死启动期 lx.request 所需的 httpPool
    private final ExecutorService prewarmPool = Executors.newSingleThreadExecutor();
    private final ExecutorService httpPool = Executors.newFixedThreadPool(4);
    private final ScheduledExecutorService timerPool = Executors.newSingleThreadScheduledExecutor();
    private final Object bootLock = new Object();
    private final AtomicInteger callSeq = new AtomicInteger(0);
    private final AtomicLong ctxGen = new AtomicLong(0L);
    private final ConcurrentHashMap<Integer, CompletableFuture<JSONObject>> pendingCalls = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<Integer, ScheduledFuture<?>> pendingTimers = new ConcurrentHashMap<>();

    // 严格仅在 jsThread 单线程读写内容，volatile 保障跨线程空值可见性
    private volatile QuickJSContext qjsCtx;
    private volatile String activeScriptHash = "";
    private volatile Map<String, List<String>> declaredQualities = Collections.emptyMap();
    private volatile CompletableFuture<Boolean> initedFuture;
    private volatile long initedFutureGen = 0L;
    private volatile boolean closed = false;
    private volatile String lastDiagnostic = "quickjs:idle";

    public NativeLxEngine() {}

    private static synchronized boolean ensureNativeLibraryLoaded() {
        if (sLibLoaded) return true;
        try {
            QuickJSLoader.init();
            sLibLoaded = true;
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }

    public boolean isSupported() {
        return !closed && ensureNativeLibraryLoaded();
    }

    public String getLastDiagnostic() {
        return lastDiagnostic;
    }

    public List<String> getDeclaredPlatforms() {
        Map<String, List<String>> map = declaredQualities;
        if (map == null || map.isEmpty()) return Collections.emptyList();
        return new ArrayList<>(map.keySet());
    }

    /** 提前异步预热进程内 QuickJS 沙箱，消灭后台切歌时的冷启动等待 */
    public void prewarmAsync(String scriptCode) {
        if (closed || scriptCode == null || scriptCode.trim().isEmpty()) return;
        String hash = scriptFingerprint(scriptCode);
        if (hash.equals(activeScriptHash) && qjsCtx != null) return;
        if (prewarmPool.isShutdown()) return;
        try {
            prewarmPool.execute(() -> {
                try {
                    ensureBooted(scriptCode);
                } catch (Throwable ignored) {
                    /* 预热失败留给真实切歌时再报诊断 */
                }
            });
        } catch (Exception ignored) {
            /* close 并发期间忽略拒绝提交 */
        }
    }

    /** 卸载当前音源脚本并释放 QuickJS 沙箱内存 */
    public void reset() {
        lastDiagnostic = "quickjs:idle";
        resetContextAsync();
    }

    /**
     * 在进程内 QuickJS 沙箱直接执行洛雪脚本，按音质优先级回退解析单曲 HTTPS 直链。
     * 永不抛未捕获异常；失败时返回 null 并记录 lastDiagnostic。
     */
    public ResolvedStream resolveMusicUrl(
            String scriptCode,
            String platform,
            String preferredQuality,
            JSONObject musicInfo,
            int timeoutMs
    ) {
        if (closed || scriptCode == null || scriptCode.trim().isEmpty()) return null;
        if (!ensureBooted(scriptCode)) return null;

        String plat = platform != null ? platform.trim().toLowerCase(Locale.ROOT) : "";
        List<String> supported = declaredQualities.get(plat);
        if (!declaredQualities.isEmpty() && (supported == null || supported.isEmpty())) {
            lastDiagnostic = "quickjs:unsupported_platform:" + plat;
            return null;
        }
        List<String> order = MusicPlayerLogic.buildQualityFallbackOrder(preferredQuality, supported);
        int perTryTimeout = Math.max(4000, Math.min(12000, timeoutMs));

        for (String q : order) {
            try {
                JSONObject reqPayload = new JSONObject();
                reqPayload.put("source", plat);
                reqPayload.put("action", "musicUrl");
                JSONObject info = new JSONObject();
                info.put("type", q);
                info.put("musicInfo", musicInfo != null ? musicInfo : new JSONObject());
                reqPayload.put("info", info);

                JSONObject msg = invokeRaw(reqPayload, perTryTimeout);
                if (msg == null) continue;
                if (msg.has("error") && !msg.isNull("error")) {
                    lastDiagnostic = "quickjs:call_err:" + plat + ":" + q + ":" + msg.optString("error", "");
                    continue;
                }

                Object rawResult = msg.opt("result");
                String urlStr = "";
                Map<String, String> headers = Collections.emptyMap();
                if (rawResult instanceof String) {
                    urlStr = (String) rawResult;
                } else if (rawResult instanceof JSONObject) {
                    JSONObject ro = (JSONObject) rawResult;
                    urlStr = ro.optString("url", "");
                    JSONObject ho = ro.optJSONObject("headers");
                    if (ho != null) {
                        headers = jsonToStringMap(ho);
                    }
                }
                String safeUrl = MusicPlayerLogic.normalizeHttpsUrl(urlStr);
                if (safeUrl != null) {
                    lastDiagnostic = "quickjs:ok:" + plat + ":" + q;
                    String ext = inferExtFromUrl(safeUrl, q);
                    return new ResolvedStream(safeUrl, headers, q, ext);
                }
            } catch (Exception e) {
                lastDiagnostic = "quickjs:try_err:" + plat + ":" + q + ":" + (e.getMessage() != null ? e.getMessage() : "err");
            }
        }
        return null;
    }

    private boolean ensureBooted(String scriptCode) {
        if (!ensureNativeLibraryLoaded()) {
            lastDiagnostic = "quickjs:so_load_failed";
            return false;
        }
        String hash = scriptFingerprint(scriptCode);
        synchronized (bootLock) {
            if (closed) return false;
            if (hash.equals(activeScriptHash) && qjsCtx != null) {
                return true;
            }

            final CompletableFuture<Boolean> prevInit = initedFuture;
            if (prevInit != null && !prevInit.isDone()) {
                prevInit.complete(Boolean.FALSE);
            }
            final long nextGen = ctxGen.incrementAndGet();
            final CompletableFuture<Boolean> initFut = new CompletableFuture<>();
            initedFutureGen = nextGen;
            initedFuture = initFut;
            declaredQualities = Collections.emptyMap();
            final JSONObject metaJson = parseScriptMeta(scriptCode);

            CompletableFuture<String> evalFut = new CompletableFuture<>();
            jsThread.execute(() -> {
                try {
                    // M01：清理旧上下文绝不完成本次新建的 initFut（旧 initFut 已在上方归属完毕）
                    destroyContextOnJsThread(0L);
                    QuickJSContext ctx = QuickJSContext.create();
                    ctx.setMaxStackSize(QJS_MAX_STACK_BYTES);
                    ctx.setMemoryLimit(QJS_MEMORY_LIMIT_BYTES);
                    ctx.setConsole(new QuickJSContext.Console() {
                        @Override public void log(String info) {}
                        @Override public void info(String info) {}
                        @Override public void warn(String info) {}
                        @Override public void error(String info) {}
                    });

                    // 注意：QuickJSContext.getGlobalObject() 为上下文级单例缓存，严禁主动 release()（destroy 时由引擎统一回收）
                    JSObject global = ctx.getGlobalObject();
                    global.setProperty("__somnaEmit", new JSCallFunction() {
                        @Override
                        public Object call(Object... args) {
                            if (args != null && args.length > 0 && args[0] != null) {
                                handleBridgeMessage(nextGen, String.valueOf(args[0]));
                            }
                            return null;
                        }
                    });
                    global.setProperty("__somnaMd5", new JSCallFunction() {
                        @Override
                        public Object call(Object... args) {
                            String raw = (args != null && args.length > 0 && args[0] != null)
                                    ? String.valueOf(args[0])
                                    : "";
                            return md5Hex(raw);
                        }
                    });

                    ctx.evaluate(BOOTSTRAP_JS, "somna_bootstrap.js");
                    ctx.evaluate("globalThis.lx.currentScriptInfo = " + escapeJsObjectLiteral(metaJson.toString()) + ";", "somna_meta.js");
                    qjsCtx = ctx;
                    // 与前台 Web Worker（new Function(code)()）保持一致的函数作用域语义，允许顶层 return 并隔离 let/const；
                    // 若脚本启动期的附带异步检查（如版本检测）产生 UnhandledPromiseRejectionException，绝不误杀已可用的沙箱实例
                    try {
                        ctx.evaluate("globalThis.__lxRunUserScript(" + jsQuote(scriptCode) + ");'loaded';", "lx_user_source.js");
                    } catch (Throwable scriptErr) {
                        if (!isUnhandledPromiseRejection(scriptErr)) {
                            throw scriptErr;
                        }
                    }
                    evalFut.complete("ok");
                } catch (Throwable t) {
                    destroyContextOnJsThread(nextGen);
                    evalFut.completeExceptionally(t);
                }
            });

            try {
                evalFut.get(6000, TimeUnit.MILLISECONDS);
                Boolean ok = initFut.get(BOOT_TIMEOUT_MS, TimeUnit.MILLISECONDS);
                if (!Boolean.TRUE.equals(ok) || closed || nextGen != ctxGen.get()) {
                    if (nextGen == ctxGen.get()) {
                        resetContextAsync();
                    }
                    lastDiagnostic = "quickjs:inited_false";
                    return false;
                }
                activeScriptHash = hash;
                lastDiagnostic = "quickjs:ready:" + declaredQualities.keySet();
                return true;
            } catch (Throwable t) {
                if (nextGen == ctxGen.get()) {
                    resetContextAsync();
                }
                lastDiagnostic = "quickjs:boot_failed:" + (t.getMessage() != null ? t.getMessage() : t.getClass().getSimpleName());
                return false;
            }
        }
    }

    private JSONObject invokeRaw(JSONObject reqPayload, int timeoutMs) throws Exception {
        final long gen = ctxGen.get();
        int id = callSeq.incrementAndGet();
        CompletableFuture<JSONObject> fut = new CompletableFuture<>();
        pendingCalls.put(id, fut);
        try {
            final String js = "globalThis.__lxInvoke(" + id + "," + jsQuote(reqPayload.toString()) + ");'ok';";
            jsThread.execute(() -> {
                if (closed || gen != ctxGen.get() || qjsCtx == null) {
                    CompletableFuture<JSONObject> p = pendingCalls.remove(id);
                    if (p != null) p.cancel(false);
                    return;
                }
                try {
                    qjsCtx.evaluate(js, "lx_invoke.js");
                } catch (Throwable t) {
                    // 脚本内部附带孤儿 Promise 拒绝不代表本次 __lxInvoke 失败（主链已有 .catch 回传 call_res），严禁因此杀掉沙箱
                    if (!isUnhandledPromiseRejection(t)) {
                        CompletableFuture<JSONObject> p = pendingCalls.remove(id);
                        if (p != null) p.completeExceptionally(t);
                    }
                }
            });
            return fut.get(timeoutMs, TimeUnit.MILLISECONDS);
        } catch (Exception e) {
            if (!(e instanceof java.util.concurrent.TimeoutException)
                    && !(e instanceof InterruptedException)
                    && !(e instanceof java.util.concurrent.CancellationException)
                    && !isUnhandledPromiseRejection(e)) {
                resetContextAsync();
            }
            throw e;
        } finally {
            pendingCalls.remove(id);
        }
    }

    private void handleBridgeMessage(long gen, String jsonStr) {
        if (jsonStr == null || jsonStr.isEmpty() || gen != ctxGen.get()) return;
        try {
            JSONObject msg = new JSONObject(jsonStr);
            String kind = msg.optString("kind", "");
            if ("lx_send".equals(kind)) {
                String eventName = msg.optString("eventName", "");
                if ("inited".equals(eventName)) {
                    JSONObject data = msg.optJSONObject("data");
                    declaredQualities = parseDeclaredQualities(data != null ? data.optJSONObject("sources") : null);
                    if (gen == initedFutureGen) {
                        CompletableFuture<Boolean> f = initedFuture;
                        if (f != null) f.complete(Boolean.TRUE);
                    }
                }
                return;
            }
            if ("call_res".equals(kind)) {
                int id = msg.optInt("id", -1);
                CompletableFuture<JSONObject> fut = pendingCalls.remove(id);
                if (fut != null) fut.complete(msg);
                return;
            }
            if ("http_req".equals(kind)) {
                final int reqId = msg.optInt("id", -1);
                final JSONObject payload = msg.optJSONObject("payload");
                if (reqId <= 0 || payload == null) return;
                httpPool.execute(() -> dispatchNativeHttp(gen, reqId, payload));
                return;
            }
            if ("timer_set".equals(kind)) {
                final int tid = msg.optInt("id", -1);
                final long delayMs = Math.max(0L, Math.min(30_000L, msg.optLong("ms", 0L)));
                if (tid <= 0 || closed) return;
                ScheduledFuture<?> sf = timerPool.schedule(() -> {
                    pendingTimers.remove(tid);
                    if (closed || gen != ctxGen.get()) return;
                    jsThread.execute(() -> {
                        if (closed || gen != ctxGen.get() || qjsCtx == null) return;
                        try {
                            qjsCtx.evaluate("globalThis.__lxTimerFire(" + tid + ");'ok';", "lx_timer.js");
                        } catch (Throwable ignored) {
                            /* ignore */
                        }
                    });
                }, delayMs, TimeUnit.MILLISECONDS);
                pendingTimers.put(tid, sf);
                return;
            }
            if ("timer_clear".equals(kind)) {
                int tid = msg.optInt("id", -1);
                ScheduledFuture<?> sf = pendingTimers.remove(tid);
                if (sf != null) sf.cancel(false);
            }
        } catch (Exception ignored) {
            /* 忽略非协议消息 */
        }
    }

    private void dispatchNativeHttp(long gen, int reqId, JSONObject payload) {
        String url = payload.optString("url", "");
        String method = payload.optString("method", "GET");
        String body = payload.optString("body", "");
        int timeoutMs = payload.optInt("timeoutMs", 12000);
        Map<String, String> headers = jsonToStringMap(payload.optJSONObject("headers"));

        String builtCallback;
        try {
            MusicHttpClient.HttpResult res = MusicHttpClient.execute(
                    url,
                    method,
                    headers,
                    body.isEmpty() ? null : body,
                    timeoutMs
            );
            JSONObject respHeaders = new JSONObject();
            for (Map.Entry<String, String> e : res.headers.entrySet()) {
                respHeaders.put(e.getKey(), e.getValue());
            }
            builtCallback = "globalThis.__lxHttpRes("
                    + reqId + ","
                    + res.statusCode + ","
                    + escapeJsObjectLiteral(respHeaders.toString()) + ","
                    + jsQuote(res.body) + ",null);'ok';";
        } catch (Exception e) {
            String errMsg = e.getMessage() != null ? e.getMessage() : "HTTP 请求失败";
            builtCallback = "globalThis.__lxHttpRes("
                    + reqId + ",0,{},''," + jsQuote(errMsg) + ");'ok';";
        }
        final String callbackJs = builtCallback;

        if (closed || gen != ctxGen.get()) return;
        jsThread.execute(() -> {
            if (closed || gen != ctxGen.get() || qjsCtx == null) return;
            try {
                qjsCtx.evaluate(callbackJs, "lx_http_res.js");
            } catch (Throwable ignored) {
                /* 忽略回调异常 */
            }
        });
    }

    /**
     * 销毁当前 QuickJS 上下文。
     * failInitForGen：0 表示仅清理旧上下文不触碰新启动的 initFut；正数表示仅失败匹配该代次的 initFut；-1 表示 close 强制失败全部。
     */
    private void destroyContextOnJsThread(long failInitForGen) {
        activeScriptHash = "";
        declaredQualities = Collections.emptyMap();
        if (failInitForGen == -1L || (failInitForGen > 0L && initedFutureGen == failInitForGen)) {
            CompletableFuture<Boolean> initFut = initedFuture;
            if (initFut != null && !initFut.isDone()) {
                initFut.complete(Boolean.FALSE);
            }
        }
        if (qjsCtx != null) {
            try {
                qjsCtx.destroy();
            } catch (Throwable ignored) {
                /* ignore */
            }
            qjsCtx = null;
        }
        for (CompletableFuture<JSONObject> f : pendingCalls.values()) {
            f.cancel(false);
        }
        pendingCalls.clear();
        for (ScheduledFuture<?> sf : pendingTimers.values()) {
            sf.cancel(false);
        }
        pendingTimers.clear();
    }

    private void resetContextAsync() {
        final long oldGen = initedFutureGen;
        ctxGen.incrementAndGet();
        activeScriptHash = "";
        CompletableFuture<Boolean> initFut = initedFuture;
        if (initFut != null && !initFut.isDone() && initedFutureGen == oldGen) {
            initFut.complete(Boolean.FALSE);
        }
        if (!jsThread.isShutdown()) {
            try {
                jsThread.execute(() -> destroyContextOnJsThread(oldGen));
            } catch (Exception ignored) {
                /* close 并发期间忽略拒绝提交 */
            }
        }
    }

    public void close() {
        closed = true;
        ctxGen.incrementAndGet();
        try {
            if (!jsThread.isShutdown()) {
                jsThread.submit(() -> destroyContextOnJsThread(-1L)).get(1500, TimeUnit.MILLISECONDS);
            }
        } catch (Exception ignored) {
            /* ignore */
        }
        jsThread.shutdownNow();
        prewarmPool.shutdownNow();
        httpPool.shutdownNow();
        timerPool.shutdownNow();
    }

    private static JSONObject parseScriptMeta(String code) {
        JSONObject meta = new JSONObject();
        try {
            meta.put("name", extractMetaTag(code, "name", "自定义洛雪音源"));
            meta.put("description", extractMetaTag(code, "description", ""));
            meta.put("version", extractMetaTag(code, "version", "1.0.0"));
            meta.put("author", extractMetaTag(code, "author", ""));
        } catch (Exception ignored) {
            /* ignore */
        }
        return meta;
    }

    private static String extractMetaTag(String code, String tag, String fallback) {
        if (code == null || code.isEmpty()) return fallback;
        String head = code.length() > 2048 ? code.substring(0, 2048) : code;
        Matcher m = Pattern.compile("@" + tag + "\\s+([^\\r\\n*]+)", Pattern.CASE_INSENSITIVE).matcher(head);
        if (m.find()) {
            String v = m.group(1).trim();
            if (!v.isEmpty()) return v;
        }
        return fallback;
    }

    private static Map<String, List<String>> parseDeclaredQualities(JSONObject sourcesObj) {
        if (sourcesObj == null) return Collections.emptyMap();
        Map<String, List<String>> out = new HashMap<>();
        Iterator<String> keys = sourcesObj.keys();
        while (keys.hasNext()) {
            String key = keys.next();
            JSONObject item = sourcesObj.optJSONObject(key);
            if (item == null) continue;
            JSONArray qs = item.optJSONArray("qualitys");
            List<String> list = new ArrayList<>();
            if (qs != null) {
                for (int i = 0; i < qs.length(); i++) {
                    String q = qs.optString(i, "").trim().toLowerCase(Locale.ROOT);
                    if ("128k".equals(q) || "320k".equals(q) || "flac".equals(q)) {
                        if (!list.contains(q)) list.add(q);
                    } else if (q.startsWith("flac") && !list.contains("flac")) {
                        list.add("flac");
                    }
                }
            }
            if (list.isEmpty()) {
                list.add("128k");
                list.add("320k");
            }
            out.put(key.toLowerCase(Locale.ROOT), list);
        }
        return out;
    }

    private static Map<String, String> jsonToStringMap(JSONObject obj) {
        if (obj == null) return Collections.emptyMap();
        Map<String, String> map = new HashMap<>();
        Iterator<String> keys = obj.keys();
        while (keys.hasNext()) {
            String k = keys.next();
            if (k == null) continue;
            Object v = obj.opt(k);
            if (v != null && v != JSONObject.NULL) {
                map.put(k, String.valueOf(v));
            }
        }
        return map;
    }

    private static String inferExtFromUrl(String url, String quality) {
        String lower = url != null ? url.toLowerCase(Locale.ROOT) : "";
        if (lower.contains(".flac")) return "flac";
        if (lower.contains(".m4a")) return "m4a";
        if (lower.contains(".ogg")) return "ogg";
        if (lower.contains(".wav")) return "wav";
        if (lower.contains(".aac")) return "aac";
        return "flac".equalsIgnoreCase(quality) ? "flac" : "mp3";
    }

    private static String jsQuote(String s) {
        if (s == null) return "\"\"";
        return JSONObject.quote(s)
                .replace("\u2028", "\\u2028")
                .replace("\u2029", "\\u2029");
    }

    private static String escapeJsObjectLiteral(String jsonObj) {
        if (jsonObj == null || jsonObj.isEmpty()) return "{}";
        return jsonObj
                .replace("\u2028", "\\u2028")
                .replace("\u2029", "\\u2029");
    }

    private static boolean isUnhandledPromiseRejection(Throwable t) {
        Throwable cur = t;
        int depth = 0;
        while (cur != null && depth++ < 6) {
            String msg = cur.getMessage();
            if (msg != null && msg.contains("UnhandledPromiseRejection")) {
                return true;
            }
            cur = cur.getCause();
        }
        return false;
    }

    private static String md5Hex(String input) {
        try {
            MessageDigest md = MessageDigest.getInstance("MD5");
            byte[] digest = md.digest((input != null ? input : "").getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder(32);
            for (byte b : digest) {
                int v = b & 0xff;
                if (v < 16) sb.append('0');
                sb.append(Integer.toHexString(v));
            }
            return sb.toString();
        } catch (Exception e) {
            return "";
        }
    }

    private static String scriptFingerprint(String code) {
        int h = 0x811c9dc5;
        for (int i = 0; i < code.length(); i++) {
            h ^= code.charAt(i);
            h *= 0x01000193;
        }
        return code.length() + ":" + Integer.toHexString(h);
    }
}
