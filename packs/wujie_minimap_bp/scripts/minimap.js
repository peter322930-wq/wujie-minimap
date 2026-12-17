// Wujie Minimap — 基岩版伺服器用的隨身小地圖（不用客戶端模組）。MIT License。
// 原理：腳本把玩家周圍最上層方塊的顏色編成「純色字元」（font/glyph_E8.png 每個字元是一格純色），
//   用 setTitle 傳給客戶端；資源包的 ui/hud_screen.json 認得字串開頭的暗號，把它畫在右上角，原版的大標題藏起來。
//   同一個行為包裡別的程式要顯示標題時，小地圖會暫停幾秒讓路。
// 玩家輸入 /m（或 /map）開關，預設關，狀態記在玩家 tag mm_on。
// 其他 tag：mm_small／mm_large＝畫面小一點／大一點；mm_z2／mm_z4＝每個像素 2／4 格方塊；mm_s49／mm_s81＝地圖 49／81 像素見方（預設 65）。
// 主控台：scriptevent mm:status、mm:clear、mm:poi <名稱>（把執行者的位置加成據點）、mm:st_*（送結構資料，見 tools/push_structs.py）。
// 想讓某種生物顯示成首領：給牠 tag mm_boss。
import * as mc from "@minecraft/server";
import { MM } from "./minimap_data.js";
import { MM_ST } from "./minimap_structs.js";

const { world, system } = mc;
const KEY = "§w§x§y§z";
const PERIOD = 20, FAST = 5;                 // 一般每 20 刻（1 秒）更新；還有沒載入的格子時每 5 刻補畫
const FETCH_BUDGET = 420;                    // 每刻最多讀幾格方塊（全伺服器共用）
const CACHE_MAX = 240000;
const N_DEFAULT = 65, QUEUE_MAX = 24000;
const UNKNOWN = 0xE8FC, VOID = 0xE8FD, CORNER = 0xE8FF;

// ---------- 方塊 → 色盤編號 ----------
const idxCache = new Map();
const hasAny = (s, arr) => { for (const k of arr) if (s.includes(k)) return true; return false; };
function isPlantish(base) {
  if (MM.SKIP.includes("minecraft:" + base) || base === "air" || base === "cave_air" || base === "void_air") return true;
  if (base === "deadbush" || base === "dead_bush" || base === "sugar_cane") return false;
  if (hasAny(base, MM.KEEP)) return false;
  return hasAny(base, MM.PLANT);
}
function baseIdx(id) {
  let r = idxCache.get(id);
  if (r !== undefined) return r;
  const c = id.indexOf(":"), ns = c < 0 ? "minecraft" : id.slice(0, c), base = c < 0 ? id : id.slice(c + 1);
  r = MM.EXACT[id];
  if (r === undefined && ns === "minecraft") {
    if (base.includes("leaves")) { for (const k of Object.keys(MM.LEAVES).sort((a, b) => b.length - a.length)) if (base.startsWith(k)) { r = MM.LEAVES[k]; break; } if (r === undefined) r = MM.LEAVES.oak; }
    if (r === undefined && /(_log|_wood|_planks|_stairs|_slab|_fence|_door|_trapdoor|_fence_gate|_hyphae|_stem|_sign|_button|_pressure_plate)$/.test(base)) {
      for (const k of Object.keys(MM.WOOD).sort((a, b) => b.length - a.length)) if (base.startsWith(k + "_") || base.startsWith("stripped_" + k + "_")) { r = MM.WOOD[k]; break; }
    }
    if (r === undefined && hasAny(base, ["wool", "concrete", "carpet", "terracotta", "stained_glass", "shulker_box", "candle", "bed", "glazed"])) {
      for (const k of Object.keys(MM.DYE).sort((a, b) => b.length - a.length)) if (base.startsWith(k + "_")) { r = (base.includes("terracotta") && !base.includes("glazed")) ? MM.DYE_T[k] : MM.DYE[k]; break; }
    }
    if (r === undefined && base.endsWith("_ore")) r = MM.ORE;
  }
  if (r === undefined) {
    for (const [k, v] of MM.KW) if (base.includes(k)) { r = v; break; }
    if (r === undefined) r = MM.STONE;
  }
  idxCache.set(id, r);
  return r;
}

// ---------- 地形快取＋分批讀取 ----------
const caches = new Map();                    // dimId -> Map(key -> y*512 + 色盤編號 + 256*?) 見 pack()
const pending = new Set(), queue = [];
let errLog = 0;
const nowTick = () => system.currentTick;
const pack = (y, idx) => ((y + 2048) << 9) | idx;
const unpackY = (v) => (v >> 9) - 2048, unpackI = (v) => v & 511;
const cellKey = (gx, gz, band) => ((gx + 1048576) * 2097152 + (gz + 1048576)) * 64 + band;
function cacheOf(dimId) { let m = caches.get(dimId); if (!m) { m = new Map(); caches.set(dimId, m); } return m; }

