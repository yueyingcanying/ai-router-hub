#!/usr/bin/env python3
"""
AI Router Hub - Chrome Native Messaging Host
由 Chrome 浏览器在需要时自动拉起，通过 stdin/stdout 管道通信，无需开放端口或手动输入 Token。
"""

import http.client
import json
import locale
import os
import socket
import struct
import subprocess
import sys
import threading
import urllib.error
import urllib.request
from pathlib import Path
if __package__:
    from .notion_vault import vault_request
    from .workspace_tools import apply_patch, run_session
else:
    from notion_vault import vault_request
    from workspace_tools import apply_patch, run_session

CONFIG_FILE = Path.home() / ".ai_router_hub_workspace"
SKIP_DIRS = {".git", "node_modules", "__pycache__", ".venv"}
SEND_LOCK = threading.Lock()
STATE_LOCK = threading.Lock()
CHAT_JOBS = {}


class ChatTransport(urllib.request.HTTPHandler, urllib.request.HTTPSHandler,
                    urllib.request.HTTPRedirectHandler):
    """Per-request transport. Keep system proxy and TLS verification defaults."""
    def __init__(self):
        urllib.request.HTTPSHandler.__init__(self)
        self.cancelled = threading.Event()
        self.sock = None

    def redirect_request(self, *args):
        # Never replay a request or forward Authorization to a redirect target.
        return None

    def cancel(self):
        self.cancelled.set()
        if self.sock is not None:
            try:
                self.sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass

    def _open(self, request, connection_type):
        job = self

        class Connection(connection_type):
            def connect(self):
                if job.cancelled.is_set():
                    raise InterruptedError()
                super().connect()
                job.sock = self.sock
                if job.cancelled.is_set():
                    self.close()
                    raise InterruptedError()

        return self.do_open(Connection, request)

    def http_open(self, request):
        return self._open(request, http.client.HTTPConnection)

    def https_open(self, request):
        return self._open(request, http.client.HTTPSConnection)


def load_workspaces():
    try:
        raw = CONFIG_FILE.read_text(encoding="utf-8").strip()
        values = json.loads(raw) if raw.startswith("[") else [raw]
        return list(dict.fromkeys(Path(v).resolve() for v in values if v and Path(v).is_dir()))
    except (OSError, ValueError, TypeError):
        return []


def workspace_info(roots):
    return {"ok": True, "workspace": str(roots[0]) if roots else "",
            "workspaces": [str(root) for root in roots]}


def save_workspaces(state, roots):
    tmp = CONFIG_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps([str(root) for root in roots]), encoding="utf-8")
    tmp.replace(CONFIG_FILE)
    state["workspaces"] = roots
    state["workspace"] = roots[0] if roots else None
    return workspace_info(roots)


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
            return "禁止手动改写 .ai-router/LOG.md（旧版日志受保护）"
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


TOOL_ACTIONS = {"list_dir", "read_file", "edit_file", "write_file", "delete_file", "run_command", "apply_patch"}


