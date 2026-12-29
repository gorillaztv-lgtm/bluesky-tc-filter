# Bluesky 只看繁體中文

Chrome 擴充功能，在 bsky.app 上隱藏非繁體中文的貼文。

## 功能

- 隱藏簡體中文、日文、韓文及其他外語貼文
- 右下角按鈕可隨時開關
- 所有判斷都在瀏覽器內完成，不會傳送任何資料

## 安裝

1. 點 **Code** → **Download ZIP**，然後解壓縮
2. 開啟 `chrome://extensions`
3. 開啟右上角的「開發人員模式」
4. 點「載入未封裝項目」，選擇含有 `manifest.json` 的資料夾
5. 重新整理 bsky.app

## 設定

修改 `content.js` 開頭的選項：

| 選項 | 預設 | 說明 |
|---|---|---|
| `SHOW_AMBIGUOUS` | `true` | 顯示無法分辨繁簡的中文貼文 |
| `SHOW_NO_TEXT` | `false` | 顯示沒有文字的貼文 |

## 已知限制

- 短句或繁簡混用的貼文可能誤判
- Bluesky 改版後，可能需要更新頁面選擇器

本專案與 Bluesky 官方無關。