function readCell(dim, dimId, gx, gz, step, py) {
  const x = gx * step, z = gz * step;
  if (dimId === "minecraft:nether") {          // 地獄：天花板是基岩，改成「從玩家高度往下找第一個站得住的地面」
    for (let y = py + 5; y >= py - 10; y--) {
      const b = dim.getBlock({ x, y, z });
      if (!b || b.isAir) continue;
      const up = dim.getBlock({ x, y: y + 1, z });
      if (up && up.isAir) return pack(y, b.isLiquid ? MM.WATER : baseIdx(b.typeId));
    }
    return pack(-2000, 252);
  }
  let b = dim.getTopmostBlock({ x, z });
  if (!b) return pack(-2000, 253);
  for (let i = 0; i < 4 && b; i++) {            // 草、花這類小東西：往下找真正的地面
    const base = b.typeId.slice(b.typeId.indexOf(":") + 1);
    if (!isPlantish(base)) break;
    b = b.below();
  }
  if (!b) return pack(-2000, 253);
  return pack(b.y, b.isLiquid ? MM.WATER : baseIdx(b.typeId));
}

function want(dim, dimId, gx, gz, step, band, py) {
  const m = cacheOf(dimId), k = cellKey(gx, gz, band);
  const v = m.get(k);
  if (v !== undefined) return v;
  if (!pending.has(dimId + k) && queue.length < QUEUE_MAX) { pending.add(dimId + k); queue.push({ dim, dimId, gx, gz, step, band, py, k }); }
  return undefined;
}

// 重讀一格（地形可能被改過）：不刪舊值，讀到新的才換掉，畫面不會閃
function refresh(dim, dimId, gx, gz, step, band, py) {
  const k = cellKey(gx, gz, band);
  if (!pending.has(dimId + k) && queue.length < QUEUE_MAX) { pending.add(dimId + k); queue.push({ dim, dimId, gx, gz, step, band, py, k }); }
}
// 玩家放／挖方塊：那一格馬上重讀
function touched(block, dim) {
  try {
    const dimId = dim.id, m = caches.get(dimId); if (!m) return;
    for (const step of [1, 2, 4]) {
      if (block.x % step || block.z % step) continue;
      const gx = block.x / step, gz = block.z / step;
      const off = step === 1 ? 0 : step === 2 ? 17 : 34;
      for (let band = off; band <= off + 16; band++) if (m.has(cellKey(gx, gz, band))) refresh(dim, dimId, gx, gz, step, band, block.y);
    }
  } catch (_) { }
}
world.afterEvents.playerPlaceBlock.subscribe((ev) => touched(ev.block, ev.dimension));
world.afterEvents.playerBreakBlock.subscribe((ev) => touched(ev.block, ev.dimension));

// 區塊還沒載入時讀方塊會丟例外（很慢）：同一個區塊失敗過一次，2 秒內排隊中的其他格子直接跳過
const badChunk = new Map(), retry = [];
system.runInterval(() => {
  let n = FETCH_BUDGET;
  const now = nowTick();
  while (n > 0 && queue.length) {
    const q = queue.shift();
    pending.delete(q.dimId + q.k);
    const ck = q.dimId + ((q.gx * q.step) >> 4) + "," + ((q.gz * q.step) >> 4);
    let v;
    if ((badChunk.get(ck) ?? 0) > now) v = undefined;
    else {
      n--;
      try { v = readCell(q.dim, q.dimId, q.gx, q.gz, q.step, q.py); }
      catch (e) { v = undefined; badChunk.set(ck, now + 40); if (!String(e).includes("Unloaded") && errLog++ < 5) console.warn("[mm] readCell " + q.dimId + " " + q.gx * q.step + "," + q.gz * q.step + ": " + e); }
    }
    const m = cacheOf(q.dimId);
    if (v === undefined) { if (!m.has(q.k)) { m.set(q.k, pack(-2000, 252) | 0); retry.push(q); } }   // 先記成未知，稍後再試（已有舊值就留著）
    else m.set(q.k, v);
    if (m.size > CACHE_MAX) { let i = 0; for (const k of m.keys()) { m.delete(k); if (++i > CACHE_MAX / 3) break; } }
  }
}, 1);
system.runInterval(() => { // 沒讀到的格子每 2 秒放回去重試（把「未知」拿掉，下一次畫圖就會重新排隊）
  if (badChunk.size > 400) { const now = nowTick(); for (const [k, u] of badChunk) if (u <= now) badChunk.delete(k); }
  if (!retry.length) return;
  const t = retry.splice(0, 6000);
  for (const q of t) { const m = cacheOf(q.dimId); if ((m.get(q.k) & 511) === 252) m.delete(q.k); }
}, 40);
// ---------- 實體 ----------
const SKIP_ENT = new Set(["minecraft:item", "minecraft:xp_orb", "minecraft:arrow", "minecraft:thrown_trident", "minecraft:snowball", "minecraft:egg", "minecraft:ender_pearl", "minecraft:fireball", "minecraft:small_fireball", "minecraft:wither_skull", "minecraft:wither_skull_dangerous", "minecraft:falling_block", "minecraft:tnt", "minecraft:armor_stand", "minecraft:painting", "minecraft:boat", "minecraft:chest_boat", "minecraft:minecart", "minecraft:chest_minecart", "minecraft:fishing_hook", "minecraft:lightning_bolt", "minecraft:area_effect_cloud", "minecraft:eye_of_ender_signal", "minecraft:xp_bottle", "minecraft:splash_potion", "minecraft:lingering_potion", "minecraft:firework_rocket", "minecraft:ender_crystal", "minecraft:evocation_fang", "minecraft:shulker_bullet", "minecraft:llama_spit", "minecraft:dragon_fireball", "minecraft:leash_knot", "minecraft:wind_charge_projectile", "minecraft:breeze_wind_charge_projectile"]);
const NPCS = new Set(["minecraft:villager_v2", "minecraft:villager", "minecraft:wandering_trader", "minecraft:npc"]);
const TAMEABLE = new Set(["minecraft:wolf", "minecraft:cat", "minecraft:parrot", "minecraft:horse", "minecraft:donkey", "minecraft:mule", "minecraft:llama", "minecraft:camel", "minecraft:iron_golem"]);
function classify(e) {                        // 回傳圖示編號；undefined＝不畫
  const t = e.typeId;
  if (SKIP_ENT.has(t) || t.endsWith("_projectile") || t.endsWith("_arrow")) return undefined;
  if (t === "minecraft:player") return 1;
  if (NPCS.has(t)) return 4;
  try {
    if (TAMEABLE.has(t) && e.getComponent("minecraft:tameable")?.isTamed) return 6;
    if (e.matches({ families: ["monster"] })) {
      const h = e.getComponent("minecraft:health");
      return (h && h.effectiveMax >= 300) ? 5 : 2;
    }
    if (e.hasTag("mm_boss")) return 5;
  } catch (_) { }
  return 3;
}

