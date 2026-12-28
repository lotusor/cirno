/* =========================================================
   api-guard.js — 博客音乐链路的网络容错层（自托管，须在 nmpv3.min.js 之前加载）
   职责：
   1) 为 NMP 播放器的 fetch 请求提供：单次 10s 超时、总预算 25s、503/502/504/429/
      网络错误跨上游 failover（NMP 网关 → GBCL Studio NCM → 蓝钦 NCM）、
      Retry-After 退避、连续失败熔断、/song/url 空链业务校验、wwoyun 旧接口适配、
      http→https 音频链接升级。
   2) 向 app.js 暴露 window.__lotusMusic：search 多源配置、requestJSON（单次 10s
      超时 + 结构化日志）、fetchNmp（复用 failover 管道）。
   3) 结构化环形调试日志（内存 + localStorage，签名链接脱敏），通过
      window.__lotusMusicDebug.logs() / .export() / .clear() / .summary() 查看。
   ========================================================= */
(function () {
  "use strict";
  if (window.__lotusMusic) return;

  const PRIMARY_BASE = "https://api.hypcvgm.top/NeteaseMiniPlayer/nmp.php";
  const UPSTREAMS = [
    { id: "nmp-gateway", label: "NMP 网关", base: PRIMARY_BASE },
    { id: "gbclstudio", label: "GBCL Studio NCM", base: "https://ncm-api.prod.gbclstudio.cn" },
    { id: "wwoyun", label: "蓝钦 NCM", base: "https://zm.wwoyun.cn" }
  ];

  const REQUEST_TIMEOUT_MS = 10000;  // 单次上游请求超时
  const TOTAL_BUDGET_MS = 25000;     // 单次 guardNmp 调用总时间预算
  const MAX_ROUNDS = 2;              // 跨上游最多 2 轮（含 1 次退避重试）
  const RETRYABLE_STATUS = [408, 425, 429, 500, 502, 503, 504];
  const BACKOFF_BASE_MS = 800;
  const RETRY_AFTER_CAP_MS = 5000;
  const CIRCUIT_WINDOW_MS = 60000;
  const CIRCUIT_THRESHOLD = 3;
  const CIRCUIT_OPEN_MS = 30000;
  const LOG_MAX = 150;
  const LOG_PERSIST_MAX = 80;
  const LOG_KEY = "lotusor-music-debug:v1";

  const origFetch = window.fetch ? window.fetch.bind(window) : null;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  /* ---------- 结构化调试日志（环形缓冲 + 脱敏） ---------- */
  let logs = [];
  try {
    const saved = JSON.parse(localStorage.getItem(LOG_KEY) || "[]");
    if (Array.isArray(saved)) logs = saved.slice(-LOG_PERSIST_MAX);
  } catch (_) {}

  function sanitizeUrl(u) {
    const s = String(u || "");
    try {
      const url = new URL(s, location.href);
      if (/music\.126\.net$/i.test(url.hostname) || /vuutv|auth=|token=/i.test(url.search)) {
        return url.origin + url.pathname + "?<redacted>";
      }
      const keep = new URLSearchParams();
      for (const [k, v] of url.searchParams) {
        if (/^(id|ids|keywords|limit|offset|type|source|name|count|pages|level)$/i.test(k)) keep.set(k, v);
      }
      const q = keep.toString();
      return url.origin + url.pathname + (q ? "?" + q : "");
    } catch (_) {
      return s.slice(0, 160);
    }
  }

  function sanitizeText(t) {
    return String(t == null ? "" : t)
      .replace(/https?:\/\/[^"'\s<>]+/g, (m) => {
        try {
          const u = new URL(m);
          if (/music\.126\.net$/i.test(u.hostname) || /vuutv|auth=|token=/i.test(u.search)) {
            return u.origin + u.pathname + "?<redacted>";
          }
        } catch (_) {}
        return m;
      })
      .slice(0, 320);
  }

  function pickHeaders(h) {
    const out = {};
    if (!h || !h.get) return out;
    ["content-type", "retry-after", "x-nmp-cache", "x-nmp-nodes", "cache-control",
      "eo-log-uuid", "eo-cache-status", "cf-ray", "server"].forEach((n) => {
      const v = h.get(n);
      if (v) out[n] = String(v).slice(0, 90);
    });
    return out;
  }

  function pushLog(entry) {
    const lastSeq = logs.length ? (logs[logs.length - 1].seq || 0) : 0;
    const e = Object.assign({ ts: new Date().toISOString(), seq: lastSeq + 1 }, entry);
    logs.push(e);
    if (logs.length > LOG_MAX) logs = logs.slice(-LOG_MAX);
    try { localStorage.setItem(LOG_KEY, JSON.stringify(logs.slice(-LOG_PERSIST_MAX))); } catch (_) {}
    return e;
  }

  /* ---------- Retry-After 与退避 ---------- */
  function parseRetryAfter(val) {
    if (!val) return 0;
    const n = Number(val);
    if (Number.isFinite(n) && n >= 0) return Math.min(RETRY_AFTER_CAP_MS, Math.round(n * 1000));
    const t = Date.parse(val);
    if (!Number.isNaN(t)) return Math.min(RETRY_AFTER_CAP_MS, Math.max(0, t - Date.now()));
    return 0;
  }
  function backoffMs(failures, retryAfterMs) {
    const exp = BACKOFF_BASE_MS * Math.pow(2, Math.max(0, failures - 1));
    const jitter = Math.floor(Math.random() * 250);
    return Math.min(RETRY_AFTER_CAP_MS, Math.max(retryAfterMs || 0, exp) + jitter);
  }

  /* ---------- 熔断（内存态，按上游 id） ---------- */
  const circuits = new Map();
  function circuitState(id, now) {
    const c = circuits.get(id) || { fails: [], openedUntil: 0 };
    if (c.openedUntil && now >= c.openedUntil) { c.openedUntil = 0; c.fails = []; }
    return c;
  }
  function markFailure(id) {
    const now = Date.now();
    const c = circuitState(id, now);
    c.fails = c.fails.filter((t) => now - t < CIRCUIT_WINDOW_MS);
    c.fails.push(now);
    if (c.fails.length >= CIRCUIT_THRESHOLD) c.openedUntil = now + CIRCUIT_OPEN_MS;
    circuits.set(id, c);
  }
  function markSuccess(id) { circuits.delete(id); }
  function isOpen(id, now) {
    const c = circuitState(id, now);
    return !!c.openedUntil && now < c.openedUntil;
  }

  /* ---------- 上游路径适配 ---------- */
  function adaptPathForUpstream(upstream, path) {
    // wwoyun 的 /song/url/v1 对匿名请求返回 -460 风控，旧 /song/url + randomCNIP 可用
    if (upstream.id === "wwoyun" && /^\/song\/url\/v1(\?|$)/.test(path)) {
      try {
        const u = new URL("https://placeholder.invalid" + path);
        const id = u.searchParams.get("id");
        if (id) return "/song/url?id=" + encodeURIComponent(id) + "&randomCNIP=true";
      } catch (_) {}
    }
    return path;
  }

  /* ---------- 带超时的底层请求 ---------- */
  async function attemptFetch(url, init, timeoutMs, outerSignal) {
    const ctrl = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, timeoutMs);
    const onAbort = () => ctrl.abort();
    if (outerSignal) {
      if (outerSignal.aborted) ctrl.abort();
      else outerSignal.addEventListener("abort", onAbort, { once: true });
    }
    const t0 = performance.now();
    try {
      const res = await origFetch(url, Object.assign({}, init || {}, { signal: ctrl.signal }));
      return { res, durMs: Math.round(performance.now() - t0), timedOut: false };
    } catch (error) {
      return { res: null, durMs: Math.round(performance.now() - t0), timedOut, error };
    } finally {
      clearTimeout(timer);
      if (outerSignal) outerSignal.removeEventListener("abort", onAbort);
    }
  }

  function upgradeAudioUrlsInJson(obj) {
    let changed = false;
    if (obj && Array.isArray(obj.data)) {
      obj.data.forEach((item) => {
        if (item && typeof item.url === "string" && /^http:\/\/[^/]*music\.126\.net\//i.test(item.url)) {
          item.url = item.url.replace(/^http:\/\//i, "https://");
          changed = true;
        }
      });
    }
    return changed;
  }

  function makeAbortError() {
    try { return new DOMException("Aborted", "AbortError"); }
    catch (_) { const e = new Error("Aborted"); e.name = "AbortError"; return e; }
  }

  function jsonResponse(text, status, statusText) {
    return new Response(text, {
      status: status || 200,
      statusText: statusText || "OK",
      headers: { "Content-Type": "application/json; charset=utf-8" }
    });
  }

  /* ---------- NMP 路由容错请求（播放器 fetch 与封面补齐共用） ---------- */
  async function guardNmp(path, init, opts) {
    opts = opts || {};
    const outerSignal = (init && init.signal) || opts.signal || null;
    const started = performance.now();
    const deadline = started + TOTAL_BUDGET_MS;
    const method = (init && init.method) || "GET";
    let lastErr = null;
    let lastRetryAfter = 0;

    for (let round = 1; round <= MAX_ROUNDS; round++) {
      for (const up of UPSTREAMS) {
        if (outerSignal && outerSignal.aborted) throw makeAbortError();
        const now = Date.now();
        if (isOpen(up.id, now)) {
          pushLog({ kind: "guard-skip", upstream: up.id, path, round, reason: "circuit-open" });
          continue;
        }
        const remaining = deadline - performance.now();
        if (remaining < 1200) break;

        const reqPath = adaptPathForUpstream(up, path);
        const url = up.base + reqPath;
        const timeoutMs = Math.min(REQUEST_TIMEOUT_MS, remaining);
        const att = await attemptFetch(url, init, timeoutMs, outerSignal);
        const baseLog = {
          kind: "guard", upstream: up.id, round, path: reqPath, originalPath: path,
          method, url: sanitizeUrl(url), durMs: att.durMs, timeoutMs, attemptTimeoutMs: REQUEST_TIMEOUT_MS
        };

        if (!att.res) {
          if (outerSignal && outerSignal.aborted) {
            pushLog(Object.assign(baseLog, { ok: false, status: 0, error: "aborted" }));
            throw makeAbortError();
          }
          const msg = att.timedOut ? "timeout" : ("network:" + ((att.error && att.error.message) || att.error));
          pushLog(Object.assign(baseLog, { ok: false, status: 0, error: msg }));
          markFailure(up.id);
          lastErr = new Error(msg);
          continue;
        }

        const res = att.res;
        const headers = pickHeaders(res.headers);
        let text = "";
        try { text = await res.text(); } catch (_) {}
        const retryAfterMs = parseRetryAfter(headers["retry-after"]);

        if (!res.ok) {
          const retriable = RETRYABLE_STATUS.includes(res.status);
          pushLog(Object.assign(baseLog, {
            ok: false, status: res.status, retriable, retryAfter: headers["retry-after"] || "",
            headers, bodyHead: sanitizeText(text.slice(0, 240))
          }));
          if (retriable) markFailure(up.id); else markSuccess(up.id);
          if (retryAfterMs > lastRetryAfter) lastRetryAfter = retryAfterMs;
          lastErr = new Error("HTTP " + res.status);
          continue;
        }

        let data = null;
        try { data = JSON.parse(text); } catch (_) { data = null; }
        if (data === null) {
          pushLog(Object.assign(baseLog, {
            ok: false, status: res.status, error: "non-json-body",
            headers, bodyHead: sanitizeText(text.slice(0, 160))
          }));
          markFailure(up.id);
          lastErr = new Error("non-json body");
          continue;
        }

        // 歌曲播放链接：HTTP 200 但 url 为空（版权/节点失败）视为上游失败，继续尝试下一个上游
        if (/^\/song\/url(\/v1)?(\?|$)/.test(path)) {
          const first = (Array.isArray(data.data) && data.data[0]) || null;
          const okUrl = !!(first && first.url);
          pushLog(Object.assign(baseLog, {
            ok: okUrl, status: res.status, bizCode: first ? first.code : data.code,
            retriable: true, headers, bodyHead: sanitizeText(text.slice(0, 160))
          }));
          if (!okUrl) {
            markFailure(up.id);
            lastErr = new Error("business: empty url");
            continue;
          }
          const upgraded = upgradeAudioUrlsInJson(data);
          markSuccess(up.id);
          return jsonResponse(upgraded ? JSON.stringify(data) : text, 200, "OK");
        }

        if (data && data.code != null && Number(data.code) >= 400) {
          pushLog(Object.assign(baseLog, {
            ok: false, status: res.status, bizCode: data.code,
            headers, bodyHead: sanitizeText(text.slice(0, 160))
          }));
          markFailure(up.id);
          lastErr = new Error("business code " + data.code);
          continue;
        }

        markSuccess(up.id);
        pushLog(Object.assign(baseLog, {
          ok: true, status: res.status, headers, bodyHead: sanitizeText(text.slice(0, 120))
        }));
        return jsonResponse(text, res.status, res.statusText);
      }

      if (round < MAX_ROUNDS) {
        // 若全部上游都被熔断，先清零再进入下一轮，避免永久不可用
        const allOpen = UPSTREAMS.every((u) => isOpen(u.id, Date.now()));
        if (allOpen) circuits.clear();
        const waitMs = backoffMs(round, lastRetryAfter);
        pushLog({ kind: "guard-backoff", path, round, waitMs, retryAfterUsed: lastRetryAfter > 0 });
        await wait(waitMs);
      }
    }

    const err = lastErr || new Error("all upstreams failed");
    pushLog({ kind: "guard-final-failure", path, durMs: Math.round(performance.now() - started), error: String(err.message || err) });
    console.warn("[lotus-api-guard] 音乐接口请求失败（已尝试全部上游）：" + path + " -> " + (err.message || err));
    throw err;
  }

  /* ---------- 单次 JSON 请求（供 app.js 搜歌多源编排使用） ---------- */
  async function requestJSON(url, opts) {
    opts = opts || {};
    const timeoutMs = opts.timeoutMs || REQUEST_TIMEOUT_MS;
    const outerSignal = opts.signal || null;
    const provider = opts.provider || "custom";
    const label = opts.label || "";
    const att = await attemptFetch(url, { headers: { Accept: "application/json" } }, timeoutMs, outerSignal);
    const base = {
      kind: "search", provider, label, url: sanitizeUrl(url), method: "GET",
      timeoutMs, durMs: att.durMs
    };

    if (!att.res) {
      if (outerSignal && outerSignal.aborted) {
        pushLog(Object.assign(base, { ok: false, status: 0, error: "aborted" }));
        throw makeAbortError();
      }
      const msg = att.timedOut ? "timeout" : ("network:" + ((att.error && att.error.message) || att.error));
      pushLog(Object.assign(base, { ok: false, status: 0, error: msg }));
      const err = new Error(msg); err.status = 0; err.retriable = true;
      throw err;
    }

    const res = att.res;
    const headers = pickHeaders(res.headers);
    let text = "";
    try { text = await res.text(); } catch (_) {}
    let data = null;
    try { data = JSON.parse(text); } catch (_) {}

    if (!res.ok) {
      const retriable = RETRYABLE_STATUS.includes(res.status);
      pushLog(Object.assign(base, {
        ok: false, status: res.status, retriable, headers, bodyHead: sanitizeText(text.slice(0, 200))
      }));
      const err = new Error("HTTP " + res.status);
      err.status = res.status;
      err.retriable = retriable;
      err.retryAfterMs = parseRetryAfter(headers["retry-after"]);
      throw err;
    }
    if (data === null) {
      pushLog(Object.assign(base, {
        ok: false, status: res.status, error: "non-json-body",
        headers, bodyHead: sanitizeText(text.slice(0, 160))
      }));
      const err = new Error("non-json body"); err.status = res.status; err.retriable = true;
      throw err;
    }
    pushLog(Object.assign(base, { ok: true, status: res.status, headers, bodyHead: sanitizeText(text.slice(0, 100)) }));
    return data;
  }

  /* ---------- 接管 NMP 播放器对主网关的 fetch（其它请求原样放行） ----------
     NMP v3 内部用 `const u = new URL(...); fetch(u)` 调用，因此必须同时识别
     string / URL 对象 / Request 对象三种输入。 */
  function extractFetchUrl(input) {
    if (typeof input === "string") return input;
    if (typeof URL !== "undefined" && input instanceof URL) return input.href;
    if (input && typeof input.url === "string") return input.url;
    if (input && typeof input.href === "string") return input.href;
    return String(input || "");
  }

  if (origFetch) {
    window.fetch = function (input, init) {
      const url = extractFetchUrl(input);
      let mergedInit = init;
      if (!mergedInit && input && typeof input === "object" && !(typeof URL !== "undefined" && input instanceof URL)) {
        // Request 对象：沿用其 method / headers 等元数据
        mergedInit = {
          method: input.method, headers: input.headers,
          credentials: input.credentials, mode: input.mode, cache: input.cache
        };
      }
      if (url === PRIMARY_BASE || url.startsWith(PRIMARY_BASE + "/")) {
        const path = url.slice(PRIMARY_BASE.length) || "/";
        return guardNmp(path, mergedInit || {});
      }
      return origFetch(input, init);
    };
  }

  /* ---------- 搜歌多源（按实测稳定性排序） ---------- */
  const SEARCH_PROVIDERS = [
    { id: "wwoyun", label: "蓝钦 NCM", kind: "ncm", base: "https://zm.wwoyun.cn" },
    { id: "gbclstudio", label: "GBCL Studio NCM", kind: "ncm", base: "https://ncm-api.prod.gbclstudio.cn" },
    { id: "gd", label: "GD 音乐台", kind: "gd", base: "https://music-api.gdstudio.xyz/api.php" },
    { id: "imeto", label: "Mete 音乐 API", kind: "imeto", base: "https://api.i-meto.com/meting/api" },
    { id: "nmp", label: "NMP 网关", kind: "nmp", base: PRIMARY_BASE }
  ];

  window.__lotusMusic = {
    PRIMARY_BASE, UPSTREAMS, SEARCH_PROVIDERS,
    REQUEST_TIMEOUT_MS, TOTAL_BUDGET_MS, MAX_ROUNDS,
    RETRYABLE_STATUS, RETRY_AFTER_CAP_MS, BACKOFF_BASE_MS,
    fetchNmp: (path, init) => guardNmp(path, init || {}),
    requestJSON, log: pushLog, sanitizeUrl, sanitizeText, parseRetryAfter, backoffMs,
    resetCircuits: () => { circuits.clear(); return true; }
  };

  window.__lotusMusicDebug = {
    logs: () => logs.slice(),
    export: () => JSON.stringify(logs, null, 2),
    clear: () => { logs = []; try { localStorage.removeItem(LOG_KEY); } catch (_) {} return true; },
    summary: () => {
      const by = {};
      logs.forEach((l) => {
        const k = l.kind + ":" + (l.upstream || l.provider || "-");
        by[k] = by[k] || { ok: 0, fail: 0 };
        if (l.ok === true) by[k].ok++;
        else if (l.ok === false) by[k].fail++;
      });
      return by;
    }
  };
})();
