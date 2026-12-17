"""把 structures.json 轉成小地圖腳本用的資料檔 minimap_structs.js。
用法：python -I gen_structs.py <structures.json> <輸出 minimap_structs.js>
格式：export const MM_ST = { "0": [[x, z, "名稱", "v 或 m"], ...], "1": [...], "2": [...] }（0 主世界、1 地獄、2 終界）
"""
import sys, json
src, dst = sys.argv[1], sys.argv[2]
data = json.load(open(src, encoding="utf-8"))
out = {"0": [], "1": [], "2": []}
for s in data:
    d = str(s.get("d", 0))
    if d not in out: continue
    name = str(s.get("n", s.get("t", "?"))).split("（")[0][:8]
    out[d].append([int(s["x"]), int(s["z"]), name, s.get("c", "v")])
js = "// 結構索引（tools/gen_structs.py 產生，不要手改）\nexport const MM_ST = " + json.dumps(out, ensure_ascii=False, separators=(",", ":")) + ";\n"
open(dst, "w", encoding="utf-8").write(js)
print({k: len(v) for k, v in out.items()}, "bytes", len(js))