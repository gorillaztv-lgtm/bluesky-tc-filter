(() => {
  if (document.getElementById("tc-filter-host")) return; // 避免重複執行

  // ===== 設定 =====
  const STORE_KEY = "tc-filter-settings";
  const DEFAULTS = {
    enabled: true,         // 總開關
    foldMode: false,       // 摺疊成一行；關閉則完全隱藏
    langFilter: true,      // 只顯示繁體中文
    showAmbiguous: true,   // 顯示看不出繁簡的中文貼文
    showNoText: false,     // 顯示沒有文字的貼文
    nameCheck: true,       // 內文無法判斷時，參考使用者名稱
    filterReplies: true,   // 點開貼文後也過濾留言
    sortNew: true,         // 探索分頁依時間排序
    ageFilter: true,       // 過濾較舊的貼文
    ageDays: 10,           // 超過幾天視為舊貼文
    adFilter: true,        // 隱藏疑似廣告
    tagLimit: 6,           // 主題標籤達到幾個就視為廣告
    dupCheck: true,        // 標示看過的相同圖片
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

  function countChars(text) {
    let trad = 0;
    let simp = 0;
    for (const c of text) {
      if (TRAD.has(c)) trad++;
      else if (SIMP.has(c)) simp++;
    }
    return { trad, simp };
  }

  // ===== 尋找貼文外層與連結 =====
  // 首頁用 postText，點開後的貼文頁用 data-word-wrap
  const TEXT_SELECTOR = '[data-testid="postText"], [data-word-wrap="1"]';
  const FEED_SELECTOR = '[data-testid^="feedItem-by-"]';
  const KNOWN_SELECTOR = `${FEED_SELECTOR}, [data-testid^="postThreadItem-by-"]`;
  const SCREEN_SELECTOR = 'main, [role="main"], [data-testid$="Screen"]';

  function findPost(btn) {
    const known = btn.closest(KNOWN_SELECTOR);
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

  // 取得元素內第一個貼文連結，例如 /profile/abc/post/123
  function postPathIn(el) {
    const link = el.querySelector('a[href*="/post/"]');
    const match = link?.getAttribute("href").match(/\/profile\/[^/]+\/post\/[^/?#]+/);
    return match ? match[0] : "";
  }

  // 每篇貼文的識別碼，用來計數和記住展開狀態
  function postKey(post) {
    const path = postPathIn(post);
    if (path) return path;
    const el = post.querySelector(TEXT_SELECTOR);
    return el ? el.textContent.slice(0, 200) : "";
  }

  // 貼文 ID 內含發文時間，無法解讀時回傳 null
  function rkeyDate(rkey) {
    const alphabet = "234567abcdefghijklmnopqrstuvwxyz";
    if (!/^[2-7a-z]{13}$/.test(rkey || "")) return null;
    let n = 0n;
    for (const c of rkey) n = n * 32n + BigInt(alphabet.indexOf(c));
    return new Date(Number(n >> 10n) / 1000);
  }

  function postDate(post) {
    return rkeyDate(postPathIn(post).split("/")[4]);
  }

  // ===== 使用者名稱判斷 =====
  function authorName(post) {
    const path = postPathIn(post);
    if (!path) return "";
    // 依貼文連結找原作者，不會誤用轉發者的名稱
    const profile = path.split("/post/")[0];

    return [...post.querySelectorAll('a[href^="/profile/"]')]
      .filter((a) => a.getAttribute("href").replace(/\/$/, "") === profile)
      .filter((a) => !a.closest(TEXT_SELECTOR))
      .map((a) => a.textContent)
      .filter((t) => !/轉發|转发|repost/i.test(t))
      .join(" ")
      // 移除看不見的排版字元
      .replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "")
      // 移除 @abc.bsky.social 這類帳號，保留名稱中的 @TG帳號
      .replace(/@[\w-]+(?:\.[\w-]+)+/g, "")
      .trim();
  }

  function nameReason(post) {
    if (!settings.nameCheck) return "";
    const name = authorName(post);
    // 含日文假名或韓文的名稱不判斷
    if (/[\u3041-\u3096\u30A1-\u30FA\uAC00-\uD7AF]/.test(name)) return "";
    const { trad, simp } = countChars(name);
    return simp > trad ? "名稱為簡體中文" : "";
  }

  // ===== 語言判斷：回傳隱藏原因，空字串代表顯示 =====
  function languageReason(raw, post) {
    const text = raw
      .replace(/https?:\/\/\S+/g, "")
      .replace(/@[\w.-]+/g, "")
      .trim();

    if (!text) return settings.showNoText ? nameReason(post) : "沒有文字";
    if (/[\u3041-\u3096\u30A1-\u30FA]/.test(text)) return "日文";
    if (/[\uAC00-\uD7AF]/.test(text)) return "韓文";
    if (!/\p{Script=Han}/u.test(text)) return "非中文";

    const { trad, simp } = countChars(text);
    if (trad === 0 && simp === 0) {
      return settings.showAmbiguous ? nameReason(post) : "看不出繁簡";
    }
    if (trad > simp) return "";
    return trad === simp ? "繁簡混用" : "簡體中文";
  }

  // ===== 時間判斷 =====
  // 只用於首頁、搜尋、標籤、自訂動態和列表，不影響個人頁面和留言
  function isTimelinePage() {
    return /^\/(?:$|search|hashtag\/|profile\/[^/]+\/(?:feed|lists)\/)/.test(
      location.pathname
    );
  }

  function ageReason(post) {
    if (!settings.ageFilter || !isTimelinePage()) return "";
    const date = postDate(post);
    if (!date) return "";
    const days = (Date.now() - date.getTime()) / 86400000;
    return days > settings.ageDays ? `${Math.floor(days)} 天前的貼文` : "";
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

  // 是否含有 TG 帳號，傳入的文字需先經過 normalize
  function hasTelegramId(t) {
    return (
      // TG:abc123、TG@abc123、飛機：abc123
      /(?:^|[^a-z0-9])(?:tg|telegram)\s*[:@/]\s*@?[a-z0-9_]{4,}/.test(t) ||
      /(?:電報|电报|飛機|飞机)\s*[:@]\s*@?[a-z0-9_]{4,}/.test(t) ||
      // TG abc123：沒有符號時，帳號要含數字才算，減少誤判
      /(?:^|[^a-z0-9])(?:tg|telegram)\s*(?=[a-z_]*\d)[a-z0-9_]{5,}/.test(t) ||
      // TG同號、TG同名
      /(?:^|[^a-z0-9])(?:tg|telegram)\s*同[號号名]/.test(t)
    );
  }

  function adReason(text, el, post) {
    if (hasTelegramId(normalize(authorName(post)))) {
      return "疑似廣告（名稱含 TG 帳號）";
    }

    const t = normalize(text);
    if (hasTelegramId(t)) return "疑似廣告（內文含 TG 帳號）";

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

  function hideReason(post, isThread) {
    if (!settings.enabled) return "";
    const el = post.querySelector(TEXT_SELECTOR);
    // 貼文頁讀不到文字時只參考名稱，避免誤把留言全部隱藏
    if (!el && isThread) {
      return (
        (settings.adFilter ? adReason("", null, post) : "") ||
        (settings.langFilter ? nameReason(post) : "")
      );
    }

    const text = el ? el.textContent : "";
    return (
      keywordReason(text) ||
      (settings.adFilter ? adReason(text, el, post) : "") ||
      ageReason(post) ||
      (settings.langFilter ? languageReason(text, post) : "")
    );
  }

  // ===== 摺疊 =====
  const STATE = "data-tc-state"; // hidden／folded／expanded
  const LABEL = "data-tc-label";
  const DUP = "data-tc-dup";
  const SORTED = "data-tc-sorted";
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

  // ===== 探索分頁排序 =====
  // 只用 CSS 改變顯示順序，不搬動網頁元素，避免干擾 Bluesky
  const rowBatch = new WeakMap(); // 貼文列 → 載入批次
  let batchNo = 0;
  let mergeAll = false;

  function clearSort(container) {
    for (const child of container.children) child.style.removeProperty("order");
    container.removeAttribute(SORTED);
  }

  function isFollowingFeed(item) {
    if (item.closest('[data-testid*="ollowing"]')) return true;
    const tab = document.querySelector('[role="tab"][aria-selected="true"]');
    return /^(跟隨中|正在關注|正在关注|following)$/i.test(
      tab?.textContent.trim() || ""
    );
  }

  // 一列可能包含整串對話，以其中最新的貼文為準
  function rowTime(row) {
    const items = row.matches(FEED_SELECTOR)
      ? [row]
      : [...row.querySelectorAll(FEED_SELECTOR)];
    return Math.max(0, ...items.map((el) => postDate(el)?.getTime() || 0));
  }

  function sortFeed() {
    if (!settings.enabled || !settings.sortNew) {
      document.querySelectorAll(`[${SORTED}]`).forEach(clearSort);
      return;
    }
    // 離開首頁時保留原本順序，返回時才不會跳動
    if (location.pathname !== "/") return;

    // 只處理目前看得到的分頁
    const items = [...document.querySelectorAll(FEED_SELECTOR)].filter(
      (el) => el.getClientRects().length
    );
    if (items.length < 2 || isFollowingFeed(items[0])) return;

    // 找出包含所有貼文的列表
    const last = items[items.length - 1];
    let container = items[0].parentElement;
    while (container && !container.contains(last)) {
      container = container.parentElement;
    }
    if (!container || container === document.body) return;

    const children = [...container.children];
    const rows = children.filter(
      (el) => el.matches(FEED_SELECTOR) || el.querySelector(FEED_SELECTOR)
    );
    if (rows.length < 3) return;

    // 清除列表內部的舊排序
    document.querySelectorAll(`[${SORTED}]`).forEach((el) => {
      if (el !== container && container.contains(el)) clearSort(el);
    });

    // 在頂端時全部一起排；往下滑後，新載入的只排在後面，避免畫面跳動
    const newRows = rows.filter((row) => !rowBatch.has(row));
    const sortTogether =
      mergeAll ||
      newRows.length === rows.length ||
      (newRows.length > 0 && window.scrollY < 100);
    if (sortTogether || newRows.length) {
      batchNo++;
      (sortTogether ? rows : newRows).forEach((row) => rowBatch.set(row, batchNo));
    }
    mergeAll = false;

    const rank = new Map(
      rows
        .map((row, index) => ({
          row, index, batch: rowBatch.get(row), time: rowTime(row)
        }))
        .sort((a, b) => a.batch - b.batch || b.time - a.time || a.index - b.index)
        .map(({ row }, index) => [row, index + 1])
    );

    // 列表前後的其他元素維持在頭尾，穿插的推薦區塊跟著前一篇
    const lastIndex = children.indexOf(rows[rows.length - 1]);
    let current = 0;
    children.forEach((child, index) => {
      if (rank.has(child)) current = rank.get(child);
      const order = String(index > lastIndex ? rows.length + 1 : current);
      if (child.style.order !== order) child.style.order = order;
    });
    container.setAttribute(SORTED, "1");
  }

  // ===== 相同圖片 =====
  const imageJobs = new Map();   // 圖片識別碼 → 比對結果
  const imageQueue = [];
  const dupData = new WeakMap(); // 貼文外層 → 相同圖片的貼文
  let activeJobs = 0;

  const postIdOf = (key) => key.split("/").slice(0, 2).join("/");

  function imageRoot(img) {
    const known = img.closest(KNOWN_SELECTOR);
    if (known) return known;
    let node = img.parentElement;
    while (node && node !== document.body && !node.matches(SCREEN_SELECTOR)) {
      const count = node.querySelectorAll('[data-testid="likeBtn"]').length;
      if (count === 1) return node;
      if (count > 1) return null;
      node = node.parentElement;
    }
    return null;
  }

  function imageInfo(img, postId) {
    // 圖片網址本身含有發文帳號的 DID 和圖片 CID
    const match = img.src.match(
      /\/img\/feed_(?:thumbnail|fullsize)\/(?:plain\/)?(did:[^/]+)\/([^/@?]+)/
    );
    if (!match) return null;

    // 略過外部連結的預覽圖
    const link = img.closest("a[href]");
    if (link && /^https?:/.test(link.getAttribute("href"))) return null;

    const root = imageRoot(img);
    if (!root) return null;

    // 從圖片往外找最近的貼文連結，引用貼文會對應到被引用的那篇
    let path = "";
    for (let node = img.parentElement; node; node = node.parentElement) {
      path = postPathIn(node);
      if (path || node === root) break;
    }
    if (!path && postId && isMainPost(root, postId)) {
      path = location.pathname.replace(/\/$/, "");
    }
    if (!path) return null;

    const rkey = path.split("/")[4];
    return { root, path, url: img.src, key: `${match[1]}/${rkey}/${match[2]}` };
  }

  async function runJob(job) {
    try {
      const reply = await chrome.runtime.sendMessage({
        type: "check", key: job.key, path: job.path, url: job.url
      });
      for (const m of reply?.matches || []) {
        job.matches.set(postIdOf(m.key), m);
        // 讓先前出現的那篇也同步標示
        const other = imageJobs.get(m.key);
        if (other) {
          other.matches.set(postIdOf(job.key), { key: job.key, path: job.path });
        }
      }
      if (job.matches.size) scheduleScan();
    } catch {
      // 擴充功能重新載入後，舊頁面需要重新整理才能繼續比對
    }
  }

  function pumpQueue() {
    while (activeJobs < 3 && imageQueue.length) {
      activeJobs++;
      runJob(imageQueue.shift()).finally(() => {
        activeJobs--;
        pumpQueue();
      });
    }
  }

  function scanImages(postId) {
    const groups = new Map();

    if (settings.enabled && settings.dupCheck) {
      document.querySelectorAll('img[src*="/img/feed_"]').forEach((img) => {
        const info = imageInfo(img, postId);
        if (!info) return;
        // 被過濾的貼文不比對，也不記錄
        const state = info.root.getAttribute(STATE);
        if (state === "folded" || state === "hidden") return;

        let job = imageJobs.get(info.key);
        if (!job) {
          job = { key: info.key, path: info.path, url: info.url, matches: new Map() };
          imageJobs.set(info.key, job);
          imageQueue.push(job);
        }
        if (!job.matches.size) return;

        const group = groups.get(info.root) || { self: new Map(), others: new Map() };
        group.self.set(postIdOf(job.key), job);
        job.matches.forEach((m, id) => group.others.set(id, m));
        groups.set(info.root, group);
      });
    }

    document.querySelectorAll(`[${DUP}]`).forEach((el) => {
      if (!groups.has(el)) el.removeAttribute(DUP);
    });
    groups.forEach((group, root) => {
      dupData.set(root, group);
      root.setAttribute(DUP, `⧉ 相同圖片：看過 ${group.others.size} 篇其他貼文`);
    });

    pumpQueue();
  }

  function formatTime(rkey) {
    const date = rkeyDate(rkey);
    return date
      ? date.toLocaleString("zh-TW", { dateStyle: "short", timeStyle: "short" })
      : "時間不明";
  }

  // ===== 掃描 =====
  function scan() {
    // 是否為點開後的單篇貼文頁
    const match = location.pathname.match(/^\/profile\/[^/]+\/post\/([^/]+)\/?$/);
    const postId = match ? match[1] : null;

    const feedPosts = new Set(document.querySelectorAll(FEED_SELECTOR));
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

    scanImages(postId);
    sortFeed();
    updateButton();
  }

  function rescanAll() {
    results.clear();
    scan();
  }

  let scanTimer = null;
  function scheduleScan() {
    if (scanTimer) return;
    scanTimer = setTimeout(() => {
      scanTimer = null;
      scan();
    }, 150);
  }

  // 點擊頂端摺疊列或底部的相同圖片列，並阻止 Bluesky 開啟貼文
  window.addEventListener("click", (e) => {
    const post = e.target;
    if (!(post instanceof Element)) return;

    const state = post.getAttribute(STATE);
    const rect = post.getBoundingClientRect();
    const onTopBar =
      state === "folded" ||
      (state === "expanded" && e.clientY - rect.top <= BAR_HEIGHT);
    const onDupBar =
      !onTopBar && post.hasAttribute(DUP) && rect.bottom - e.clientY <= BAR_HEIGHT;
    if (!onTopBar && !onDupBar) return;

    e.preventDefault();
    e.stopImmediatePropagation();

    if (onDupBar) {
      showDuplicates(dupData.get(post));
      return;
    }
    const key = postKey(post);
    if (state === "folded") expanded.add(key);
    else expanded.delete(key);
    scan();
  }, true);

  // ===== 頁面樣式 =====
  const pageStyle = document.createElement("style");
  pageStyle.textContent = `
    [${SORTED}] {
      display: flex !important;
      flex-direction: column !important;
    }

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
    [${DUP}]:not([${STATE}="folded"]) {
      position: relative !important;
      padding-bottom: ${BAR_HEIGHT + 6}px !important;
    }

    [${STATE}="folded"]::before,
    [${STATE}="expanded"]::before,
    [${DUP}]:not([${STATE}="folded"])::after {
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
    [${STATE}="folded"]::before,
    [${STATE}="expanded"]::before { content: attr(${LABEL}); }
    [${STATE}="expanded"]::before {
      position: absolute;
      top: 0; left: 0; right: 0;
      z-index: 1;
    }
    [${DUP}]:not([${STATE}="folded"])::after {
      content: attr(${DUP});
      position: absolute;
      bottom: 0; left: 0; right: 0;
      z-index: 1;
      color: #1083fe;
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
      .note { color: #687684; font-size: 12px; margin: 6px 0; }
      .item {
        display: block; padding: 8px 0; border-top: 1px solid #8884;
        color: #1083fe; text-decoration: none; overflow-wrap: anywhere;
      }
      label { display: flex; align-items: center; gap: 8px; padding: 6px 0; }
      input[type="checkbox"] { width: 18px; height: 18px; flex: none; }
      input[type="number"] { width: 72px; padding: 4px; font-size: 16px; }
      textarea {
        width: 100%; height: 96px; padding: 8px;
        font-size: 16px; resize: vertical;
      }
      hr { border: 0; border-top: 1px solid #8884; margin: 8px 0; }
      .close, .minor {
        width: 100%; margin-top: 10px; padding: 8px; border: 0;
        border-radius: 8px; background: #1083fe; color: #fff;
        font-size: 14px; cursor: pointer;
      }
      .minor { margin-top: 4px; background: #687684; }`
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

  function numberInput(key, max) {
    const input = make("input", {
      type: "number", min: "1", max: String(max), value: settings[key]
    });
    input.addEventListener("change", () => {
      const n = Math.round(Number(input.value)) || DEFAULTS[key];
      settings[key] = Math.min(max, Math.max(1, n));
      input.value = settings[key];
      saveSettings();
      rescanAll();
    });
    return input;
  }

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

  const resortButton = make("button", {
    className: "minor", textContent: "全部重新排序並回到頂端"
  });
  resortButton.addEventListener("click", () => {
    mergeAll = true;
    panel.hidden = true;
    window.scrollTo(0, 0);
    scan();
  });

  const clearButton = make("button", {
    className: "minor", textContent: "清除圖片紀錄"
  });
  clearButton.addEventListener("click", async () => {
    try {
      const reply = await chrome.runtime.sendMessage({ type: "clear" });
      if (!reply?.ok) throw new Error(reply?.error);
      imageQueue.length = 0;
      imageJobs.clear();
      clearButton.textContent = "已清除";
      scan();
    } catch {
      clearButton.textContent = "清除失敗，請重新整理頁面";
    }
    setTimeout(() => { clearButton.textContent = "清除圖片紀錄"; }, 2000);
  });

  const closeButton = make("button", { className: "close", textContent: "關閉面板" });
  const panel = make("div", { className: "panel", hidden: true },
    make("div", { className: "title", textContent: "繁中過濾 v6.3.1" }),
    checkbox("enabled", "啟用過濾"),
    checkbox("foldMode", "摺疊成一行（關閉則完全隱藏）"),
    make("hr"),
    checkbox("langFilter", "只顯示繁體中文"),
    checkbox("showAmbiguous", "顯示看不出繁簡的貼文"),
    checkbox("showNoText", "顯示沒有文字的貼文"),
    checkbox("nameCheck", "無法判斷時參考使用者名稱"),
    checkbox("filterReplies", "點開貼文後也過濾留言"),
    make("hr"),
    checkbox("sortNew", "探索分頁由新到舊排序"),
    resortButton,
    checkbox("ageFilter", "過濾較舊的貼文"),
    make("label", {}, "超過", numberInput("ageDays", 3650), "天視為舊貼文"),
    make("hr"),
    checkbox("adFilter", "隱藏疑似廣告（含 TG 帳號）"),
    make("label", {}, "主題標籤達到", numberInput("tagLimit", 50), "個視為廣告"),
    make("hr"),
    checkbox("dupCheck", "標示看過的相同圖片"),
    clearButton,
    make("hr"),
    make("div", { textContent: "封鎖關鍵字" }),
    keywordInput,
    closeButton
  );

  // 相同圖片清單
  const dupPanel = make("div", { className: "panel", hidden: true });

  function showDuplicates(group) {
    if (!group) return;
    const items = new Map();
    group.others.forEach((m, id) => items.set(id, { ...m, self: false }));
    group.self.forEach((m, id) => {
      items.set(id, { key: m.key, path: m.path, self: true });
    });

    const rows = [...items.values()]
      .map((m) => ({ ...m, rkey: m.key.split("/")[1] }))
      .sort((a, b) => (a.rkey < b.rkey ? -1 : a.rkey > b.rkey ? 1 : 0))
      .map((m) => make("a", {
        className: "item",
        href: m.path,
        target: "_blank",
        rel: "noopener",
        textContent:
          `${formatTime(m.rkey)}　@${m.path.split("/")[2]}${m.self ? "（這篇）" : ""}`
      }));

    const close = make("button", { className: "close", textContent: "關閉" });
    close.addEventListener("click", () => { dupPanel.hidden = true; });
    dupPanel.replaceChildren(
      make("div", { className: "title", textContent: "相同圖片" }),
      make("div", {
        className: "note",
        textContent: "由早到晚排列，只包含你瀏覽過的貼文，最早的不一定是原作者。"
      }),
      ...rows,
      close
    );
    panel.hidden = true;
    dupPanel.hidden = false;
  }

  const button = make("button", { className: "toggle" });
  button.addEventListener("click", () => {
    dupPanel.hidden = true;
    panel.hidden = !panel.hidden;
  });
  closeButton.addEventListener("click", () => { panel.hidden = true; });
  root.append(uiStyle, panel, dupPanel, button);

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
  new MutationObserver(scheduleScan).observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true
  });
})();