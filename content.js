(() => {
  // ===== 可調整的設定 =====
  const SHOW_AMBIGUOUS = true;   // 有中文，但看不出繁簡（例如「早安」）
  const SHOW_NO_TEXT = false;    // 只有圖片或影片、沒有文字
  const FILTER_REPLIES = false;  // 點開貼文後，是否也過濾主文和留言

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

  // ===== 判斷是否顯示 =====
  function shouldShow(raw) {
    const text = raw
      .replace(/https?:\/\/\S+/g, "")
      .replace(/@[\w.-]+/g, "")
      .trim();

    if (!text) return SHOW_NO_TEXT;
    // 含日文假名或韓文
    if (/[\u3041-\u3096\u30A1-\u30FA\uAC00-\uD7AF]/.test(text)) return false;
    // 沒有漢字
    if (!/\p{Script=Han}/u.test(text)) return false;

    let trad = 0;
    let simp = 0;
    for (const c of text) {
      if (TRAD.has(c)) trad++;
      else if (SIMP.has(c)) simp++;
    }
    if (trad === 0 && simp === 0) return SHOW_AMBIGUOUS;
    return trad > simp;
  }

  // ===== 開關按鈕與樣式 =====
  const KEY = "tc-filter-enabled";
  let enabled = localStorage.getItem(KEY) !== "off";

  const style = document.createElement("style");
  style.textContent = `
    [data-tc-hidden="1"] { display: none !important; }
    #tc-toggle {
      position: fixed; right: 16px; bottom: 80px; z-index: 99999;
      padding: 8px 14px; border: 0; border-radius: 20px;
      background: #1083fe; color: #fff; font-size: 14px; cursor: pointer;
    }`;
  document.head.append(style);

  const button = document.createElement("button");
  button.id = "tc-toggle";
  document.body.append(button);

  function updateButton() {
    button.textContent = enabled ? "繁中過濾 v3：開" : "繁中過濾 v3：關";
  }

  // ===== 尋找貼文外層 =====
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
      if (parent.querySelectorAll('[data-testid="likeBtn"]').length > 1) {
        return node;
      }
      if (!inner && parent.querySelector('[data-testid="postText"]')) {
        inner = parent;
      }
      node = parent;
    }
    return inner;
  }

  // ===== 掃描與過濾 =====
  function scan() {
    // 是否為點開後的單篇貼文頁
    const isThread = /^\/profile\/[^/]+\/post\/[^/]+\/?$/.test(location.pathname);

    const posts = new Set(
      document.querySelectorAll('[data-testid^="feedItem-by-"]')
    );

    if (!isThread || FILTER_REPLIES) {
      document.querySelectorAll('[data-testid="likeBtn"]').forEach((btn) => {
        const post = findPost(btn);
        if (post) posts.add(post);
      });
    }

    // 清除不該再隱藏的舊標記
    document.querySelectorAll("[data-tc-hidden]").forEach((el) => {
      if (!posts.has(el)) el.removeAttribute("data-tc-hidden");
    });

    posts.forEach((post) => {
      const el = post.querySelector('[data-testid="postText"]');
      const show = !enabled || shouldShow(el ? el.textContent : "");
      post.setAttribute("data-tc-hidden", show ? "0" : "1");
    });
  }

  button.addEventListener("click", () => {
    enabled = !enabled;
    localStorage.setItem(KEY, enabled ? "on" : "off");
    updateButton();
    scan();
  });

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

  updateButton();
  scan();
})();
