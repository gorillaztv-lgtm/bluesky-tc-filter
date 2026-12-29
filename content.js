(() => {
  if (document.getElementById("tc-filter-host")) return; // 避免重複執行

  // ===== 設定 =====
  const STORE_KEY = "tc-filter-settings";
  const DEFAULTS = {
    enabled: true,         // 總開關
    foldMode: true,        // 摺疊成一行；關閉則完全隱藏
    langFilter: true,      // 只顯示繁體中文
    showAmbiguous: true,   // 顯示看不出繁簡的中文貼文
    showNoText: false,     // 顯示沒有文字的貼文
    filterReplies: false,  // 點開貼文後也過濾留言
    adFilter: true,        // 隱藏疑似廣告
    tagLimit: 6,           // 主題標籤達到幾個就視為廣告
    keywords: ""           // 封鎖關鍵字，一行一個
  };

  function loadSettings() {
    try {
      return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(STORE_KEY) || "{}") };
    } catch {
      return { ...DEFAULTS };
    }
  }

  function saveSettings() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(settings));
    } catch {
      // 無法儲存時，設定只在這次瀏覽有效
    }
  }

  const settings = loadSettings();

  // ===== 自動建立繁簡字表 =====
  function charsOf(encoding, leadFrom, leadTo, trailRanges) {
    const bytes = [];
    for (let lead = leadFrom; lead <= leadTo; lead++) {
      for (const [from, to] of trailRanges) {
        for (let trail = from; trail <= to; trail++) bytes.push(lead, trail);
      }
    }
    const text = new TextDecoder(encoding).decode(new Uint8Array(bytes));
    return new Set(text.match(/\p{Script=Han}/gu) || []);
  }

  const BIG5_TRAIL = [[0x40, 0x7e], [0xa1, 0xfe]];
  const gb = charsOf("gb2312", 0xb0, 0xf7, [[0xa1, 0xfe]]);
  const big5Common = new Set([
    ...charsOf("big5", 0xa4, 0xc5, BIG5_TRAIL),
    ...charsOf("big5", 0xc6, 0xc6, [[0x40, 0x7e]])
  ]);
  const big5Rare = charsOf("big5", 0xc9, 0xf9, BIG5_TRAIL);

  // 繁體專用：Big5 常用字有，GB2312 沒有
  const TRAD = new Set([...big5Common].filter((c) => !gb.has(c)));
  // 簡體專用：GB2312 有，Big5 沒有
  const SIMP = new Set(
    [...gb].filter((c) => !big5Common.has(c) && !big5Rare.has(c))
  );
  // Big5 也有收錄，但通常只在簡體中使用的字
  for (const c of "个万与无机体听号党礼胜从价网灯怜适种亏优忧么") SIMP.add(c);
  // 香港繁體也常用，不當成簡體
  SIMP.delete("着");

  // ===== 語言判斷：回傳隱藏原因，空字串代表顯示 =====
  function languageReason(raw) {
    const text = raw
      .replace(/https?:\/\/\S+/g, "")
      .replace(/@[\w.-]+/g, "")
      .trim();

    if (!text) return settings.showNoText ? "" : "沒有文字";
    if (/[\u3041-\u3096\u30A1-\u30FA]/.test(text)) return "日文";
    if (/[\uAC00-\uD7AF]/.test(text)) return "韓文";
    if (!/\p{Script=Han}/u.test(text)) return "非中文";

    let trad = 0;
    let simp = 0;
    for (const c of text) {
      if (TRAD.has(c)) trad++;
      else if (SIMP.has(c)) simp++;
    }
    if (trad === 0 && simp === 0) {
      return settings.showAmbiguous ? "" : "看不出繁簡";
    }
    if (trad > simp) return "";
    return trad === simp ? "繁簡混用" : "簡體中文";
  }

  // ===== 關鍵字與廣告判斷 =====
  const normalize = (s) => s.normalize("NFKC").toLowerCase();
  let keywordList = [];

  function updateKeywords() {
    keywordList = String(settings.keywords)
      .split(/[\n,，、]/)
      .map((s) => normalize(s.trim()))
      .filter(Boolean);
  }

  function keywordReason(text) {
    if (!keywordList.length) return "";
    const t = normalize(text);
    const found = keywordList.find((k) => t.includes(k));
    return found ? `關鍵字「${found}」` : "";
  }

  function adReason(text, el) {
    const t = normalize(text);

    // 主題標籤過多
    const tags = t.match(/#[^\s#]+/gu) || [];
    if (tags.length >= settings.tagLimit) {
      return `疑似廣告（${tags.length} 個標籤）`;
    }

    // 群組邀請連結
    const links = el
      ? [...el.querySelectorAll("a[href]")].map((a) => a.href).join(" ")
      : "";
    if (/(^|[\s/.])(t\.me|telegram\.me|line\.me|lin\.ee)\//i.test(`${t} ${links}`)) {
      return "疑似廣告（群組連結）";
    }

    // Telegram 導流用語
    if (
      /\btg\s*群|飛機群|飞机群/.test(t) ||
      (/telegram|電報|电报/.test(t) &&
        /群|頻道|频道|完整版|私訊|私信|加入/.test(t))
    ) {
      return "疑似廣告（Telegram 導流）";
    }
    return "";
  }

  // 首頁用 postText，點開後的貼文頁用 data-word-wrap
  const TEXT_SELECTOR = '[data-testid="postText"], [data-word-wrap="1"]';

  function hideReason(post, isThread) {
    if (!settings.enabled) return "";
    const el = post.querySelector(TEXT_SELECTOR);
    // 貼文頁讀不到文字時一律顯示，避免誤把留言全部隱藏
    if (!el && isThread) return "";

    const text = el ? el.textContent : "";
    return (
      keywordReason(text) ||
      (settings.adFilter ? adReason(text, el) : "") ||
      (settings.langFilter ? languageReason(text) : "")
    );
  }

  // ===== 尋找貼文外層 =====
  const SCREEN_SELECTOR = 'main, [role="main"], [data-testid$="Screen"]';

  function findPost(btn) {
    const known = btn.closest(
      '[data-testid^="feedItem-by-"], [data-testid^="postThreadItem-by-"]'
    );
    if (known) return known;

    // 往上層找，直到再上一層會包含其他貼文為止
    let inner = null;
    let node = btn;
    while (node.parentElement && node.parentElement !== document.body) {
      const parent = node.parentElement;
      // 已經到整個頁面的範圍，不可再往上
      if (parent.matches(SCREEN_SELECTOR)) return inner;
      if (parent.querySelectorAll('[data-testid="likeBtn"]').length > 1) {
        return node;
      }
      if (!inner && parent.querySelector(TEXT_SELECTOR)) inner = parent;
      node = parent;
    }
    return inner;
  }

  // 判斷是否為目前點開的主文
  function isMainPost(post, postId) {
    // 主文的按讚、轉發名單連結會包含目前貼文的 ID
    if (post.querySelector(`a[href*="/post/${CSS.escape(postId)}/"]`)) return true;

    // 留言會有連到自己的時間連結，主文通常沒有
    const ids = [...post.querySelectorAll('a[href*="/post/"]')]
      .map((a) => a.getAttribute("href").match(/\/post\/([^/?#]+)/)?.[1])
      .filter(Boolean);
    return ids.length === 0 || ids[0] === postId;
  }

  // 每篇貼文的識別碼，用來計數和記住展開狀態
  function postKey(post) {
    const link = post.querySelector('a[href*="/post/"]');
    const match = link?.getAttribute("href").match(/\/profile\/[^/]+\/post\/[^/?#]+/);
    if (match) return match[0];
    const el = post.querySelector(TEXT_SELECTOR);
    return el ? el.textContent.slice(0, 200) : "";
  }

  // ===== 掃描、摺疊與計數 =====
  const STATE = "data-tc-state"; // hidden／folded／expanded
  const LABEL = "data-tc-label";
  const BAR_HEIGHT = 32;
  const results = new Map();     // 貼文識別碼 → 是否被過濾
  const expanded = new Set();    // 使用者手動展開的貼文

  function clearMark(post) {
    post.removeAttribute(STATE);
    post.removeAttribute(LABEL);
  }

  function applyMark(post, reason, key) {
    if (!reason) {
      clearMark(post);
    } else if (!settings.foldMode) {
      post.setAttribute(STATE, "hidden");
      post.removeAttribute(LABEL);
    } else if (expanded.has(key)) {
      post.setAttribute(STATE, "expanded");
      post.setAttribute(LABEL, `▼ 點此收合：${reason}`);
    } else {
      post.setAttribute(STATE, "folded");
      post.setAttribute(LABEL, `▶ 已隱藏：${reason}`);
    }
  }

  function scan() {
    // 是否為點開後的單篇貼文頁
    const match = location.pathname.match(/^\/profile\/[^/]+\/post\/([^/]+)\/?$/);
    const postId = match ? match[1] : null;

    const feedPosts = new Set(
      document.querySelectorAll('[data-testid^="feedItem-by-"]')
    );
    const posts = new Set(feedPosts);

    if (!postId || settings.filterReplies) {
      document.querySelectorAll('[data-testid="likeBtn"]').forEach((btn) => {
        const post = findPost(btn);
        if (!post) return;
        // 主文是使用者自己點開的，不過濾
        if (postId && !feedPosts.has(post) && isMainPost(post, postId)) return;
        posts.add(post);
      });
    }

    // 清除不該再隱藏的舊標記
    document.querySelectorAll(`[${STATE}]`).forEach((el) => {
      if (!posts.has(el)) clearMark(el);
    });

    posts.forEach((post) => {
      const isThread = Boolean(postId) && !feedPosts.has(post);
      const reason = hideReason(post, isThread);
      const key = postKey(post);
      applyMark(post, reason, key);
      if (key) results.set(key, Boolean(reason));
    });

    updateButton();
  }

  function rescanAll() {
    results.clear();
    scan();
  }

  // 點擊摺疊列：展開或收合，並阻止 Bluesky 開啟貼文
  window.addEventListener("click", (e) => {
    const post = e.target;
    if (!(post instanceof Element)) return;

    const state = post.getAttribute(STATE);
    if (state !== "folded" && state !== "expanded") return;
    // 展開後，只有點頂端那一行才會收合
    if (
      state === "expanded" &&
      e.clientY - post.getBoundingClientRect().top > BAR_HEIGHT
    ) return;

    e.preventDefault();
    e.stopImmediatePropagation();
    const key = postKey(post);
    if (state === "folded") expanded.add(key);
    else expanded.delete(key);
    scan();
  }, true);

  // ===== 頁面樣式 =====
  const pageStyle = document.createElement("style");
  pageStyle.textContent = `
    [${STATE}="hidden"] { display: none !important; }

    [${STATE}="folded"] {
      display: block !important;
      min-height: 0 !important;
      padding: 0 !important;
      cursor: pointer !important;
    }
    [${STATE}="folded"] > * { display: none !important; }

    [${STATE}="expanded"] {
      position: relative !important;
      padding-top: ${BAR_HEIGHT + 6}px !important;
    }

    [${STATE}="folded"]::before,
    [${STATE}="expanded"]::before {
      content: attr(${LABEL});
      display: block;
      box-sizing: border-box;
      height: ${BAR_HEIGHT}px;
      padding: 0 16px;
      overflow: hidden;
      white-space: nowrap;
      text-overflow: ellipsis;
      font: 13px/${BAR_HEIGHT}px system-ui, sans-serif;
      color: #687684;
      background: #8881;
      cursor: pointer;
    }
    [${STATE}="expanded"]::before {
      position: absolute;
      top: 0; left: 0; right: 0;
      z-index: 1;
    }
    [${STATE}="folded"]:hover::before { background: #8883; }
  `;
  document.head.append(pageStyle);

  // ===== 按鈕與設定面板 =====
  const host = document.createElement("div");
  host.id = "tc-filter-host";
  // 放在 body 外面，避免觸發自己的掃描
  document.documentElement.append(host);
  const root = host.attachShadow({ mode: "open" });

  // 避免在面板打字時觸發 Bluesky 的快速鍵
  for (const type of ["keydown", "keyup", "keypress"]) {
    host.addEventListener(type, (e) => e.stopPropagation());
  }

  function make(tag, props = {}, ...children) {
    const el = Object.assign(document.createElement(tag), props);
    el.append(...children);
    return el;
  }

  const uiStyle = make("style", {
    textContent: `
      * { box-sizing: border-box; font-family: system-ui, sans-serif; }
      .toggle {
        position: fixed; right: 16px; bottom: 80px; z-index: 99999;
        padding: 8px 14px; border: 0; border-radius: 20px;
        background: #1083fe; color: #fff; font-size: 14px; cursor: pointer;
      }
      .toggle.off { background: #687684; }
      .panel {
        position: fixed; right: 16px; bottom: 126px; z-index: 99999;
        width: min(320px, calc(100vw - 32px));
        max-height: calc(100vh - 150px); overflow-y: auto;
        padding: 16px; border: 1px solid #8886; border-radius: 12px;
        color-scheme: light dark; background: Canvas; color: CanvasText;
        box-shadow: 0 4px 20px #0004; font-size: 14px;
      }
      .panel[hidden] { display: none; }
      .title { font-size: 16px; font-weight: 700; margin-bottom: 8px; }
      label { display: flex; align-items: center; gap: 8px; padding: 6px 0; }
      input[type="checkbox"] { width: 18px; height: 18px; flex: none; }
      input[type="number"] { width: 64px; padding: 4px; font-size: 16px; }
      textarea {
        width: 100%; height: 96px; padding: 8px;
        font-size: 16px; resize: vertical;
      }
      hr { border: 0; border-top: 1px solid #8884; margin: 8px 0; }
      .close {
        width: 100%; margin-top: 10px; padding: 8px; border: 0;
        border-radius: 8px; background: #1083fe; color: #fff;
        font-size: 14px; cursor: pointer;
      }`
  });

  function checkbox(key, text) {
    const input = make("input", { type: "checkbox", checked: settings[key] });
    input.addEventListener("change", () => {
      settings[key] = input.checked;
      saveSettings();
      rescanAll();
    });
    return make("label", {}, input, text);
  }

  const tagInput = make("input", {
    type: "number", min: "1", max: "50", value: settings.tagLimit
  });
  tagInput.addEventListener("change", () => {
    const n = Math.round(Number(tagInput.value)) || DEFAULTS.tagLimit;
    settings.tagLimit = Math.min(50, Math.max(1, n));
    tagInput.value = settings.tagLimit;
    saveSettings();
    rescanAll();
  });

  const keywordInput = make("textarea", {
    value: settings.keywords,
    placeholder: "一行一個，例如：\n抽獎\n#廣告"
  });
  let keywordTimer = null;
  keywordInput.addEventListener("input", () => {
    clearTimeout(keywordTimer);
    keywordTimer = setTimeout(() => {
      settings.keywords = keywordInput.value;
      saveSettings();
      updateKeywords();
      rescanAll();
    }, 400);
  });

  const closeButton = make("button", { className: "close", textContent: "關閉面板" });
  const panel = make("div", { className: "panel", hidden: true },
    make("div", { className: "title", textContent: "繁中過濾 v5" }),
    checkbox("enabled", "啟用過濾"),
    checkbox("foldMode", "摺疊成一行（關閉則完全隱藏）"),
    make("hr"),
    checkbox("langFilter", "只顯示繁體中文"),
    checkbox("showAmbiguous", "顯示看不出繁簡的貼文"),
    checkbox("showNoText", "顯示沒有文字的貼文"),
    checkbox("filterReplies", "點開貼文後也過濾留言"),
    make("hr"),
    checkbox("adFilter", "隱藏疑似廣告"),
    make("label", {}, "主題標籤達到", tagInput, "個視為廣告"),
    make("hr"),
    make("div", { textContent: "封鎖關鍵字" }),
    keywordInput,
    closeButton
  );

  const button = make("button", { className: "toggle" });
  button.addEventListener("click", () => { panel.hidden = !panel.hidden; });
  closeButton.addEventListener("click", () => { panel.hidden = true; });
  root.append(uiStyle, panel, button);

  function updateButton() {
    let count = 0;
    for (const hidden of results.values()) if (hidden) count++;
    button.textContent = settings.enabled ? `已隱藏 ${count} 篇` : "過濾已關閉";
    button.classList.toggle("off", !settings.enabled);
  }

  // ===== 啟動 =====
  updateKeywords();
  scan();

  // 頁面載入新內容時重新掃描
  let timer = null;
  new MutationObserver(() => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      scan();
    }, 150);
  }).observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true
  });
})();