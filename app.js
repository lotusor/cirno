/* =========================================================
   lotusor — 纯静态个人博客（雨霁的blog · 隙里碎笔）
   路由 + Markdown 渲染（marked.js）+ 代码高亮（highlight.js）
   文章数据在 POSTS 数组中，新增文章只需往里加对象即可。
   ========================================================= */

/* ---------------------- 文章数据 ---------------------- */
/* 文章数据已外置到 content/posts.json（便于在线编辑/程序化写入）；启动时异步加载填充 POSTS。 */
let POSTS = [];
/* ---------------------- 工具函数 ---------------------- */
const $app = document.getElementById("app");

function byDateDesc(a, b) {
  return a.date < b.date ? 1 : -1;
}

/* 仅返回已发布文章（status==='draft' 的草稿不在前台出现） */
function publishedPosts() {
  return POSTS.filter(p => p.status !== "draft");
}

function allTags() {
  const map = new Map();
  publishedPosts().forEach(p => p.tags.forEach(t => map.set(t, (map.get(t) || 0) + 1)));
  return [...map.entries()].sort((a, b) => b[1] - a[1]);
}

function tagLink(tag) {
  return `<a class="tag" href="#/tag/${encodeURIComponent(tag)}">${escHtml(tag)}</a>`;
}

/* ---------------------- Markdown 渲染（marked + DOMPurify 净化） ---------------------- */
function renderMarkdown(md) {
  if (typeof marked === "undefined") {
    return `<p class="empty">Markdown 解析库未能加载（请检查网络后刷新）。</p>`;
  }
  marked.setOptions({ gfm: true, breaks: true });
  const html = marked.parse(md);
  // marked v5+ 已移除 sanitize 选项，原始 HTML 会放行；接 DOMPurify 兜底防存储 XSS
  return (typeof DOMPurify !== "undefined") ? DOMPurify.sanitize(html) : html;
}

function highlightWithin(root) {
  if (typeof hljs === "undefined") return;
  root.querySelectorAll("pre code").forEach(el => {
    try { hljs.highlightElement(el); } catch (e) { /* ignore */ }
  });
}

/* ---------------------- 视图 ---------------------- */

/* 图片加载失败兜底：委托监听 error（capture 阶段捕获不冒泡的 error 事件），
   替代模板中的内联 onerror，从而允许严格 CSP（script-src 无 'unsafe-inline'） */
const FALLBACK_SVG = "data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 24 24%22 fill=%22%238899bb%22><text y=%2218%22 font-size=%2216%22>Q</text></svg>";
document.addEventListener("error", (e) => {
  const img = e.target;
  if (!img || img.tagName !== "IMG") return;
  const mode = img.dataset && img.dataset.fallback;
  if (!mode || img.dataset.fbDone) return;
  img.dataset.fbDone = "1";
  if (mode === "svg") {
    img.src = FALLBACK_SVG;
  } else if (mode === "hide") {
    img.style.display = "none";
    const sib = img.nextElementSibling;
    if (sib) sib.style.display = "grid";
  }
}, true);
/* ---------------------- 内联矢量图标（单色 currentColor，统一视觉与零外链请求） ---------------------- */
const ICONS = {
  github: '<path fill="currentColor" d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/>',
  bilibili: '<path fill="currentColor" d="M17.813 4.653h.854c1.51.054 2.769.578 3.773 1.574 1.004.995 1.524 2.249 1.56 3.76v7.36c-.036 1.51-.556 2.769-1.56 3.773s-2.262 1.524-3.773 1.56H5.333c-1.51-.036-2.769-.556-3.773-1.56S.036 18.858 0 17.347v-7.36c.036-1.511.556-2.765 1.56-3.76 1.004-.996 2.262-1.52 3.773-1.574h.774l-1.174-1.12a1.234 1.234 0 0 1-.373-.906c0-.356.124-.658.373-.907l.027-.027c.267-.249.573-.373.92-.373.347 0 .653.124.92.373L9.653 4.44c.071.071.134.142.187.213h4.267a.836.836 0 0 1 .16-.213l2.853-2.747c.267-.249.573-.373.92-.373.347 0 .662.151.929.4.267.249.391.551.391.907 0 .355-.124.657-.373.906zM5.333 7.24c-.746.018-1.373.276-1.88.773-.506.498-.769 1.13-.786 1.894v7.52c.017.764.28 1.395.786 1.893.507.498 1.134.756 1.88.773h13.334c.746-.017 1.373-.275 1.88-.773.506-.498.769-1.129.786-1.893v-7.52c-.017-.765-.28-1.396-.786-1.894-.507-.497-1.134-.755-1.88-.773zM8 11.107c.373 0 .684.124.933.373.25.249.383.569.4.96v1.173c-.017.391-.15.711-.4.96-.249.25-.56.374-.933.374s-.684-.125-.933-.374c-.25-.249-.383-.569-.4-.96V12.44c0-.373.129-.689.386-.947.258-.257.574-.386.947-.386zm8 0c.373 0 .684.124.933.373.25.249.383.569.4.96v1.173c-.017.391-.15.711-.4.96-.249.25-.56.374-.933.374s-.684-.125-.933-.374c-.25-.249-.383-.569-.4-.96V12.44c.017-.391.15-.711.4-.96.249-.249.56-.373.933-.373Z"/>',
  qq: '<path fill="currentColor" d="M21.395 15.035a39.548 39.548 0 0 0-.803-2.264l-1.079-2.695c.001-.032.014-.562.014-.836C19.526 4.632 17.351 0 12 0S4.474 4.632 4.474 9.241c0 .274.013.804.014.836l-1.08 2.695a38.97 38.97 0 0 0-.802 2.264c-1.021 3.283-.69 4.643-.438 4.673.54.065 2.103-2.472 2.103-2.472 0 1.469.756 3.387 2.394 4.771-.612.188-1.363.479-1.845.835-.434.32-.379.646-.301.778.343.578 5.883.369 7.482.189 1.6.18 7.14.389 7.483-.189.078-.132.132-.458-.301-.778-.483-.356-1.233-.646-1.846-.836 1.637-1.384 2.393-3.302 2.393-4.771 0 0 1.563 2.537 2.103 2.472.251-.03.581-1.39-.438-4.673zM12.662 4.846c.039-1.052.659-1.878 1.385-1.846s1.281.912 1.242 1.964c-.039 1.051-.659 1.878-1.385 1.846s-1.282-.912-1.242-1.964zM9.954 3c.725-.033 1.345.794 1.384 1.846.04 1.052-.517 1.931-1.242 1.963-.726.033-1.346-.794-1.385-1.845C8.672 3.912 9.228 3.033 9.954 3zM7.421 8.294c.194-.43 2.147-.908 4.566-.908h.026c2.418 0 4.372.479 4.566.908a.14.14 0 0 1 .014.061c0 .031-.01.059-.026.083-.163.238-2.333 1.416-4.553 1.416h-.026c-2.221 0-4.39-1.178-4.553-1.416a.136.136 0 0 1-.014-.144zm10.422 8.622c-.22 3.676-2.403 5.987-5.774 6.021h-.137c-3.37-.033-5.554-2.345-5.773-6.021-.081-1.35.001-2.496.147-3.43.318.063.638.122.958.176v3.506s1.658.334 3.318.103v-3.225c.488.027.96.04 1.406.034h.025c1.678.021 3.714-.204 5.683-.594.146.934.227 2.08.147 3.43zM10.48 5.804c.313-.041.542-.409.508-.825-.033-.415-.314-.72-.629-.679-.313.04-.541.409-.508.824.034.417.315.72.629.68zM14.479 5.156c.078.037.221.042.289-.146.035-.095.025-.165-.009-.214-.023-.033-.133-.118-.371-.176-.904-.22-1.341.384-1.405.499-.04.072-.012.176.056.227.067.051.139.037.179-.006.58-.628 1.21-.208 1.261-.184z"/>',
  nowcoder: '<path fill="currentColor" d="M4.5 19.5v-15h2.8l6.9 9.6V4.5h2.8v15h-2.8l-6.9-9.6v9.6H4.5z"/>',
  arrowRight: '<path d="M5 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  arrowLeft: '<path d="M19 12H5M11 6l-6 6 6 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="16" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M3.5 10h17M8 3v4M16 3v4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
  musicNote: '<path fill="currentColor" d="M12 3v10.55A4 4 0 1 0 14 17V7h4V3h-6z"/>'
};

