"""Shared implementation for the Native Messaging and HTTP bridges."""
import atexit
import os
from pathlib import Path
import queue
import re
import secrets
import stat
import subprocess
import tempfile
import threading


patch_lock = threading.Lock()


def staged(path, data, mode):
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix=".hub-", delete=False) as f:
        tmp = Path(f.name)
        try:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
            if mode is not None:
                os.chmod(tmp, mode)
        except BaseException:
            f.close()
            tmp.unlink(missing_ok=True)
            raise
    return tmp


def apply_patch(root, request, resolve, guard):
    if request.get("confirmed") is not True:
        raise PermissionError("多文件补丁需确认")
    changes = request.get("changes")
    if not root or not isinstance(changes, list) or not changes:
        raise ValueError("缺少工作区或补丁内容")
    original, updated, modes, names = {}, {}, {}, {}
    with patch_lock:
        for change in changes:
            rel = change["path"]
            if not isinstance(rel, str) or not rel.strip() or Path(rel).anchor or ":" in rel:
                raise ValueError("补丁必须使用工作区相对路径")
            if any(p == ".." or p.endswith((" ", ".")) for p in Path(rel).parts):
                raise ValueError(f"无效补丁路径: {rel}")
            path = resolve(root, rel, allow_root=False)
            reason = guard(rel, True, root)
            if reason:
                raise PermissionError(reason)
            if path not in original:
                original[path] = path.read_bytes() if path.exists() else None
                modes[path] = stat.S_IMODE(path.stat().st_mode) if path.exists() else None
                names[path] = rel
            data = updated.get(path, original[path])
            if "content" in change:
                if data is not None or "target" in change or "replacement" in change:
                    raise ValueError(f"{rel}: 新建文件不能覆盖现有文件")
                text = change["content"]
            else:
                if data is None:
                    raise ValueError(f"{rel}: 文件不存在")
                text = data.decode("utf-8")
                nl = "\r\n" if "\r\n" in text else "\n"
                target, replacement = (change[k].replace("\r\n", "\n").replace("\n", nl)
                                       for k in ("target", "replacement"))
                if not target or text.count(target) != 1:
                    raise ValueError(f"{rel}: 原文必须恰好匹配一次")
                text = text.replace(target, replacement, 1)
            if not isinstance(text, str) or not text.lstrip("\ufeff").strip() or "\x00" in text:
                raise ValueError(f"{rel}: 拒绝空白或二进制补丁")
            updated[path] = text.encode("utf-8")

        temps, committed, created = {}, [], []
        try:
            for path, data in updated.items():
                missing = []
                parent = path.parent
                while not parent.exists():
                    missing.append(parent)
                    parent = parent.parent
                for directory in reversed(missing):
                    directory.mkdir()
                    created.append(directory)
                temps[path] = staged(path, data, modes[path])
            for path, tmp in temps.items():
                if resolve(root, names[path], allow_root=False) != path:
                    raise ValueError(f"{names[path]}: 目标路径已变化")
                if original[path] is None:
                    # On Windows rename fails if another writer created the target.
                    if os.name == "nt":
                        os.rename(tmp, path)
                    else:
                        os.link(tmp, path)
                else:
                    if path.read_bytes() != original[path]:
                        raise ValueError(f"{names[path]}: 文件在操作期间发生变化")
                    os.replace(tmp, path)
                committed.append(path)
        except Exception as exc:
            failures = []
            for path in reversed(committed):
                try:
                    if path.read_bytes() != updated[path]:
                        raise ValueError("文件再次变化")
                    if original[path] is None:
                        path.unlink()
                    else:
                        backup = staged(path, original[path], modes[path])
                        os.replace(backup, path)
                except Exception as err:
                    failures.append(f"{names[path]}: {err}")
            if failures:
                raise RuntimeError(f"{exc}；部分回滚失败: {failures}") from exc
            raise
        finally:
            for tmp in temps.values():
                tmp.unlink(missing_ok=True)
            for directory in reversed(created):
                try:
                    directory.rmdir()
                except OSError:
                    pass
        return {"ok": True, "paths": list(names.values())}


