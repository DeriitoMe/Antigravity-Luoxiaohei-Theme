"""把 theme/ 下的样式、脚本和 assets/ 下的素材打包成一个注入脚本 dist/inject.js。

目录：
  theme/core/              所有风格共用：小黑、agent 联动、台词、菜单、背景舞台脚本
  theme/skins/<id>/        每种装扮风格一个文件夹，skin.json 写名字、顺序、是否用背景舞台、CSS 文件列表。
                           皮肤 CSS 里照常写 html.lxh-on ...，打包时自动收窄成 html.lxh-on.lxh-skin-<id> ...，
                           所以各风格之间互不干扰。新加风格 = 新建一个文件夹。

素材由 tools/prepare_assets.py 从交接包生成：
  assets/backgrounds/bg01.webp、bg02.webp      两张背景
  assets/cat/<动作>.webp / <动作>.still.webp    猫形态小黑的原素材动画（去白边、裁边后）与首帧静态图
  assets/cat/cat-meta.json                       每个动作的尺寸、显示比例、朝向、时长

只用 Python 标准库。安装器（luoxiaohei_patch.py）和预览页（preview/mock.html）用的是同一份产物。

用法：python build.py
"""
from __future__ import annotations

import base64
import json
import re
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent
THEME = ROOT / "theme"
ASSETS = ROOT / "assets"
DIST = ROOT / "dist"

VERSION = "0.3.0"

# 顺序有意义：先拼各风格的 CSS，再拼共用 CSS；脚本按依赖顺序拼接（runtime 最后，负责启动）。
CORE = THEME / "core"
SKINS = THEME / "skins"
CORE_CSS = ["cat.css", "ui.css"]
JS_FILES = ["util.js", "stage.js", "sidebar.js", "tips.js", "cat.js", "heixiu.js", "agent.js", "runtime.js"]
# 背景：键名 -> (文件, 名字, 是否 TV 平涂风格)。「海报」风格只用森林乐队这一张。
BACKGROUNDS = {
    "bg01": ("bg01.webp", "森林乐队", False),
}
MIME = {".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
        ".ogg": "audio/ogg", ".wav": "audio/wav"}

