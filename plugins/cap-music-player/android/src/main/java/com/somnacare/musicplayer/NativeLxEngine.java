package com.somnacare.musicplayer;

import android.content.Context;
import android.os.Build;

import androidx.javascriptengine.JavaScriptConsoleCallback;
import androidx.javascriptengine.JavaScriptIsolate;
import androidx.javascriptengine.JavaScriptSandbox;

import org.json.JSONArray;
import org.json.JSONObject;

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
import java.util.concurrent.Future;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * 原生独立进程 V8 洛雪音源沙箱引擎（基于 AndroidX JavaScriptEngine）：
 * - 运行在独立 V8 Isolate 进程，彻底脱离 Activity / WebView 生命周期与后台冻结；
 * - 完整实现洛雪 globalThis.lx（EVENT_NAMES / on / send / request / utils.buffer / crypto），
 *   内置纯 JS UTF-8 与 Base64 编解码，不依赖任何浏览器 DOM/Web API；
 * - 所有 lx.request 经受控 MusicHttpClient（仅 HTTPS + SSRF 拦截 + 4MB 上限）在原生线程池执行；
 * - 不支持 JavaScriptSandbox 的老旧机型静默返回 null，由调用方优雅回退预载槽/WebView。
 */
public final class NativeLxEngine {
    private static final String MSG_PREFIX = "__SOMNA_LX_MSG__:";
    private static final int BOOT_TIMEOUT_MS = 9000;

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
            + "  var PREFIX = '__SOMNA_LX_MSG__:';\n"
            + "  var EVENT_NAMES = { request: 'request', inited: 'inited', updateAlert: 'updateAlert' };\n"
            + "  var handlers = {};\n"
            + "  var pendingHttp = {};\n"
            + "  var httpSeq = 0;\n"
            + "  var timers = {};\n"
            + "  var timerSeq = 0;\n"
            + "  var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';\n"
            + "  function emit(obj) { console.log(PREFIX + JSON.stringify(obj)); }\n"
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
            + "    var clean = String(str || '').replace(/[^A-Za-z0-9+/]/g, '');\n"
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
            + "    var bytes = buf instanceof Uint8Array ? buf : utf8Encode(buf);\n"
            + "    if (enc === 'base64') return toBase64(bytes);\n"
            + "    if (enc === 'hex') return toHex(bytes);\n"
            + "    return utf8Decode(bytes);\n"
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
            + "      emit({ kind: 'timer_clear', id: Number(id) || 0 });\n"
            + "    };\n"
            + "  }\n"
            + "  globalThis.__lxTimerFire = function(id) {\n"
            + "    var fn = timers[id];\n"
            + "    delete timers[id];\n"
            + "    if (typeof fn === 'function') { try { fn(); } catch (_) {} }\n"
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
            + "      emit({\n"
            + "        kind: 'http_req', id: id,\n"
            + "        payload: {\n"
            + "          url: String(url || ''),\n"
            + "          method: String(opts.method || 'GET').toUpperCase(),\n"
            + "          headers: opts.headers || {},\n"
            + "          body: opts.body != null ? (typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body)) : '',\n"
            + "          timeoutMs: Number(opts.timeout) || 12000\n"
            + "        }\n"
            + "      });\n"
            + "      return function cancel() { delete pendingHttp[id]; };\n"
            + "    },\n"
            + "    utils: {\n"
            + "      buffer: { from: bufFrom, bufToString: bufToString },\n"
            + "      crypto: {\n"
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
            + "    if (errStr) { cb(new Error(errStr), null, null); return; }\n"
            + "    var parsed = bodyStr;\n"
            + "    try { parsed = JSON.parse(bodyStr); } catch (_) {}\n"
            + "    cb(null, { statusCode: statusCode, headers: headersObj || {}, body: parsed, raw: bodyStr }, parsed);\n"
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

    private final Context appContext;
    private final ExecutorService httpPool = Executors.newFixedThreadPool(4);
    private final ExecutorService msgPool = Executors.newSingleThreadExecutor();
    private final ScheduledExecutorService timerPool = Executors.newSingleThreadScheduledExecutor();
    private final Object bootLock = new Object();
    private final AtomicInteger callSeq = new AtomicInteger(0);
    private final ConcurrentHashMap<Integer, CompletableFuture<JSONObject>> pendingCalls = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<Integer, ScheduledFuture<?>> pendingTimers = new ConcurrentHashMap<>();

