"""structures.json 的格式：[{"d": 0, "x": 100, "z": -200, "n": "村莊"}, ...]（d：0 主世界、1 地獄、2 終界）。
把 structures.json 送進執行中的伺服器，給隨身小地圖用（不用 reload、不用重開）。
做法：往主控台指令檔附加幾行 scriptevent mm:st_*，minimap.js 收到後換掉結構索引並存進世界動態屬性。
指令內容全部是 ASCII（中文名稱轉成十六進位），因為主控台送中文會變亂碼。

用法：python -I push_structs.py <structures.json> --console <主控台指令檔> [--log-glob <日誌樣式>] [--dry]
  --console   必填，不給預設值（免得送錯伺服器）：一個「每一行都會被送進 BDS 主控台」的文字檔，要自己準備這種橋接
  --log-glob  有給就等日誌出現「[mm] structs updated N」確認，沒看到會重送一次
"""
import sys, json, glob, os, time, argparse

try: sys.stdout.reconfigure(encoding="utf-8")
except Exception: pass
MAXLEN = 440          # 每行 scriptevent 訊息的長度上限（保守值）


def build(path):
    data = json.load(open(path, encoding="utf-8"))
    names, idx, per = [], {}, {"0": [], "1": [], "2": []}
    for s in data:
        d = str(s.get("d", 0))
        if d not in per: continue
        nm = str(s.get("n", s.get("t", "?"))).split("（")[0].replace("|", "").replace("\n", "").strip()[:8] or "?"
        if nm not in idx: idx[nm] = len(names); names.append(nm)
        per[d].append(f"{int(s['x'])},{int(s['z'])},{idx[nm]}")
    total = sum(len(v) for v in per.values())
    lines = ["scriptevent mm:st_begin"]

    def pack(prefix, items, sep):
        cur = ""
        for it in items:
            if cur and len(cur) + len(sep) + len(it) > MAXLEN:
                lines.append(prefix + cur); cur = ""
            cur = it if not cur else cur + sep + it
        if cur: lines.append(prefix + cur)

    # 名稱：每個字 4 位十六進位（UTF-16 碼位），名稱之間用逗號；順序就是編號
    pack("scriptevent mm:st_names ", ["".join(f"{ord(c):04x}" for c in nm) for nm in names], ",")
    for d in ("0", "1", "2"):
        # 每一行前面都要帶維度代號
        cur = ""
        for it in per[d]:
            if cur and len(cur) + 1 + len(it) > MAXLEN:
                lines.append(f"scriptevent mm:st_add {d}:{cur}"); cur = ""
            cur = it if not cur else cur + ";" + it
        if cur: lines.append(f"scriptevent mm:st_add {d}:{cur}")
    lines.append(f"scriptevent mm:st_end {total}")
    return lines, total, len(names)


def confirmed(log_glob, total, since):
    files = [f for f in glob.glob(log_glob) if os.path.getmtime(f) >= since - 5]
    if not files: return False
    f = max(files, key=os.path.getmtime)
    try:
        with open(f, "rb") as fh:
            fh.seek(max(0, os.path.getsize(f) - 20000)); tail = fh.read().decode("utf-8", "replace")
    except OSError:
        return False
    return f"[mm] structs updated {total}" in tail


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("structures"); ap.add_argument("--console", required=True)
    ap.add_argument("--log-glob"); ap.add_argument("--dry", action="store_true")
    a = ap.parse_args()
    lines, total, nn = build(a.structures)
    assert all(ord(c) < 128 for l in lines for c in l), "指令裡有非 ASCII 字元"
    if a.dry:
        print("\n".join(lines)); print(f"（試印）結構 {total} 個、名稱 {nn} 種、指令 {len(lines)} 行"); return
    for attempt in (1, 2):
        t0 = time.time()
        with open(a.console, "a", encoding="utf-8", newline="\n") as f:
            f.write("\n".join(lines) + "\n")
        if not a.log_glob:
            print(f"已送出：結構 {total} 個、指令 {len(lines)} 行（沒有確認）"); return
        for _ in range(12):
            time.sleep(2.5)
            if confirmed(a.log_glob, total, t0):
                print(f"已送出並確認：結構 {total} 個、名稱 {nn} 種、指令 {len(lines)} 行（第 {attempt} 次）"); return
    print(f"送出了但日誌沒看到確認（結構 {total} 個）"); sys.exit(2)


if __name__ == "__main__":
    main()