function iconSvg(name, size) {
  return `<svg viewBox="0 0 24 24" width="${size || 16}" height="${size || 16}" aria-hidden="true">${ICONS[name] || ""}</svg>`;
}

/* ---------------------- 社交链接（封面用，统一内联 SVG） ---------------------- */
const SOCIALS = [
  { name: "Bilibili", url: "https://space.bilibili.com/1806826320?spm_id_from=333.1007.0.0", svg: ICONS.bilibili },
  { name: "牛客",     url: "https://www.nowcoder.com/users/130982921",                          text: "牛" },
  { name: "GitHub",   url: "https://github.com/lotusor?tab=stars",                             svg: ICONS.github }
];

/* ---------------------- 友站推荐 ---------------------- */
const FRIENDS = [
  { name: "emoera", url: "https://emoera.com" }
];

function friendLink(f) {
  return `
    <a class="friend-card" href="${escAttr(f.url)}" target="_blank" rel="noopener" title="${escAttr(f.name)}" aria-label="友站：${escAttr(f.name)}（新窗口打开）">
      <span class="friend-monogram" aria-hidden="true">${escHtml(f.name.charAt(0).toUpperCase())}</span>
      <span class="friend-name">${escHtml(f.name)}</span>
      <svg class="friend-arrow" viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path d="M7 17 17 7M8 7h9v9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
    </a>`;
}

function socialLink(s) {
  const inner = s.text
    ? `<span class="social-text-mark" aria-hidden="true">${escHtml(s.text)}</span>`
    : `<svg viewBox="0 0 24 24" width="21" height="21" aria-hidden="true">${s.svg}</svg>`;
  return `
    <a class="social" href="${escAttr(s.url)}" target="_blank" rel="noopener" title="${escAttr(s.name)}" aria-label="${escAttr(s.name)}（新窗口打开）">
      ${inner}
    </a>`;
}

/* QQ 二维码面板：点击/回车切换展开（触屏与键盘可达；桌面 hover 展开保留），Esc 关闭 */
document.addEventListener("click", (e) => {
  const btn = e.target.closest(".qq-icon-btn");
  if (!btn) return;
  const wrap = btn.closest(".qq-wrap");
  if (!wrap) return;
  const open = wrap.classList.toggle("is-open");
  btn.setAttribute("aria-expanded", String(open));
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  document.querySelectorAll(".qq-wrap.is-open").forEach(wrap => {
    wrap.classList.remove("is-open");
    const btn = wrap.querySelector(".qq-icon-btn");
    if (btn) btn.setAttribute("aria-expanded", "false");
  });
});

/* ---------------------- 封面诗句打字动画（一次性，逗号处停顿，播完光标淡出） ---------------------- */
const QUOTE_TEXT = "“所有的命运都已写就，\n所有的泪水都将启程”";
const QUOTE_TYPE_MS = 105;          // 单字间隔
const QUOTE_PAUSE_COMMA_MS = 680;   // 中文/英文逗号后的呼吸停顿
const QUOTE_AFTER_LOAD_MS = 150;    // 遮罩退场后的起笔缓冲
let _quoteTimer = null;
let _quoteEntranceDone = false; // 打字仅属于首屏入场过渡，站内切回封面直接显示全文
const _quoteEntryUrl = location.hash || "#/";
const _quoteCanPlayOnEntrance = _quoteEntryUrl === "#" || _quoteEntryUrl === "#/" || _quoteEntryUrl === "#/home";

function renderQuoteFull(el) {
  el.querySelector(".cover-quote-text").innerHTML = escHtml(QUOTE_TEXT).replace(/\n/g, "<br>");
  el.classList.remove("is-typing");
}

function playQuoteTypewriter(quoteEl) {
  if (!quoteEl) return;
  clearTimeout(_quoteTimer);
  const reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduced || _quoteEntranceDone || !_quoteCanPlayOnEntrance) {
    renderQuoteFull(quoteEl);
    _quoteEntranceDone = true;
    return;
  }
  _quoteEntranceDone = true;

  const textEl = quoteEl.querySelector(".cover-quote-text");
  const start = () => {
    if (!quoteEl.isConnected) return;
    quoteEl.classList.add("is-typing");
    let i = 0;
    const step = () => {
      if (!quoteEl.isConnected) { _quoteTimer = null; return; } // 离开封面即停止
      if (i >= QUOTE_TEXT.length) {
        quoteEl.classList.remove("is-typing");
        _quoteTimer = null;
        return;
      }
      const ch = QUOTE_TEXT[i];
      i += 1;
      textEl.innerHTML = escHtml(QUOTE_TEXT.slice(0, i)).replace(/\n/g, "<br>");
      const delay = (ch === "，" || ch === ",") ? QUOTE_PAUSE_COMMA_MS : (ch === "\n" ? 90 : QUOTE_TYPE_MS);
      _quoteTimer = setTimeout(step, delay);
    };
    step();
  };

  // 首次进入时 #loader 遮罩仍在淡出，等它从 DOM 移除后再起笔，避免前半句在遮罩下打完
  let started = false;
  let fallbackTimer = null;
  const beginOnce = () => {
    if (started || !quoteEl.isConnected) return;
    started = true;
    clearTimeout(_quoteTimer);
    start();
  };
  const loader = document.getElementById("loader");
  if (loader && !loader.classList.contains("loader--hidden")) {
    const mo = new MutationObserver(() => {
      if (!document.getElementById("loader")) {
        mo.disconnect();
        clearTimeout(fallbackTimer);
        _quoteTimer = setTimeout(beginOnce, QUOTE_AFTER_LOAD_MS);
      }
    });
    mo.observe(document.body, { childList: true });
    // 兜底：最长 2.6s 若遮罩仍未移除（异常环境）也正常开演
    fallbackTimer = setTimeout(() => { mo.disconnect(); beginOnce(); }, 2600);
  } else {
    _quoteTimer = setTimeout(beginOnce, 250);
  }
}

/* ---------------------- 封面（首页） ---------------------- */
function viewLanding() {
  document.body.classList.remove("on-blog");
  const socials = SOCIALS.map(socialLink).join("");
  $app.innerHTML = `
    <div class="cover-grid" aria-hidden="true"></div>
    <section class="cover" aria-label="博客封面">
      <div class="cover-avatar">
        <img src="assets/avatar.jpg" alt="lotusor 头像" width="128" height="128" />
      </div>
      <p class="cover-kicker">雨霁的blog · 隙里碎笔</p>
      <p class="cover-quote" aria-label="所有的命运都已写就，所有的泪水都将启程">
        <span class="cover-quote-text" aria-hidden="true"></span><span class="cover-caret" aria-hidden="true"></span>
      </p>
      <div class="cover-socials">
        ${socials}
        <div class="qq-wrap">
          <button class="qq-icon-btn" type="button" title="QQ 二维码" aria-label="展开 QQ 二维码" aria-expanded="false" aria-controls="qqQrPanel">
            <svg viewBox="0 0 24 24" width="21" height="21" aria-hidden="true">${ICONS.qq}</svg>
          </button>
          <div class="qq-qr-panel" id="qqQrPanel">
            <img src="assets/qq-qr.png" alt="QQ 二维码" loading="lazy" width="132" height="132" />
          </div>
        </div>
      </div>
      <a class="my-think" href="#/blog"><span>MY-THINK</span>${iconSvg("arrowRight", 15)}</a>
      <div class="friend-sites">
        <p class="friend-sites-title">友站推荐</p>
        <div class="friend-sites-list">
          ${FRIENDS.map(friendLink).join("")}
        </div>
      </div>
    </section>
  `;
  playQuoteTypewriter($app.querySelector(".cover-quote"));
}

