"""把交接包里的猫形态小黑 GIF 和背景图处理成主题能直接内嵌的素材（开发时运行一次即可）。

做的事：
1. 猫猫 GIF（不重画，只做技术处理）：
   - 逐帧合成为 RGBA，0ms 帧延迟按 100ms 处理；
   - 去白边：GIF 原本是对着白底抗锯齿的，轮廓外圈是一圈浅色像素，放到深绿背景上会露白毛边。
     只去掉“紧贴深色描边、又挨着透明区”的浅色外圈像素，并把剩下的过渡像素改成半透明的描边色；
     画面里本来就是白色的部分（眼白、水花）不受影响；
   - 按所有帧的并集裁掉四周空白，统一以画布底边作为“脚底线”，切换动作时不会上下跳；
   - 导出动态 WebP（带 8 位透明）和一张首帧静态图（关闭动效时用）。
2. 背景：两张候选背景按原始分辨率转成 WebP，不做放大。
3. 嘿咻监工素材（heixiu_assets/）同样处理，一并写进 cat-meta.json；
4. 猫叫：把 cat_sounds/action_sound_map.json 用到的音频复制到 assets/sounds/（编号做文件名），写出精简映射表 sound-map.json；
5. 写出 assets/cat/cat-meta.json，记录每个动作的尺寸、时长、显示比例和朝向。

需要 Pillow 和 numpy；安装器本身仍然只用标准库，直接用这里产出的文件。

用法：python tools/prepare_assets.py ["E:\\luoxiaohei atg\\handoff_package"]
"""
from __future__ import annotations

import json
import shutil
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageSequence

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_SRC = Path(r"E:\luoxiaohei atg\handoff_package")
OUT_CAT = ROOT / "assets" / "cat"
OUT_BG = ROOT / "assets" / "backgrounds"
OUT_SND = ROOT / "assets" / "sounds"

# 动作表：id -> (英文键名, 显示比例, 原图朝向)。
# 显示比例让各套 GIF 里的小黑身高大致一致（源图画布大小和画风缩放都不同）。
# 朝向只对会移动的动作有意义：left = 原图朝左走/跑，front = 正面。
# 11_打地鼠 是不透明白底，交接单要求抠图后才能用，这里不收录。
ACTIONS = {
    "01": ("lie_daze", 0.27, "front"),
    "02": ("lie_tail", 0.42, "front"),
    "03": ("nap_sit", 0.20, "front"),
    "04": ("walk", 0.48, "right"),
    "05": ("run", 0.32, "left"),
    "06": ("leap", 0.34, "left"),
    "07": ("roll", 0.30, "front"),
    "08": ("wand", 0.28, "front"),
    "09": ("bat", 0.30, "front"),
    "10": ("poke", 0.23, "front"),
    "12": ("groom", 0.33, "front"),
    "13": ("shake", 0.34, "front"),
    "14": ("happy", 0.23, "front"),
    "15": ("wave", 0.30, "front"),
    "16": ("surf", 0.34, "front"),
    "17": ("melon", 0.35, "front"),
    "18": ("burger", 0.44, "front"),
    "19": ("guitar", 0.42, "front"),
    "20": ("coins", 0.33, "front"),
}

# 嘿咻监工素材：文件名 -> (键名, 显示比例, 朝向)。toss_tail 是 02 号趴桌甩尾的发力片段，比例和 lie_tail 一致。
HEIXIU = {
    "xiaohei_toss_tail.gif": ("toss_tail", 0.42, "front"),
    "heixiu_spin_air.gif": ("heixiu_spin", 0.5, "front"),
    "heixiu_supervise.gif": ("heixiu_watch", 0.4, "front"),
    "heixiu_happy.gif": ("heixiu_happy", 0.45, "front"),
}

BACKGROUNDS = {
    "bg01": ("bg_01_official_forest_band.png", "官方森系大树乐队"),
    "bg02": ("bg_02_tv_flat_topdown_stream.png", "TV 平涂竹林溪流"),
}

INK_LUM = 110      # 比这暗的算“描边/身体”
LIGHT_LUM = 120    # 去完白描边后，残留在外圈、比这亮的过渡像素改成半透明描边色
WHITE_MIN = 165    # “近白色”：三个通道都高于这个值
WHITE_CHROMA = 48  # 且通道差小于这个值（排除黄、橙、浅绿等有颜色的浅色）


def _lum(rgb: np.ndarray) -> np.ndarray:
    return rgb[..., 0] * 0.299 + rgb[..., 1] * 0.587 + rgb[..., 2] * 0.114


