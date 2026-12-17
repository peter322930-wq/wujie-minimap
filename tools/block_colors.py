"""方塊 → 地圖顏色。先查精確表 / 模組貼圖色（mod_colors.json），再用關鍵字推測，最後用名稱雜湊給一個柔和色。"""
import zlib, json, os

try:
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "mod_colors.json"), encoding="utf-8") as _f:
        MOD = {k: tuple(v) for k, v in json.load(_f).items()}
except Exception:
    MOD = {}

SKIP = {
    "", "minecraft:air", "minecraft:structure_void", "minecraft:barrier", "minecraft:light_block",
    "minecraft:invisible_bedrock", "minecraft:light_block_0", "minecraft:light_block_1",
    "minecraft:light_block_2", "minecraft:light_block_3", "minecraft:light_block_4",
    "minecraft:light_block_5", "minecraft:light_block_6", "minecraft:light_block_7",
    "minecraft:light_block_8", "minecraft:light_block_9", "minecraft:light_block_10",
    "minecraft:light_block_11", "minecraft:light_block_12", "minecraft:light_block_13",
    "minecraft:light_block_14", "minecraft:light_block_15", "minecraft:cave_air", "minecraft:void_air",
}

PLANT_WORDS = ("flower", "petals", "clover", "bush", "dandelion", "poppy", "daisy", "lilac", "bluet", "peony",
               "allium", "tulip", "orchid", "cornflower", "lily_of_the_valley", "bluebell", "mullein", "barley",
               "shrub_grass", "beach_grass", "short_grass", "tallgrass", "tall_grass", "fern", "lichen", "web",
               "toadstool", "rose_bush", "sunflower", "torch", "button", "pressure_plate", "rail", "lever",
               "carpet_moss_skip", "leaf_litter", "wildflowers", "cattail", "ivy", "reeds")
PLANT_KEEP = ("sweet_berry", "bush_block", "mushroom_block", "azalea_leaves")


def is_skip(name):
    if name in SKIP: return True
    base = name.split(":", 1)[-1]
    if base in ("deadbush", "dead_bush", "sugar_cane"): return False
    if any(k in base for k in PLANT_KEEP): return False
    return any(k in base for k in PLANT_WORDS)


