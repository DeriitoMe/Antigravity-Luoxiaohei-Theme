"""罗小黑 · 绿荫小溪 —— Antigravity 主题安装器。

做法：在 Antigravity 安装包 resources/app.asar 里的 dist/preload.js 末尾，追加一段用标记包住的注入脚本
（由 build.py 生成），同时更新 asar 头部里该文件的 size、integrity 和其后所有文件的 offset。
卸载时去掉这段标记即可逐字节还原。首次安装会把原版备份为 app.asar.lxh-bak。

只用 Python 标准库。ASAR 读写思路参考了 antigravity-hakimi-theme（MIT）。

用法：
  python luoxiaohei_patch.py install   [Antigravity 目录 / Antigravity.exe / app.asar]
  python luoxiaohei_patch.py uninstall [同上]
  python luoxiaohei_patch.py status    [同上]
  python luoxiaohei_patch.py dry-run   [同上]   只在内存里模拟安装和卸载并校验，不写文件
"""
from __future__ import annotations

import hashlib
import json
import os
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # 以 python -I 运行时也能找到同目录的 build.py
import build  # noqa: E402

BEGIN = b"\n;/*LXH_THEME_BEGIN*/\n"
END = b"\n/*LXH_THEME_END*/\n"
BACKUP_SUFFIX = ".asar.lxh-bak"
PRELOAD_PATH = ("dist", "preload.js")


# ---------------------------------------------------------------- 定位安装包

def _resolve_candidate(raw: str | Path | None) -> Path | None:
    if not raw:
        return None
    p = Path(str(raw).strip().strip('"')).expanduser()
    if p.is_file() and p.name.lower() == "app.asar":
        return p
    if p.is_file() and p.suffix.lower() == ".exe":
        p = p.parent
    for cand in (p / "resources" / "app.asar", p / "app.asar"):
        if cand.is_file():
            return cand
    return None


def find_asar(explicit: str | None) -> Path:
    if explicit:
        found = _resolve_candidate(explicit)
        if not found:
            raise FileNotFoundError(f"在这个位置没找到 app.asar：{explicit}")
        return found
    local = os.environ.get("LOCALAPPDATA", "")
    program_files = os.environ.get("ProgramFiles", "")
    for cand in (
        os.environ.get("LXH_ASAR"),
        Path(local) / "Programs" / "antigravity",
        Path(local) / "Programs" / "Antigravity",
        Path(program_files) / "Antigravity",
        Path("/Applications/Antigravity.app/Contents/Resources/app.asar"),
    ):
        found = _resolve_candidate(cand)
        if found:
            return found
    raise FileNotFoundError(
        "没有自动找到 Antigravity 的 resources\\app.asar。\n"
        "请把 Antigravity.exe 或 app.asar 拖到 install.bat 上，或在命令行里传入路径。"
    )


def antigravity_running() -> bool:
    """Windows 上用 tasklist 判断 Antigravity 是否还在运行（含托盘常驻）。其他系统返回 False。"""
    if os.name != "nt":
        return False
    try:
        out = subprocess.run(
            ["tasklist", "/FI", "IMAGENAME eq Antigravity.exe", "/FO", "CSV", "/NH"],
            capture_output=True,
            timeout=15,
        ).stdout.decode("mbcs", errors="ignore")
    except (OSError, subprocess.SubprocessError):
        return False
    return "antigravity.exe" in out.lower()


# ---------------------------------------------------------------- ASAR 读写

def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def unpack(archive: bytes) -> tuple[dict, bytes]:
    marker, header_size, padded, length = struct.unpack_from("<4I", archive)
    if marker != 4 or padded + 4 != header_size or not (16 + length <= 8 + header_size <= len(archive)):
        raise ValueError("无法识别的 ASAR 文件头")
    tree = json.loads(archive[16 : 16 + length])
    return tree, archive[8 + header_size :]


