#!/usr/bin/env python3
"""
AI Router Hub - Local Workspace Bridge
为浏览器扩展提供受限工作区内的文件读写与终端命令执行能力。
仅绑定 127.0.0.1，所有请求必须携带启动时生成的 Bearer Token，且路径严格限制在 --workspace 内。
"""

import argparse
import json
import locale
import os
import secrets
import subprocess
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from datetime import datetime
from pathlib import Path


SKIP_DIRS = {".git", "node_modules", "__pycache__", ".venv"}


def resolve_safe_path(workspace_root: Path, rel_path: str, allow_root: bool = True) -> Path:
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


def make_handler(workspace_root: Path, token: str):
    class BridgeHandler(BaseHTTPRequestHandler):
        def _send_json(self, status: int, payload: dict):
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.end_headers()
            self.wfile.write(body)

        def do_OPTIONS(self):
            self._send_json(200, {"ok": True})

        def _check_auth(self) -> bool:
            auth = self.headers.get("Authorization", "")
            if not secrets.compare_digest(auth.encode("utf-8"), f"Bearer {token}".encode("utf-8")):
                self._send_json(401, {"ok": False, "error": "Unauthorized: Token 无效"})
                return False
            return True

        def _read_json(self) -> dict:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length) if length > 0 else b"{}"
            return json.loads(raw.decode("utf-8"))

        def do_GET(self):
            if self.path == "/health":
                if not self._check_auth():
                    return
                self._send_json(200, {
                    "ok": True,
                    "workspace": str(workspace_root),
                    "platform": sys.platform
                })
                return
            self._send_json(404, {"ok": False, "error": "Not found"})

        def do_POST(self):
            if not self._check_auth():
                return
            try:
                data = self._read_json()
            except Exception as e:
                self._send_json(400, {"ok": False, "error": f"JSON 解析失败: {e}"})
                return

            try:
                if self.path == "/api/workspace_brief":
                    return self._send_json(200, workspace_brief(workspace_root))

                if self.path == "/api/append_log":
                    return self._send_json(200, append_log_entry(
                        workspace_root,
                        data.get("provider", ""),
                        data.get("tool", ""),
                        data.get("detail", ""),
                        data.get("status", ""),
                    ))

                if self.path == "/api/list_dir":
                    rel = data.get("path", ".")
                    target = resolve_safe_path(workspace_root, rel)
                    if not target.is_dir():
                        return self._send_json(400, {"ok": False, "error": f"不是目录: {rel}"})
                    entries = []
                    for item in sorted(target.iterdir(), key=lambda p: (not p.is_dir(), p.name.lower())):
                        if item.name in {".git", "node_modules", "__pycache__", ".venv"}:
                            continue
                        entries.append({
                            "name": item.name,
                            "type": "dir" if item.is_dir() else "file",
                            "size": item.stat().st_size if item.is_file() else None
                        })
                        if len(entries) >= 200:
                            break
                    return self._send_json(200, {"ok": True, "entries": entries})

                if self.path == "/api/read_file":
                    rel = data.get("path", "")
                    target = resolve_safe_path(workspace_root, rel, allow_root=False)
                    if not target.is_file():
                        return self._send_json(404, {"ok": False, "error": f"文件不存在: {rel}"})
                    content = target.read_text(encoding="utf-8", errors="replace")
                    if len(content) > 60000:
                        content = content[:60000] + "\n\n... [文件过长，已截断至前 60000 字符]"
                    return self._send_json(200, {"ok": True, "path": rel, "content": content})

                if self.path == "/api/write_file":
                    rel = data.get("path", "")
                    guard_err = guard_protected_write(rel, data.get("confirmed") is True, workspace_root)
                    if guard_err:
                        return self._send_json(403, {"ok": False, "error": guard_err})
                    content = data.get("content", "")
                    target = resolve_safe_path(workspace_root, rel, allow_root=False)
                    target.parent.mkdir(parents=True, exist_ok=True)
                    target.write_text(content, encoding="utf-8")
                    return self._send_json(200, {"ok": True, "path": rel, "bytes": len(content.encode("utf-8"))})

                if self.path == "/api/edit_file":
                    rel = data.get("path", "")
                    guard_err = guard_protected_write(rel, data.get("confirmed") is True, workspace_root)
                    if guard_err:
                        return self._send_json(403, {"ok": False, "error": guard_err})
                    old_str = data.get("target", "")
                    new_str = data.get("replacement", "")
                    target = resolve_safe_path(workspace_root, rel, allow_root=False)
                    if not target.is_file():
                        return self._send_json(404, {"ok": False, "error": f"文件不存在: {rel}"})
                    text = target.read_text(encoding="utf-8")
                    if old_str not in text:
                        return self._send_json(400, {"ok": False, "error": f"在 {rel} 中未找到匹配的目标文本"})
                    updated = text.replace(old_str, new_str, 1)
                    target.write_text(updated, encoding="utf-8")
                    return self._send_json(200, {"ok": True, "path": rel})

                if self.path == "/api/delete_file":
                    rel = data.get("path", "")
                    guard_err = guard_protected_write(rel, data.get("confirmed") is True, workspace_root)
                    if guard_err:
                        return self._send_json(403, {"ok": False, "error": guard_err})
                    target = resolve_safe_path(workspace_root, rel, allow_root=False)
                    if target == workspace_root:
                        return self._send_json(403, {"ok": False, "error": "禁止删除工作区根目录"})
                    if not target.exists():
                        return self._send_json(404, {"ok": False, "error": f"文件不存在: {rel}"})
                    if target.is_dir():
                        return self._send_json(400, {"ok": False, "error": f"{rel} 是目录，请改用 run_command 删除"})
                    target.unlink()
                    return self._send_json(200, {"ok": True, "path": rel, "deleted": True})

                if self.path == "/api/run_command":
                    if data.get("confirmed") is not True:
                        return self._send_json(403, {"ok": False, "error": "run_command 需用户确认后才能执行"})
                    cmd = data.get("command", "").strip()
                    if not cmd:
                        return self._send_json(400, {"ok": False, "error": "命令不能为空"})
                    proc = run_shell(cmd, workspace_root)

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
                    return self._send_json(200, {
                        "ok": True,
                        "exitCode": proc.returncode,
                        "output": output.strip() or "(无输出)"
                    })

                self._send_json(404, {"ok": False, "error": f"未知接口: {self.path}"})
            except PermissionError as pe:
                self._send_json(403, {"ok": False, "error": str(pe)})
            except subprocess.TimeoutExpired:
                self._send_json(408, {"ok": False, "error": "命令执行超时（限制 60 秒）"})
            except Exception as e:
                self._send_json(500, {"ok": False, "error": str(e)})

        def log_message(self, format, *args):
            # 保持终端输出简洁
            pass

    return BridgeHandler


