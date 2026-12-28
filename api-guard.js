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
  const HEDGE_DELAY_MS = 1500;       // 对冲阈值：当前上游未响应超过该时长则并行启动下一个上游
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

  /* ---------- NMP 路由容错请求（播放器 fetch 与封面补齐共用） ----------
     对冲（hedged）策略：主源发出后若 HEDGE_DELAY_MS 内无响应，即并行启动下一个上游，
     谁先返回有效结果就用谁并取消其余请求；单次请求超时仍为 10s。若上游快速失败
     （503/网络错误）则无需等待对冲定时器，立即切下一个上游。 */
  function processAttemptResult(ctx, raw) {
    const baseLog = {
      kind: "guard", upstream: ctx.up.id, round: ctx.round, path: ctx.reqPath,
      originalPath: ctx.path, method: ctx.method, url: sanitizeUrl(ctx.url),
      durMs: ctx.durMs, timeoutMs: ctx.timeoutMs, hedged: ctx.hedged
    };
    if (!raw.okFetch) {
      const msg = raw.timedOut ? "timeout" : ("network:" + ((raw.error && raw.error.message) || raw.error));
      return { ok: false, failUpstream: true, error: msg, retryAfterMs: 0, log: Object.assign(baseLog, { ok: false, status: 0, error: msg }) };
    }
    const res = raw.res;
    const headers = pickHeaders(res.headers);
    const retryAfterMs = parseRetryAfter(headers["retry-after"]);
    if (!res.ok) {
      const retriable = RETRYABLE_STATUS.includes(res.status);
      return {
        ok: false, failUpstream: retriable, error: "HTTP " + res.status, retryAfterMs,
        log: Object.assign(baseLog, {
          ok: false, status: res.status, retriable, retryAfter: headers["retry-after"] || "",
          headers, bodyHead: sanitizeText(raw.text.slice(0, 240))
        })
      };
    }
    let data = null;
    try { data = JSON.parse(raw.text); } catch (_) { data = null; }
    if (data === null) {
      return {
        ok: false, failUpstream: true, error: "non-json body", retryAfterMs: 0,
        log: Object.assign(baseLog, { ok: false, status: res.status, error: "non-json-body", headers, bodyHead: sanitizeText(raw.text.slice(0, 160)) })
      };
    }
    // 歌曲播放链接：HTTP 200 但 url 为空（版权/节点失败）视为上游失败
    if (/^\/song\/url(\/v1)?(\?|$)/.test(ctx.path)) {
      const first = (Array.isArray(data.data) && data.data[0]) || null;
      const okUrl = !!(first && first.url);
      const log = Object.assign(baseLog, {
        ok: okUrl, status: res.status, bizCode: first ? first.code : data.code,
        retriable: true, headers, bodyHead: sanitizeText(raw.text.slice(0, 160))
      });
      if (!okUrl) return { ok: false, failUpstream: true, error: "business: empty url", retryAfterMs, log };
      const upgraded = upgradeAudioUrlsInJson(data);
      return { ok: true, response: jsonResponse(upgraded ? JSON.stringify(data) : raw.text, 200, "OK"), log };
    }
    if (data && data.code != null && Number(data.code) >= 400) {
      return {
        ok: false, failUpstream: true, error: "business code " + data.code, retryAfterMs,
        log: Object.assign(baseLog, { ok: false, status: res.status, bizCode: data.code, headers, bodyHead: sanitizeText(raw.text.slice(0, 160)) })
      };
    }
    return { ok: true, response: jsonResponse(raw.text, res.status, res.statusText), log: Object.assign(baseLog, { ok: true, status: res.status, headers, bodyHead: sanitizeText(raw.text.slice(0, 120)) }) };
  }

  function runHedgedRound(candidates, path, init, outerSignal, deadline, round) {
    return new Promise((resolve) => {
      let nextIdx = 0;
      let active = 0;
      let done = false;
      let retryAfterMs = 0;
      let lastError = null;
      let hedgeTimer = null;
      const inflight = [];
      const method = (init && init.method) || "GET";

      const finish = (outcome) => {
        if (done) return;
        done = true;
        clearTimeout(hedgeTimer);
        inflight.forEach((x) => { if (!x.done) { try { x.ctrl.abort(); } catch (_) {} } });
        if (outerSignal) outerSignal.removeEventListener("abort", onOuterAbort);
        resolve(outcome);
      };
      const onOuterAbort = () => finish({ ok: false, aborted: true });

      const launchNext = () => {
        if (done) return;
        if (outerSignal && outerSignal.aborted) return finish({ ok: false, aborted: true });
        if (nextIdx >= candidates.length) return;
        const remaining = deadline - performance.now();
        if (remaining < 1000) {
          if (active === 0) finish({ ok: false, lastError: lastError || new Error("budget exhausted"), retryAfterMs });
          return;
        }
        const up = candidates[nextIdx++];
        const hedged = nextIdx > 1;
        const reqPath = adaptPathForUpstream(up, path);
        const url = up.base + reqPath;
        const timeoutMs = Math.min(REQUEST_TIMEOUT_MS, remaining);
        const ctrl = new AbortController();
        let timedOut = false;
        const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, timeoutMs);
        const t0 = performance.now();
        const ctx = { up, reqPath, path, url, method, timeoutMs, hedged, round, durMs: 0 };
        const record = { ctrl, done: false };
        inflight.push(record);
        active++;

        origFetch(url, Object.assign({}, init || {}, { signal: ctrl.signal }))
          .then(async (res) => {
            let text = "";
            try { text = await res.text(); } catch (_) {}
            return { okFetch: true, res, text };
          })
          .catch((error) => ({ okFetch: false, error, timedOut }))
          .then((raw) => {
            clearTimeout(timer);
            record.done = true;
            active--;
            const durMs = Math.round(performance.now() - t0);
            ctx.durMs = durMs;
            if (done) {
              // 已被其他上游抢先成功或外层取消：被取消的请求仅记一条诊断日志，不计熔断失败
              if (!raw.okFetch && raw.error && raw.error.name === "AbortError") {
                pushLog({
                  kind: "guard", upstream: up.id, round, path: reqPath, originalPath: path,
                  method, url: sanitizeUrl(url), durMs, timeoutMs, hedged,
                  ok: false, hedgedOut: true, error: "aborted-after-hedge"
                });
              }
              return;
            }
            const result = processAttemptResult(ctx, raw);
            if (result.ok) {
              if (outerSignal && outerSignal.aborted) return finish({ ok: false, aborted: true });
              markSuccess(up.id);
              pushLog(result.log);
              return finish({ ok: true, response: result.response });
            }
            if (result.failUpstream) markFailure(up.id); else markSuccess(up.id);
            if (result.retryAfterMs > retryAfterMs) retryAfterMs = result.retryAfterMs;
            lastError = new Error(result.error || "upstream failed");
            pushLog(result.log);
            if (nextIdx < candidates.length) {
              clearTimeout(hedgeTimer);
              launchNext(); // 快速失败：立即切换下一个上游，不等对冲定时器
            } else if (active === 0) {
              finish({ ok: false, lastError, retryAfterMs });
            }
          });

        if (nextIdx < candidates.length) {
          clearTimeout(hedgeTimer);
          hedgeTimer = setTimeout(launchNext, HEDGE_DELAY_MS);
        }
      };

      if (outerSignal) {
        if (outerSignal.aborted) return finish({ ok: false, aborted: true });
        outerSignal.addEventListener("abort", onOuterAbort, { once: true });
      }
      launchNext();
    });
  }

  async function guardNmp(path, init, opts) {
    opts = opts || {};
    const outerSignal = (init && init.signal) || opts.signal || null;
    const started = performance.now();
    const deadline = started + TOTAL_BUDGET_MS;
    let lastErr = null;
    let lastRetryAfter = 0;

    for (let round = 1; round <= MAX_ROUNDS; round++) {
      let candidates = UPSTREAMS.filter((up) => !isOpen(up.id, Date.now()));
      if (!candidates.length) {
        // 全部上游都处于熔断期时先清零，避免永久不可用
        circuits.clear();
        candidates = UPSTREAMS.slice();
      }
      const outcome = await runHedgedRound(candidates, path, init, outerSignal, deadline, round);
      if (outcome.ok) return outcome.response;
      if (outcome.aborted) throw makeAbortError();
      if (outcome.retryAfterMs > lastRetryAfter) lastRetryAfter = outcome.retryAfterMs;
      lastErr = outcome.lastError || lastErr;

      if (round < MAX_ROUNDS) {
        const waitMs = Math.min(backoffMs(round, lastRetryAfter), Math.max(0, deadline - performance.now() - 1200));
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
    REQUEST_TIMEOUT_MS, TOTAL_BUDGET_MS, MAX_ROUNDS, HEDGE_DELAY_MS,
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
