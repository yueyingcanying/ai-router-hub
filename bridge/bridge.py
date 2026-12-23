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
from pathlib import Path
if __package__:
    from .workspace_tools import apply_patch, run_session
else:
    from workspace_tools import apply_patch, run_session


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


def make_handler(workspace_root: Path, token: str, extra_roots=()):
    allowed = list(dict.fromkeys([workspace_root, *extra_roots]))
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
                    "workspaces": list(map(str, allowed)),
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
                workspace_root = Path(data["targetWorkspace"]) if data.get("targetWorkspace") else allowed[0]
                if workspace_root not in allowed or workspace_root.resolve() != workspace_root:
                    raise PermissionError("目录不在授权清单中")
                if data.get("expectedWorkspace") and Path(data["expectedWorkspace"]) != workspace_root:
                    raise PermissionError("工作区已切换，请重新发起操作")
                if self.path == "/api/apply_patch":
                    return self._send_json(200, apply_patch(workspace_root, data, resolve_safe_path, guard_protected_write))
                if self.path == "/api/list_dir":
                    rel = data.get("path", ".")
                    target = resolve_safe_path(workspace_root, rel)
                    if not target.is_dir():
                        return self._send_json(400, {"ok": False, "error": f"不是目录: {rel}"})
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
                    proc = run_session(workspace_root, data, cmd) if data.get("session") else run_shell(cmd, workspace_root)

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
    parser.add_argument("--workspace", "-w", action="append", help="允许 AI 操作的目录，可重复传入")
    parser.add_argument("--port", "-p", type=int, default=18765, help="监听端口 (默认 18765)")
    parser.add_argument("--token", "-t", default="", help="自定义访问 Token（留空则自动生成）")
    args = parser.parse_args()

    roots = [Path(p).resolve() for p in (args.workspace or [os.getcwd()])]
    workspace_root = roots[0]
    if any(not p.is_dir() for p in roots):
        parser.error("工作区目录不存在")

    token = args.token or secrets.token_urlsafe(18)
    server = ThreadingHTTPServer(("127.0.0.1", args.port), make_handler(workspace_root, token, roots[1:]))

    print("=" * 60)
    print("AI Router Hub 本地桥接服务已启动")
    print("工作区目录 :", *roots)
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
