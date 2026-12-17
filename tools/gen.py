"""隨身小地圖產生器：
  1. 取 block_colors.py 的「方塊 → 顏色」表，量化成 84 個基本色 × 3 種明暗（共 252 格）→ font/glyph_E8.png（每格 16x16 純色，字元 U+E800 起）
  2. 圖示頁 font/glyph_E9.png（玩家、敵對、被動、村民、Boss、馴服、結構點…，字元 U+E900 起）
  3. scripts/minimap_data.js：方塊名 → 色盤編號的查表（腳本執行時用）
用法：python -I gen.py <輸出資料夾>   輸出資料夾會得到 font\\ 和 scripts\\minimap_data.js
"""
import os, sys, json, zlib, math
import numpy as np
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import block_colors as BC

OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "out")
os.makedirs(os.path.join(OUT, "font"), exist_ok=True)
os.makedirs(os.path.join(OUT, "scripts"), exist_ok=True)

KEY = [  # 一定要有的顏色（水、草、石、沙、雪、岩漿…）
    (50, 90, 200), (110, 160, 60), (60, 120, 30), (125, 125, 125), (219, 207, 163), (248, 254, 254), (210, 90, 20),
    (134, 96, 67), (162, 130, 78), (110, 85, 50), (80, 80, 82), (110, 52, 52), (221, 223, 165), (145, 183, 253),
    (190, 102, 33), (136, 126, 126), (89, 109, 45), (60, 57, 61), (20, 18, 30), (130, 30, 30), (43, 114, 101),
    (115, 115, 115), (152, 94, 67), (85, 127, 43), (170, 125, 170), (42, 36, 41), (40, 110, 80), (150, 97, 83),
]
NBASE = 84

# ---------- 收集所有已知顏色 ----------
cols = []
for d in (BC.EXACT, BC.DYE, BC.WOOD, BC.LEAVES, BC.MOD):
    for v in d.values():
        cols.append(tuple(v))
for _, c in BC.KEYWORDS:
    cols.append(tuple(c))
X = np.array(cols, dtype=float)

# ---------- 量化：固定關鍵色 + 最遠點補滿 + 幾輪 Lloyd ----------
cent = [np.array(k, float) for k in KEY]
while len(cent) < NBASE:
    C = np.array(cent)
    d = ((X[:, None, :] - C[None, :, :]) ** 2).sum(2).min(1)
    cent.append(X[int(d.argmax())].copy())
C = np.array(cent)
for _ in range(12):
    a = ((X[:, None, :] - C[None, :, :]) ** 2).sum(2).argmin(1)
    for i in range(len(KEY), NBASE):
        m = a == i
        if m.any(): C[i] = X[m].mean(0)
PAL = np.clip(C.round(), 0, 255).astype(int)


def nearest(c):
    c = np.array(c, float)
    return int(((PAL - c) ** 2).sum(1).argmin())


SHADE = (0.76, 1.0, 1.20)
# 實測（基岩版 1.26.70 客戶端）：文字每行高 10 單位、字元前進量＝不透明寬度＋1。
# 所以每格只畫左上 9x10：前進量 10、行高 10，剛好是正方形的格子；右邊那 1 單位的縫由介面檔用「往右偏一點的第二層」蓋掉。
TW, TH = 9, 10
# ---------- glyph_E8：252 格地形 + 252 未知 + 253 虛空 ----------
def tile_sheet(tiles):
    im = Image.new("RGBA", (256, 256), (0, 0, 0, 0))
    for i, t in tiles.items():
        im.paste(t, ((i & 15) * 16, (i >> 4) * 16))
    return im


def solid(c, a=255, w=TW, h=TH):
    return Image.new("RGBA", (w, h), (int(c[0]), int(c[1]), int(c[2]), a))


tiles = {}
for b in range(NBASE):
    for s in range(3):
        c = [min(255, v * SHADE[s]) for v in PAL[b]]
        tiles[b * 3 + s] = solid(c)
tiles[252] = solid((30, 30, 42))      # 還沒載入／未知
tiles[253] = solid((0, 0, 0))         # 虛空
tile_sheet(tiles).save(os.path.join(OUT, "font", "glyph_E8.png"))

# ---------- glyph_E9：標記用的純色格（地圖是一張「像素畫」，生物、玩家箭頭、結構圖示都由腳本用這些顏色一格一格畫上去）----------
MARK = [
    (16, 16, 24),     # 0 黑（外框）
    (255, 255, 255),  # 1 白
    (235, 20, 20),    # 2 紅（自己）
    (255, 110, 0),    # 3 橘（敵對）
    (255, 225, 40),   # 4 黃（村民／結構）
    (60, 230, 60),    # 5 綠（動物）
    (60, 220, 240),   # 6 青（寵物）
    (50, 110, 255),   # 7 藍（其他玩家的外框）
    (255, 60, 220),   # 8 紫紅（首領／副本）
    (150, 100, 60),   # 9 棕
    (200, 200, 200),  # 10 淺灰
    (90, 90, 100),    # 11 深灰
]
ICONS = {i: solid(c) for i, c in enumerate(MARK)}
ICONS.update({0x40 + w: solid((255, 255, 255) if w % 2 else (255, 120, 0), 255, w, TH) for w in range(1, 17)})   # 量尺：寬 1～16 的色塊（量字元前進量用）
tile_sheet(ICONS).save(os.path.join(OUT, "font", "glyph_E9.png"))
# ---------- 腳本用的查表 ----------
def ch(name):
    return name.split(":", 1)[-1]

exact = {}
for k, v in BC.EXACT.items():
    exact["minecraft:" + k] = nearest(v)
for k, v in BC.MOD.items():
    c = tuple(v)
    if "leaves" in ch(k): c = tuple(int(x * 0.85) for x in c)
    exact[k] = nearest(c)
dye = {k: nearest(v) for k, v in BC.DYE.items()}
dye_t = {k: nearest(tuple(int(x * 0.65 + 40) for x in v)) for k, v in BC.DYE.items()}
wood = {k: nearest(v) for k, v in BC.WOOD.items()}
leaves = {k: nearest(v) for k, v in BC.LEAVES.items()}
kw = [[k, nearest(c)] for k, c in BC.KEYWORDS]
data = {
    "N": NBASE, "EXACT": exact, "DYE": dye, "DYE_T": dye_t, "WOOD": wood, "LEAVES": leaves, "KW": kw,
    "ORE": nearest((130, 125, 120)), "STONE": nearest((125, 125, 125)),
    "WATER": nearest((50, 90, 200)), "GRASS": nearest((110, 160, 60)),
    "SKIP": sorted(BC.SKIP), "PLANT": list(BC.PLANT_WORDS), "KEEP": list(BC.PLANT_KEEP),
}
js = "// 方塊 → 色盤編號（tools/gen.py 產生，不要手改）\nexport const MM = " + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";\n"
with open(os.path.join(OUT, "scripts", "minimap_data.js"), "w", encoding="utf-8") as f:
    f.write(js)
print("palette", NBASE, "exact", len(exact), "js bytes", len(js))