// ---------- 據點：想固定顯示的地點寫在這裡（ic 17＝洋紅骷髏、19＝一般據點），也可以在遊戲裡用 scriptevent mm:poi <名稱> 臨時加 ----------
const POIS = [
  // { dim: "minecraft:overworld", x: 0, z: 0, n: "主城", ic: 19 },
];
function poisFor(dimId) {
  const out = POIS.filter((p) => p.dim === dimId);
  if (dimId === "minecraft:overworld") { try { const s = world.getDefaultSpawnLocation(); out.push({ dim: dimId, x: s.x, z: s.z, n: "出生點", ic: 18 }); } catch (_) { } }
  return out;
}
const DIR8 = ["北", "東北", "東", "東南", "南", "西南", "西", "西北"];
const DIM_NAME = { "minecraft:overworld": "主世界", "minecraft:nether": "地獄", "minecraft:the_end": "終界" };   // 自訂維度可以加在這裡
const bearing = (dx, dz) => (Math.atan2(dx, -dz) * 180 / Math.PI + 360) % 360;   // 0＝北、順時針
const fmtDist = (d) => d >= 1000 ? (d / 1000).toFixed(1) + "k" : String(Math.round(d));

// ---------- 讓路：別的功能顯示標題／動作列時，小地圖暫停 ----------
const busyUntil = new Map();
let sending = false, patched = false;
function markBusy(player, kind, text, opts) {
  if (sending) return;
  if (typeof text === "string" && text.includes(KEY)) return;
  let ticks = 60;
  if (kind === "setTitle") ticks = ((opts?.fadeInDuration ?? 10) + (opts?.stayDuration ?? 70) + (opts?.fadeOutDuration ?? 20)) + 5;
  else if (kind === "updateSubtitle") ticks = 100;
  busyUntil.set(player.id, nowTick() + Math.min(ticks, 400));
}
try {
  const desc = Object.getOwnPropertyDescriptor(mc.Player.prototype, "onScreenDisplay");
  if (desc && desc.get && desc.configurable) {
    Object.defineProperty(mc.Player.prototype, "onScreenDisplay", {
      configurable: true, enumerable: desc.enumerable,
      get() {
        const real = desc.get.call(this), self = this;
        return new Proxy(real, {
          get(t, k) {
            const v = t[k];
            if (typeof v !== "function") return v;
            if (k === "setTitle" || k === "updateSubtitle") return function (text, opts) { try { markBusy(self, k, text, opts); } catch (_) { } return v.call(t, text, opts); };
            return v.bind(t);
          },
        });
      },
    });
    patched = true;
  }
} catch (e) { console.warn("[mm] onScreenDisplay patch failed: " + e); }

