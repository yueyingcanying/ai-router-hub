#!/usr/bin/env python3
"""
AI Router Hub - Chrome Native Messaging Host
由 Chrome 浏览器在需要时自动拉起，通过 stdin/stdout 管道通信，无需开放端口或手动输入 Token。
"""

import json
import locale
import os
import struct
import subprocess
import sys
import threading
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path

CONFIG_FILE = Path.home() / ".ai_router_hub_workspace"
SKIP_DIRS = {".git", "node_modules", "__pycache__", ".venv"}
SEND_LOCK = threading.Lock()
STATE_LOCK = threading.Lock()


def load_last_workspace() -> Path | None:
    try:
        if CONFIG_FILE.is_file():
            p = Path(CONFIG_FILE.read_text(encoding="utf-8").strip()).resolve()
            if p.is_dir():
                return p
    except Exception:
        pass
    return None


def save_last_workspace(p: Path):
    try:
        CONFIG_FILE.write_text(str(p), encoding="utf-8")
    except Exception:
        pass


def resolve_safe_path(workspace_root: Path | None, rel_path: str, allow_root: bool = True) -> Path:
    if workspace_root is None:
        raise PermissionError("尚未选择本地工作区，请先点击顶栏“📂 选择工作区”。")
    if not rel_path or rel_path in (".", "./"):
        if not allow_root:
            raise ValueError("缺少有效的 file path 参数")
        return workspace_root
    candidate = (workspace_root / rel_path).resolve()
    try:
        candidate.relative_to(workspace_root)
    except ValueError:
        raise PermissionError(f"禁止越权访问工作区外的路径: {rel_path}")
    return candidate


# ---- 共享工作区状态：所有 AI 共用同一份 STATE / LOG ----
SHARED_DIR_NAME = ".ai-router"
STATE_TEMPLATE = """# 共享工作区状态（所有 AI 共读共写）

## 当前目标
（待填写：这个工作区正在做什么）

## 已完成
-

## 待办
-

## 关键决定与注意事项
-
"""
LOG_HEADER = "# 操作日志（扩展自动追加，勿手动改）\n\n"


def ensure_shared_state(workspace_root: Path) -> Path:
    shared = workspace_root / SHARED_DIR_NAME
    shared.mkdir(parents=True, exist_ok=True)
    state_file = shared / "STATE.md"
    if not state_file.exists():
        state_file.write_text(STATE_TEMPLATE, encoding="utf-8")
    log_file = shared / "LOG.md"
    if not log_file.exists():
        log_file.write_text(LOG_HEADER, encoding="utf-8")
    return shared


def _tree_lines(root: Path, max_depth: int = 2, max_lines: int = 120) -> list:
    lines = []

    def walk(dir_path: Path, depth: int, prefix: str):
        if depth > max_depth or len(lines) >= max_lines:
            return
        try:
            items = sorted(dir_path.iterdir(), key=lambda p: (not p.is_dir(), p.name.lower()))
        except OSError:
            return
        for item in items:
            if len(lines) >= max_lines:
                lines.append(f"{prefix}…（目录过长，已截断）")
                return
            if item.is_dir():
                lines.append(f"{prefix}{item.name}/")
                if item.name not in SKIP_DIRS and item.name != SHARED_DIR_NAME:
                    walk(item, depth + 1, prefix + "  ")
            else:
                lines.append(f"{prefix}{item.name}")

    walk(root, 1, "- ")
    return lines


def _recent_files(root: Path, limit: int = 8) -> list:
    found = []
    visited = 0
    for dir_path, dir_names, file_names in os.walk(root):
        dir_names[:] = [d for d in dir_names if d not in SKIP_DIRS and d != SHARED_DIR_NAME]
        for name in file_names:
            visited += 1
            if visited > 3000:
                break
            p = Path(dir_path) / name
            try:
                found.append((p.stat().st_mtime, p.relative_to(root).as_posix()))
            except OSError:
                continue
        if visited > 3000:
            break
    found.sort(reverse=True)
    return [
        f"- {rel}（{datetime.fromtimestamp(mt).strftime('%m-%d %H:%M')}）"
        for mt, rel in found[:limit]
    ]