def _neighbors(mask: np.ndarray, conn8: bool = True) -> np.ndarray:
    """返回“至少有一个邻居为 True”的布尔图。"""
    p = np.pad(mask, 1)
    h, w = mask.shape
    offs = [(-1, 0), (1, 0), (0, -1), (0, 1)]
    if conn8:
        offs += [(-1, -1), (-1, 1), (1, -1), (1, 1)]
    out = np.zeros_like(mask)
    for dy, dx in offs:
        out |= p[1 + dy : 1 + dy + h, 1 + dx : 1 + dx + w]
    return out


def dehalo(frame: np.ndarray) -> np.ndarray:
    """frame: HxWx4 uint8。返回去白边后的新数组。

    源 GIF 是表情包式的“白色外描边 + 对白底抗锯齿”。从透明区出发向内漫水填充，
    只吃掉和外部连通的近白色像素（白描边、白底块）；被深色描边围住的白色（眼白、气泡）不连通，保留。
    """
    f = frame.copy()
    rgb = f[..., :3].astype(np.int16)
    mx, mn = rgb.max(axis=2), rgb.min(axis=2)
    opaque = f[..., 3] > 0
    whiteish = opaque & (mn > WHITE_MIN) & (mx - mn < WHITE_CHROMA)
    outside = ~opaque
    while True:
        grow = outside | (whiteish & _neighbors(outside, conn8=False))
        if (grow == outside).all():
            break
        outside = grow
    f[outside & opaque, 3] = 0

    # 剩下的外圈过渡像素：改成相邻描边色并降低不透明度，形成柔和的抗锯齿边。
    rgbf = f[..., :3].astype(np.float32)
    opaque = f[..., 3] > 0
    lum = _lum(rgbf)
    ink = opaque & (lum < INK_LUM)
    edge = opaque & _neighbors(~opaque, conn8=False) & ~ink & _neighbors(ink) & (lum > LIGHT_LUM)
    if edge.any():
        h, w = ink.shape
        p_rgb = np.pad(rgbf, ((1, 1), (1, 1), (0, 0)))
        p_ink = np.pad(ink, 1)
        acc = np.zeros((h, w, 3), np.float32)
        cnt = np.zeros((h, w), np.float32)
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                m = p_ink[1 + dy : 1 + dy + h, 1 + dx : 1 + dx + w]
                acc += p_rgb[1 + dy : 1 + dy + h, 1 + dx : 1 + dx + w] * m[..., None]
                cnt += m
        avg = acc / np.maximum(cnt, 1)[..., None]
        f[edge, :3] = avg[edge].astype(np.uint8)
        f[edge, 3] = 140
    # 完全透明的像素颜色清零，避免压缩时把底色渗出来。
    f[f[..., 3] == 0, :3] = 0
    return f


def load_frames(path: Path) -> tuple[list[np.ndarray], list[int]]:
    im = Image.open(path)
    frames, durations = [], []
    for fr in ImageSequence.Iterator(im):
        d = int(fr.info.get("duration", im.info.get("duration", 100)) or 0)
        durations.append(d if d >= 20 else 100)  # 0ms 头（08、17）按 100ms 处理
        frames.append(np.array(fr.convert("RGBA")))
    return frames, durations


def _process_gif(path: Path, key: str, out_dir: Path, extra: dict) -> dict:
    """去白边、按全部帧裁边、导出动态 WebP + 首帧静态图，返回元数据。"""
    frames, durations = load_frames(path)
    frames = [dehalo(f) for f in frames]
    alpha = np.zeros(frames[0].shape[:2], bool)
    for f in frames:
        alpha |= f[..., 3] > 0
    ys, xs = np.nonzero(alpha)
    pad = 2
    x0, x1 = max(xs.min() - pad, 0), min(xs.max() + pad + 1, alpha.shape[1])
    y0, y1 = max(ys.min() - pad, 0), min(ys.max() + 1, alpha.shape[0])
    imgs = [Image.fromarray(f[y0:y1, x0:x1]) for f in frames]
    anim = out_dir / f"{key}.webp"
    imgs[0].save(
        anim, "WEBP", save_all=True, append_images=imgs[1:], duration=durations,
        loop=0, lossless=True, method=6, minimize_size=True,
    )
    still = out_dir / f"{key}.still.webp"
    imgs[0].save(still, "WEBP", lossless=True, method=6)
    size = anim.stat().st_size + still.stat().st_size
    print(f"  {key:16s} {x1 - x0:3d}x{y1 - y0:<3d} {len(frames):2d} 帧 {sum(durations):5d}ms  {size / 1024:6.1f} KB")
    return {
        "src": path.name,
        "w": int(x1 - x0),
        "h": int(y1 - y0),
        **extra,
        "frames": len(frames),
        "loopMs": int(sum(durations)),
        "_size": size,
    }