/* ---------------------- 文章列表（MY-THINK 进入） ---------------------- */
function viewBlog() {
  const posts = [...publishedPosts()].sort(byDateDesc);
  const tags = allTags().slice(0, 8);
  const cards = posts.map(postCard).join("");
  $app.innerHTML = `
    <section class="blog-head">
      <a class="back-link" href="#/">${iconSvg("arrowLeft", 14)}<span>返回封面</span></a>
      <p class="section-eyebrow">ARCHIVE</p>
      <h1 class="blog-title">文章</h1>
      <p class="blog-sub">记录用代码理解世界的过程——有些是踩坑，有些是顿悟。</p>
    </section>
    <div class="post-list">${cards || '<p class="empty">还没有发布文章，过段时间再来看看。</p>'}</div>
    ${tags.length ? `<div class="tag-section"><h2 class="section-title">热门标签</h2>
      <div class="tag-row">${tags.map(([t]) => tagLink(t)).join("")}</div></div>` : ""}
  `;
}

function postCard(p) {
  return `
    <article class="post-card">
      <div class="post-meta">
        <span class="meta-item">${iconSvg("calendar", 13)}<time datetime="${escAttr(p.date)}">${escHtml(p.date)}</time></span>
      </div>
      <h2><a href="#/post/${p.id}">${escHtml(p.title)}</a></h2>
      <p class="post-excerpt">${escHtml(p.excerpt)}</p>
      <div class="tag-row">${p.tags.map(t => tagLink(t)).join("")}</div>
    </article>
  `;
}

function viewPost(id) {
  const p = publishedPosts().find(x => x.id === id);
  if (!p) { viewNotFound(); return; }
  $app.innerHTML = `
    <article class="article">
      <a class="back-link" href="#/blog">${iconSvg("arrowLeft", 14)}<span>返回文章列表</span></a>
      <header class="article-header">
        <h1>${escHtml(p.title)}</h1>
        <div class="post-meta">
          <span class="meta-item">${iconSvg("calendar", 13)}<time datetime="${escAttr(p.date)}">${escHtml(p.date)}</time></span>
          ${p.tags.length ? `<span class="meta-sep" aria-hidden="true">·</span><span class="meta-item">${p.tags.map(escHtml).join(" / ")}</span>` : ""}
        </div>
      </header>
      <div class="article-body">${renderMarkdown(p.content)}</div>
    </article>
  `;
  // 文章图片懒加载（正文图均在首屏以下，防解码抢占首屏资源）
  $app.querySelectorAll(".article-body img").forEach(img => {
    img.loading = "lazy";
    img.decoding = "async";
  });
  highlightWithin($app);
}

function viewTag(tag) {
  const decoded = decodeURIComponent(tag);
  const posts = publishedPosts().filter(p => p.tags.includes(decoded)).sort(byDateDesc);
  const cards = posts.length ? posts.map(postCard).join("")
    : `<p class="empty">这个标签下还没有文章。</p>`;
  $app.innerHTML = `
    <div class="standalone-head">
      <a class="back-link" href="#/blog">${iconSvg("arrowLeft", 14)}<span>返回文章列表</span></a>
      <h2 class="section-title">标签：${escHtml(decoded)} <span class="count">${posts.length} 篇</span></h2>
    </div>
    <div class="post-list">${cards}</div>
  `;
}

function viewTags() {
  const tags = allTags();
  $app.innerHTML = `
    <div class="standalone-head">
      <a class="back-link" href="#/blog">${iconSvg("arrowLeft", 14)}<span>返回文章列表</span></a>
      <h2 class="section-title">全部标签 <span class="count">${tags.length} 个</span></h2>
    </div>
    <div class="tag-cloud">
      ${tags.map(([t, c]) => `<a class="tag" href="#/tag/${encodeURIComponent(t)}">${escHtml(t)}<span class="tag-count">${escHtml(String(c))}</span></a>`).join("")}
    </div>
  `;
}

function viewAbout() {
  $app.innerHTML = `
    <section class="about">
      <h1>关于我</h1>
      <p class="lead">你好，我是一个喜欢把复杂问题拆成小函数的人。白天写业务代码，晚上写一些「没什么用但很有趣」的小工具。</p>

      <div class="about-section">
        <h2>我关注的方向</h2>
        <p>前端工程化、可视化、以及一切能让开发体验变好的小技巧。相信「能跑起来的代码」比「完美的架构图」更有说服力。</p>
      </div>

      <div class="about-section">
        <h2>技术栈</h2>
        <div class="skill-list">
          <span class="skill">JavaScript / TypeScript</span>
          <span class="skill">React / Vue</span>
          <span class="skill">Node.js</span>
          <span class="skill">Vite / Webpack</span>
          <span class="skill">Python</span>
          <span class="skill">Git</span>
        </div>
      </div>

      <div class="about-section">
        <h2>写这个博客的初衷</h2>
        <p>把学过的东西讲清楚，是最好的复习。如果某一篇文章恰好帮你省了半小时调试时间，那就值了。</p>
      </div>

      <div class="about-section">
        <h2>找到我</h2>
        <div class="link-list">
          <a href="#/">← 回到文章</a>
          <a href="https://github.com" target="_blank" rel="noopener">GitHub</a>
          <a href="mailto:hi@example.com">Email</a>
        </div>
      </div>
    </section>
  `;
}

function viewNotFound() {
  $app.innerHTML = `<p class="empty">没有找到这个页面。<a href="#/">回到首页</a></p>`;
}

/* ---------------------- 路由 ---------------------- */
let _prevRoute = ""; // 记录上一个路由，用于判断是否需要过渡动画

function setActiveNav(route) {
  document.querySelectorAll(".site-nav a").forEach(a => {
    a.classList.toggle("active", a.dataset.route === route);
  });
}

/* 幕布过渡：从底部向上展开再向下收起 */
function playCurtainTransition(callback) {
  const curtain = document.createElement("div");
  curtain.className = "page-curtain page-curtain--enter";
  document.body.appendChild(curtain);
  // 进入幕布完成后执行回调（渲染新页面），然后播放退出幕布
  curtain.addEventListener("animationend", () => {
    callback();
    curtain.className = "page-curtain page-curtain--exit";
    curtain.addEventListener("animationend", () => curtain.remove(), { once: true });
    // 兜底移除
    setTimeout(() => { if (curtain.isConnected) curtain.remove(); }, 700);
  }, { once: true });
}

/* 给 $app 内容加淡入动画 */
function fadeInContent() {
  $app.classList.remove("content-fade-in");
  // 触发 reflow 以重启动画
  void $app.offsetWidth;
  $app.classList.add("content-fade-in");
}