def workspace_brief(workspace_root: Path) -> dict:
    shared = ensure_shared_state(workspace_root)
    state_text = (shared / "STATE.md").read_text(encoding="utf-8", errors="replace").strip()
    log_lines = [
        ln for ln in (shared / "LOG.md").read_text(encoding="utf-8", errors="replace").splitlines()
        if ln.startswith("- ")
    ]
    parts = [
        "[共享工作区简报 · 所有 AI 共用同一工作区，以下为当前真实状态]",
        f"工作区路径: {workspace_root}",
        "目录（2 层）:",
        "\n".join(_tree_lines(workspace_root)) or "- （空目录）",
        "最近改动的文件:",
        "\n".join(_recent_files(workspace_root)) or "- （无）",
        f"[共享状态 {SHARED_DIR_NAME}/STATE.md]",
        state_text[:3000],
        f"[最近操作日志 {SHARED_DIR_NAME}/LOG.md]",
        "\n".join(log_lines[-15:]) if log_lines else "- （暂无记录）",
    ]
    return {"ok": True, "workspace": str(workspace_root), "brief": "\n".join(parts)[:7000]}


def append_log_entry(workspace_root: Path, provider: str, tool: str, detail: str, status: str) -> dict:
    shared = ensure_shared_state(workspace_root)
    def _clean(v, n):
        return " ".join(str(v or "").split()).replace("|", "/")[:n]
    clean_detail = " ".join(str(detail or "").split())[:200]
    line = (
        f"- {datetime.now().strftime('%Y-%m-%d %H:%M')} | {_clean(provider, 40) or 'unknown'} | "
        f"{_clean(tool, 40) or 'unknown'} | {_clean(status, 20) or 'done'} | {clean_detail}\n"
    )
    with open(shared / "LOG.md", "a", encoding="utf-8") as f:
        f.write(line)
    return {"ok": True, "logged": line.strip()}


def read_message() -> dict | None:
    raw_len = sys.stdin.buffer.read(4)
    if not raw_len or len(raw_len) < 4:
        return None
    msg_len = struct.unpack("<I", raw_len)[0]
    raw_msg = sys.stdin.buffer.read(msg_len)
    if not raw_msg:
        return None
    return json.loads(raw_msg.decode("utf-8"))


def send_message(payload: dict):
    encoded = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    if len(encoded) > 1000 * 1000:
        encoded = json.dumps({"id": payload.get("id"), "ok": False,
                              "error": f"响应过大（{len(encoded)} 字节），超过 Native Messaging 1MB 上限"},
                             ensure_ascii=False).encode("utf-8")
    with SEND_LOCK:
        sys.stdout.buffer.write(struct.pack("<I", len(encoded)))
        sys.stdout.buffer.write(encoded)
        sys.stdout.buffer.flush()


def pick_folder_dialog(initial_dir: Path | None) -> str:
    import tkinter as tk
    from tkinter import filedialog

    root = tk.Tk()
    root.withdraw()
    try:
        root.attributes("-topmost", True)
        root.lift()
        root.focus_force()
    except Exception:
        pass
    selected = filedialog.askdirectory(
        title="选择 AI Router Hub 本地工作区",
        initialdir=str(initial_dir) if initial_dir else str(Path.home())
    )
    try:
        root.destroy()
    except Exception:
        pass
    return selected or ""



PROTECTED_DIR_NAMES = {".git", ".vscode", ".idea", ".github", ".husky", ".claude"}
PROTECTED_FILE_NAMES = {
    "package.json", "pyproject.toml", "setup.py", "setup.cfg", "makefile",
    ".npmrc", ".yarnrc", ".yarnrc.yml", "claude.md",
}
PROTECTED_EXTS = (".ps1", ".psm1", ".bat", ".cmd", ".sh", ".vbs")