def process_cat(src_dir: Path) -> dict:
    OUT_CAT.mkdir(parents=True, exist_ok=True)
    meta = {}
    for gid, (key, scale, faces) in ACTIONS.items():
        matches = sorted((src_dir / "cat_actions").glob(f"{gid}_*.gif"))
        if not matches:
            print(f"  跳过 {gid}：没找到 GIF")
            continue
        meta[key] = _process_gif(matches[0], key, OUT_CAT, {"id": gid, "scale": scale, "faces": faces})
    # 嘿咻监工素材（交接包 heixiu_assets/，同样只做去白边和裁边）
    for name, (key, scale, faces) in HEIXIU.items():
        path = src_dir / "heixiu_assets" / name
        if not path.is_file():
            print(f"  跳过 {name}：没找到")
            continue
        meta[key] = _process_gif(path, key, OUT_CAT, {"id": "", "scale": scale, "faces": faces})
    total = sum(m.pop("_size") for m in meta.values())
    (OUT_CAT / "cat-meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"  动画素材合计 {total / 1024:.0f} KB")
    return meta


def process_sounds(src_dir: Path) -> None:
    """把映射表里用到的猫叫复制到 assets/sounds/，改用编号做文件名，并写出精简后的映射表。"""
    sdir = src_dir / "cat_sounds"
    map_path = sdir / "action_sound_map.json"
    if not map_path.is_file():
        print("  跳过：没找到 cat_sounds/action_sound_map.json")
        return
    OUT_SND.mkdir(parents=True, exist_ok=True)
    for old in OUT_SND.glob("*"):
        if old.suffix in {".ogg", ".wav"}:
            old.unlink()
    smap = json.loads(map_path.read_text(encoding="utf-8"))
    used: dict[str, str] = {}

    def sound_id(rel: str) -> str:
        if rel not in used:
            src = sdir / rel
            stem = src.stem.split("_")[0] if src.stem[:3].isdigit() else src.stem.split("_")[-1]
            sid = f"s{stem}"
            shutil.copyfile(src, OUT_SND / f"{sid}{src.suffix}")
            used[rel] = f"{sid}{src.suffix}"
        return used[rel]

    def convert(entry: dict) -> dict:
        out = {k: v for k, v in entry.items() if k not in {"sounds", "easterEggSounds", "file", "note", "label", "pairedAction"}}
        out["sounds"] = [sound_id(r) for r in entry.get("sounds", [])]
        if entry.get("easterEggSounds"):
            out["easterEggSounds"] = [sound_id(r) for r in entry["easterEggSounds"]]
        return out

    slim = {
        "audioPolicy": smap["audioPolicy"],
        "events": {k: convert(v) for k, v in smap["events"].items()},
        "actions": {k: convert(v) for k, v in smap["actions"].items() if v.get("sounds")},
    }
    (OUT_SND / "sound-map.json").write_text(json.dumps(slim, ensure_ascii=False, indent=2), encoding="utf-8")
    total = sum((OUT_SND / f).stat().st_size for f in used.values())
    print(f"  猫叫 {len(used)} 条，合计 {total / 1024:.0f} KB")


def process_backgrounds(src_dir: Path) -> None:
    OUT_BG.mkdir(parents=True, exist_ok=True)
    for key, (name, title) in BACKGROUNDS.items():
        src = src_dir / "backgrounds" / name
        if not src.is_file():
            print(f"  跳过 {key}：没找到 {name}")
            continue
        im = Image.open(src).convert("RGB")
        out = OUT_BG / f"{key}.webp"
        im.save(out, "WEBP", quality=88, method=6)
        print(f"  {key} {title}：{im.width}x{im.height} {out.stat().st_size / 1024:.0f} KB")


def main(argv: list[str]) -> int:
    src = Path(argv[1]) if len(argv) > 1 else DEFAULT_SRC
    if not (src / "cat_actions").is_dir():
        print(f"没找到交接包目录：{src}")
        return 1
    print("处理猫猫动作：")
    process_cat(src)
    print("处理背景：")
    process_backgrounds(src)
    print("处理猫叫：")
    process_sounds(src)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