function router() {
  const hash = location.hash || "#/";
  const parts = hash.replace(/^#\//, "").split("/");
  const currentRoute = parts[0] || "home";

  // 判断是否需要幕布过渡：封面↔文章区 / 文章列表↔详情
  const fromLanding = (_prevRoute === "" || _prevRoute === "home");
  const toLanding   = (currentRoute === "" || currentRoute === "home");
  const needsCurtain = (fromLanding !== toLanding) || (_prevRoute === "blog" && currentRoute === "post") || (_prevRoute === "post" && currentRoute === "blog");

  const render = () => {
    if (currentRoute === "" || currentRoute === "home") {
      setActiveNav("home"); viewLanding();
    } else if (currentRoute === "blog") {
      document.body.classList.add("on-blog"); setActiveNav("blog"); viewBlog();
    } else if (currentRoute === "post") {
      document.body.classList.add("on-blog"); setActiveNav("blog"); viewPost(parts[1]);
    } else if (currentRoute === "tag") {
      document.body.classList.add("on-blog"); setActiveNav("tags"); viewTag(parts[1] || "");
    } else if (currentRoute === "tags") {
      document.body.classList.add("on-blog"); setActiveNav("tags"); viewTags();
    } else if (currentRoute === "about") {
      document.body.classList.add("on-blog"); setActiveNav("about"); viewAbout();
    } else {
      document.body.classList.add("on-blog"); viewNotFound();
    }
    window.scrollTo({ top: 0, behavior: "instant" in window ? "instant" : "auto" });
    fadeInContent();
    _prevRoute = currentRoute;
  };

  if (needsCurtain && _prevRoute !== "") {
    playCurtainTransition(render);
  } else {
    render();
  }
}

/* ---------------------- 初始化 ---------------------- */
function startApp() {
  document.getElementById("year").textContent = new Date().getFullYear();
  window.addEventListener("hashchange", router);
  window.addEventListener("DOMContentLoaded", router);
  if (document.readyState !== "loading") router();
}
function loadPosts() {
  return fetch("content/posts.json", { cache: "no-cache" })
    .then(r => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
    .then(data => { POSTS = Array.isArray(data) ? data : []; })
    .catch(err => {
      console.error("加载文章数据失败：", err);
      POSTS = [];
      const app = document.getElementById("app");
      if (app) app.innerHTML = '<div class="empty">文章数据加载失败，请稍后重试。</div>';
    });
}
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => loadPosts().then(startApp));
} else {
  loadPosts().then(startApp);
}

/* ---------------------- 入场 loading 动画 ---------------------- */
(function () {
  const loader = document.getElementById("loader");
  if (!loader) return;
  const hide = () => {
    loader.classList.add("loader--hidden");
    loader.addEventListener("transitionend", () => loader.remove(), { once: true });
    setTimeout(() => { if (loader.isConnected) loader.remove(); }, 1200); // 兜底移除
  };
  // 首屏渲染后稍作停顿再淡出（切入动画）
  setTimeout(hide, 1100);
})();

/* ---------------------- 音乐搜索（多源稳定链 + 缓存去重 → 写入 NMP 播放器 song-id） ----------------------
   背景：NMP 公共网关 /search 已白名单 404，且节点池会间歇 503。搜索走独立的多源链（由 api-guard.js
   配置并按实测稳定性排序）：蓝钦 NCM → GBCL Studio NCM → GD 音乐台 → Mete 音乐 API → NMP 网关兜底；
   每个源单次 10s 超时、失败立即切换下一个源、连续失败 3 次熔断 30s；全部失败后按退避（尊重
   Retry-After）再试一轮，仍失败则回退过期缓存或错误态 + 重试按钮。封面与时长由源直接返回或经
   api-guard 的 /song/detail failover 补齐。结果本地缓存 10 分钟，减少重复请求。 */