def guard_protected_write(rel_path: str, confirmed: bool, workspace_root: Path | None = None) -> str | None:
    """受保护路径需用户在卡片上确认；.ai-router/LOG.md 一律拒绝手动改写。原始路径与解析后路径都检查。"""
    raw = str(rel_path or "").replace("\\", "/")
    body = raw[2:] if len(raw) >= 2 and raw[1] == ":" else raw
    if ":" in body:
        return f"路径含 ':'（疑似备用数据流）: {rel_path}"
    candidates = [raw]
    if workspace_root is not None:
        try:
            candidates.append((workspace_root / raw).resolve().relative_to(workspace_root).as_posix())
        except (ValueError, OSError):
            pass  # 越界由 resolve_safe_path 报错
    for path_str in candidates:
        segs = [s.rstrip(". ").lower() for s in path_str.split("/") if s]
        if not segs:
            continue
        name = segs[-1]
        if name == "log.md" and ".ai-router" in segs:
            return "禁止手动改写 .ai-router/LOG.md（操作日志由扩展自动记录）"
        protected = (
            any(s in PROTECTED_DIR_NAMES for s in segs)
            or name in PROTECTED_FILE_NAMES
            or name.endswith(PROTECTED_EXTS)
        )
        if protected and not confirmed:
            return f"受保护路径需用户确认后才能写入: {rel_path}"
    return None