def handle_request(state: dict, req: dict) -> dict:
    action = req.get("action")
    if req.get("channel") == "tool" and action not in TOOL_ACTIONS:
        return {"ok": False, "error": f"工具通道不允许的操作: {action}"}

    with STATE_LOCK:
        workspace: Path | None = state["workspace"]
        roots = state.get("workspaces", [workspace] if workspace else [])
    if req.get("targetWorkspace"):
        target_root = Path(req["targetWorkspace"])
        if target_root not in roots or target_root.resolve() != target_root or not target_root.is_dir():
            raise PermissionError("目录已移除或不可用，请重新选择")
        workspace = target_root
    if req.get("expectedWorkspace") and Path(req["expectedWorkspace"]) != workspace:
        raise PermissionError("工作区已切换，请重新发起操作")
    if action == "apply_patch":
        return apply_patch(workspace, req, resolve_safe_path, guard_protected_write)

    if action in ("protect_notion_token", "restore_notion_token"):
        return vault_request(req)

    if action == "finish_log_import":
        # Only discard this installation's staging file after an exact read-back.
        pending = Path(__file__).resolve().with_name("legacy-operations.local.json")
        with STATE_LOCK:
            if pending.is_symlink() or not pending.is_file():
                return {"ok": True}
            rows = json.loads(pending.read_text(encoding="utf-8"))
            if not rows or rows != req.get("verified"):
                return {"ok": False, "error": "旧日志未校验，已保留暂存文件"}
            pending.unlink()
        return {"ok": True}

    if action == "health":
        return {
            "ok": True,
            **workspace_info(roots),
            "pendingLogImport": Path(__file__).resolve().with_name("legacy-operations.local.json").is_file(),
            "platform": sys.platform
        }

    if action == "load_project_rules":
        if workspace is None or not workspace.is_dir():
            return {"ok": True, "rulesText": "", "commands": []}
        if req.get("commandName"):
            folder = resolve_safe_path(workspace, ".claude/commands")
            commands = []
            if folder.is_dir():
                for md in folder.glob("*.md"):
                    if md.stem == req["commandName"] and md.is_file():
                        path = resolve_safe_path(workspace, ".claude/commands/" + md.name)
                        commands.append({"name": md.stem, "content": path.read_text(encoding="utf-8", errors="replace")[:6000]})
                        break
            return {"ok": True, "commands": commands}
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

    if action == "pick_workspace":
        selected = pick_folder_dialog(workspace)
        if not selected:
            return {"ok": False, "cancelled": True, "error": "已取消选择文件夹"}
        p = Path(selected).resolve()
        if not p.is_dir():
            return {"ok": False, "error": f"无效目录: {selected}"}
        with STATE_LOCK:
            current = state.get("workspaces", roots)
            if any(p.is_relative_to(existing) for existing in current):
                return {**workspace_info(current), "covered": True}
            roots = [existing for existing in current if not existing.is_relative_to(p)]
            if current and current[0].is_relative_to(p):
                roots.insert(0, p)
            else:
                roots.append(p)
            return save_workspaces(state, roots)

    if action in ("remove_workspace", "default_workspace"):
        with STATE_LOCK:
            current = state.get("workspaces", roots)
            p = Path(req["path"])
            if p not in current:
                raise PermissionError("目录未授权")
            remaining = [root for root in current if root != p]
            if action == "default_workspace":
                remaining.insert(0, p)
            return save_workspaces(state, remaining)

    if action == "set_workspace":
        raw_path = (req.get("path") or "").strip()
        if not raw_path:
            return {"ok": False, "error": "路径不能为空"}
        p = Path(raw_path).resolve()
        if not p.is_dir():
            return {"ok": False, "error": f"目录不存在: {raw_path}"}
        with STATE_LOCK:
            return save_workspaces(state, [p])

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
        proc = run_session(workspace, req, cmd) if req.get("session") else run_shell(cmd, workspace)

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
            output = output[:7980] + "\n[中间输出已省略]\n" + output[-12000:]
        return {
            "ok": True,
            "exitCode": proc.returncode,
            "output": output.strip() or "(无输出)"
        }

    if action == "cancel_http_chat":
        with STATE_LOCK:
            job = CHAT_JOBS.get(req.get("requestId"))
        if job:
            job.cancel()
        return {"ok": True}

    if action == "http_chat":
        endpoint = (req.get("endpoint") or "").strip()
        api_key = (req.get("apiKey") or "").strip()
        model = (req.get("model") or "").strip()
        messages = req.get("messages") or []
        if not endpoint.startswith(("http://", "https://")):
            return {"ok": False, "error": "无效的接口地址"}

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
            transport = req.get("_transport") or ChatTransport()
            with urllib.request.build_opener(transport).open(http_req, timeout=120) as resp:
                raw = resp.read().decode("utf-8", errors="replace")
                parsed = json.loads(raw)
                if parsed.get("error") or transport.cancelled.is_set():
                    return {"ok": False, "error": "API 请求失败或已取消"}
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
            he.close()
            return {"ok": False, "error": f"API HTTP {he.code}"}
        except Exception:
            return {"ok": False, "error": "Python 请求失败或已取消"}

    return {"ok": False, "error": f"未知操作: {action}"}


BACKGROUND_ACTIONS = {"http_chat", "run_command", "read_file", "list_dir"}


def dispatch(state: dict, req: dict):
    req_id = req.get("id")
    try:
        res = handle_request(state, req)
    except PermissionError as pe:
        res = {"ok": False, "error": str(pe)}
    except subprocess.TimeoutExpired:
        res = {"ok": False, "error": "命令执行超时（限制 60 秒）"}
    except Exception as e:
        res = {"ok": False, "error": "API 请求失败" if req.get("action") == "http_chat" else str(e)}
    finally:
        if req.get("action") == "http_chat" and "_transport" in req:
            with STATE_LOCK:
                CHAT_JOBS.pop(req["requestId"], None)
    res["id"] = req_id
    send_message(res)


def main():
    roots = load_workspaces()
    state = {"workspace": roots[0] if roots else None, "workspaces": roots}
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
        # Register before spawning so a cancellation queued right after the
        # request cannot race the worker's startup.
        if action == "http_chat" and isinstance(req.get("requestId"), str):
            with STATE_LOCK:
                CHAT_JOBS[req["requestId"]] = req["_transport"] = ChatTransport()
        if action in BACKGROUND_ACTIONS:
            threading.Thread(target=dispatch, args=(state, req), daemon=True).start()
        else:
            dispatch(state, req)


if __name__ == "__main__":
    main()