// ---------- 畫一張：地圖是一張 N×N 的「像素畫」，每個像素是一個純色字元 ----------
// 地形色在 glyph_E8（0xE800 + 色盤編號×3 + 明暗），標記色在 glyph_E9（見下面 C）
const C = { K: 0xE900, W: 0xE901, R: 0xE902, O: 0xE903, Y: 0xE904, G: 0xE905, C: 0xE906, B: 0xE907, M: 0xE908, N: 0xE909, S: 0xE90A, D: 0xE90B };
const ch = (code) => String.fromCharCode(code);
let rulerUntil = 0;        // 量尺畫面（scriptevent mm:ruler）：量客戶端的字寬、行高用
function rulerText() {
  let s = KEY + "§x§8§f";
  for (const w of [1, 4, 8, 9, 10, 12, 15, 16]) s += ch(0xE940 + w).repeat(10) + "\n";
  return s + ch(0xE804).repeat(10) + "\n" + ch(0xE805).repeat(10);
}
let layoutY = false;      // 備用版面（scriptevent mm:layout y）：不用堆疊框，文字固定在地圖上方

// 自己的箭頭：16 個方向，9×9 像素，紅色實心＋白色外框（載入時算好）
const ARROWS = [];
for (let k = 0; k < 16; k++) {
  const a = k * Math.PI / 8, cs = Math.cos(a), sn = Math.sin(a);
  const poly = [[0, -6], [2.7, 3.6], [0, 2.2], [-2.7, 3.6]].map(([x, y]) => [x * cs - y * sn, x * sn + y * cs]);
  const inside = (x, y) => {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  const fill = new Set(), cells = [];
  for (let y = -7; y <= 7; y++) for (let x = -7; x <= 7; x++) {
    let n = 0;
    for (const [ox, oy] of [[-0.3, -0.3], [0.3, -0.3], [-0.3, 0.3], [0.3, 0.3], [0, 0]]) if (inside(x + ox, y + oy)) n++;
    if (n >= 2) fill.add(x + "," + y);
  }
  fill.add("0,0");
  for (let y = -8; y <= 8; y++) for (let x = -8; x <= 8; x++) {
    if (fill.has(x + "," + y)) { cells.push([x, y, 1]); continue; }
    let near = false;
    for (let dy = -1; dy <= 1 && !near; dy++) for (let dx = -1; dx <= 1; dx++) if (fill.has((x + dx) + "," + (y + dy))) { near = true; break; }
    if (near) cells.push([x, y, 0]);
  }
  ARROWS.push(cells);
}
// 小圖示（7×7，# ＝主色、o ＝外框、. ＝不畫）
const SPR = {
  house: ["..ooo..", ".oo#oo.", "oo###oo", "o#####o", "oo#o#oo", ".o#o#o.", ".ooooo."],
  skull: [".ooooo.", "o#####o", "o#o#o#o", "o#####o", ".o###o.", ".o#o#o.", ".ooooo."],
  flag: [".oooo..", ".o##oo.", ".o###o.", ".o##oo.", ".o#oo..", ".o#o...", ".ooo..."],
  N: ["ooooooo", "o#ooo#o", "o##oo#o", "o#o#o#o", "o#oo##o", "o#ooo#o", "ooooooo"],
};
const BIOME = {
  plains: "平原", sunflower_plains: "向日葵平原", forest: "森林", flower_forest: "繁花森林", birch_forest: "樺木森林", birch_forest_mutated: "原始樺木森林", roofed_forest: "黑森林", taiga: "針葉林", cold_taiga: "積雪針葉林", mega_taiga: "原始針葉林", redwood_taiga_mutated: "原始雲杉林",
  jungle: "叢林", jungle_edge: "稀疏叢林", bamboo_jungle: "竹林", savanna: "莽原", savanna_plateau: "莽原高地", desert: "沙漠", mesa: "惡地", mesa_bryce: "侵蝕惡地", mesa_plateau_stone: "疏林惡地", swampland: "沼澤", mangrove_swamp: "紅樹林沼澤",
  river: "河流", frozen_river: "冰凍河流", beach: "沙灘", cold_beach: "積雪沙灘", stone_beach: "石岸", ocean: "海洋", deep_ocean: "深海", warm_ocean: "暖水海洋", lukewarm_ocean: "溫水海洋", deep_lukewarm_ocean: "溫水深海", cold_ocean: "冷水海洋", deep_cold_ocean: "冷水深海", frozen_ocean: "冰凍海洋", deep_frozen_ocean: "冰凍深海",
  ice_plains: "雪原", ice_plains_spikes: "冰刺平原", extreme_hills: "風襲丘陵", extreme_hills_plus_trees: "風襲森林", extreme_hills_mutated: "風襲礫石丘陵", meadow: "草甸", grove: "雪林", snowy_slopes: "積雪山坡", jagged_peaks: "尖峭山峰", frozen_peaks: "冰封山峰", stony_peaks: "裸岩山峰", cherry_grove: "櫻花樹林", pale_garden: "蒼白花園",
  mushroom_island: "蘑菇島", dripstone_caves: "鐘乳石洞", lush_caves: "繁茂洞窟", deep_dark: "深暗之域",
  hell: "地獄荒原", crimson_forest: "緋紅森林", warped_forest: "扭曲森林", soulsand_valley: "靈魂沙谷", basalt_deltas: "玄武岩三角洲", the_end: "終界",
};
const DIMIDX = { "minecraft:overworld": "0", "minecraft:nether": "1", "minecraft:the_end": "2" };
// 結構索引分桶（每桶 256 格），找附近的結構才快
// 資料來源：網頁地圖每日更新掃出來的結構（只有已經有人走過、產生出來的區塊才有），由主控台 scriptevent mm:st_* 送進來，
// 存在世界動態屬性裡（重開還在）。minimap_structs.js 只是還沒收到資料時的預設值。
let ST_BUCKET = {}, stCount = 0;
function setStructs(data) {
  const nb = {}; let n = 0;
  for (const d of Object.keys(data)) {
    const mp = new Map();
    for (const s of data[d]) { const k = Math.floor(s[0] / 256) + "," + Math.floor(s[1] / 256); let a = mp.get(k); if (!a) { a = []; mp.set(k, a); } a.push(s); n++; }
    nb[d] = mp;
  }
  ST_BUCKET = nb; stCount = n;
}
setStructs(MM_ST);
const ST_CHUNK = 9000;
function saveStructs(data) {
  try {
    const names = [], idx = new Map(), parts = [];
    for (const d of ["0", "1", "2"]) parts.push((data[d] || []).map((s) => { let i = idx.get(s[2]); if (i === undefined) { i = names.length; names.push(s[2]); idx.set(s[2], i); } return s[0] + "," + s[1] + "," + i; }).join(";"));
    const all = names.join("|") + "\n" + parts.join("\n");
    const old = Number(world.getDynamicProperty("mm:st_k") ?? 0), k = Math.ceil(all.length / ST_CHUNK);
    for (let i = 0; i < k; i++) world.setDynamicProperty("mm:st_" + i, all.slice(i * ST_CHUNK, (i + 1) * ST_CHUNK));
    for (let i = k; i < old; i++) world.setDynamicProperty("mm:st_" + i, undefined);
    world.setDynamicProperty("mm:st_k", k);
  } catch (e) { console.warn("[mm] saveStructs: " + e); }
}
function loadStructs() {
  try {
    const k = Number(world.getDynamicProperty("mm:st_k") ?? 0); if (!k) return;
    let all = ""; for (let i = 0; i < k; i++) all += world.getDynamicProperty("mm:st_" + i) ?? "";
    const lines = all.split("\n"), names = lines[0].split("|"), data = {};
    ["0", "1", "2"].forEach((d, j) => { data[d] = (lines[j + 1] || "").split(";").filter(Boolean).map((e) => { const p = e.split(","); return [parseInt(p[0]), parseInt(p[1]), names[parseInt(p[2])] ?? "?"]; }); });
    setStructs(data);
    console.warn("[mm] structs loaded " + stCount);
  } catch (e) { console.warn("[mm] loadStructs: " + e); }
}
system.runTimeout(loadStructs, 60);
let stIn = null;      // 正在接收的一批（st_begin → st_names／st_add … → st_end <總數>；總數對不上就整批丟掉、保留舊的）
function structEvent(cmd, msg) {
  if (cmd === "st_begin") { stIn = { names: [], d: { "0": [], "1": [], "2": [] }, n: 0 }; return; }
  if (!stIn) return;
  if (cmd === "st_names") {
    for (const h of msg.split(",")) { if (!h) continue; let s = ""; for (let i = 0; i + 4 <= h.length; i += 4) s += String.fromCharCode(parseInt(h.slice(i, i + 4), 16)); stIn.names.push(s); }
  } else if (cmd === "st_add") {
    const c = msg.indexOf(":"), arr = stIn.d[msg.slice(0, c)]; if (c < 0 || !arr) return;
    for (const e of msg.slice(c + 1).split(";")) {
      const p = e.split(","); if (p.length < 3) continue;
      const x = parseInt(p[0]), z = parseInt(p[1]), nm = stIn.names[parseInt(p[2])];
      if (Number.isFinite(x) && Number.isFinite(z) && nm) { arr.push([x, z, nm]); stIn.n++; }
    }
  } else if (cmd === "st_end") {
    const want = parseInt(msg);
    if (want === stIn.n) { setStructs(stIn.d); saveStructs(stIn.d); console.warn("[mm] structs updated " + stCount); }
    else console.warn("[mm] structs rejected: got " + stIn.n + " want " + want);
    stIn = null;
  }
}
function structsNear(dimId, x, z, r) {
  const mp = ST_BUCKET[DIMIDX[dimId]]; if (!mp) return [];
  const out = [], b0x = Math.floor((x - r) / 256), b1x = Math.floor((x + r) / 256), b0z = Math.floor((z - r) / 256), b1z = Math.floor((z + r) / 256);
  for (let bx = b0x; bx <= b1x; bx++) for (let bz = b0z; bz <= b1z; bz++) { const a = mp.get(bx + "," + bz); if (a) for (const s of a) { const d = Math.hypot(s[0] - x, s[1] - z); if (d <= r) out.push({ x: s[0], z: s[1], n: s[2], d, col: C.Y, spr: "house" }); } }
  return out;
}

const state = new Map();                      // player.id -> { next, lastRender, lastSend, sig, lastS, lastText, unknown, off }
const CAT_RANK = { 3: 1, 2: 2, 4: 3, 6: 4, 1: 5, 5: 6 };   // 畫的先後：動物 < 敵對 < 村民 < 寵物 < 玩家 < 首領
const CAT_COL = { 1: [C.W, C.B], 2: [C.O, C.K], 3: [C.G, C.K], 4: [C.Y, C.K], 5: [C.M, C.W], 6: [C.C, C.K] };

function render(player) {
  const dim = player.dimension, dimId = dim.id, loc = player.location;
  const N = player.hasTag("mm_s49") ? 49 : player.hasTag("mm_s81") ? 81 : N_DEFAULT;
  const step = player.hasTag("mm_z2") ? 2 : player.hasTag("mm_z4") ? 4 : 1;
  const half = (N - 1) >> 1, px = Math.floor(loc.x), py = Math.floor(loc.y), pz = Math.floor(loc.z);
  const g0x = Math.floor(px / step) - half, g0z = Math.floor(pz / step) - half;
  const band = (dimId === "minecraft:nether" ? ((py >> 3) & 15) + 1 : 0) + (step === 1 ? 0 : step === 2 ? 17 : 34);   // 快取鍵要分開：不同比例的格子不能混用
  const m = cacheOf(dimId), fb = new Uint16Array(N * N), ys = new Int16Array(N * N);
  let unknown = 0;
  // 地形＋明暗（跟北邊那格比高度：比較高＝亮、比較低＝暗；水面不加）
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const o = j * N + i, k = cellKey(g0x + i, g0z + j, band), v = m.get(k);
    if (v === undefined) {
      if (queue.length < QUEUE_MAX && !pending.has(dimId + k)) { pending.add(dimId + k); queue.push({ dim, dimId, gx: g0x + i, gz: g0z + j, step, band, py, k }); }
      fb[o] = UNKNOWN; ys[o] = -2000; unknown++; continue;
    }
    const ix = v & 511, y = (v >> 9) - 2048; ys[o] = y;
    if (ix === 252) { fb[o] = UNKNOWN; unknown++; }
    else if (ix === 253) fb[o] = VOID;
    else {
      let s = 1;
      if (ix !== MM.WATER && j > 0 && y > -1000) { const yn = ys[o - N]; if (yn > -1000) s = y > yn ? 2 : y < yn ? 0 : 1; }
      fb[o] = 0xE800 + ix * 3 + s;
    }
  }
  for (let r = 0; r < 40; r++) refresh(dim, dimId, g0x + Math.floor(Math.random() * N), g0z + Math.floor(Math.random() * N), step, band, py);   // 每次順便重讀 40 格，約兩分鐘整張更新一輪

  const put = (i, j, c) => { if (i >= 0 && j >= 0 && i < N && j < N) fb[j * N + i] = c; };
  const toI = (x) => Math.floor(x / step) - g0x, toJ = (z) => Math.floor(z / step) - g0z;
  const sprite = (name, ci, cj, col) => { const sp = SPR[name]; for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) { const c = sp[y][x]; if (c !== ".") put(ci + x - 3, cj + y - 3, c === "#" ? col : C.K); } };
  const dot = (ci, cj, fill, edge, r) => {      // r=0：十字小點（動物）；r=1：3×3 實心＋外框；r=2：5×5 菱形（首領）
    const R = r + 1;
    for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) {
      const ax = Math.abs(x), ay = Math.abs(y);
      if (r === 0) { if (ax + ay <= 1) put(ci + x, cj + y, fill); else if (ax <= 1 && ay <= 1) put(ci + x, cj + y, edge); }
      else if (r === 1) { if (ax <= 1 && ay <= 1) put(ci + x, cj + y, fill); else if (ax + ay <= 3) put(ci + x, cj + y, edge); }
      else { if (ax + ay <= 2) put(ci + x, cj + y, fill); else if (ax + ay <= 3) put(ci + x, cj + y, edge); }
    }
  };
  const edgePoint = (dx, dz) => { const mx = Math.max(Math.abs(dx), Math.abs(dz)) || 1, e = half - 3; return [half + Math.round(dx / mx * e), half + Math.round(dz / mx * e)]; };
  const range = half * step;

  // 結構／據點：在範圍內畫圖示；最近的幾個寫在文字裡，太遠的在地圖邊緣放一個小標記指方向
  const marks = structsNear(dimId, loc.x, loc.z, 700);
  for (const p of poisFor(dimId)) { const d = Math.hypot(p.x - loc.x, p.z - loc.z); if (p.ic === 18 || d <= 3000) marks.push({ x: p.x, z: p.z, n: p.n, d, col: p.ic === 18 ? C.C : C.M, spr: p.ic === 18 ? "flag" : "skull" }); }   // 副本超過 3000 格不提示
  marks.sort((a, b) => a.d - b.d);
  for (const s of marks) { const i = toI(s.x), j = toJ(s.z); if (i >= 3 && j >= 3 && i < N - 3 && j < N - 3) sprite(s.spr, i, j, s.col); }
  for (const s of marks.slice(0, 2)) { const i = toI(s.x), j = toJ(s.z); if (!(i >= 3 && j >= 3 && i < N - 3 && j < N - 3)) { const [ei, ej] = edgePoint(s.x - loc.x, s.z - loc.z); dot(ei, ej, s.col, C.K, 1); } }

  // 生物
  let ents = [];
  try { ents = dim.getEntities({ location: loc, maxDistance: range * 1.45 }); } catch (_) { }
  const cnt = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 }, list = [];
  let vx = 0, vz = 0;
  for (const e of ents) {
    if (e.id === player.id) continue;
    const cat = classify(e); if (cat === undefined) continue;
    const el = e.location, i = toI(el.x), j = toJ(el.z);
    if (i < 0 || j < 0 || i >= N || j >= N) continue;
    cnt[cat]++; if (cat === 4) { vx += el.x; vz += el.z; }
    if (list.length < 160) list.push([CAT_RANK[cat], i, j, cat]);
  }
  list.sort((a, b) => a[0] - b[0]);
  for (const [, i, j, cat] of list) { const col = CAT_COL[cat]; dot(i, j, col[0], col[1], cat === 5 ? 2 : cat === 3 ? 0 : 1); }
  // 沒在索引裡、但看到 3 個以上村民：當成村莊
  if (cnt[4] >= 3 && !marks.some((s) => s.n === "村莊" && s.d < 120)) marks.unshift({ x: vx / cnt[4], z: vz / cnt[4], n: "村莊", d: Math.hypot(vx / cnt[4] - loc.x, vz / cnt[4] - loc.z), col: C.Y, spr: "house" });

  // 北方記號＋自己（最後畫，永遠在最上面）
  sprite("N", half, 3, C.W);
  const yaw = player.getRotation().y, face = ((yaw + 180) % 360 + 360) % 360, k16 = Math.round(face / 22.5) % 16, k8 = Math.round(face / 45) % 8;
  for (const [x, y, f] of ARROWS[k16]) put(half + x, half + y, f ? C.R : C.W);

  // 組字串
  const sk = player.hasTag("mm_small") ? "§x§1" : player.hasTag("mm_large") ? "§x§3" : "§x§2";   // 顯示倍率（資源包認這三個記號）
  const rows = new Array(N);
  for (let j = 0; j < N; j++) rows[j] = String.fromCharCode.apply(null, fb.subarray(j * N, (j + 1) * N));
  const s = KEY + sk + (layoutY ? "§x§9" : "") + "§f" + rows.join("\n");
  let biome = "";
  try { if (typeof dim.getBiome === "function") { const b = dim.getBiome(loc); const id = (b && b.id ? b.id : "").replace(/^.*:/, ""); if (id) biome = BIOME[id] ?? id; } } catch (_) { }
  let text = `§f${px} ${py} ${pz} §7面向§e${DIR8[k8]}\n§b${DIM_NAME[dimId] ?? dimId.replace(/^.*:/, "")}` + (biome ? `§7·§f${biome}` : "");
  const leg = [];
  if (cnt[2]) leg.push(`§6怪${cnt[2]}`); if (cnt[5]) leg.push(`§d首領${cnt[5]}`); if (cnt[3]) leg.push(`§a動物${cnt[3]}`); if (cnt[4]) leg.push(`§e村民${cnt[4]}`); if (cnt[6]) leg.push(`§3寵物${cnt[6]}`); if (cnt[1]) leg.push(`§f玩家${cnt[1]}`);
  if (leg.length) text += "\n" + leg.join(" ");
  for (const sm of marks.slice(0, 2)) { const bb = bearing(sm.x - loc.x, sm.z - loc.z); text += `\n${sm.col === C.M ? "§d" : sm.col === C.C ? "§b" : "§e"}${sm.n} §f` + (sm.d < 12 ? "就在這裡" : `${DIR8[Math.round(bb / 45) % 8]} ${fmtDist(sm.d)}格`); }
  return { s, text, unknown };
}

