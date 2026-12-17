# 原理和踩過的坑

實測環境：BDS 1.26.70、Windows 版客戶端 1920×1080、`@minecraft/server` 2.10.0。
別的版本數字可能不一樣，下面寫的都是那個版本量到的。

## 整體做法

基岩版沒有客戶端模組，伺服器能控制玩家畫面的方法很少。這裡用的是：

1. 伺服器腳本讀玩家周圍每一格「最上面的方塊」，查表換成色盤編號。
2. 每個顏色對應一個自訂字元。`font/glyph_E8.png` 是 U+E800 那一頁，每個字元就是一格純色（84 個顏色 × 3 種明暗）。`glyph_E9.png` 是標記用的 12 個純色。
3. 把整張圖排成 65 行、每行 65 個字元的字串，用 `player.onScreenDisplay.setTitle()` 送出去，文字資訊放在副標題。
4. 資源包的 `ui/hud_screen.json` 看到標題開頭是暗號 `§w§x§y§z`，就用很小的字把它畫在右上角，同時把原版的大標題藏起來。

箭頭、圓點、小房子這些圖示都是腳本在送出前直接「畫」進那 65×65 的陣列裡，不是另外的圖。

## 坑一：畫面全是問號

客戶端會沿用快取裡「版本號比較高」的同一個資源包。
如果你在測試服用的版本號比玩家之前下載過的低，新的介面檔和字型圖根本不會被下載，自訂字元就全部變成「？」。

解法：每次改資源包都把版本號往上加，而且要比玩家可能快取過的任何版本都高。

## 坑二：原版的大標題藏不掉

直接在 `hud_title_text` 上覆寫 `bindings` 沒有用，試了四種寫法都一樣。

有用的寫法是用 `modifications` 把綁定「插到後面」：

```json
"hud_title_text": {
  "modifications": [{
    "array_name": "bindings",
    "operation": "insert_back",
    "value": [
      { "binding_name": "#hud_title_text_string" },
      { "binding_type": "view",
        "source_property_name": "((#hud_title_text_string - '§w§x§y§z') = #hud_title_text_string)",
        "target_property_name": "#visible" }
    ]
  }]
}
```

意思是「標題裡沒有暗號才顯示」。`hud_title_text/title_frame` 也要加一樣的。

另一個備用辦法不用資源包：`setTitle` 的 `fadeInDuration` 設成很大（例如 72000），原版標題會一直停在透明的狀態。

## 坑三：格子被壓扁，中間有縫

量到的字型數字：

- 預設字型每一行高 10 單位。
- 每個字元往右前進的距離是「不透明的寬度 + 1」。

所以如果字元畫滿 16×16，格子會變成 17 寬 10 高。
解法是每格只畫左上角 9×10，前進量剛好 10，就是正方形。

右邊多出來的那 1 單位會變成一條細縫。
解法是同一串字畫兩層，下面那層往右偏一點點，把縫蓋掉。

`font_scale_factor` 0.1 大約是每格 1 個介面像素。這個專案預設用 0.125。

## 坑四：傳送之後地圖花很久才出來

區塊還沒載入時讀方塊會丟 `LocationInUnloadedChunkError`，而且丟例外很慢。

現在的做法：

- 同一個區塊失敗過一次，2 秒內排隊中的其他格子直接跳過。
- 沒讀到的格子每 2 秒整批放回去重試。

## 坑五：不同縮放的快取會混在一起

快取的鍵是格子座標。每格 1 方塊和每格 2 方塊的「第 10 格」不是同一個地方，鍵裡要把縮放比例算進去。

## 其他量到的事

- 一張 65×65 的圖大約是 12.9 KB 的標題字串，客戶端照收照畫。
- 不同字型頁的字元會分批畫，E9 的東西永遠蓋在 E8 上面。
- 腳本穩定版沒有 `getGeneratedStructures`、`findClosestBiome`；`dimension.getBiome()` 有。所以結構只能從外面送進來。
- 主控台送中文會變亂碼。`tools/push_structs.py` 把名稱轉成十六進位再送，指令全部是 ASCII。
- 用 `reload` 之後腳本註冊的斜線指令會失效，要重開伺服器才會好。

## 讓路

腳本把 `Player.prototype.onScreenDisplay` 包了一層。
同一個行為包裡別的程式呼叫 `setTitle` 或 `updateSubtitle` 時，小地圖會暫停到那個標題結束。

別的行為包是不同的腳本環境，這招管不到，所以它們的標題會被蓋掉。這個目前沒解。

## 結構資料的傳法

```
scriptevent mm:st_begin
scriptevent mm:st_names <名稱1的十六進位>,<名稱2的十六進位>,...
scriptevent mm:st_add <維度>:<x>,<z>,<名稱編號>;<x>,<z>,<名稱編號>;...
scriptevent mm:st_end <總數>
```

- 只收主控台送的，玩家自己打沒有用。
- 總數對不上就整批丟掉，留著舊的。
- 收到之後存在世界的動態屬性裡，重開伺服器還在。