def _read_text(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def collect_skins() -> list[dict]:
    skins = []
    for d in sorted(SKINS.iterdir()) if SKINS.is_dir() else []:
        meta_path = d / "skin.json"
        if not meta_path.is_file():
            continue
        meta = json.loads(_read_text(meta_path))
        if meta.get("id") != d.name:
            raise ValueError(f"{meta_path} 里的 id 应该和文件夹名一致：{d.name}")
        css = []
        for name in meta.get("css", []):
            text = _read_text(d / name)
            # url("svg:文件名.svg") → 内联成 data URL（文件放在风格文件夹的 svg/ 下）
            text = re.sub(
                r'url\("svg:([\w.-]+)"\)',
                lambda m: 'url("data:image/svg+xml;base64,'
                + base64.b64encode((d / "svg" / m.group(1)).read_bytes()).decode("ascii") + '")',
                text,
            )
            # 收窄作用范围：只在这个风格启用时生效
            css.append(f"/* ---- skins/{d.name}/{name} ---- */\n" + text.replace("html.lxh-on", f"html.lxh-on.lxh-skin-{d.name}"))
        skins.append({
            "id": d.name,
            "name": meta.get("name", d.name),
            "order": meta.get("order", 99),
            "stage": bool(meta.get("stage")),
            "tones": meta.get("tones", []),
            "css": "\n".join(css),
        })
    skins.sort(key=lambda k: k["order"])
    if not skins:
        raise ValueError("theme/skins/ 下没有任何风格")
    return skins


def collect_css(skins: list[dict]) -> str:
    parts = [s["css"] for s in skins]
    for name in CORE_CSS:
        p = CORE / name
        if p.is_file():
            parts.append(f"/* ---- core/{name} ---- */\n{_read_text(p)}")
    return "\n".join(parts)


def collect_js() -> str:
    parts = []
    for name in JS_FILES:
        p = CORE / name
        if p.is_file():
            parts.append(f"// ---- {name} ----\n{_read_text(p)}")
    return "\n".join(parts)


def _data_url(path: Path) -> str:
    mime = MIME.get(path.suffix.lower(), "application/octet-stream")
    return f"data:{mime};base64," + base64.b64encode(path.read_bytes()).decode("ascii")


def collect_assets() -> dict:
    backgrounds = []
    for key, (name, title, flat) in BACKGROUNDS.items():
        p = ASSETS / "backgrounds" / name
        if p.is_file():
            backgrounds.append({"key": key, "name": title, "flat": flat, "url": _data_url(p)})
    sprites = {}
    meta_path = ASSETS / "cat" / "cat-meta.json"
    if meta_path.is_file():
        for key, info in json.loads(_read_text(meta_path)).items():
            anim = ASSETS / "cat" / f"{key}.webp"
            still = ASSETS / "cat" / f"{key}.still.webp"
            if anim.is_file() and still.is_file():
                sprites[key] = {
                    "anim": _data_url(anim),
                    "still": _data_url(still),
                    **{k: info.get(k) for k in ("id", "w", "h", "scale", "faces", "loopMs")},
                }
    # 猫叫：assets/sounds/ 下的音频 + 精简映射表（tools/prepare_assets.py 生成）
    sounds = {}
    sound_map = {}
    snd_dir = ASSETS / "sounds"
    if (snd_dir / "sound-map.json").is_file():
        sound_map = json.loads(_read_text(snd_dir / "sound-map.json"))
        for f in sorted(snd_dir.iterdir()):
            if f.suffix in {".ogg", ".wav"}:
                sounds[f.name] = _data_url(f)
    return {"backgrounds": backgrounds, "sprites": sprites, "sounds": sounds, "soundMap": sound_map}


def build_inject_js() -> str:
    """返回完整的注入脚本文本：一个自带 try/catch 的立即执行函数，出错也不影响宿主应用。"""
    skins = collect_skins()
    css = collect_css(skins)
    js = collect_js()
    assets = collect_assets()
    boot = {
        "version": VERSION,
        "builtAt": time.strftime("%Y-%m-%d %H:%M:%S"),
        "css": css,
        "skins": [{"id": k["id"], "name": k["name"], "stage": k["stage"], "tones": k["tones"]} for k in skins],
        "backgrounds": assets["backgrounds"],
        "sprites": assets["sprites"],
        "sounds": assets["sounds"],
        "soundMap": assets["soundMap"],
    }
    # json.dumps 产出合法的 JS 字面量；把 "</" 转义掉，避免在 HTML 里内联时提前闭合 <script>。
    boot_literal = json.dumps(boot, ensure_ascii=False).replace("</", "<\\/")
    return (
        "(function () {\n"
        "'use strict';\n"
        "if (typeof window === 'undefined' || typeof document === 'undefined') return;\n"
        "if (window.__LXH_LOADED__) return;\n"
        "window.__LXH_LOADED__ = true;\n"
        "try {\n"
        f"const LXH = {boot_literal};\n"
        f"{js}\n"
        "} catch (err) {\n"
        "  try { console.warn('[luoxiaohei-theme] 启动失败，已跳过：', err); } catch (_) {}\n"
        "}\n"
        "})();\n"
    )


def main() -> None:
    DIST.mkdir(exist_ok=True)
    out = DIST / "inject.js"
    text = build_inject_js()
    out.write_text(text, encoding="utf-8")
    assets = collect_assets()
    bgs = ", ".join(b["name"] for b in assets["backgrounds"]) or "无（使用渐变占位背景）"
    print("风格：" + "、".join(f"{k['name']}（{k['id']}）" for k in collect_skins()))
    print(f"已生成 {out.relative_to(ROOT)}（{len(text.encode('utf-8')) / 1024:.0f} KB），背景：{bgs}，小黑动作 {len(assets['sprites'])} 个，猫叫 {len(assets['sounds'])} 条")
    if not assets["sprites"]:
        print("警告：没有找到小黑素材，请先运行 python tools/prepare_assets.py")


if __name__ == "__main__":
    main()