class CmdSession:
    """One non-interactive Windows shell, serialized per workspace/conversation/name."""
    def __init__(self, root):
        self.lock = threading.Lock()
        self.timer = None
        self.lines = queue.Queue()
        self.proc = subprocess.Popen(
            [str(Path(os.environ["SystemRoot"]) / "System32/cmd.exe"), "/D", "/Q", "/K",
             "chcp 65001 >nul & prompt $S"],
            cwd=root, env={**os.environ, "HUB_TEMP": tempfile.gettempdir()},
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
            creationflags=subprocess.CREATE_NO_WINDOW)
        threading.Thread(target=self.pump, daemon=True).start()

    def pump(self):
        try:
            for line in self.proc.stdout:
                self.lines.put(line)
        finally:
            self.lines.put(None)

    def close(self):
        if self.timer:
            self.timer.cancel()
        if self.proc.poll() is None:
            subprocess.run(["taskkill", "/F", "/T", "/PID", str(self.proc.pid)],
                           stdin=subprocess.DEVNULL, capture_output=True, creationflags=subprocess.CREATE_NO_WINDOW)
            if self.proc.poll() is None:
                self.proc.kill()
        self.proc.wait()
        self.proc.stdin.close()
        self.proc.stdout.close()

    def run(self, cmd):
        import time
        marker = secrets.token_hex(16)
        deadline = time.monotonic() + 60
        # Use a batch file so child programs do not consume the shell's control stream.
        with tempfile.TemporaryDirectory(prefix="hub-cmd-") as folder:
            script = Path(folder) / "step.cmd"
            script.write_text("@echo off\n" + cmd + "\n", encoding="utf-8")
            packet = (f"@echo {marker}BEGIN\r\n@ver >nul\r\n"
                      f'@call "%HUB_TEMP%\\{script.parent.name}\\step.cmd" <nul\r\n'
                      f"@echo {marker}END%errorlevel%\r\n")
            self.proc.stdin.write(packet.encode())
            self.proc.stdin.flush()
            output = bytearray()
            started = False
            while True:
                try:
                    line = self.lines.get(timeout=max(0, deadline - time.monotonic()))
                except queue.Empty:
                    raise subprocess.TimeoutExpired(cmd, 60)
                if line is None:
                    raise RuntimeError("终端会话已退出，请检查执行结果")
                if not started:
                    started = line.strip() == (marker + "BEGIN").encode()
                    continue
                before, sep, code = line.partition((marker + "END").encode())
                if sep:
                    output.extend(before.rstrip())
                    return subprocess.CompletedProcess(cmd, int(code.strip()), bytes(output), b"")
                output.extend(line)
                if len(output) > 200000:
                    del output[80000:-80000]
                    output[80000:80000] = b"\n[...]\n"


sessions = {}
sessions_lock = threading.Lock()


def run_session(root, req, cmd):
    if os.name != "nt":
        raise ValueError("命名终端仅支持 Windows CMD")
    name, conv = req.get("session"), req.get("conversationId")
    if req.get("confirmed") is not True or not conv or not re.fullmatch(r"[A-Za-z0-9_-]{1,32}", name):
        raise PermissionError("命名会话需确认，名称限 1–32 位英文、数字、下划线或短横线")
    key = (root, conv, name)
    with sessions_lock:
        session = sessions.get(key)
        if session is None:
            session = sessions[key] = CmdSession(root)
        if not session.lock.acquire(blocking=False):
            raise RuntimeError("终端会话正忙")
        if session.timer:
            session.timer.cancel()
            session.timer = None

    def expire():
        with sessions_lock:
            if sessions.get(key) is session and session.timer is threading.current_thread():
                del sessions[key]
                session.close()

    try:
        return session.run(cmd)
    except Exception:
        with sessions_lock:
            sessions.pop(key, None)
        session.close()
        raise
    finally:
        with sessions_lock:
            session.lock.release()
            if sessions.get(key) is session:
                session.timer = threading.Timer(900, expire)
                session.timer.daemon = True
                session.timer.start()


@atexit.register
def close_sessions():
    with sessions_lock:
        for session in sessions.values():
            session.close()
        sessions.clear()
