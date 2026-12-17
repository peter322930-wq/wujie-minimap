# Wujie Minimap 隨身小地圖

基岩版伺服器用的小地圖。
玩家不用裝任何東西，進伺服器打 `/m` 就會在右上角看到。

![小地圖畫面](docs/screenshot.png)

我在自己的麥塊伺服器想要一個像 Java 版 Xaero 那種小地圖。
可是基岩版不能裝客戶端模組，所以這個是用伺服器腳本加資源包硬做出來的。

我是大學生，不會寫程式，這個是用 vibe coding 做的（Claude）。
前面試了好幾次畫面都是壞的，踩到的坑我都記在 [docs/HOW_IT_WORKS.md](docs/HOW_IT_WORKS.md)，想做類似東西的人可以看。

## 會顯示什麼

- 周圍大概 32 格的俯視地形，一個點就是一格方塊，房子、路、田看得出來
- 紅色箭頭是你自己，會跟著你面向的方向轉
- 橘點是怪，綠色小十字是動物，黃點是村民，青色是馴服的寵物，白底藍框是其他玩家
- 旁邊的文字有座標、面向、維度和生態域、附近幾隻怪
- 有給結構資料的話會畫黃色小房子，還會寫「村莊 東南 66格」這種

## 怎麼裝

1. 到 [Releases](https://github.com/peter322930-wq/wujie-minimap/releases) 下載 `.mcaddon`，或直接把 `packs` 裡兩個資料夾放進伺服器。
2. 行為包和資源包都要在世界裡啟用。
3. 伺服器記得要求玩家下載資源包（`texturepack-required=true`）。沒有資源包的人打 `/m` 只會看到一大串怪字。
4. 重開伺服器，進遊戲打 `/m`。

我只在 BDS 1.26.70、電腦版 1920×1080 試過。
手機和其他介面大小我還沒看過，不確定位置對不對。

## 指令和設定

| 做什麼 | 怎麼做 |
|---|---|
| 開關小地圖 | `/m` 或 `/map`，預設是關的，每個人自己開 |
| 畫面小一點、大一點 | `/tag @s add mm_small`、`/tag @s add mm_large` |
| 看遠一點 | `/tag @s add mm_z2`（一個點 2 格）、`mm_z4`（一個點 4 格） |
| 地圖像素數 | `mm_s49`、`mm_s81`，預設 65 |
| 把某種生物當成首領 | 給牠 tag `mm_boss` |
| 主控台看狀態 | `scriptevent mm:status` |
| 清掉地形快取 | `scriptevent mm:clear` |

固定的據點可以寫在 `scripts/minimap.js` 的 `POIS` 裡。

## 結構資料（可以不用）

腳本自己找不到結構，穩定版的 API 沒有這個功能。
我的做法是另外用程式掃世界存檔，再把結果送進執行中的伺服器，不用重開。

`tools/push_structs.py` 就是送資料的那支，吃這種格式的 JSON：

```json
[{"d": 0, "x": 100, "z": -200, "n": "村莊"}]
```

`d` 是維度，0 主世界、1 地獄、2 終界。
掃世界存檔的程式不在這個 repo 裡，你要自己準備這份 JSON。
沒有結構資料也沒關係，看到 3 個以上村民它會自己標「村莊」。

## 已知的問題

- 小地圖是借用遊戲的「標題」把畫面送給玩家的。開著小地圖的時候，別的行為包顯示的大字標題會被蓋掉。
- 畫面上的文字是繁體中文，要改的話在 `minimap.js` 裡。
- 用了字型頁 E8 和 E9，跟別的資源包撞到就會壞。
- 開著地圖的玩家移動時，每秒大概會收到兩張圖，一張約 13 KB。人很多的伺服器要自己斟酌。
- 這套是靠 JSON UI 做的，官方以後換掉的話就不能用了。

## 自己改

- `tools/gen.py` 會重新產生色盤、字型圖和 `minimap_data.js`。需要 Python、numpy、Pillow。
- 想讓模組方塊有正確顏色，在 `tools` 放一份 `mod_colors.json`（`{"模組:方塊": [r, g, b]}`）再跑 `gen.py`。

## 參與貢獻

歡迎回報 Bug，尤其是手機版和不同介面大小的畫面。
歡迎 Bedrock 開發者幫忙改善效能。
Pull Request 請附上測試結果。

## 贊助

如果這個專案對你有幫助，歡迎請我喝杯咖啡：

[![Ko-fi](https://img.shields.io/badge/Ko--fi-支持這個專案-FF5E5B?logo=ko-fi&logoColor=white)](https://ko-fi.com/peter322930)

## English

A HUD minimap for Minecraft Bedrock dedicated servers. Players don't install anything. They join and type `/m`.

I wanted something like Xaero's minimap from Java on my own server. Bedrock has no client mods, so this is done with a server script plus a resource pack. The script reads the top block around you, turns each block into a solid-color font glyph, and sends the whole picture as a title. The resource pack draws that title in the corner and hides the normal big title.

I'm a university student and I can't code. This is vibe coded with Claude. The things that went wrong along the way are written down in [docs/HOW_IT_WORKS.md](docs/HOW_IT_WORKS.md) (Traditional Chinese).

What you get: a 65x65 map at 1 block per pixel, a red arrow for yourself, colored dots for mobs, animals, villagers, pets and other players, plus coordinates, facing, dimension and biome next to it.

Install: download the `.mcaddon` from [Releases](https://github.com/peter322930-wq/wujie-minimap/releases), enable both packs on the world, set `texturepack-required=true`, restart, type `/m`.

Things to know:

- Tested only on BDS 1.26.70 with the Windows client at 1920x1080. Phones are untested.
- The on-screen text is Traditional Chinese.
- Titles from other behavior packs get overwritten while a player has the map on.
- It uses font pages E8 and E9.
- Structures need outside data. See `tools/push_structs.py`.

MIT License.

夜夜 / NightNight