def run_shell(cmd: str, cwd: Path, timeout: int = 60):
    """stdin 置空；超时连同进程树一起结束，避免孙进程攥住管道导致永久挂起。"""
    kwargs = {"cwd": str(cwd), "shell": True, "stdin": subprocess.DEVNULL,
              "stdout": subprocess.PIPE, "stderr": subprocess.PIPE}
    if os.name == "nt":
        kwargs["creationflags"] = subprocess.CREATE_NEW_PROCESS_GROUP
    else:
        kwargs["start_new_session"] = True
    proc = subprocess.Popen(cmd, **kwargs)
    try:
        out, err = proc.communicate(timeout=timeout)
    except subprocess.TimeoutExpired:
        if os.name == "nt":
            subprocess.run(["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                           capture_output=True, stdin=subprocess.DEVNULL)
        else:
            import signal
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except OSError:
                pass
        try:
            proc.communicate(timeout=5)
        except subprocess.TimeoutExpired:
            pass
        raise
    return subprocess.CompletedProcess(cmd, proc.returncode, out, err)


TOOL_ACTIONS = {"list_dir", "read_file", "edit_file", "write_file", "delete_file", "run_command"}


def handle_request(state: dict, req: dict) -> dict:
    action = req.get("action")
    if req.get("channel") == "tool" and action not in TOOL_ACTIONS:
        return {"ok": False, "error": f"工具通道不允许的操作: {action}"}

    with STATE_LOCK:
        workspace: Path | None = state["workspace"]

    if action == "health":
        return {
            "ok": True,
            "workspace": str(workspace) if workspace else "",
            "platform": sys.platform
        }

    if action == "load_project_rules":
        if workspace is None or not workspace.is_dir():
            return {"ok": True, "rulesText": "", "commands": []}
        parts = []
        for candidate_rel in ("CLAUDE.md", ".claude/CLAUDE.md"):
            p = workspace / candidate_rel
            if p.is_file():
                txt = p.read_text(encoding="utf-8", errors="replace")[:12000]
                parts.append(f"### {candidate_rel}\n{txt}")
        rules_dir = workspace / ".claude" / "rules"
        if rules_dir.is_dir():
            for md in sorted(rules_dir.glob("*.md")):
                txt = md.read_text(encoding="utf-8", errors="replace")[:6000]
                parts.append(f"### .claude/rules/{md.name}\n{txt}")
        commands = []
        cmd_dir = workspace / ".claude" / "commands"
        if cmd_dir.is_dir():
            for md in sorted(cmd_dir.glob("*.md")):
                commands.append({
                    "name": md.stem,
                    "content": md.read_text(encoding="utf-8", errors="replace")[:6000]
                })
        return {
            "ok": True,
            "rulesText": "\n\n".join(parts),
            "commands": commands
        }

    if action == "workspace_brief":
        if workspace is None or not workspace.is_dir():
            raise PermissionError("尚未选择本地工作区，请先点击顶栏“📂 选择工作区”。")
        return workspace_brief(workspace)

    if action == "append_log":
        if workspace is None or not workspace.is_dir():
            raise PermissionError("尚未选择本地工作区，请先点击顶栏“📂 选择工作区”。")
        return append_log_entry(
            workspace,
            req.get("provider", ""),
            req.get("tool", ""),
            req.get("detail", ""),
            req.get("status", ""),
        )

    if action == "pick_workspace":
        selected = pick_folder_dialog(workspace)
        if not selected:
            return {"ok": False, "cancelled": True, "error": "已取消选择文件夹"}
        p = Path(selected).resolve()
        if not p.is_dir():
            return {"ok": False, "error": f"无效目录: {selected}"}
        with STATE_LOCK:
            state["workspace"] = p
        save_last_workspace(p)
        return {"ok": True, "workspace": str(p)}

    if action == "set_workspace":
        raw_path = (req.get("path") or "").strip()
        if not raw_path:
            return {"ok": False, "error": "路径不能为空"}
        p = Path(raw_path).resolve()
        if not p.is_dir():
            return {"ok": False, "error": f"目录不存在: {raw_path}"}
        with STATE_LOCK:
            state["workspace"] = p
        save_last_workspace(p)
        return {"ok": True, "workspace": str(p)}

    if action == "list_dir":
        rel = req.get("path", ".")
        target = resolve_safe_path(workspace, rel)
        if not target.is_dir():
            return {"ok": False, "error": f"不是目录: {rel}"}
        entries = []
        for item in sorted(target.iterdir(), key=lambda p: (not p.is_dir(), p.name.lower())):
            if item.name in SKIP_DIRS:
                continue
            entries.append({
                "name": item.name,
                "type": "dir" if item.is_dir() else "file",
                "size": item.stat().st_size if item.is_file() else None
            })
            if len(entries) >= 200:
                break
        return {"ok": True, "entries": entries}

    if action == "read_file":
        rel = req.get("path", "")
        target = resolve_safe_path(workspace, rel, allow_root=False)
        if not target.is_file():
            return {"ok": False, "error": f"文件不存在: {rel}"}
        content = target.read_text(encoding="utf-8", errors="replace")
        if len(content) > 60000:
            content = content[:60000] + "\n\n... [文件过长，已截断至前 60000 字符]"
        return {"ok": True, "path": rel, "content": content}

    if action == "write_file":
        rel = req.get("path", "")
        guard_err = guard_protected_write(rel, req.get("confirmed") is True, workspace)
        if guard_err:
            return {"ok": False, "error": guard_err}
        content = req.get("content", "")
        target = resolve_safe_path(workspace, rel, allow_root=False)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8")
        return {"ok": True, "path": rel, "bytes": len(content.encode("utf-8"))}

    if action == "edit_file":
        rel = req.get("path", "")
        guard_err = guard_protected_write(rel, req.get("confirmed") is True, workspace)
        if guard_err:
            return {"ok": False, "error": guard_err}
        old_str = req.get("target", "")
        new_str = req.get("replacement", "")
        target = resolve_safe_path(workspace, rel, allow_root=False)
        if not target.is_file():
            return {"ok": False, "error": f"文件不存在: {rel}"}
        text = target.read_text(encoding="utf-8")
        if old_str not in text:
            return {"ok": False, "error": f"在 {rel} 中未找到匹配的目标文本"}
        updated = text.replace(old_str, new_str, 1)
        target.write_text(updated, encoding="utf-8")
        return {"ok": True, "path": rel}

    if action == "delete_file":
        rel = req.get("path", "")
        guard_err = guard_protected_write(rel, req.get("confirmed") is True, workspace)
        if guard_err:
            return {"ok": False, "error": guard_err}
        target = resolve_safe_path(workspace, rel, allow_root=False)
        if target == workspace:
            return {"ok": False, "error": "禁止删除工作区根目录"}
        if not target.exists():
            return {"ok": False, "error": f"文件不存在: {rel}"}
        if target.is_dir():
            return {"ok": False, "error": f"{rel} 是目录，为防误删请改用 run_command 确认后删除"}
        target.unlink()
        return {"ok": True, "path": rel, "deleted": True}

    if action == "run_command":
        if req.get("channel") == "tool" and req.get("confirmed") is not True:
            return {"ok": False, "error": "run_command 需用户确认后才能执行"}
        if workspace is None:
            raise PermissionError("尚未选择本地工作区，请先点击顶栏“📂 选择工作区”。")
        cmd = (req.get("command") or "").strip()
        if not cmd:
            return {"ok": False, "error": "命令不能为空"}
        proc = run_shell(cmd, workspace)

        def decode_bytes(raw: bytes) -> str:
            if not raw:
                return ""
            # Windows 控制台/PowerShell 管道输出常为 GBK；Python 3.15 起 locale 编码默认 UTF-8，
            # 只靠 getpreferredencoding 回退会把 GBK 中文解成替换符，故显式试 gb18030
            for enc in ("utf-8", "gb18030"):
                try:
                    return raw.decode(enc)
                except UnicodeDecodeError:
                    continue
            return raw.decode(locale.getpreferredencoding(False) or "utf-8", errors="replace")

        stdout_str = decode_bytes(proc.stdout)
        stderr_str = decode_bytes(proc.stderr)
        output = stdout_str + (("\n[stderr]\n" + stderr_str) if stderr_str else "")
        if len(output) > 20000:
            output = output[:20000] + "\n... [输出已截断]"
        return {
            "ok": True,
            "exitCode": proc.returncode,
            "output": output.strip() or "(无输出)"
        }

    if action == "http_chat":
        endpoint = (req.get("endpoint") or "").strip()
        api_key = (req.get("apiKey") or "").strip()
        model = (req.get("model") or "").strip()
        messages = req.get("messages") or []
        if not endpoint.startswith("http"):
            return {"ok": False, "error": f"无效的接口地址: {endpoint}"}

        payload = json.dumps({
            "model": model,
            "messages": messages,
            "stream": False
        }, ensure_ascii=False).encode("utf-8")

        http_req = urllib.request.Request(
            endpoint,
            data=payload,
            method="POST",
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {api_key}",
                "User-Agent": "AI-Router-Hub/1.0"
            }
        )
        try:
            with urllib.request.urlopen(http_req, timeout=120) as resp:
                raw = resp.read().decode("utf-8", errors="replace")
                parsed = json.loads(raw)
                choice = (parsed.get("choices") or [{}])[0]
                msg_obj = choice.get("message") or {}
                raw_content = msg_obj.get("content")
                if isinstance(raw_content, list):
                    content = "".join(
                        p if isinstance(p, str) else (p.get("text") or p.get("content") or "")
                        for p in raw_content
                        if isinstance(p, (str, dict))
                    )
                else:
                    content = raw_content or ""
                reasoning = msg_obj.get("reasoning_content") or msg_obj.get("reasoning") or ""
                return {"ok": True, "content": content, "reasoning": reasoning, "usage": parsed.get("usage")}
        except urllib.error.HTTPError as he:
            err_body = he.read().decode("utf-8", errors="replace")[:400]
            return {"ok": False, "error": f"API HTTP {he.code}: {err_body}"}
        except Exception as e:
            return {"ok": False, "error": f"Python 请求失败 ({endpoint}): {e}"}

    return {"ok": False, "error": f"未知操作: {action}"}


BACKGROUND_ACTIONS = {"http_chat", "run_command"}


def dispatch(state: dict, req: dict):
    req_id = req.get("id")
    try:
        res = handle_request(state, req)
    except PermissionError as pe:
        res = {"ok": False, "error": str(pe)}
    except subprocess.TimeoutExpired:
        res = {"ok": False, "error": "命令执行超时（限制 60 秒）"}
    except Exception as e:
        res = {"ok": False, "error": str(e)}
    res["id"] = req_id
    send_message(res)


def main():
    state = {"workspace": load_last_workspace()}
    while True:
        try:
            req = read_message()
        except (ValueError, UnicodeDecodeError):
            continue  # 单条坏消息不应让宿主退出
        if req is None:
            break
        if not isinstance(req, dict):
            continue
        action = req.get("action")
        if action in BACKGROUND_ACTIONS:
            threading.Thread(target=dispatch, args=(state, req), daemon=True).start()
        else:
            dispatch(state, req)


if __name__ == "__main__":
    main()
