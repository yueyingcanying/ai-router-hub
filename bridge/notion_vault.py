"""Current-user Windows DPAPI, scoped to the Hub's Notion credential."""
import base64
import ctypes as ct
import sys
from ctypes import wintypes

_SCOPE = b"AI Router Hub/Notion/v1"
_PREFIX = _SCOPE + b"\0"
_UI_FORBIDDEN = 1


class Blob(ct.Structure):
    _fields_ = [("size", wintypes.DWORD), ("data", ct.c_void_p)]


def _dpapi(data, decrypt=False):
    if sys.platform != "win32":
        raise OSError("Windows required")
    crypt = ct.WinDLL("crypt32.dll", use_last_error=True)
    kernel = ct.WinDLL("kernel32.dll", use_last_error=True)
    free = kernel.LocalFree
    free.argtypes = [ct.c_void_p]
    free.restype = ct.c_void_p
    action = crypt.CryptUnprotectData if decrypt else crypt.CryptProtectData
    ptr = ct.POINTER(Blob)
    action.argtypes = [ptr, ct.c_void_p, ptr, ct.c_void_p, ct.c_void_p, wintypes.DWORD, ptr]
    action.restype = wintypes.BOOL
    buf = ct.create_string_buffer(data)
    salt = ct.create_string_buffer(_SCOPE)
    source = Blob(len(data), ct.addressof(buf))
    entropy = Blob(len(_SCOPE), ct.addressof(salt))
    result = Blob()
    try:
        if not action(ct.byref(source), None, ct.byref(entropy), None, None,
                      _UI_FORBIDDEN, ct.byref(result)):
            raise ct.WinError(ct.get_last_error())
        return ct.string_at(result.data, result.size)
    finally:
        ct.memset(buf, 0, len(buf))
        if result.data:
            ct.memset(result.data, 0, result.size)
            free(result.data)


def _token(value):
    if not isinstance(value, str) or not 1 <= len(value) <= 4096 or not all('!' <= c <= '~' for c in value):
        raise ValueError()
    return value


def vault_request(req):
    try:
        if req["action"] == "protect_notion_token":
            raw = _PREFIX + _token(req["token"]).encode("ascii")
            sealed = _dpapi(raw)
            if _dpapi(sealed, decrypt=True) != raw:
                raise ValueError()
            return {"ok": True, "sealed": base64.b64encode(sealed).decode("ascii")}
        if req["action"] == "restore_notion_token":
            sealed = req["sealed"]
            if not isinstance(sealed, str) or not 1 <= len(sealed) <= 16384:
                raise ValueError()
            raw = _dpapi(base64.b64decode(sealed, validate=True), decrypt=True)
            if not raw.startswith(_PREFIX):
                raise ValueError()
            return {"ok": True, "token": _token(raw[len(_PREFIX):].decode("ascii"))}
    except (OSError, ValueError, KeyError, TypeError):
        pass
    return {"ok": False, "error": "Notion 令牌处理失败，请检查 Windows 账户和本地桥接。"}