(function () {
  const search    = document.getElementById("musicSearch");
  const inline    = document.getElementById("msInline");
  const inputWrap = inline ? inline.querySelector(".ms-inline-input-wrap") : null;
  const input     = document.getElementById("msInput");
  const results   = document.getElementById("msResults");
  const status    = document.getElementById("msStatus");
  const closeBtn  = document.getElementById("msClose");
  if (!search || !inline || !inputWrap || !input || !results || !status) return;

  const guard = window.__lotusMusic || null;
  const NMP_API = (guard && guard.PRIMARY_BASE) || "https://api.hypcvgm.top/NeteaseMiniPlayer/nmp.php";
  const SEARCH_LIMIT = 15;
  const SEARCH_TIMEOUT_MS = 10000;   // 单源单次请求超时（与 api-guard 一致）
  const DETAIL_TIMEOUT_MS = (guard && guard.REQUEST_TIMEOUT_MS) || 10000;
  const SEARCH_BUDGET_MS = 22000;    // 单次搜索总时间预算
  const SEARCH_MAX_ROUNDS = 2;       // 全部源失败后按退避再试一轮
  const SEARCH_BACKOFF_BASE_MS = 800;
  const SEARCH_BACKOFF_CAP_MS = 3000;
  const PROVIDER_WINDOW_MS = 60000;
  const PROVIDER_THRESHOLD = 3;
  const PROVIDER_OPEN_MS = 30000;
  const DEBOUNCE_MS = 350;
  const CACHE_TTL_MS = 10 * 60 * 1000;
  const CACHE_MAX_ENTRIES = 30;
  const CACHE_KEY = "lotusor-song-search-cache:v1";
  const DEFAULT_PROVIDERS = [
    { id: "wwoyun", label: "蓝钦 NCM", kind: "ncm", base: "https://zm.wwoyun.cn" },
    { id: "gbclstudio", label: "GBCL Studio NCM", kind: "ncm", base: "https://ncm-api.prod.gbclstudio.cn" },
    { id: "gd", label: "GD 音乐台", kind: "gd", base: "https://music-api.gdstudio.xyz/api.php" },
    { id: "imeto", label: "Mete 音乐 API", kind: "imeto", base: "https://api.i-meto.com/meting/api" },
    { id: "nmp", label: "NMP 网关", kind: "nmp", base: NMP_API }
  ];

  let debounce = null;
  let reqId = 0;
  let activeController = null;
  const songMap = new Map(); // id -> song，点击/键盘选取时按 id 取对象
  const providerCircuits = new Map(); // 搜歌源熔断状态

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  function logEvent(entry) {
    if (guard && guard.log) guard.log(entry);
  }
  function providerState(id, now) {
    const c = providerCircuits.get(id) || { fails: [], openUntil: 0 };
    if (c.openUntil && now >= c.openUntil) { c.openUntil = 0; c.fails = []; }
    return c;
  }
  function providerOpen(id) {
    const c = providerState(id, Date.now());
    return !!c.openUntil && Date.now() < c.openUntil;
  }
  function providerFailed(id, err) {
    const now = Date.now();
    const c = providerState(id, now);
    c.fails = c.fails.filter((t) => now - t < PROVIDER_WINDOW_MS);
    c.fails.push(now);
    if (c.fails.length >= PROVIDER_THRESHOLD) c.openUntil = now + PROVIDER_OPEN_MS;
    providerCircuits.set(id, c);
    if (c.openUntil) logEvent({ kind: "search-circuit-open", provider: id, openMs: PROVIDER_OPEN_MS, error: String((err && err.message) || err) });
  }
  function providerOk(id) { providerCircuits.delete(id); }

  const fmtDur = (ms) => {
    const s = Math.round((ms || 0) / 1000);
    if (!s) return "";
    return String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
  };

  function readCache() {
    try { const v = JSON.parse(localStorage.getItem(CACHE_KEY)); return v && typeof v === "object" ? v : {}; }
    catch (_) { return {}; }
  }
  function getCached(q, maxAge) {
    const entry = readCache()[q.toLowerCase()];
    if (!entry || !Array.isArray(entry.songs)) return null;
    if (Date.now() - entry.ts > maxAge) return null;
    return entry.songs;
  }
  function writeCache(q, songs) {
    try {
      const all = readCache();
      const key = q.toLowerCase();
      delete all[key];
      all[key] = { ts: Date.now(), songs: songs.slice(0, SEARCH_LIMIT).map(s => ({
        id: String(s.id), name: s.name, artist: s.artist, cover: s.cover || "", durationMs: s.durationMs || 0
      })) };
      const keys = Object.keys(all);
      if (keys.length > CACHE_MAX_ENTRIES) {
        keys.sort((a, b) => all[a].ts - all[b].ts)
          .slice(0, keys.length - CACHE_MAX_ENTRIES)
          .forEach(k => delete all[k]);
      }
      localStorage.setItem(CACHE_KEY, JSON.stringify(all));
    } catch (_) {}
  }

  /* 走 api-guard 的 requestJSON（10s 超时 + 结构化日志）；缺失时降级为本地 fetch */
  async function requestJson(url, opts) {
    if (guard && guard.requestJSON) return guard.requestJSON(url, opts);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs || SEARCH_TIMEOUT_MS);
    const onAbort = () => ctrl.abort();
    if (opts.signal) {
      if (opts.signal.aborted) ctrl.abort();
      else opts.signal.addEventListener("abort", onAbort, { once: true });
    }
    try {
      const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: "application/json" } });
      if (!res.ok) { const e = new Error("HTTP " + res.status); e.status = res.status; throw e; }
      return await res.json();
    } finally {
      clearTimeout(timer);
      if (opts.signal) opts.signal.removeEventListener("abort", onAbort);
    }
  }

  function normalizeArtist(a) {
    if (Array.isArray(a)) {
      return a.map(x => (x && x.name) ? x.name : String(x)).filter(Boolean).join(" / ") || "未知歌手";
    }
    return typeof a === "string" && a.trim() ? a : "未知歌手";
  }

  function buildProviderUrl(p, q) {
    const enc = encodeURIComponent(q);
    if (p.kind === "ncm" || p.kind === "nmp") {
      return `${p.base}/search?keywords=${enc}&limit=${SEARCH_LIMIT}`;
    }
    if (p.kind === "gd") {
      return `${p.base}?types=search&source=netease&name=${enc}&count=${SEARCH_LIMIT}&pages=1`;
    }
    if (p.kind === "imeto") {
      return `${p.base}?server=netease&type=search&id=${enc}&limit=30`;
    }
    throw new Error("unknown provider");
  }

  function normalizeSongs(p, data) {
    if (p.kind === "ncm" || p.kind === "nmp") {
      const list = (data && data.result && data.result.songs) || [];
      if (!Array.isArray(list)) throw new Error("unexpected search payload");
      return list
        .filter(s => s && s.id != null && s.id !== "")
        .slice(0, SEARCH_LIMIT)
        .map(s => ({
          id: String(s.id),
          name: s.name || "未命名歌曲",
          artist: normalizeArtist(s.artists || s.ar),
          cover: (s.album && (s.album.picUrl || s.album.picUrlStr)) || (s.al && s.al.picUrl) || "",
          durationMs: s.duration || s.dt || 0
        }));
    }
    if (p.kind === "gd") {
      if (!Array.isArray(data)) throw new Error("unexpected search payload");
      return data
        .filter(s => s && s.id != null && s.id !== "")
        .slice(0, SEARCH_LIMIT)
        .map(s => ({
          id: String(s.id),
          name: s.name || "未命名歌曲",
          artist: normalizeArtist(s.artist),
          cover: "",
          durationMs: 0
        }));
    }
    if (p.kind === "imeto") {
      if (!Array.isArray(data)) throw new Error("unexpected search payload");
      const out = [];
      const seen = new Set();
      for (const item of data) {
        if (!item) continue;
        const m = /[?&]id=(\d+)/.exec(String(item.url || "")) || /[?&]id=(\d+)/.exec(String(item.lrc || ""));
        if (!m) continue;
        const id = m[1];
        if (seen.has(id)) continue;
        seen.add(id);
        out.push({
          id,
          name: item.title || item.name || "未命名歌曲",
          artist: normalizeArtist(item.author || item.artist),
          cover: "",
          durationMs: 0
        });
        if (out.length >= SEARCH_LIMIT) break;
      }
      return out;
    }
    throw new Error("unknown provider kind");
  }

  /* 多源搜索：每源单次尝试（10s 超时）→ 秒切下一个源 → 全失败后退避再试一轮；尊重熔断与 Retry-After */
  async function searchWithProviders(q, signal) {
    const providers = (guard && guard.SEARCH_PROVIDERS) || DEFAULT_PROVIDERS;
    const started = performance.now();
    const deadline = started + SEARCH_BUDGET_MS;
    const tried = [];
    let lastRetryAfter = 0;

    for (let round = 1; round <= SEARCH_MAX_ROUNDS; round++) {
      let candidates = providers.filter((p) => !providerOpen(p.id));
      if (!candidates.length) { providerCircuits.clear(); candidates = providers.slice(); }

      for (const p of candidates) {
        if (signal && signal.aborted) return { aborted: true };
        const remaining = deadline - performance.now();
        if (remaining < 1200) break;
        const timeoutMs = Math.min(SEARCH_TIMEOUT_MS, remaining);
        tried.push(p.id + "#" + round);
        try {
          const data = await requestJson(buildProviderUrl(p, q), {
            timeoutMs, signal, provider: p.id, label: p.label
          });
          if (signal && signal.aborted) return { aborted: true };
          const songs = normalizeSongs(p, data);
          providerOk(p.id);
          logEvent({ kind: "search-success", provider: p.id, label: p.label, query: q, count: songs.length, round, durMs: Math.round(performance.now() - started) });
          return { songs, provider: p.id, round };
        } catch (err) {
          if (signal && signal.aborted) return { aborted: true };
          if (err && err.retryAfterMs > lastRetryAfter) lastRetryAfter = err.retryAfterMs;
          providerFailed(p.id, err);
          logEvent({ kind: "search-provider-failed", provider: p.id, round, error: String((err && err.message) || err) });
        }
      }

      if (round < SEARCH_MAX_ROUNDS) {
        if (providers.every((p) => providerOpen(p.id))) providerCircuits.clear();
        const waitMs = Math.min(
          SEARCH_BACKOFF_CAP_MS,
          Math.max(lastRetryAfter || 0, SEARCH_BACKOFF_BASE_MS * Math.pow(2, round - 1)) + Math.floor(Math.random() * 200)
        );
        logEvent({ kind: "search-backoff", query: q, round, waitMs, retryAfterUsed: lastRetryAfter > 0 });
        await sleep(waitMs);
      }
    }
    logEvent({ kind: "search-final-failure", query: q, tried, durMs: Math.round(performance.now() - started) });
    return { songs: null, tried };
  }

  async function runSearch(q, forceRefresh) {
    q = String(q || "").trim().slice(0, 60);
    clearTimeout(debounce);
    if (activeController) { activeController.abort(); activeController = null; }
    const my = ++reqId;
    inputWrap.classList.add("ms-active");
    if (closeBtn) closeBtn.hidden = !q;

    if (!q) {
      songMap.clear();
      results.innerHTML = "";
      results.hidden = true;
      status.removeAttribute("role");
      status.textContent = "";
      return;
    }

    const cached = !forceRefresh ? getCached(q, CACHE_TTL_MS) : null;
    const ctrl = new AbortController();
    activeController = ctrl;

    if (cached) {
      presentResults(cached, `共 ${cached.length} 首结果`, false);
      enrichDetails(cached, my, q);
      return;
    }

    showState("loading", `<span class="ms-spinner" aria-hidden="true"></span><span class="ms-state-text">正在搜索「${escHtml(q)}」…</span>`);
    const outcome = await searchWithProviders(q, ctrl.signal);
    if (my !== reqId || ctrl.signal.aborted || (outcome && outcome.aborted)) return;
    const songs = outcome ? outcome.songs : null;

    if (songs === null) {
      const stale = getCached(q, Number.MAX_SAFE_INTEGER);
      if (stale && stale.length) {
        presentResults(stale, "网络暂时异常，展示上次缓存的结果", true);
        enrichDetails(stale, my, q);
        return;
      }
      songMap.clear();
      results.innerHTML = "";
      results.hidden = true;
      showState("error", `<p class="ms-state-title">搜歌服务暂时不可用</p><p class="ms-state-desc">曲库接口超时或繁忙，请稍后重试</p><button type="button" class="ms-retry" data-query="${escAttr(q)}">重新搜索</button>`);
      return;
    }

    if (!songs.length) {
      songMap.clear();
      results.innerHTML = "";
      results.hidden = true;
      showState("empty", `<p class="ms-state-title">没有找到「${escHtml(q)}」相关歌曲</p><p class="ms-state-desc">试试歌手名、专辑名或缩短关键词</p>`);
      return;
    }

    writeCache(q, songs);
    presentResults(songs, `共 ${songs.length} 首结果 · 点击播放`, false);
    enrichDetails(songs, my, q);
  }

  function showState(kind, html) {
    results.hidden = true;
    status.setAttribute("role", kind === "error" ? "alert" : "status");
    status.innerHTML = `<div class="ms-state is-${kind}">${html}</div>`;
  }

  function presentResults(songs, notice, isWarn) {
    songMap.clear();
    songs.forEach(s => songMap.set(String(s.id), s));
    results.innerHTML = songs.map(s => `
      <li>
        <button class="ms-result" type="button" data-id="${escAttr(s.id)}" aria-label="播放 ${escAttr(s.name)} - ${escAttr(s.artist)}">
          <span class="ms-cover${s.cover ? " has-cover" : ""}"${s.cover ? ` style="background-image:url('${escAttr(s.cover)}')"` : ""}>${iconSvg("musicNote", 15)}</span>
          <span class="ms-meta">
            <span class="ms-name">${escHtml(s.name)}</span>
            <span class="ms-artist">${escHtml(s.artist)}</span>
          </span>
          <span class="ms-dur">${s.durationMs ? fmtDur(s.durationMs) : ""}</span>
        </button>
      </li>`).join("");
    results.hidden = false;
    status.removeAttribute("role");
    status.innerHTML = `<p class="ms-count${isWarn ? " is-warn" : ""}">${escHtml(notice)}</p>`;
  }

  async function enrichDetails(songs, my, q) {
    const need = songs.filter(s => !s.cover || !s.durationMs);
    if (!need.length) return; // 多数 NCM 源已自带封面与时长，无需额外请求
    try {
      const ids = need.map(s => s.id).join(",");
      const path = `/song/detail?ids=${encodeURIComponent(ids)}`;
      let res;
      if (guard && guard.fetchNmp) {
        // 复用 api-guard 的 10s 超时 + 跨上游 failover + 熔断 + 日志管道
        res = await guard.fetchNmp(path);
      } else {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), DETAIL_TIMEOUT_MS);
        try { res = await fetch(NMP_API + path, { signal: ctrl.signal }); } finally { clearTimeout(timer); }
      }
      if (!res.ok) throw new Error("HTTP " + res.status);
      const d = await res.json();
      if (my !== reqId) return;
      const meta = new Map();
      (d.songs || []).forEach(s => {
        if (s && s.id != null) meta.set(String(s.id), { cover: (s.al && s.al.picUrl) || "", durationMs: s.dt || 0 });
      });
      songMap.forEach(song => {
        const m = meta.get(String(song.id));
        if (!m) return;
        if (m.cover) song.cover = m.cover;
        if (m.durationMs) song.durationMs = m.durationMs;
        const btn = results.querySelector(`.ms-result[data-id="${CSS.escape(String(song.id))}"]`);
        if (btn) {
          if (song.cover) {
            const coverEl = btn.querySelector(".ms-cover");
            coverEl.style.backgroundImage = `url("${song.cover}")`;
            coverEl.classList.add("has-cover");
          }
          if (song.durationMs) btn.querySelector(".ms-dur").textContent = fmtDur(song.durationMs);
        }
      });
      writeCache(q, Array.from(songMap.values()));
    } catch (err) {
      logEvent({ kind: "enrich-failed", query: q, ids: need.map(s => s.id), error: String((err && err.message) || err) });
      /* 封面/时长补齐失败时保留音符占位与空时长，不阻断点歌 */
    }
  }

  input.addEventListener("input", () => {
    clearTimeout(debounce);
    const q = input.value.trim();
    if (closeBtn) closeBtn.hidden = !q;
    if (!q) { runSearch(""); return; }
    debounce = setTimeout(() => runSearch(q), DEBOUNCE_MS);
  });

  /* 原生 type=search 的清空按钮 / Escape 会触发 search 事件；空值时立即清空结果 */
  input.addEventListener("search", () => {
    if (!input.value.trim()) { clearTimeout(debounce); runSearch(""); }
  });

  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" && !results.hidden) {
      const first = results.querySelector(".ms-result");
      if (first) { e.preventDefault(); first.focus(); }
    } else if (e.key === "Escape") {
      e.preventDefault();
      input.value = "";
      runSearch("");
    }
  });

  if (closeBtn) {
    closeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      input.value = "";
      runSearch("");
      input.focus();
    });
  }

  /* 点结果 → 切歌（保留当前关键词与结果列表方便继续挑歌；playSong 会自动切到「播放」Tab） */
  results.addEventListener("click", (e) => {
    const btn = e.target.closest(".ms-result");
    if (!btn) return;
    const song = songMap.get(String(btn.dataset.id));
    if (song) playSong(song);
  });

  results.addEventListener("keydown", (e) => {
    const items = Array.from(results.querySelectorAll(".ms-result"));
    const idx = items.indexOf(document.activeElement);
    if (idx < 0) return;
    if (e.key === "ArrowDown") { e.preventDefault(); (items[idx + 1] || items[0]).focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); (items[idx - 1] || items[items.length - 1]).focus(); }
    else if (e.key === "Escape") { e.preventDefault(); input.focus(); }
  });

  status.addEventListener("click", (e) => {
    const btn = e.target.closest(".ms-retry");
    if (btn) runSearch(btn.dataset.query || input.value, true);
  });

  /* 切到搜索 Tab 时自动聚焦输入框（不抢其他 Tab 的点击） */
  const searchTab = document.querySelector('.dtab[data-tab="search"]');
  if (searchTab) searchTab.addEventListener("click", () => setTimeout(() => input.focus(), 60));

  /* 调试钩子：清空搜歌源熔断状态（正常使用会 30s 自动恢复） */
  if (guard) guard.resetSearchCircuits = () => { providerCircuits.clear(); return true; };
})();