EXACT = {
    "grass_block": (110, 160, 60), "grass": (110, 160, 60), "dirt": (134, 96, 67), "coarse_dirt": (119, 85, 59),
    "podzol": (106, 76, 40), "mycelium": (111, 99, 105), "dirt_with_roots": (134, 96, 67), "rooted_dirt": (144, 103, 76),
    "mud": (60, 57, 61), "farmland": (100, 66, 40), "grass_path": (148, 122, 65), "dirt_path": (148, 122, 65),
    "sand": (219, 207, 163), "red_sand": (190, 102, 33), "gravel": (136, 126, 126), "clay": (160, 166, 179),
    "suspicious_sand": (219, 207, 163), "suspicious_gravel": (136, 126, 126),
    "stone": (125, 125, 125), "cobblestone": (115, 115, 115), "mossy_cobblestone": (100, 120, 90),
    "granite": (149, 103, 85), "diorite": (188, 188, 188), "andesite": (136, 136, 136),
    "deepslate": (80, 80, 82), "cobbled_deepslate": (77, 77, 80), "tuff": (108, 109, 102), "calcite": (223, 224, 220),
    "dripstone_block": (134, 107, 92), "pointed_dripstone": (134, 107, 92),
    "bedrock": (85, 85, 85), "obsidian": (20, 18, 30), "crying_obsidian": (40, 10, 70),
    "water": (50, 90, 200), "flowing_water": (50, 90, 200), "bubble_column": (50, 90, 200),
    "lava": (210, 90, 20), "flowing_lava": (210, 90, 20), "magma": (140, 60, 20),
    "ice": (145, 183, 253), "packed_ice": (141, 180, 250), "blue_ice": (116, 167, 253), "frosted_ice": (145, 183, 253),
    "snow": (248, 254, 254), "snow_layer": (248, 254, 254), "powder_snow": (248, 254, 254),
    "sandstone": (216, 203, 155), "red_sandstone": (186, 99, 29), "terracotta": (152, 94, 67), "hardened_clay": (152, 94, 67),
    "moss_block": (89, 109, 45), "moss_carpet": (89, 109, 45), "pale_moss_block": (110, 118, 105), "pale_moss_carpet": (110, 118, 105),
    "short_grass": (100, 150, 55), "tallgrass": (100, 150, 55), "tall_grass": (100, 150, 55), "fern": (90, 140, 50),
    "large_fern": (90, 140, 50), "deadbush": (140, 110, 60), "seagrass": (40, 110, 80), "kelp": (40, 110, 60),
    "lily_pad": (40, 120, 40), "waterlily": (40, 120, 40), "vine": (70, 110, 40), "sweet_berry_bush": (60, 100, 50),
    "sugar_cane": (140, 190, 90), "reeds": (140, 190, 90), "cactus": (85, 127, 43), "bamboo": (95, 140, 40),
    "pumpkin": (198, 118, 24), "melon_block": (111, 145, 30), "hay_block": (180, 150, 30),
    "netherrack": (110, 52, 52), "soul_sand": (81, 62, 50), "soul_soil": (75, 57, 46), "basalt": (80, 80, 85),
    "polished_basalt": (90, 90, 95), "smooth_basalt": (72, 72, 78), "sulfur": (200, 190, 70), "cinnabar": (150, 45, 40),
    "bush": (90, 140, 50), "firefly_bush": (80, 120, 45), "blackstone": (42, 36, 41), "glowstone": (220, 180, 110),
    "crimson_nylium": (130, 30, 30), "warped_nylium": (43, 114, 101), "nether_wart_block": (115, 2, 2),
    "warped_wart_block": (22, 119, 121), "shroomlight": (240, 145, 70), "quartz_ore": (120, 70, 65),
    "nether_gold_ore": (120, 70, 50), "ancient_debris": (95, 65, 55), "nether_brick": (45, 22, 26),
    "end_stone": (221, 223, 165), "end_bricks": (220, 225, 165), "purpur_block": (170, 125, 170),
    "purpur_pillar": (170, 125, 170), "chorus_plant": (93, 57, 93), "chorus_flower": (150, 110, 150),
    "end_rod": (230, 220, 210), "dragon_egg": (20, 10, 25),
    "stonebrick": (122, 121, 122), "stone_bricks": (122, 121, 122), "brick_block": (150, 97, 83),
    "bricks": (150, 97, 83), "quartz_block": (235, 230, 222), "smooth_stone": (158, 158, 158),
    "glass": (200, 225, 235), "bookshelf": (120, 90, 50), "crafting_table": (130, 95, 60),
    "furnace": (110, 110, 110), "chest": (160, 115, 50), "barrel": (130, 95, 55), "beacon": (120, 220, 215),
    "torch": (240, 200, 100), "lantern": (90, 80, 70), "campfire": (130, 90, 50),
    "iron_block": (220, 220, 220), "gold_block": (246, 208, 61), "diamond_block": (98, 237, 228),
    "emerald_block": (42, 203, 87), "lapis_block": (31, 67, 140), "redstone_block": (175, 24, 5),
    "coal_block": (16, 15, 15), "netherite_block": (66, 61, 63), "amethyst_block": (133, 97, 191),
    "budding_amethyst": (133, 97, 191), "sculk": (12, 30, 36), "sculk_vein": (12, 30, 36),
    "mangrove_roots": (75, 60, 40), "muddy_mangrove_roots": (70, 60, 50), "brown_mushroom_block": (149, 111, 81),
    "red_mushroom_block": (200, 46, 45), "mushroom_stem": (203, 196, 185), "honey_block": (250, 190, 40),
    "slime": (110, 190, 90), "tnt": (200, 60, 40), "rail": (125, 110, 90), "sponge": (195, 192, 74),
}

# 16 色（羊毛、混凝土、地毯、玻璃、陶土…）
DYE = {
    "white": (233, 236, 236), "orange": (240, 118, 19), "magenta": (189, 68, 179), "light_blue": (58, 175, 217),
    "yellow": (248, 197, 39), "lime": (112, 185, 25), "pink": (237, 141, 172), "gray": (62, 68, 71),
    "light_gray": (142, 142, 134), "silver": (142, 142, 134), "cyan": (21, 137, 145), "purple": (121, 42, 172),
    "blue": (53, 57, 157), "brown": (114, 71, 40), "green": (84, 109, 27), "red": (161, 39, 34), "black": (20, 21, 25),
}

# 木頭種類
WOOD = {
    "oak": (162, 130, 78), "spruce": (114, 84, 48), "birch": (196, 179, 123), "jungle": (160, 115, 80),
    "acacia": (168, 90, 50), "dark_oak": (66, 43, 20), "mangrove": (117, 54, 48), "cherry": (226, 178, 172),
    "bamboo": (193, 173, 80), "crimson": (101, 48, 70), "warped": (43, 104, 99), "pale_oak": (226, 216, 211),
}
LEAVES = {
    "oak": (60, 120, 30), "spruce": (50, 90, 50), "birch": (95, 135, 60), "jungle": (50, 130, 25),
    "acacia": (75, 120, 30), "dark_oak": (45, 100, 20), "mangrove": (65, 115, 30), "cherry": (230, 170, 200),
    "azalea": (90, 120, 40), "flowering_azalea": (110, 120, 70), "pale_oak": (160, 165, 155),
}