def pack(tree: dict, payload: bytes) -> bytes:
    header = json.dumps(tree, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    pad = (len(header) + 3) & ~3
    return struct.pack("<4I", 4, pad + 8, pad + 4, len(header)) + header + bytes(pad - len(header)) + payload


def _walk_entries(files: dict):
    for entry in files.values():
        if "files" in entry:
            yield from _walk_entries(entry["files"])
        elif "offset" in entry:
            yield entry


def _entry(tree: dict, parts: tuple[str, ...]) -> dict:
    node = tree
    for part in parts:
        node = node["files"][part]
    if "offset" not in node:
        raise ValueError("preload.js 不在 asar 包内（unpacked），无法注入")
    return node


def _read(payload: bytes, entry: dict) -> bytes:
    start = int(entry["offset"])
    return payload[start : start + entry["size"]]


def package_info(archive: bytes) -> dict:
    tree, payload = unpack(archive)
    return json.loads(_read(payload, tree["files"]["package.json"]))


def strip_block(preload: bytes) -> bytes:
    if BEGIN not in preload and END not in preload:
        return preload
    if preload.count(BEGIN) != 1 or preload.count(END) != 1:
        raise ValueError("preload.js 里的主题标记不完整，已中止。可以用 app.asar.lxh-bak 手动还原")
    left, _, rest = preload.partition(BEGIN)
    _, _, right = rest.partition(END)
    return left + right


def transform(archive: bytes, action: str, inject: bytes = b"") -> bytes:
    """action 为 install 或 uninstall，返回新的 asar 字节；无变化时原样返回。"""
    tree, payload = unpack(archive)
    pkg = json.loads(_read(payload, tree["files"]["package.json"]))
    if pkg.get("name") != "antigravity":
        raise ValueError(f"这不是 Antigravity 的安装包（package name = {pkg.get('name')!r}）")

    pre = _entry(tree, PRELOAD_PATH)
    old = _read(payload, pre)
    clean = strip_block(old)
    new = clean + BEGIN + inject + END if action == "install" else clean
    if new == old:
        return archive

    start = int(pre["offset"])
    stop = start + pre["size"]
    delta = len(new) - (stop - start)
    for entry in _walk_entries(tree["files"]):
        if entry is pre:
            continue
        e_start = int(entry["offset"])
        if e_start >= stop:
            entry["offset"] = str(e_start + delta)
        elif e_start + entry["size"] > start:
            raise ValueError("ASAR 条目区间重叠，已中止")

    info = pre.get("integrity")
    if info:
        block = int(info.get("blockSize", 0))
        if info.get("algorithm") != "SHA256" or block <= 0:
            raise ValueError("不认识的 ASAR integrity 算法，已中止")
        info["hash"] = _sha256(new)
        info["blocks"] = [_sha256(new[i : i + block]) for i in range(0, len(new), block)]
    pre["size"] = len(new)
    return pack(tree, payload[:start] + new + payload[stop:])


def is_installed(archive: bytes) -> bool:
    tree, payload = unpack(archive)
    return BEGIN in _read(payload, _entry(tree, PRELOAD_PATH))


def self_check(before: bytes, inject: bytes) -> None:
    """在内存里走一遍：表头能原样重建、安装后能再次识别、卸载后与原版逐字节一致。"""
    tree, payload = unpack(before)
    if not is_installed(before) and pack(tree, payload) != before:
        raise ValueError("重建 asar 表头后与原文件不一致，为安全起见中止")
    installed = transform(before, "install", inject)
    if not is_installed(installed):
        raise ValueError("安装后没有检测到主题标记")
    if transform(installed, "install", inject) != installed:
        raise ValueError("重复安装结果不稳定")
    if transform(installed, "uninstall") != transform(before, "uninstall"):
        raise ValueError("卸载后无法逐字节还原")


# ---------------------------------------------------------------- 主流程

def write_atomic(target: Path, data: bytes) -> None:
    fd, tmp_name = tempfile.mkstemp(dir=target.parent, prefix=".lxh-", suffix=".tmp")
    tmp = Path(tmp_name)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        if tmp.read_bytes() != data:
            raise ValueError("写入校验失败，已中止")
        os.replace(tmp, target)
    finally:
        tmp.unlink(missing_ok=True)


def main(argv: list[str]) -> int:
    if len(argv) < 2 or argv[1] not in {"install", "uninstall", "status", "dry-run"}:
        print(__doc__)
        return 2
    action = argv[1]
    target = find_asar(argv[2] if len(argv) > 2 else None)
    before = target.read_bytes()
    pkg = package_info(before)
    print(f"Antigravity {pkg.get('version', '?')}：{target}")

    if action == "status":
        print("罗小黑主题：" + ("已安装" if is_installed(before) else "未安装"))
        backup = target.with_name(target.stem + BACKUP_SUFFIX)
        print("原版备份：" + (str(backup) if backup.exists() else "无"))
        return 0

    inject = build.build_inject_js().encode("utf-8")
    self_check(before, inject)

    if action == "dry-run":
        size = len(transform(before, "install", inject))
        print(f"模拟通过：安装后 app.asar 约 {size / 1024 / 1024:.1f} MB，卸载可逐字节还原。未写入任何文件。")
        return 0

    if antigravity_running():
        print("Antigravity 还在运行。请先完全退出（包括右下角托盘图标），再运行一次。")
        return 1

    after = transform(before, action, inject)
    if after == before:
        print("已经是目标状态，不需要改动。")
        return 0

    if action == "install" and not is_installed(before):
        backup = target.with_name(target.stem + BACKUP_SUFFIX)
        backup.write_bytes(before)
        print(f"已备份原版：{backup}")

    write_atomic(target, after)
    if action == "install":
        print("罗小黑主题已安装，重新打开 Antigravity 就能看到。")
    else:
        print("已卸载罗小黑主题，Antigravity 恢复原版。")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv))
    except PermissionError as e:
        sys.exit(f"写入失败（文件被占用）：请先完全退出 Antigravity（包括托盘图标）。\n详情：{e}")
    except Exception as e:  # noqa: BLE001  给双击运行的用户看的友好提示
        sys.exit(f"没有执行：{e}")