    private JavaScriptSandbox sandbox;
    private JavaScriptIsolate isolate;
    private String activeScriptHash = "";
    private volatile Map<String, List<String>> declaredQualities = Collections.emptyMap();
    private volatile CompletableFuture<Boolean> initedFuture;
    private volatile boolean closed = false;

    public NativeLxEngine(Context context) {
        this.appContext = context.getApplicationContext();
    }

    public boolean isSupported() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false;
        try {
            return JavaScriptSandbox.isSupported();
        } catch (Throwable ignored) {
            return false;
        }
    }

    /**
     * 在原生独立 V8 进程里执行洛雪脚本，按音质优先级回退解析单曲 HTTPS 直链。
     * 若当前设备不支持 JavaScriptSandbox 或解析失败，返回 null（不抛未捕获异常）。
     */
    public ResolvedStream resolveMusicUrl(
            String scriptCode,
            String platform,
            String preferredQuality,
            JSONObject musicInfo,
            int timeoutMs
    ) {
        if (closed || scriptCode == null || scriptCode.trim().isEmpty()) return null;
        if (!isSupported()) return null;
        if (!ensureBooted(scriptCode)) return null;

        String plat = platform != null ? platform.trim().toLowerCase(Locale.ROOT) : "";
        List<String> supported = declaredQualities.get(plat);
        if (!declaredQualities.isEmpty() && (supported == null || supported.isEmpty())) {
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
                if (msg == null || msg.has("error") && !msg.isNull("error")) continue;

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
                    String ext = inferExtFromUrl(safeUrl, q);
                    return new ResolvedStream(safeUrl, headers, q, ext);
                }
            } catch (Exception ignored) {
                // 自动尝试下一级音质
            }
        }
        return null;
    }

    private boolean ensureBooted(String scriptCode) {
        String hash = scriptFingerprint(scriptCode);
        synchronized (bootLock) {
            if (closed) return false;
            if (isolate != null && hash.equals(activeScriptHash)) {
                return true;
            }
            resetIsolateLocked();
            try {
                if (sandbox == null) {
                    Future<JavaScriptSandbox> sbFuture = JavaScriptSandbox.createConnectedInstanceAsync(appContext);
                    JavaScriptSandbox sb = sbFuture.get(6000, TimeUnit.MILLISECONDS);
                    if (sb == null || !sb.isFeatureSupported(JavaScriptSandbox.JS_FEATURE_CONSOLE_MESSAGING)) {
                        try { if (sb != null) sb.close(); } catch (Exception ignored) {}
                        return false;
                    }
                    sandbox = sb;
                }
                JavaScriptIsolate iso = sandbox.createIsolate();
                initedFuture = new CompletableFuture<>();
                declaredQualities = Collections.emptyMap();
                iso.setConsoleCallback(msgPool, new JavaScriptConsoleCallback() {
                    @Override
                    public void onConsoleMessage(JavaScriptConsoleCallback.ConsoleMessage message) {
                        if (message != null) {
                            handleConsoleMessage(iso, message.getMessage());
                        }
                    }
                });

                iso.evaluateJavaScriptAsync(BOOTSTRAP_JS).get(5000, TimeUnit.MILLISECONDS);
                iso.evaluateJavaScriptAsync(scriptCode + "\n;'loaded';").get(6000, TimeUnit.MILLISECONDS);

                Boolean ok = initedFuture.get(BOOT_TIMEOUT_MS, TimeUnit.MILLISECONDS);
                if (!Boolean.TRUE.equals(ok)) {
                    try { iso.close(); } catch (Exception ignored) {}
                    return false;
                }
                isolate = iso;
                activeScriptHash = hash;
                return true;
            } catch (Throwable t) {
                resetAllLocked();
                return false;
            }
        }
    }

    private JSONObject invokeRaw(JSONObject reqPayload, int timeoutMs) throws Exception {
        JavaScriptIsolate iso;
        synchronized (bootLock) {
            iso = isolate;
        }
        if (iso == null) return null;

        int id = callSeq.incrementAndGet();
        CompletableFuture<JSONObject> fut = new CompletableFuture<>();
        pendingCalls.put(id, fut);
        try {
            String js = "globalThis.__lxInvoke(" + id + "," + jsQuote(reqPayload.toString()) + ");'ok';";
            iso.evaluateJavaScriptAsync(js);
            return fut.get(timeoutMs, TimeUnit.MILLISECONDS);
        } catch (Exception e) {
            // 若底层 Isolate 崩溃/断连，清空实例供下次自动重启
            synchronized (bootLock) {
                if (isolate == iso) {
                    resetIsolateLocked();
                }
            }
            throw e;
        } finally {
            pendingCalls.remove(id);
        }
    }

    private void handleConsoleMessage(JavaScriptIsolate iso, String raw) {
        if (raw == null || !raw.startsWith(MSG_PREFIX)) return;
        String jsonStr = raw.substring(MSG_PREFIX.length());
        try {
            JSONObject msg = new JSONObject(jsonStr);
            String kind = msg.optString("kind", "");
            if ("lx_send".equals(kind)) {
                String eventName = msg.optString("eventName", "");
                if ("inited".equals(eventName)) {
                    JSONObject data = msg.optJSONObject("data");
                    declaredQualities = parseDeclaredQualities(data != null ? data.optJSONObject("sources") : null);
                    CompletableFuture<Boolean> f = initedFuture;
                    if (f != null) f.complete(Boolean.TRUE);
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
                httpPool.execute(() -> dispatchNativeHttp(iso, reqId, payload));
                return;
            }
            if ("timer_set".equals(kind)) {
                final int tid = msg.optInt("id", -1);
                final long delayMs = Math.max(0L, Math.min(30_000L, msg.optLong("ms", 0L)));
                if (tid <= 0 || closed) return;
                ScheduledFuture<?> sf = timerPool.schedule(() -> {
                    pendingTimers.remove(tid);
                    if (closed) return;
                    try {
                        iso.evaluateJavaScriptAsync("globalThis.__lxTimerFire(" + tid + ");'ok';");
                    } catch (Exception ignored) {
                        /* isolate 已关闭 */
                    }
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
            /* 忽略脚本非协议日志 */
        }
    }

    private void dispatchNativeHttp(JavaScriptIsolate iso, int reqId, JSONObject payload) {
        String url = payload.optString("url", "");
        String method = payload.optString("method", "GET");
        String body = payload.optString("body", "");
        int timeoutMs = payload.optInt("timeoutMs", 12000);
        Map<String, String> headers = jsonToStringMap(payload.optJSONObject("headers"));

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
            String callbackJs = "globalThis.__lxHttpRes("
                    + reqId + ","
                    + res.statusCode + ","
                    + respHeaders.toString() + ","
                    + jsQuote(res.body) + ",null);'ok';";
            iso.evaluateJavaScriptAsync(callbackJs);
        } catch (Exception e) {
            String errMsg = e.getMessage() != null ? e.getMessage() : "HTTP 请求失败";
            try {
                String callbackJs = "globalThis.__lxHttpRes("
                        + reqId + ",0,{},''," + jsQuote(errMsg) + ");'ok';";
                iso.evaluateJavaScriptAsync(callbackJs);
            } catch (Exception ignored) {
                /* isolate 已关闭 */
            }
        }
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

    private static String scriptFingerprint(String code) {
        int h = 0x811c9dc5;
        for (int i = 0; i < code.length(); i++) {
            h ^= code.charAt(i);
            h *= 0x01000193;
        }
        return code.length() + ":" + Integer.toHexString(h);
    }

    private void resetIsolateLocked() {
        activeScriptHash = "";
        declaredQualities = Collections.emptyMap();
        if (isolate != null) {
            try { isolate.close(); } catch (Exception ignored) {}
            isolate = null;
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

    private void resetAllLocked() {
        resetIsolateLocked();
        if (sandbox != null) {
            try { sandbox.close(); } catch (Exception ignored) {}
            sandbox = null;
        }
    }

    public void close() {
        closed = true;
        synchronized (bootLock) {
            resetAllLocked();
        }
        httpPool.shutdownNow();
        msgPool.shutdownNow();
        timerPool.shutdownNow();
    }
}