function send(player, text, sub) {
  sending = true;
  try { player.onScreenDisplay.setTitle(text, { fadeInDuration: 0, stayDuration: 100, fadeOutDuration: 0, subtitle: sub ?? "" }); }
  finally { sending = false; }
}

system.runInterval(() => {
  const t = nowTick();
  for (const player of world.getAllPlayers()) {
    let st = state.get(player.id);
    if (!st) { st = { next: 0, lastRender: -999, lastSend: -999, sig: "", lastS: "", lastText: "", unknown: true, off: true }; state.set(player.id, st); }   // 預設關閉：沒開的人完全不會收到小地圖的標題
    if (!player.hasTag("mm_on") || player.hasTag("mm_off")) { if (!st.off) { st.off = true; send(player, KEY + "§x§8", ""); } continue; }   // 傳一個空的，把地圖擦掉
    st.off = false;
    if (t < rulerUntil) { if (t >= st.next) { st.next = t + 20; send(player, rulerText(), ""); } continue; }
    if (t < st.next) continue;
    if ((busyUntil.get(player.id) ?? 0) > t) { st.next = t + 5; st.lastS = ""; continue; }   // 別的標題顯示中：讓路，結束後一定重傳
    try {
      const loc = player.location, rot = player.getRotation().y;
      const sig = Math.floor(loc.x) + "," + Math.floor(loc.z) + "," + (Math.round((((rot + 180) % 360 + 360) % 360) / 22.5) % 16) + "," + player.dimension.id;
      const moved = sig !== st.sig, since = t - st.lastRender;
      if (!(st.unknown && since >= 5) && !(moved && since >= 10) && since < 20) { st.next = t + 2; continue; }   // 站著不動每秒畫一次；移動或轉頭最快半秒一次
      const r = render(player);
      st.lastRender = t; st.sig = sig; st.unknown = r.unknown > 0;
      if (r.s !== st.lastS || r.text !== st.lastText || t - st.lastSend >= 60) {     // 內容沒變就不重傳（省流量），最久 3 秒補傳一次
        send(player, r.s, r.text);
        st.lastSend = t; st.lastS = r.s; st.lastText = r.text;
      }
      st.next = t + 2;
    } catch (e) { st.next = t + 40; console.warn("[mm] render " + player.name + ": " + e + (e && e.stack ? " " + e.stack : "")); }
  }
}, 1);