/* ---------------------- 历史点播记录（本地保存，最多 20 首） ----------------------
   说明：NMP v3 是黑盒 Web Component，只能接受 song-id / playlist-id（服务端歌单），
   无法把本地数组当歌单。因此「歌单 = 历史点播记录」由我们自己的面板实现：
   面板点击 → 写入播放器 song-id → 自动播放，并把歌曲记入 localStorage。 */
const HISTORY_KEY = "lotusor-play-history";
const HISTORY_MAX = 20;
let _currentSongId = null;

function getPlayerEl() { return document.querySelector("nmp-player"); }

function loadHistory() {
  try { const v = JSON.parse(localStorage.getItem(HISTORY_KEY)); return Array.isArray(v) ? v : []; }
  catch (_) { return []; }
}
function saveHistory(list) {
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(list)); } catch (_) {}
}

/* 共享：播放一首歌 —— 写回 song-id + 加载完成后自动起播 + 记入历史（去重置顶、限 20）
   NMP 的两个实现细节（读包核实）：
   1) song-id 变化时只有「切歌前 isPlaying=true」才会在加载完成后自动播放；否则就绪后保持暂停。
   2) getState().isPlaying 在换源中途可能被置为滞留 true（真实 <audio>.paused 仍是 true）；
      因此判活只看底层 audio.paused，且绝不在 status === "loading" 时调用 play() 干扰换源加载。 */
