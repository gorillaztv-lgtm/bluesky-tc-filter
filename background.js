// 計算圖片指紋，並與看過的圖片比對
const STORE = "tc-images";
const MAX_RECORDS = 5000; // 最多記住幾張圖片
const MAX_DISTANCE = 24;  // 256 個特徵中最多可有幾個不同，越小越嚴格

let records = new Map();
let loading = null;
let saveTimer = null;

function toWords(hash) {
  return hash ? hash.match(/.{8}/g).map((s) => parseInt(s, 16)) : null;
}

function load() {
  loading ??= chrome.storage.local.get(STORE).then((data) => {
    records = new Map(
      (data[STORE] || []).map(([key, path, hash]) => [
        key,
        { key, path, hash, words: toWords(hash) }
      ])
    );
  });
  return loading;
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const rows = [...records.values()].map((r) => [r.key, r.path, r.hash]);
    chrome.storage.local.set({ [STORE]: rows }).catch(console.error);
  }, 1000);
}

// 縮成 17×16 灰階，比較左右相鄰像素的明暗，得到 256 位元指紋
async function hashImage(url) {
  if (!url.startsWith("https://cdn.bsky.app/")) throw new Error("網址不符");
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);

  const bitmap = await createImageBitmap(await response.blob(), {
    resizeWidth: 17,
    resizeHeight: 16,
    resizeQuality: "high"
  });
  const context = new OffscreenCanvas(17, 16).getContext("2d");
  context.drawImage(bitmap, 0, 0);
  bitmap.close();

  const { data } = context.getImageData(0, 0, 17, 16);
  const gray = [];
  for (let i = 0; i < data.length; i += 4) {
    gray.push(data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114);
  }

  // 幾乎純色的圖片容易誤判，不做相似比對
  const mean = gray.reduce((a, b) => a + b, 0) / gray.length;
  const variance =
    gray.reduce((sum, v) => sum + (v - mean) ** 2, 0) / gray.length;
  if (variance < 64) return "";

  let bits = "";
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      bits += gray[y * 17 + x] > gray[y * 17 + x + 1] ? "1" : "0";
    }
  }
  return bits.match(/.{4}/g).map((b) => parseInt(b, 2).toString(16)).join("");
}

function distance(a, b) {
  let total = 0;
  for (let i = 0; i < a.length; i++) {
    let n = (a[i] ^ b[i]) >>> 0;
    while (n) {
      n &= n - 1;
      total++;
    }
  }
  return total;
}

// key 格式：帳號 DID/貼文 ID/圖片 CID
const postOf = (key) => key.split("/").slice(0, 2).join("/");
const cidOf = (key) => key.split("/")[2];

async function checkImage({ key, path, url }) {
  await load();

  let current = records.get(key);
  if (!current) {
    let hash = null;
    try {
      hash = await hashImage(url);
    } catch (error) {
      console.warn("無法計算圖片指紋", error);
    }
    current = { key, path, hash: hash || "", words: toWords(hash) };

    // 計算失敗的不儲存，下次再試
    if (hash !== null) {
      records.set(key, current);
      while (records.size > MAX_RECORDS) {
        records.delete(records.keys().next().value);
      }
      scheduleSave();
    }
  }

  const matches = [];
  for (const other of records.values()) {
    if (postOf(other.key) === postOf(key)) continue;
    const same =
      cidOf(other.key) === cidOf(key) ||
      (current.words && other.words &&
        distance(current.words, other.words) <= MAX_DISTANCE);
    if (same) matches.push({ key: other.key, path: other.path });
  }
  return { matches };
}

async function clearRecords() {
  await load();
  clearTimeout(saveTimer);
  records.clear();
  await chrome.storage.local.remove(STORE);
  return { ok: true };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  let task = null;
  if (message?.type === "check") task = checkImage(message);
  if (message?.type === "clear") task = clearRecords();
  if (!task) return false;

  task.then(sendResponse, (error) => sendResponse({ error: String(error) }));
  return true; // 稍後才回覆
});