world.afterEvents.playerLeave.subscribe((ev) => { state.delete(ev.playerId); busyUntil.delete(ev.playerId); });

system.afterEvents.scriptEventReceive.subscribe((ev) => {
  if (!ev.id.startsWith("mm:")) return;
  const cmd = ev.id.slice(3);
  if (cmd.startsWith("st_")) { if (ev.sourceType === (mc.ScriptEventSource?.Server ?? "Server")) structEvent(cmd, ev.message ?? ""); return; }   // 只收主控台送的
  if (cmd === "status") {
    let n = 0; for (const m of caches.values()) n += m.size;
    let bytes = 0; for (const st of state.values()) bytes = Math.max(bytes, st.lastS.length * 3);
    console.warn(`[mm] 讓路補丁=${patched} 快取格數=${n} 待讀=${queue.length} 玩家數=${state.size} 一張約=${bytes}位元組 結構=${stCount}`);
  } else if (cmd === "clear") { caches.clear(); queue.length = 0; pending.clear(); console.warn("[mm] 快取已清空"); }
  else if (cmd === "ruler") { rulerUntil = nowTick() + 20 * (parseInt(ev.message) || 15); }
  else if (cmd === "layout") { layoutY = ev.message === "y"; console.warn("[mm] 版面=" + (layoutY ? "Y" : "X")); }
  else if (cmd === "poi") {
    const src = ev.sourceEntity; if (!src || !ev.message) return;
    POIS.push({ dim: src.dimension.id, x: Math.floor(src.location.x), z: Math.floor(src.location.z), n: ev.message.slice(0, 12), ic: 19 });
    console.warn(`[mm] 新增據點 ${ev.message}`);
  }
});
// ---------- /m：開關小地圖（預設關閉，每個人自己開；狀態記在玩家身上的 tag mm_on，下次上線還在） ----------
function toggleMap(p) {
  try {
    const on = !p.hasTag("mm_on");
    if (on) { p.addTag("mm_on"); p.removeTag("mm_off"); } else p.removeTag("mm_on");
    const st = state.get(p.id); if (st) { st.next = 0; st.lastS = ""; }
    p.sendMessage(on ? "§a小地圖已開啟§7（再輸入一次 /m 關閉）" : "§7小地圖已關閉（輸入 /m 再打開）");
  } catch (e) { console.warn("[mm] toggle: " + e); }
}
if (system.beforeEvents?.startup) {
  system.beforeEvents.startup.subscribe(({ customCommandRegistry }) => {
    if (!customCommandRegistry || typeof customCommandRegistry.registerCommand !== "function") return;
    for (const name of ["mm:m", "mm:map"]) {
      try {
        customCommandRegistry.registerCommand({ name, description: "開啟／關閉隨身小地圖", permissionLevel: mc.CommandPermissionLevel?.Any ?? 0, cheatsRequired: false }, (origin) => {
          const p = origin.sourceEntity || origin.entity;
          if (p && p.typeId === "minecraft:player") system.run(() => toggleMap(p));
          return { status: mc.CustomCommandStatus?.Success ?? 0 };
        });
      console.warn("[mm] cmd ok " + name);
      } catch (err) { console.warn("[mm] cmd skip " + name + ": " + String(err).slice(0, 80)); }   // reload 時不能重複註冊，第一次載入已註冊就好
    }
  });
}
console.warn("[mm] 隨身小地圖已載入");