KEYWORDS = [  # (關鍵字, 顏色) 依序比對，模組方塊靠這個
    ("water", (50, 90, 200)), ("lava", (210, 90, 20)), ("leaves", (60, 120, 30)), ("leaf", (60, 120, 30)),
    ("grass", (110, 160, 60)), ("moss", (89, 109, 45)), ("vine", (70, 110, 40)), ("sapling", (80, 130, 40)),
    ("flower", (200, 120, 160)), ("tulip", (220, 90, 80)), ("rose", (200, 30, 40)), ("crop", (120, 160, 50)),
    ("wheat", (190, 170, 70)), ("carrot", (120, 160, 50)), ("potato", (120, 160, 50)), ("beetroot", (120, 160, 50)),
    ("snow", (248, 254, 254)), ("ice", (145, 183, 253)), ("sand", (219, 207, 163)), ("gravel", (136, 126, 126)),
    ("dirt", (134, 96, 67)), ("mud", (60, 57, 61)), ("clay", (160, 166, 179)),
    ("log", (110, 85, 50)), ("wood", (110, 85, 50)), ("stem", (110, 85, 50)), ("planks", (162, 130, 78)),
    ("fence", (140, 110, 70)), ("door", (140, 110, 70)), ("trapdoor", (140, 110, 70)),
    ("deepslate", (80, 80, 82)), ("blackstone", (42, 36, 41)), ("netherrack", (110, 52, 52)),
    ("end_stone", (221, 223, 165)), ("purpur", (170, 125, 170)), ("obsidian", (20, 18, 30)),
    ("brick", (130, 100, 90)), ("stone", (125, 125, 125)), ("cobble", (115, 115, 115)), ("rock", (120, 120, 120)),
    ("ore", (130, 125, 120)), ("copper", (190, 110, 80)), ("gold", (246, 208, 61)), ("iron", (220, 220, 220)),
    ("diamond", (98, 237, 228)), ("emerald", (42, 203, 87)), ("amethyst", (133, 97, 191)), ("crystal", (170, 140, 220)),
    ("glass", (200, 225, 235)), ("quartz", (235, 230, 222)), ("concrete", (150, 150, 150)), ("wool", (220, 220, 220)),
    ("carpet", (200, 200, 200)), ("slab", (140, 140, 140)), ("stairs", (140, 140, 140)), ("wall", (120, 120, 120)),
    ("mushroom", (150, 110, 80)), ("fungus", (130, 40, 40)), ("coral", (200, 80, 120)), ("kelp", (40, 110, 60)),
    ("torch", (240, 200, 100)), ("lantern", (90, 80, 70)), ("lamp", (220, 180, 110)), ("chest", (160, 115, 50)),
    ("bed", (170, 40, 40)), ("table", (130, 95, 60)), ("rail", (125, 110, 90)), ("sculk", (12, 30, 36)),
]


def _wood(base):
    for w in sorted(WOOD, key=len, reverse=True):
        if base.startswith(w + "_") or base.startswith("stripped_" + w + "_"):
            return WOOD[w]
    return None


def _dye(base):
    for d in sorted(DYE, key=len, reverse=True):
        if base.startswith(d + "_"):
            return DYE[d]
    return None


_cache = {}
def color_of(name):
    """回傳 ((r,g,b), 是否確定)。"""
    r = _cache.get(name)
    if r: return r
    ns, _, base = name.partition(":") if ":" in name else ("minecraft", "", name)
    c = MOD.get(name)
    if c is not None and "leaves" in base:
        c = tuple(int(v * 0.85) for v in c)      # 樹葉貼圖有透明洞，平均色偏亮，壓暗一點
    if c is None and ns == "minecraft":
        c = EXACT.get(base)
        if c is None and "leaves" in base:
            for k in sorted(LEAVES, key=len, reverse=True):
                if base.startswith(k): c = LEAVES[k]; break
            c = c or (60, 120, 30)
        if c is None and any(base.endswith(s) for s in ("_log", "_wood", "_planks", "_stairs", "_slab", "_fence", "_door", "_trapdoor", "_fence_gate", "_hyphae", "_stem", "_sign", "_button", "_pressure_plate")):
            c = _wood(base)
        if c is None and any(k in base for k in ("wool", "concrete", "carpet", "terracotta", "stained_glass", "shulker_box", "candle", "bed", "glazed")):
            c = _dye(base)
            if c and "terracotta" in base and "glazed" not in base:
                c = tuple(int(v * 0.65 + 40) for v in c)
        if c is None and base.endswith("_ore"):
            c = (130, 125, 120)
    if c is not None:
        r = (c, True)
    else:
        for k, col in KEYWORDS:
            if k in base:
                r = (col, ns == "minecraft"); break
        if r is None:
            h = zlib.crc32(base.encode())
            r = ((90 + h % 120, 90 + (h >> 8) % 120, 90 + (h >> 16) % 120), False)
    _cache[name] = r
    return r