def main():
    parser = argparse.ArgumentParser(description="AI Router Hub Local Workspace Bridge")
    parser.add_argument("--workspace", "-w", default=os.getcwd(), help="允许 AI 操作的本地工作区目录")
    parser.add_argument("--port", "-p", type=int, default=18765, help="监听端口 (默认 18765)")
    parser.add_argument("--token", "-t", default="", help="自定义访问 Token（留空则自动生成）")
    args = parser.parse_args()

    workspace_root = Path(args.workspace).resolve()
    if not workspace_root.is_dir():
        print(f"错误：工作区目录不存在 -> {workspace_root}", file=sys.stderr)
        sys.exit(1)

    token = args.token or secrets.token_urlsafe(18)
    server = ThreadingHTTPServer(("127.0.0.1", args.port), make_handler(workspace_root, token))

    print("=" * 60)
    print("AI Router Hub 本地桥接服务已启动")
    print(f"工作区目录 : {workspace_root}")
    print(f"服务地址   : http://127.0.0.1:{args.port}")
    print(f"访问 Token : {token}")
    print("请将服务地址与 Token 填入扩展“设置 -> 本地工作区桥接”中。")
    print("按 Ctrl+C 停止服务。")
    print("=" * 60)

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n正在关闭桥接服务...")
        server.server_close()


if __name__ == "__main__":
    main()