let _playIntentToken = 0;

function playAudioIfPaused(p) {
  try {
    const core = p.getPlayer && p.getPlayer();
    const audio = core && core.audio ? (core.audio.audio || core.audio) : null;
    if (audio && !audio.paused) return true;
    if (p.play) p.play();
  } catch (_) { try { p.play && p.play(); } catch (__) {} }
  return false;
}

function playSong(song) {
  if (!song || !song.id) return;
  const p = getPlayerEl();
  if (!p) return;
  const targetId = String(song.id);
  const token = ++_playIntentToken;
  let settled = false;
  let timer = null;

  const stopIntent = () => {
    if (settled) return;
    settled = true;
    if (timer) { clearInterval(timer); timer = null; }
    p.removeEventListener("nmpv3:songchange", onSongChange);
  };
  function onSongChange(e) {
    if (token !== _playIntentToken || settled) return;
    const sid = e.detail && e.detail.song && e.detail.song.id;
    if (sid != null && String(sid) !== targetId) return;
    if (playAudioIfPaused(p)) stopIntent();
  }

  if (p.getAttribute("song-id") !== targetId) {
    p.addEventListener("nmpv3:songchange", onSongChange);
    p.setAttribute("song-id", targetId);
    let ticks = 0;
    timer = setInterval(() => {
      if (token !== _playIntentToken || ++ticks > 30) { stopIntent(); return; } // 最长 15s 兜底
      try {
        const core = p.getPlayer && p.getPlayer();
        const audio = core && core.audio ? (core.audio.audio || core.audio) : null;
        if (audio && !audio.paused && audio.currentTime >= 0) { stopIntent(); return; }
        const st = p.getState && p.getState();
        if (st && st.status === "ready" && playAudioIfPaused(p)) stopIntent();
      } catch (_) {}
    }, 500);
  } else {
    playAudioIfPaused(p);
  }

  _currentSongId = targetId;
  // 记入历史
  const list = loadHistory().filter(s => String(s.id) !== targetId);
  list.unshift({
    id: song.id,
    name: song.name || "未知歌曲",
    artist: song.artist || "未知歌手",
    cover: song.cover || "",
    ts: Date.now()
  });
  if (list.length > HISTORY_MAX) list.length = HISTORY_MAX;
  saveHistory(list);
  renderHistory();
  // 让抽屉展开并切到「播放」，用户能立刻看到切歌效果
  if (window.__musicDrawer) { try { window.__musicDrawer.expand(); window.__musicDrawer.showTab("play"); } catch (_) {} }
}

function escAttr(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function escHtml(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/* 渲染历史列表 + 高亮当前播放 */
function renderHistory() {
  const panel = document.getElementById("historyPanel");
  const listEl = document.getElementById("historyList");
  const emptyEl = document.getElementById("historyEmpty");
  const countEl = document.getElementById("historyCount");
  if (!listEl) return;
  const list = loadHistory();
  if (countEl) countEl.textContent = String(list.length);
  if (!list.length) {
    listEl.innerHTML = "";
    if (emptyEl) emptyEl.hidden = false;
    return;
  }
  if (emptyEl) emptyEl.hidden = true;
  listEl.innerHTML = list.map(s => `
    <li>
      <button class="history-item ${String(s.id) === _currentSongId ? "is-playing" : ""}" type="button"
              data-id="${escAttr(s.id)}" data-name="${escAttr(s.name)}" data-artist="${escAttr(s.artist)}" data-cover="${escAttr(s.cover)}"
              aria-label="播放 ${escAttr(s.name)} - ${escAttr(s.artist)}">
        <span class="history-cover${s.cover ? " has-cover" : ""}"${s.cover ? ` style="background-image:url('${escAttr(s.cover)}')"` : ""}>${iconSvg("musicNote", 14)}</span>
        <span class="history-meta">
          <span class="history-name">${escHtml(s.name)}</span>
          <span class="history-artist">${escHtml(s.artist)}</span>
        </span>
        <svg class="hi-play" viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path fill="currentColor" d="M8 5v14l11-7z"/></svg>
      </button>
    </li>`).join("");
}

/* 历史面板交互（现常驻「历史」Tab 内，无浮层开合） */
(function () {
  const listEl = document.getElementById("historyList");
  const clearBtn = document.getElementById("historyClear");
  if (!listEl) return;
  listEl.addEventListener("click", (e) => {
    const btn = e.target.closest(".history-item");
    if (!btn) return;
    playSong({ id: btn.dataset.id, name: btn.dataset.name, artist: btn.dataset.artist, cover: btn.dataset.cover });
  });
  if (clearBtn) clearBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    saveHistory([]);
    _currentSongId = null;
    renderHistory();
  });
  renderHistory(); // 首次渲染（读取本地历史）
})();

/* ---------------------- 音乐后台保活（切标签页 / 最小化 / bfcache 回到本页） ----------------------
   NMP v3 的 auto-pause-on-hidden 默认为 true：document 一转入 hidden，播放器内部就自己 pause()，
   切走标签页或最小化瞬间音乐即断（index.html 已显式写 false 关掉这条）。
   关掉后「恢复」的责任转到我们这边：部分环境（安卓 Chrome、iOS Safari、Edge 睡眠标签）仍会自行
   挂起后台音频，且挂起时不派发 pause 事件、播放器内部的 isPlaying 会一直停在 true，光看状态看不出来。
   所以回到前台先让音频跑 PROBE_MS，只要 currentTime 没有前进就补一次 play()。
   播放意图只由事件口径维护：nmpv3:pause（含系统通知栏/媒体键触发）一律视为用户主动暂停，绝不抢播。 */
(function () {
  const PROBE_MS = 700, RETRY_MAX = 3;
  let shouldResume = false, timer = null;

  function playerState() {
    try {
      const p = getPlayerEl();
      return p && p.getState ? p.getState() : null;
    } catch (_) { return null; }
  }

  function stopProbe() { if (timer) { clearTimeout(timer); timer = null; } }

  function heal(left) {
    if (!shouldResume || document.hidden) return;
    const s0 = playerState();
    if (!s0 || !s0.isPlaying) return;
    timer = setTimeout(() => {
      timer = null;
      const s1 = playerState();
      if (!shouldResume || document.hidden || !s1) return;
      if (s1.isPlaying && s1.currentTime > s0.currentTime) return; // 确实在推进，不干预
      if (left <= 0) return;                                      // 多次补播无效（多半是自动播放策略拦截），停止空转
      try { getPlayerEl().play(); } catch (_) {}
      heal(left - 1);
    }, PROBE_MS);
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      stopProbe();
      const s = playerState();
      shouldResume = !!(s && s.isPlaying); // 进后台那一刻在播 → 记住要续上
      return;
    }
    heal(RETRY_MAX);
  });

  /* 前进/后退回到本页（bfcache）：音频多半已被系统停掉，按同一套探针处理 */
  window.addEventListener("pageshow", (e) => { if (e.persisted) heal(RETRY_MAX); });

  const playerEl = getPlayerEl();
  if (playerEl) {
    playerEl.addEventListener("nmpv3:play", () => { shouldResume = true; stopProbe(); });
    playerEl.addEventListener("nmpv3:pause", () => { shouldResume = false; stopProbe(); });
  }
})();

/* ---------------------- 音乐抽屉：选项卡 + 收起/展开 + 拖拽移动 ----------------------
   收起态（圆形按钮）与展开态（抽屉把手）均可拖拽，位置存 localStorage。
   展开方向按按钮当前所在位置自适应：按钮中心在左半屏 → 向右展开（左缘对齐），
   在右半屏 → 向左展开（右缘对齐）；垂直方向顶边对齐，越界由 clamp 收回视口。
   收起时按钮回到抽屉靠屏幕中心一侧的边缘（左半屏回左上角 / 右半屏回右上角），
   与展开规则互逆，保证「展开 → 收起」按钮回到原位。 */
(function () {
  const drawer   = document.getElementById("musicDrawer");
  const body     = document.getElementById("drawerBody");
  const launcher = document.getElementById("musicLauncher");
  const collapseBtn = document.getElementById("drawerCollapse");
  const handle   = document.getElementById("drawerHandle");
  if (!drawer || !body) return;

  const POS_KEY = "lotusor-drawer-pos";
  const COL_KEY = "lotusor-drawer-collapsed";
  const TAB_KEY = "lotusor-drawer-tab";
  const MARGIN = 8;          // 组件距视口边缘的最小间距
  const DRAG_THRESHOLD = 4;  // 收起态位移超过该值才视为拖拽，否则放行为点击
  const readJSON = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (_) { return d; } };
  const write = (k, v) => { try { localStorage.setItem(k, v); } catch (_) {} };
  const vw = () => window.innerWidth;
  const vh = () => window.innerHeight;
  const isCollapsed = () => drawer.getAttribute("data-collapsed") === "true";

  /* ---- 选项卡 ---- */
  const tabs   = Array.from(drawer.querySelectorAll(".dtab"));
  const panels = Array.from(drawer.querySelectorAll(".dpanel"));
  function showTab(name) {
    tabs.forEach(t => {
      const on = t.dataset.tab === name;
      t.classList.toggle("is-active", on);
      t.setAttribute("aria-selected", String(on));
    });
    panels.forEach(p => p.classList.toggle("is-active", p.dataset.panel === name));
    write(TAB_KEY, JSON.stringify(name));
  }
  tabs.forEach(t => t.addEventListener("click", () => showTab(t.dataset.tab)));

  /* ---- 位置：以组件当前态的实际尺寸做视口夹取 ---- */
  function setPos(x, y, save) {
    const w = drawer.offsetWidth  || 48;
    const h = drawer.offsetHeight || 48;
    const cx = Math.max(MARGIN, Math.min(x, vw() - w - MARGIN));
    const cy = Math.max(MARGIN, Math.min(y, vh() - h - MARGIN));
    drawer.style.left = cx + "px";
    drawer.style.top  = cy + "px";
    drawer.style.right = "auto";
    drawer.style.bottom = "auto";
    if (save) write(POS_KEY, JSON.stringify({ x: cx, y: cy }));
  }

  /* ---- 收起 / 展开 ---- */
  function setCollapsed(v) {
    drawer.setAttribute("data-collapsed", v ? "true" : "false");
    write(COL_KEY, JSON.stringify(v));
  }
  function expand() {
    if (!isCollapsed() || !launcher) return;
    const lr = launcher.getBoundingClientRect(); // 展开前按钮的实际位置（兼容 right/bottom 默认锚定）
    setCollapsed(false);
    // 切换后同步测量抽屉实际尺寸（同一帧内完成，无闪烁）
    const w = drawer.offsetWidth, h = drawer.offsetHeight;
    const toRight = (lr.left + lr.width / 2) < vw() / 2;
    setPos(toRight ? lr.left : lr.right - w, lr.top, true);
  }
  function collapse() {
    if (isCollapsed()) return;
    const dr = drawer.getBoundingClientRect();
    const lw = (launcher && launcher.offsetWidth) || 48; // 展开态按钮隐藏，offsetWidth 为 0，回退 CSS 固定尺寸
    const onLeft = (dr.left + dr.width / 2) < vw() / 2;
    const x = onLeft ? dr.left : dr.right - lw;
    setCollapsed(true);
    setPos(x, dr.top, true);
  }
  if (collapseBtn) collapseBtn.addEventListener("click", collapse);

  /* ---- 拖拽（展开态拖把手 / 收起态拖按钮本体） ---- */
  let drag = null;
  let suppressClick = false; // 收起态拖拽结束后的 click 不再触发展开
  /* ax/ay：拖拽锚点坐标（默认当前事件坐标）。收起态从 pointermove 越过阈值才启动拖拽，
     此时事件坐标已偏离按下点，必须显式传入 pointerdown 坐标，否则组件落点整体偏移。 */
  function startDrag(e, ax, ay) {
    drawer.classList.add("is-dragging"); // 剥离按钮 hover 位移，保证拖拽基准坐标稳定
    const r = drawer.getBoundingClientRect();
    drag = { sx: ax != null ? ax : e.clientX, sy: ay != null ? ay : e.clientY, bx: r.left, by: r.top };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch (_) {}
    e.preventDefault();
  }
  function moveDrag(e) {
    if (!drag) return;
    setPos(drag.bx + e.clientX - drag.sx, drag.by + e.clientY - drag.sy, false);
  }
  function endDrag(e) {
    if (!drag) return;
    drag = null;
    drawer.classList.remove("is-dragging");
    const r = drawer.getBoundingClientRect();
    setPos(r.left, r.top, true);
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch (_) {}
  }

  if (handle) {
    handle.addEventListener("pointerdown", (e) => {
      if (e.target.closest(".drawer-collapse")) return;
      startDrag(e);
    });
    handle.addEventListener("pointermove", moveDrag);
    handle.addEventListener("pointerup", endDrag);
    handle.addEventListener("pointercancel", endDrag);
  }

  if (launcher) {
    let down = null;
    launcher.addEventListener("pointerdown", (e) => {
      down = { x: e.clientX, y: e.clientY };
      suppressClick = false;
      // 立即捕获指针：鼠标没有隐式捕获，移出按钮后 pointermove 须仍派发给按钮才能判定拖拽
      try { launcher.setPointerCapture(e.pointerId); } catch (_) {}
      e.preventDefault();
    });
    launcher.addEventListener("pointermove", (e) => {
      if (!down) return;
      if (!drag) {
        if (Math.hypot(e.clientX - down.x, e.clientY - down.y) < DRAG_THRESHOLD) return;
        suppressClick = true;
        startDrag(e, down.x, down.y); // 锚定按下点，而非阈值触发点
      }
      moveDrag(e);
    });
    const up = (e) => {
      down = null;
      if (drag) endDrag(e);
      else { try { launcher.releasePointerCapture(e.pointerId); } catch (_) {} }
    };
    launcher.addEventListener("pointerup", up);
    launcher.addEventListener("pointercancel", up);
    launcher.addEventListener("click", () => {
      if (suppressClick) { suppressClick = false; return; }
      expand();
    });
  }

  /* ---- 视口或组件尺寸变化时收回视口（如切 Tab / 播放器加载后高度变化） ---- */
  function keepInViewport() {
    if (!drawer.style.left) return;
    const r = drawer.getBoundingClientRect();
    setPos(r.left, r.top, false);
  }
  window.addEventListener("resize", keepInViewport);
  if (window.ResizeObserver) new ResizeObserver(keepInViewport).observe(drawer);

  /* ---- 初始化：先恢复状态再应用位置（位置语义随收起/展开态而定） ---- */
  setCollapsed(readJSON(COL_KEY, false) === true);
  const p = readJSON(POS_KEY, null);
  if (p && typeof p.x === "number" && typeof p.y === "number") setPos(p.x, p.y, false);
  showTab(readJSON(TAB_KEY, "play"));

  window.__musicDrawer = { showTab, expand, collapse };
})();
