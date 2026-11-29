"""画布桌面外壳（pywebview / WebView2）—— 极简版。

设计取舍：
- 用 WebView2 渲染，观感与浏览器（Edge）完全一致，渐变等视觉零差异。
- 无边框，复用前端既有的集成标题栏（desktop-shell.js）。
- 可通过标题栏移动；禁用拖边缩放，尺寸从全局设置调整。
- 记住窗口大小 / 位置 / 最大化状态：下次启动恢复到上次的样子。
- 承载既有 app.py 本地服务，画布数据与交互核心完全不变。

不再包含旧版那套 SetCapture 逐帧自绘缩放 / 热区 / 边框涂色 / 最大化逐帧动画。
"""
from __future__ import annotations

import argparse
import ctypes
import json
import logging
import os
import secrets
import sys
import threading
import time
from ctypes import wintypes
from pathlib import Path
from startup_trace import mark as startup_mark

startup_mark("python-entry")

# Dispatch before importing the server, wallpaper or WebView2 runtime.
if __name__ == "__main__" and not any(arg in {
    "--countdown-wallpaper-child", "--no-browser", "--port", "--allow-dir", "--markdown-file"
} for arg in sys.argv[1:]) and not any(Path(arg).suffix.lower() in ('.md', '.markdown') for arg in sys.argv[1:]) and (
    (getattr(sys, "frozen", False) and Path(sys.executable).name.lower() == "relatumlauncher.exe")
    or "--launcher" in sys.argv[1:]
):
    from launcher import main as launcher_main, launcher_root, quick_launch
    arguments = quick_launch(launcher_root())
    startup_mark("launcher-session-resolved")
    if arguments is None:
        sys.exit(launcher_main(choose_only=True))
    sys.argv = [sys.argv[0], *arguments]

import app
from feature_profile import HANDOFF_ARGUMENT, FULL_PROFILE, LaunchProfile, ProfileError, read_launcher_settings, save_launcher_settings, save_preferences
from desktop_instance import DesktopInstanceCoordinator
from desktop_preferences import DesktopPreferences
from windows_wallpaper import WallpaperController, run_wallpaper_child

try:
    import webview
except ImportError:
    webview = None
startup_mark("desktop-imports-ready")

# ── Win32 常量（无边框 + 系统窗口过渡 + 圆角所需的最小集） ──
GWL_STYLE = -16
GWLP_WNDPROC = -4
WS_CAPTION = 0x00C00000
WS_SYSMENU = 0x00080000
WS_THICKFRAME = 0x00040000
WS_MAXIMIZEBOX = 0x00010000
WS_MINIMIZEBOX = 0x00020000
WM_NCCALCSIZE = 0x0083
WM_NCHITTEST = 0x0084
WM_WINDOWPOSCHANGING = 0x0046
WM_WINDOWPOSCHANGED = 0x0047
WM_DPICHANGED = 0x02E0
WM_DISPLAYCHANGE = 0x007E
WM_SETTINGCHANGE = 0x001A
HTCLIENT = 1
SW_MINIMIZE = 6
SW_MAXIMIZE = 3
SW_RESTORE = 9
SW_SHOWMAXIMIZED = 3
MONITOR_DEFAULTTONEAREST = 2
DWMWA_WINDOW_CORNER_PREFERENCE = 33
DWMWA_BORDER_COLOR = 34
DWMWA_COLOR_NONE = 0xFFFFFFFE
SWP_NOSIZE = 0x0001
SWP_NOMOVE = 0x0002
SWP_NOZORDER = 0x0004
SWP_SHOWWINDOW = 0x0040
PYWEBVIEW_MOVE_FLAGS = SWP_NOSIZE | SWP_NOZORDER | SWP_SHOWWINDOW

MIN_WIDTH, MIN_HEIGHT = 720, 480
DEFAULT_WIDTH, DEFAULT_HEIGHT = 1280, 800
WINDOW_STATE_VERSION = 2
WEBVIEW2_CLIENT_ID = "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
WEBVIEW2_DOWNLOAD_URL = "https://developer.microsoft.com/microsoft-edge/webview2/"
WEBVIEW2_DISK_CACHE_BYTES = 64 * 1024 * 1024
WEBVIEW2_MEDIA_CACHE_BYTES = 32 * 1024 * 1024

_WNDPROC = getattr(ctypes, "WINFUNCTYPE", ctypes.CFUNCTYPE)(
    ctypes.c_ssize_t, wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM,
)
_native_window_procs: dict[int, object] = {}
_corner_busy = False  # 重入保护：圆角相关的 SetWindowPos 会同步回灌 WM_WINDOWPOSCHANGED


class _MONITORINFO(ctypes.Structure):
    _fields_ = [("cbSize", wintypes.DWORD), ("rcMonitor", wintypes.RECT),
                ("rcWork", wintypes.RECT), ("dwFlags", wintypes.DWORD)]


class _NCCALCSIZE_PARAMS(ctypes.Structure):
    _fields_ = [("rgrc", wintypes.RECT * 3), ("lppos", ctypes.c_void_p)]


class _WINDOWPOS(ctypes.Structure):
    _fields_ = [
        ("hwnd", wintypes.HWND), ("hwndInsertAfter", wintypes.HWND),
        ("x", ctypes.c_int), ("y", ctypes.c_int),
        ("cx", ctypes.c_int), ("cy", ctypes.c_int), ("flags", wintypes.UINT),
    ]


def _reassert_corners(hwnd: int) -> None:
    """让圆角常驻：清掉 WinForms 可能设的矩形 Region（会把 DWM 圆角裁成方角），
    再断言 ROUND。仅在【未最大化】时执行——最大化无圆角，且其动画期间频繁重断言
    会引发窗口抖动。重入保护避免被自身触发的 WM_WINDOWPOSCHANGED 回灌。"""
    global _corner_busy
    if _corner_busy:
        return
    try:
        if ctypes.windll.user32.IsZoomed(hwnd):
            return
        _corner_busy = True
        ctypes.windll.user32.SetWindowRgn(hwnd, None, False)
        pref = ctypes.c_int(2)  # ROUND
        ctypes.windll.dwmapi.DwmSetWindowAttribute(
            hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, ctypes.byref(pref), ctypes.sizeof(pref))
    except Exception:
        pass
    finally:
        _corner_busy = False


def _work_area(hwnd: int) -> wintypes.RECT | None:
    query = ctypes.windll.user32.MonitorFromWindow
    query.argtypes = [wintypes.HWND, wintypes.DWORD]
    query.restype = wintypes.HANDLE
    monitor = query(hwnd, MONITOR_DEFAULTTONEAREST)
    info = _MONITORINFO()
    info.cbSize = ctypes.sizeof(_MONITORINFO)
    get_info = ctypes.windll.user32.GetMonitorInfoW
    get_info.argtypes = [wintypes.HANDLE, ctypes.POINTER(_MONITORINFO)]
    if not get_info(monitor, ctypes.byref(info)):
        return None
    return info.rcWork

WINDOW_STATE_FILE = app.DATA / "window-state.json"


# ── Win32 帮助函数 ──────────────────────────────────────────────

def _hwnd(window) -> int:
    handle = window.native.Handle
    return int(handle.ToInt64()) if hasattr(handle, "ToInt64") else int(handle)


def _get_window_long(hwnd: int, index: int) -> int:
    user32 = ctypes.windll.user32
    func = user32.GetWindowLongPtrW if ctypes.sizeof(ctypes.c_void_p) == 8 else user32.GetWindowLongW
    func.argtypes = [wintypes.HWND, ctypes.c_int]
    func.restype = ctypes.c_ssize_t
    return int(func(hwnd, index))


def _set_window_long(hwnd: int, index: int, value: int) -> int:
    user32 = ctypes.windll.user32
    func = user32.SetWindowLongPtrW if ctypes.sizeof(ctypes.c_void_p) == 8 else user32.SetWindowLongW
    func.argtypes = [wintypes.HWND, ctypes.c_int, ctypes.c_ssize_t]
    func.restype = ctypes.c_ssize_t
    return int(func(hwnd, index, value))


def _install_frameless(window, geometry_changed=None) -> None:
    """让 WebView 客户区铺满整窗，同时保留系统窗口过渡和放置行为。"""
    if sys.platform != "win32":
        return
    hwnd = _hwnd(window)
    # 关键：保留 WS_CAPTION（标题栏样式）——视觉上被 WM_NCCALCSIZE 吃掉不显示，但 Windows
    # 凭它给窗口放原生最大化/最小化过渡动画。这是无边框窗口找回系统动画的标准手法。
    style = (_get_window_long(hwnd, GWL_STYLE)
             | WS_CAPTION | WS_SYSMENU | WS_THICKFRAME | WS_MAXIMIZEBOX | WS_MINIMIZEBOX)
    _set_window_long(hwnd, GWL_STYLE, style)
    if hwnd not in _native_window_procs:
        window._relatum_hwnd = hwnd
        original = _get_window_long(hwnd, GWLP_WNDPROC)
        call_window_proc = ctypes.windll.user32.CallWindowProcW
        call_window_proc.argtypes = [ctypes.c_void_p, wintypes.HWND, wintypes.UINT,
                                     wintypes.WPARAM, wintypes.LPARAM]
        call_window_proc.restype = ctypes.c_ssize_t

        @_WNDPROC
        def proc(h, msg, wparam, lparam):
            if msg == WM_NCCALCSIZE and wparam:
                # 整窗作为客户区，不预留系统标题栏或缩放边框。
                # 最大化时按显示器工作区裁剪，避免无边框最大化盖住任务栏。
                if ctypes.windll.user32.IsZoomed(int(h)):
                    rect = _work_area(int(h))
                    if rect is not None:
                        params = ctypes.cast(lparam, ctypes.POINTER(_NCCALCSIZE_PARAMS))
                        params.contents.rgrc[0] = rect
                return 0
            if (msg == WM_WINDOWPOSCHANGING and lparam
                    and ctypes.windll.user32.IsZoomed(int(h))):
                # pywebview 的显式拖拽区通过连续 SetWindowPos(..., SWP_NOSIZE) 移动窗口。
                # Windows 不会自动拒绝这种对最大化窗口的直接定位，结果会把整块最大化客户区
                # 推离工作区并露出顶部空条。只拦“仅移动”请求，不干扰系统最大化、还原或换屏。
                position = ctypes.cast(lparam, ctypes.POINTER(_WINDOWPOS))
                flags = int(position.contents.flags)
                if flags == PYWEBVIEW_MOVE_FLAGS:
                    position.contents.flags = flags | SWP_NOMOVE
            if msg == WM_NCHITTEST:
                # 保持旧版策略：四边及四角的缩放命中都归为客户区。
                res = call_window_proc(ctypes.c_void_p(original), h, msg, wparam, lparam)
                return HTCLIENT if 10 <= int(res) <= 17 else res
            result = call_window_proc(ctypes.c_void_p(original), h, msg, wparam, lparam)
            if (geometry_changed is not None
                    and (msg in (WM_DPICHANGED, WM_DISPLAYCHANGE)
                         or (msg == WM_SETTINGCHANGE and int(wparam) == 0x002f))):
                geometry_changed()  # Only queues work for monitor/DPI/work-area changes.
            if msg == WM_WINDOWPOSCHANGED:
                # 尺寸/位置/层级/状态变化后，重新断言圆角，防止被 WinForms 的矩形 Region 裁方。
                _reassert_corners(int(h))
            return result

        _native_window_procs[hwnd] = proc  # 持有引用，避免被 GC
        _set_window_long(hwnd, GWLP_WNDPROC, ctypes.cast(proc, ctypes.c_void_p).value)
    # 重新应用边框样式
    ctypes.windll.user32.SetWindowPos(hwnd, None, 0, 0, 0, 0,
                                      0x0001 | 0x0002 | 0x0004 | 0x0010 | 0x0020)


def _apply_corners(window, maximized: bool = False) -> None:
    """Windows 11 圆角 + 关闭 DWM 边框绘制；旧系统静默忽略。"""
    global _corner_busy
    if sys.platform != "win32" or _corner_busy:
        return
    try:
        _corner_busy = True
        hwnd = _hwnd(window)
        dwm = ctypes.windll.dwmapi
        pref = ctypes.c_int(1 if maximized else 2)  # 1=DONOTROUND, 2=ROUND
        dwm.DwmSetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE,
                                  ctypes.byref(pref), ctypes.sizeof(pref))
        none = ctypes.c_uint(DWMWA_COLOR_NONE)
        dwm.DwmSetWindowAttribute(hwnd, DWMWA_BORDER_COLOR, ctypes.byref(none), ctypes.sizeof(none))
        # 仅在【圆角态】推一次 frame 重算 + 重绘，让圆角立即显形（否则 WebView2 合成层会盖住
        # 圆角，要等偶然重绘才变圆）。最大化态推动会与动画/工作区裁剪打架 → 抖动，故跳过。
        if not maximized:
            # SWP: NOSIZE|NOMOVE|NOZORDER|NOACTIVATE|FRAMECHANGED
            ctypes.windll.user32.SetWindowPos(hwnd, None, 0, 0, 0, 0,
                                              0x0001 | 0x0002 | 0x0004 | 0x0010 | 0x0020)
            ctypes.windll.user32.RedrawWindow(hwnd, None, None, 0x0001 | 0x0100)  # INVALIDATE|UPDATENOW
    except Exception:
        pass
    finally:
        _corner_busy = False


def _show_window(window, cmd: int) -> None:
    """走 Windows 原生 ShowWindow，触发系统最小化/最大化/还原的过渡动画。"""
    if sys.platform != "win32" or window is None:
        return
    ctypes.windll.user32.ShowWindow(_hwnd(window), cmd)


def _is_maximized(window) -> bool:
    if sys.platform != "win32" or window is None:
        return False
    return bool(ctypes.windll.user32.IsZoomed(_hwnd(window)))


def _notify_window_state(window, maximized: bool) -> None:
    """Keep the HTML drag region aligned with native maximize/restore events."""
    if window is None:
        return
    try:
        value = "true" if maximized else "false"
        window.evaluate_js(
            "window.dispatchEvent(new CustomEvent('canvasdesktop:window-state',"
            f"{{detail:{{maximized:{value}}}}}));"
        )
    except Exception:
        # The initial maximize event can precede WebView2/desktop-shell readiness.
        # desktop-shell.js also queries get_window_state() once the bridge is ready.
        pass


def _notify_usage_visibility(window, minimized: bool, *, hidden_to_tray: bool = False) -> None:
    """Notify WebView2 even when its document visibility and focus stay unchanged."""
    if window is None:
        return
    try:
        inactive = minimized or hidden_to_tray
        window.evaluate_js(
            f"document.documentElement.dataset.desktopMinimized={json.dumps('1' if inactive else '0')};"
            f"document.documentElement.dataset.desktopHiddenToTray={json.dumps('1' if hidden_to_tray else '0')};"
            "window.dispatchEvent(new CustomEvent('canvasdesktop:visibility',"
            f"{{detail:{{minimized:{json.dumps(inactive)}}}}}));"
        )
    except Exception:
        pass


# ── 窗口状态记忆（大小 / 位置 / 最大化） ────────────────────────

def _window_scale_from_hwnd(hwnd: int) -> float:
    try:
        dpi = int(ctypes.windll.user32.GetDpiForWindow(hwnd))
        return dpi / 96.0 if dpi > 0 else 1.0
    except Exception:
        return 1.0


def _window_scale(window) -> float:
    """Return the logical-to-physical scale used by pywebview for this window."""
    if sys.platform != "win32" or window is None:
        return 1.0
    try:
        return _window_scale_from_hwnd(_hwnd(window))
    except Exception:
        return 1.0


def _size_limits(window=None) -> dict:
    # Do not truncate a saved large-screen size before the HWND exists. Startup
    # fits it to the actual monitor after the frameless style has been installed.
    max_width = max_height = 0x7fffffff
    if window is not None:
        try:
            area = _work_area(_hwnd(window))
            scale = _window_scale(window)
            if area is not None:
                max_width = int((area.right - area.left) / scale)
                max_height = int((area.bottom - area.top) / scale)
        except Exception:
            pass
    return {
        "minWidth": MIN_WIDTH,
        "minHeight": MIN_HEIGHT,
        "maxWidth": max(MIN_WIDTH, max_width),
        "maxHeight": max(MIN_HEIGHT, max_height),
    }


def _clamp_size(width: int, height: int, window=None) -> tuple[int, int]:
    limits = _size_limits(window)
    return (
        max(limits["minWidth"], min(limits["maxWidth"], int(width))),
        max(limits["minHeight"], min(limits["maxHeight"], int(height))),
    )


def _fit_restored_window(window, width: int, height: int) -> tuple[int, int]:
    """按当前显示器约束还原尺寸，并把窗口拉回最近显示器的工作区。"""
    width, height = _clamp_size(width, height, window)
    if sys.platform != "win32":
        window.resize(width, height)
        return width, height
    hwnd = _hwnd(window)
    user, scale = ctypes.windll.user32, _window_scale(window)
    # pywebview caches its initial DPI; native sizing uses this monitor's current DPI.
    if not user.SetWindowPos(hwnd, None, 0, 0, round(width * scale), round(height * scale),
                             SWP_NOMOVE | SWP_NOZORDER | 0x0010):
        raise OSError('Cannot resize the desktop window')
    area, rect = _work_area(hwnd), wintypes.RECT()
    if area is not None and user.GetWindowRect(hwnd, ctypes.byref(rect)):
        left = max(area.left, min(rect.left, area.right - (rect.right - rect.left)))
        top = max(area.top, min(rect.top, area.bottom - (rect.bottom - rect.top)))
        if left != rect.left or top != rect.top:
            user.SetWindowPos(hwnd, None, left, top, 0, 0, SWP_NOSIZE | SWP_NOZORDER | 0x0010)
    return width, height


class _WINDOWPLACEMENT(ctypes.Structure):
    _fields_ = [
        ("length", wintypes.UINT), ("flags", wintypes.UINT), ("showCmd", wintypes.UINT),
        ("ptMinPosition", wintypes.POINT), ("ptMaxPosition", wintypes.POINT),
        ("rcNormalPosition", wintypes.RECT),
    ]


def _read_window_state() -> dict | None:
    try:
        data = json.loads(WINDOW_STATE_FILE.read_text(encoding="utf-8"))
    except Exception:
        return None
    if not isinstance(data, dict) or data.get("version") != WINDOW_STATE_VERSION:
        return None
    return data


def _normal_window_size(window) -> tuple[int, int] | None:
    if sys.platform != 'win32' or window is None:
        return None
    wp = _WINDOWPLACEMENT()
    wp.length = ctypes.sizeof(wp)
    if not ctypes.windll.user32.GetWindowPlacement(_hwnd(window), ctypes.byref(wp)):
        return None
    rect, scale = wp.rcNormalPosition, _window_scale(window)
    return round((rect.right - rect.left) / scale), round((rect.bottom - rect.top) / scale)


def _save_window_state(window, maximized_hint: bool) -> None:
    """用 GetWindowPlacement 取"还原后"的矩形，这样即便当前是最大化也记下正常尺寸。"""
    if sys.platform != "win32":
        return
    try:
        hwnd = _hwnd(window)
        wp = _WINDOWPLACEMENT()
        wp.length = ctypes.sizeof(_WINDOWPLACEMENT)
        if not ctypes.windll.user32.GetWindowPlacement(hwnd, ctypes.byref(wp)):
            return
        r = wp.rcNormalPosition
        scale = _window_scale(window)
        width, height = (
            int(round((r.right - r.left) / scale)),
            int(round((r.bottom - r.top) / scale)),
        )
        width, height = _clamp_size(width, height, window)
        state = {
            "version": WINDOW_STATE_VERSION,
            "x": int(round(r.left / scale)), "y": int(round(r.top / scale)),
            "width": width,
            "height": height,
            "maximized": bool(maximized_hint or wp.showCmd == SW_SHOWMAXIMIZED),
        }
        WINDOW_STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
        tmp = WINDOW_STATE_FILE.with_name(
            f".{WINDOW_STATE_FILE.name}.{os.getpid()}.{threading.get_ident()}.tmp"
        )
        try:
            tmp.write_text(json.dumps(state, ensure_ascii=False), encoding="utf-8")
            os.replace(tmp, WINDOW_STATE_FILE)
        finally:
            try:
                tmp.unlink(missing_ok=True)
            except OSError:
                pass
    except Exception:
        pass


def _apply_webview_cache_limits() -> None:
    """给 Chromium 缓存设置温和上限，不碰登录态、localStorage 或用户数据。"""
    key = "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"
    current = os.environ.get(key, "").strip()
    additions = (
        f"--disk-cache-size={WEBVIEW2_DISK_CACHE_BYTES}",
        f"--media-cache-size={WEBVIEW2_MEDIA_CACHE_BYTES}",
    )
    missing = [arg for arg in additions if arg.split("=", 1)[0] not in current]
    if missing:
        os.environ[key] = " ".join(part for part in (current, *missing) if part)


# ── 前端可调用的窗口能力（契约与既有 desktop-shell.js 一致） ──

class DesktopBridge:
    def __init__(
        self, restored_width: int = DEFAULT_WIDTH, restored_height: int = DEFAULT_HEIGHT,
    ) -> None:
        self._window = None
        self.restored_width = restored_width
        self.restored_height = restored_height
        self.maximized = False
        self.minimized = False
        self.hidden_to_tray = False
        self.dirty = False
        self.note_workspace_active = False
        self.wallpaper: WallpaperController | None = None
        self._quit_callback = None
        self._lock = threading.Lock()
        self._preferences = None
        self._close_after_flush = False
        self._quit_after_flush = False
        self._markdown_enabled = False
        self._note_pdf = None
        self._note_html_origin = ''
        self._note_html_runtime = None
        self._note_html_cleanup_plan = None
        self._note_pdf_cleanup_plan = None
        self._geometry_lock = threading.RLock()
        self._geometry_timer = None
        self._geometry_closed = False

    def _sync_window_size(self, *, persist=False, notify=False) -> dict:
        with self._geometry_lock:
            actual = _normal_window_size(self._window)
            if actual is not None:
                self.restored_width, self.restored_height = actual
            width, height = _clamp_size(self.restored_width, self.restored_height, self._window)
            self.restored_width, self.restored_height = width, height
            size = {"width": width, "height": height, "limits": _size_limits(self._window)}
            if persist and not self._geometry_closed:
                _save_window_state(self._window, self.maximized)
        if notify and not self._geometry_closed and self._window is not None:
            try:
                self._window.evaluate_js("window.dispatchEvent(new CustomEvent('canvasdesktop:window-size',"
                                         "{detail:" + json.dumps(size) + "}));")
            except Exception:
                pass  # Navigation/closing must not turn a successful native resize into a failed API call.
        return size

    def _queue_window_size_sync(self) -> None:
        with self._geometry_lock:
            if self._geometry_closed:
                return
            if self._geometry_timer is not None:
                self._geometry_timer.cancel()
            def commit():
                with self._geometry_lock:
                    if self._geometry_closed or self._geometry_timer is not task:
                        return
                    self._geometry_timer = None
                try:
                    self._sync_window_size(persist=True, notify=True)
                except Exception:
                    pass  # A page can leave while a display change is delivered.
            task = threading.Timer(.05, commit)
            self._geometry_timer = task
            task.daemon = True
            task.start()

    def _close_window_geometry(self) -> None:
        with self._geometry_lock:
            self._geometry_closed = True
            if self._geometry_timer is not None:
                self._geometry_timer.cancel()
                self._geometry_timer = None

    def markdown_files(self, action: str = 'status', value=None) -> dict:
        from markdown_desktop import management
        return management(self, action, value)

    def export_note_pdf(self, path, value, language) -> dict:
        if self._note_pdf is None:
            return {"status": "error", "code": "unavailable"}
        return self._note_pdf.export(self._window, path, value, language)

    def save_note_pdf_attachment(self, path, identity, source, version, mode, revision, language) -> dict:
        if self._note_pdf is None or self._window is None or sys.platform != 'win32':
            return {"status": "error", "code": "unavailable"}
        return self._note_pdf.save_attachment(self._window, path, identity, source, version, mode, revision, language)

    def note_html(self, action, path=None, identity=None, interactive=False) -> dict:
        from notes_library import MAX_NOTE_HTML_BYTES, NotesError

        if not self._note_html_origin or self._window is None or sys.platform != 'win32' or not isinstance(action, str):
            return {"status": "unavailable"}
        try:
            if action in ('plan-cleanup', 'recycle-cleanup'):
                return self._note_html_cleanup(action, path, identity)
            if action in ('probe-control', 'probe', 'confirm'):
                def probe():
                    from note_html_runtime import NoteHtmlRuntime

                    if self._note_html_runtime is None:
                        self._note_html_runtime = NoteHtmlRuntime(self._window.native.browser, self._note_html_origin)
                    runtime = self._note_html_runtime
                    if runtime.verified or action == 'confirm' and runtime.confirm_probe():
                        return {"status": "ready"}
                    if action == 'confirm':
                        return {"status": "unavailable"}
                    return {"status": "ok", "url": runtime.start_probe(control=action == 'probe-control')}

                return self._dispatch_html(probe)

            runtime = self._note_html_runtime
            if runtime is None or not runtime.verified:
                return {"status": "unavailable"}
            if action == 'revoke':
                self._dispatch_html(lambda: runtime.revoke(path))
                return {"status": "ok"}
            if action == 'open':
                with app._cross_process_mutation_lock(), app.NOTES_MUTATION_LOCK:
                    name, content = app.NOTES_STORE.read_html_embed(path, identity)
                url = self._dispatch_html(lambda: runtime.open_document(content, interactive is True))
                return {"status": "ok", "name": name, "url": url}
            if action == 'import':
                import webview

                picked = self._window.create_file_dialog(webview.OPEN_DIALOG, file_types=("HTML (*.html;*.htm)",))
                if not picked:
                    return {"status": "cancelled"}
                source = Path(picked[0])
                with source.open('rb') as stream:
                    content = stream.read(MAX_NOTE_HTML_BYTES + 1)
                with app._cross_process_mutation_lock(), app.NOTES_MUTATION_LOCK:
                    note = app.NOTES_STORE.load(path)
                    if note['revision'] != identity:
                        return {"status": "error", "code": "note_changed"}
                    result = app.NOTES_STORE.import_html_embed(path, source.name, content)
                return {"status": "ok", **result}
        except NotesError as error:
            return {"status": "error", "code": error.code}
        except (OSError, RuntimeError):
            logging.getLogger(__name__).exception('Note HTML operation failed: %s', action)
            return {"status": "unavailable" if action.startswith('probe') else "error"}
        return {"status": "error"}

    def _note_html_cleanup(self, action, path, identity):
        return self._note_attachment_cleanup('html', action, path, identity)

    def note_pdf_cleanup(self, action, path=None, identity=None, protected=None):
        from notes_library import NotesError

        if (not self._note_html_origin or self._window is None or sys.platform != 'win32'
                or action not in ('plan-cleanup', 'recycle-cleanup')):
            return {"status": "unavailable"}
        try:
            return self._note_attachment_cleanup('pdf', action, path, identity, protected)
        except NotesError as error:
            return {"status": "error", "code": error.code}
        except OSError:
            logging.getLogger(__name__).exception('Note PDF cleanup failed')
            return {"status": "error", "code": "cleanup_failed"}

    def _note_attachment_cleanup(self, kind, action, path, identity, protected=None):
        from note_pdf_annotations import identifier, unused

        plan_field = '_note_pdf_cleanup_plan' if kind == 'pdf' else '_note_html_cleanup_plan'
        with app._cross_process_mutation_lock(), app.NOTES_MUTATION_LOCK:
            store = app.NOTES_STORE
            path = store.normalize_path(path)
            if kind == 'pdf':
                if not isinstance(protected, list) or not all(identifier(key) for key in protected):
                    return {"status": "error", "code": "invalid_pdf"}
                skip = frozenset(protected)
                scan = lambda: unused(store, path, skip)
            else:
                scan = lambda: store.unused_html_embeds(path)
            if action == 'plan-cleanup':
                setattr(self, plan_field, None)
                revision, candidates = scan()
                if not candidates:
                    return {"status": "ok", "names": []}
                token = secrets.token_urlsafe(24)
                setattr(self, plan_field, (token, path, revision, candidates, time.monotonic() + 300))
                items = sorted(candidates.values(), key=lambda item: item[1])
                return {"status": "ok", "token": token, "names": [item[1] for item in items],
                        **({"files": [{"name": item[1], "annotated": item[3]} for item in items]} if kind == 'pdf' else {})}

            plan = getattr(self, plan_field)
            if not plan or (identity, path) != plan[:2]:
                return {"status": "error", "code": "note_changed"}
            setattr(self, plan_field, None)
            _, _, revision, candidates, expires = plan
            current_revision, current = scan()
            if (time.monotonic() >= expires or current_revision != revision
                    or (kind == 'pdf' and current != candidates)
                    or any(current.get(key) != entry for key, entry in candidates.items())):
                return {"status": "error", "code": "note_changed"}
            targets = [entry[0] for entry in candidates.values()]
            try:
                app._recycle_note_media(targets)
            except OSError:
                logging.getLogger(__name__).exception('Could not recycle all unused %s attachments', kind.upper())
            recycled = [key for key, entry in candidates.items() if not os.path.lexists(entry[0])]
            return {"status": "ok", "recycledCount": len(recycled), "failedCount": len(targets) - len(recycled),
                    "recycledIds": recycled}

    def _dispatch_html(self, callback):
        from System import Action

        completed = threading.Event()
        cancelled = threading.Event()
        value = error = None

        def run():
            nonlocal value, error
            try:
                if not cancelled.is_set():
                    value = callback()
            except Exception as exc:
                error = exc
            finally:
                completed.set()

        self._window.native.BeginInvoke(Action(run))
        if not completed.wait(6):
            cancelled.set()
            raise TimeoutError('HTML frame WinForms dispatch timed out')
        if error is not None:
            raise RuntimeError('HTML frame WinForms dispatch failed') from error
        return value

    def update_window_preferences(self, delta: dict, launcher_language=None) -> dict:
        return self._preferences.update(delta, launcher_language) if self._preferences is not None else {"ok": True}

    def flush_window_preferences(self) -> dict:
        return self._preferences.flush() if self._preferences is not None else {"ok": True}

    def close_after_flush(self) -> None:
        self.flush_window_preferences()
        self._close_after_flush = True
        self.close_window()

    def quit_after_flush(self) -> None:
        self.flush_window_preferences()
        self._quit_after_flush = True
        self.quit_application()

    def set_dirty(self, value: bool) -> None:
        with self._lock:
            self.dirty = bool(value)

    def set_note_workspace_active(self, value: bool) -> None:
        with self._lock:
            self.note_workspace_active = bool(value)

    def _notify_visibility(self) -> None:
        _notify_usage_visibility(self._window, self.minimized, hidden_to_tray=self.hidden_to_tray)

    def minimize(self) -> None:
        # 走原生 ShowWindow，保留最小化到任务栏的过渡动画。
        self.minimized = True
        self._notify_visibility()
        _show_window(self._window, SW_MINIMIZE)

    def get_window_state(self) -> dict:
        return {"maximized": self.maximized}

    def get_launcher_settings(self) -> dict:
        supported = not getattr(sys, "frozen", False) or Path(sys.executable).resolve().with_name("RelatumLauncher.exe").is_file()
        with self._lock:
            return {"supported": supported, **read_launcher_settings(app.ROOT)}

    def set_launcher_skip_selection(self, value: bool) -> dict:
        if not self.get_launcher_settings()["supported"]:
            raise ProfileError("当前安装版不包含 RelatumLauncher")
        with self._lock:
            with app._cross_process_mutation_lock():
                return {"supported": True, **save_launcher_settings(app.ROOT, value)}

    def get_restored_size(self) -> dict:
        return self._sync_window_size()

    def set_restored_size(self, width: int, height: int) -> dict:
        width, height = _clamp_size(width, height, self._window)
        if self._window is None:
            self.restored_width, self.restored_height = width, height
            return {"width": width, "height": height, "limits": _size_limits()}
        with self._geometry_lock:
            if _is_maximized(self._window):
                _show_window(self._window, SW_RESTORE)
                self.maximized = False
            _fit_restored_window(self._window, width, height)
            _apply_corners(self._window, maximized=False)
        return self._sync_window_size(persist=True, notify=True)

    def toggle_maximize(self) -> dict:
        if self._window is None:
            return {"maximized": False}
        try:
            self.minimized = False
            self._notify_visibility()
            target = not self.maximized
            # 原生 ShowWindow 触发系统最大化/还原的过渡动画。
            _show_window(self._window, SW_MAXIMIZE if target else SW_RESTORE)
            self.maximized = _is_maximized(self._window)
            _apply_corners(self._window, maximized=self.maximized)
        except Exception:
            pass
        return {"maximized": self.maximized}

    def close_window(self) -> None:
        if self._window is not None:
            self._window.destroy()

    def quit_application(self) -> None:
        callback = self._quit_callback
        if callable(callback):
            callback()

    def get_countdown_wallpaper_state(self) -> dict:
        if self.wallpaper is None:
            return {
                "ok": True, "supported": False, "active": False,
                "eventId": "", "error": "当前桌面运行时不支持动态背景。",
            }
        return self.wallpaper.state()

    def start_countdown_wallpaper(self, event_id: str, language: str = "zh-CN") -> dict:
        if self.wallpaper is None:
            return {
                "ok": False, "supported": False, "active": False,
                "eventId": "", "error": "当前桌面运行时不支持动态背景。",
            }
        wanted = str(event_id or "").strip()
        countdown = app.load_countdown()
        event = next(
            (item for item in countdown.get("events", [])
             if isinstance(item, dict) and str(item.get("id") or "") == wanted),
            None,
        )
        if event is None:
            return {
                **self.wallpaper.state(), "ok": False,
                "error": "找不到要设为桌面背景的倒数事件。",
            }
        return self.wallpaper.start(wanted, str(event.get("event") or ""), language)

    def stop_countdown_wallpaper(self) -> dict:
        if self.wallpaper is None:
            return self.get_countdown_wallpaper_state()
        return self.wallpaper.stop()

    def update_countdown_wallpaper_event(self, event_id: str, title: str) -> None:
        if self.wallpaper is not None:
            self.wallpaper.update_event(event_id, title)

    def countdown_wallpaper_event_missing(self, event_id: str) -> None:
        if self.wallpaper is not None:
            # Destroying the calling WebView inside its bridge invocation can
            # deadlock WinForms.  Defer the teardown to a separate thread.
            threading.Thread(
                target=self.wallpaper.event_missing,
                args=(event_id,),
                name="relatum-wallpaper-missing",
                daemon=True,
            ).start()


def _message_box(text: str, flags: int = 0x40) -> int:
    if sys.platform == "win32":
        return int(ctypes.windll.user32.MessageBoxW(None, text, "Relatum", flags))
    return 1


def _webview2_runtime_available() -> bool:
    """检测 Evergreen WebView2 Runtime；固定运行时可通过环境变量显式指定。"""
    if sys.platform != "win32" or os.environ.get("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER"):
        return True
    try:
        import winreg
        paths = (
            rf"SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{WEBVIEW2_CLIENT_ID}",
            rf"SOFTWARE\Microsoft\EdgeUpdate\Clients\{WEBVIEW2_CLIENT_ID}",
        )
        for root in (winreg.HKEY_LOCAL_MACHINE, winreg.HKEY_CURRENT_USER):
            for path in paths:
                try:
                    with winreg.OpenKey(root, path) as key:
                        version = str(winreg.QueryValueEx(key, "pv")[0] or "").strip()
                    if version and version != "0.0.0.0":
                        return True
                except OSError:
                    continue
    except Exception:
        return False
    return False


def _open_url(port: int, initial_file: Path | None) -> str:
    import urllib.parse
    base = f"http://127.0.0.1:{port}/"
    if initial_file is None:
        return base + "index.html?desktop=1" + ("&startupTrace=1" if os.environ.get("RELATUM_STARTUP_TRACE") else "")
    return base + "editor.html?desktop=1&file=" + urllib.parse.quote(str(initial_file))


def _current_window_canvas(window) -> Path | None:
    """Return the canvas currently shown by the desktop window, if any."""
    import urllib.parse

    try:
        current_url = str(window.get_current_url() or "")
        parsed = urllib.parse.urlparse(current_url)
        if not parsed.path.endswith("/editor.html"):
            return None
        raw = urllib.parse.parse_qs(parsed.query).get("file", [""])[0]
        if not raw:
            return None
        return Path(raw).resolve()
    except (OSError, TypeError, ValueError):
        return None


class DesktopActivationRouter:
    """Validate and apply activation commands received from later launches."""

    def __init__(self, profile=FULL_PROFILE) -> None:
        self._profile = profile
        self._lock = threading.RLock()
        self._window = None
        self._bridge: DesktopBridge | None = None
        self._port = 0
        self._show_main = None
        self._ready = False
        self._pending: dict | None = None

    def attach(self, window, bridge: DesktopBridge, port: int, show_main) -> None:
        with self._lock:
            self._window = window
            self._bridge = bridge
            self._port = int(port)
            self._show_main = show_main

    def mark_ready(self) -> None:
        with self._lock:
            self._ready = True
            pending, self._pending = self._pending, None
        if pending is not None:
            self._apply(pending)

    def handle(self, command: dict) -> dict:
        raw = str(command.get("file") or "").strip()
        if self._profile.restricted and any(not self._profile.enabled(key) for key in self._profile.choices):
            return {"ok": False, "status": "restricted-session", "error": "当前窗口使用启动器的精简配置。请先退出，再直接运行 Relatum.exe 进入完整模式。"}
        if raw and not self._profile.enabled("canvas.editor"):
            return {"ok": False, "status": "feature-disabled", "error": "当前会话未启用画布编辑器，请退出后重新启动"}
        target = None
        if raw:
            try:
                candidate = Path(raw).resolve()
            except OSError:
                candidate = Path()
            if candidate.suffix.lower() != ".canvas" or not candidate.is_file():
                return {
                    "ok": False,
                    "status": "invalid-file",
                    "error": "要打开的画布不存在或格式无效",
                }
            target = candidate
        normalized = {"file": str(target) if target is not None else ""}
        with self._lock:
            if not self._ready or self._window is None or self._bridge is None:
                self._pending = normalized
                return {"ok": True, "status": "queued"}
        return self._apply(normalized)

    def _apply(self, command: dict) -> dict:
        with self._lock:
            window = self._window
            bridge = self._bridge
            port = self._port
            show_main = self._show_main
        if window is None or bridge is None or not port or show_main is None:
            return {"ok": False, "status": "unavailable", "error": "主窗口尚未准备好"}

        show_main()
        raw = str(command.get("file") or "").strip()
        if not raw:
            return {"ok": True, "status": "activated"}
        target = Path(raw)
        if not target.is_file() or target.suffix.lower() != ".canvas":
            return {"ok": False, "status": "invalid-file", "error": "要打开的画布已不存在"}

        current = _current_window_canvas(window)
        if current is not None and os.path.normcase(str(current)) == os.path.normcase(str(target)):
            return {"ok": True, "status": "activated"}
        with bridge._lock:
            dirty = bridge.dirty
        if dirty:
            return {
                "ok": True,
                "status": "blocked-dirty",
                "error": "当前画布还有未保存的修改",
            }
        try:
            app.register_recent(target)
            window.load_url(_open_url(port, target))
        except Exception as err:
            return {"ok": False, "status": "open-failed", "error": str(err)}
        return {"ok": True, "status": "opened"}


def _wallpaper_url(port: int, event_id: str, language: str) -> str:
    import urllib.parse
    return (f"http://127.0.0.1:{port}/countdown.html?wallpaper=1&event="
            + urllib.parse.quote(str(event_id or ""), safe="")
            + "&lang=" + ("en" if language == "en" else "zh-CN"))


def _wallpaper_child_command(pipe_name: str, authkey_hex: str, url: str) -> list[str]:
    args = [
        "--countdown-wallpaper-child",
        "--wallpaper-pipe", pipe_name,
        "--wallpaper-auth", authkey_hex,
        "--wallpaper-url", url,
    ]
    if getattr(sys, "frozen", False):
        return [sys.executable, *args]
    return [sys.executable, str(Path(__file__).resolve()), *args]


def _run_wallpaper_child_from_args() -> int:
    parser = argparse.ArgumentParser(add_help=False)
    parser.add_argument("--countdown-wallpaper-child", action="store_true")
    parser.add_argument("--wallpaper-pipe", required=True)
    parser.add_argument("--wallpaper-auth", required=True)
    parser.add_argument("--wallpaper-url", required=True)
    args = parser.parse_args()
    if not args.wallpaper_url.startswith("http://127.0.0.1:"):
        return 2
    return run_wallpaper_child(
        args.wallpaper_pipe, args.wallpaper_auth, args.wallpaper_url,
    )


def main() -> int:
    if "--countdown-wallpaper-child" in sys.argv[1:]:
        return _run_wallpaper_child_from_args()
    if '--markdown-file' in sys.argv[1:] or (len(sys.argv) == 2 and Path(sys.argv[1]).suffix.lower() in ('.md', '.markdown')):
        parser = argparse.ArgumentParser(description='Relatum Markdown 文件编辑器')
        parser.add_argument('--markdown-file', nargs='?', const='', default=None)
        parser.add_argument('file', nargs='?')
        args = parser.parse_args()
        from markdown_desktop import run
        try:
            return run(sys.modules[__name__], args.markdown_file or args.file)
        except Exception as error:
            _message_box(f'Markdown 窗口启动失败：\n{error}', 0x10)
            return 1
    # 透传纯服务模式给 app.py（供调试 / 外部调用）。
    if any(arg in {"--no-browser", "--port", "--allow-dir"} for arg in sys.argv[1:]):
        return app.main()

    parser = argparse.ArgumentParser(description="Relatum 桌面客户端")
    parser.add_argument(HANDOFF_ARGUMENT, default=None, help=argparse.SUPPRESS)
    parser.add_argument("--remember-launch-choice", action="store_true", help=argparse.SUPPRESS)
    parser.add_argument("file", nargs="?", default=None, help="要直接打开的 .canvas 文件路径")
    args = parser.parse_args()

    try:
        profile = LaunchProfile.decode(args.launch_profile) if args.launch_profile is not None else FULL_PROFILE
    except ProfileError as err:
        _message_box(f"启动器配置无效：\n{err}", 0x10)
        return 1
    startup_mark("session-validated")

    if webview is None:
        _message_box("桌面窗口组件未安装，无法启动 Relatum。")
        return 1
    if not _webview2_runtime_available():
        _message_box(
            "此电脑尚未安装 Microsoft Edge WebView2 Runtime，Relatum 无法打开。\n\n"
            "请安装 Evergreen WebView2 Runtime 后重试：\n"
            f"{WEBVIEW2_DOWNLOAD_URL}",
            0x30,
        )
        return 1

    initial_file = app.resolve_initial_file(args.file)
    if profile.restricted and (args.file and initial_file is None or initial_file and not profile.enabled("canvas.editor") or not profile.has_home and initial_file is None):
        _message_box("此配置需要一张有效的 .canvas 文件，并且必须启用画布编辑器。", 0x30)
        return 1
    activation_router = DesktopActivationRouter(profile)
    instance = DesktopInstanceCoordinator(app.ROOT, activation_router.handle, workspaces=profile.workspaces if profile.restricted else None)
    try:
        instance_result = instance.acquire_or_forward(initial_file, allow_forward=not profile.restricted)
    except Exception as err:
        _message_box(f"Relatum 单实例协调启动失败：\n{err}", 0x10)
        return 1
    if not instance_result.get("primary"):
        status = str(instance_result.get("status") or "")
        if status == "workspace-conflict":
            detail = instance_result["error"]
            if profile.restricted:
                from launcher import main as launcher_main
                return launcher_main(choose_only=True, initial_profile=profile, initial_file=str(initial_file or ""), notice=detail)
            _message_box(detail, 0x30)
            return 1
        if status == "already-running":
            _message_box("Relatum 已在运行。请先退出已有窗口，再通过启动器启动。", 0x30)
            return 1
        if status == "restricted-session":
            _message_box(str(instance_result.get("error") or "请先退出精简模式窗口，再启动完整模式。"), 0x30)
            return 1
        if status == "blocked-dirty":
            _message_box(
                "Relatum 已在运行。\n\n当前窗口有未保存的修改，已保留当前画布，未切换到另一张画布。",
                0x30,
            )
            return 0
        if not instance_result.get("ok"):
            detail = str(instance_result.get("error") or "主实例暂不可用")
            _message_box(
                "Relatum 已在运行或正在启动，但暂时无法唤醒。\n\n"
                f"请稍后重试。\n\n{detail}",
                0x30,
            )
            return 1
        return 0

    try:
        app.ensure_dirs()
    except Exception as err:
        instance.close()
        _message_box(f"Relatum 数据目录初始化失败：\n{err}", 0x10)
        return 1
    if initial_file is not None:
        app.register_recent(initial_file)

    # 先起本地服务，拿到端口。
    try:
        server = app.bind_canvas_server()
        port = server.server_address[1]
        server.launch_profile = profile
        app.USAGE_PROFILE = profile
        app.initialize_usage()
        preferences = DesktopPreferences(app.ROOT, profile.session_key)
        server.desktop_preferences = preferences
        if args.remember_launch_choice and profile.restricted:
            with app._cross_process_mutation_lock():
                save_preferences(app.ROOT, profile, str(initial_file or ""))
    except Exception as err:
        instance.close()
        _message_box(f"Relatum 启动失败：\n{err}", 0x10)
        return 1
    # selector 会在请求到达时立即唤醒；poll_interval 只影响 shutdown 检查。
    # 沿用标准库的温和间隔，减少桌面窗口空闲时无意义的后台唤醒。
    server_thread = threading.Thread(
        target=server.serve_forever,
        kwargs={"poll_interval": 0.5},
        name="canvas-local-server",
        daemon=True,
    )
    server_thread.start()
    startup_mark("server-ready")
    server_stop_lock = threading.Lock()
    server_stopped = False

    def stop_server() -> None:
        nonlocal server_stopped
        with server_stop_lock:
            if server_stopped:
                return
            server_stopped = True
        try:
            server.shutdown()
        except Exception:
            pass
        try:
            app.close_note_ai_stores()
            app.NOTES_STORE.close()
            server.server_close()
        except Exception:
            pass
        if server_thread is not threading.current_thread():
            server_thread.join(timeout=1.0)

    # 恢复上次的窗口大小 / 位置。
    global WINDOW_STATE_FILE
    WINDOW_STATE_FILE = (app.DATA / "window-state.json" if not profile.restricted else
                         app.DATA / "desktop-sessions" / profile.session_key / "window-state.json")
    saved = _read_window_state() or {}
    width, height = _clamp_size(
        int(saved.get("width") or DEFAULT_WIDTH),
        int(saved.get("height") or DEFAULT_HEIGHT),
    )
    pos = {}
    if isinstance(saved.get("x"), int) and isinstance(saved.get("y"), int):
        pos = {"x": saved["x"], "y": saved["y"]}
    start_maximized = bool(saved.get("maximized"))

    bridge = DesktopBridge(width, height)
    bridge._preferences = preferences
    bridge._markdown_enabled = profile.enabled('notes')
    if bridge._markdown_enabled:
        from note_pdf import NotePdfExport
        bridge._note_html_origin = f"http://127.0.0.1:{port}"
        bridge._note_pdf = NotePdfExport(f"http://127.0.0.1:{port}/note-print.html", app.NOTES_STORE,
                                        mermaid=profile.enabled('notes.mermaid'))
    try:
        window = webview.create_window(
            "Relatum",
            url=_open_url(port, initial_file),
            js_api=bridge,
            width=width, height=height,
            min_size=(MIN_WIDTH, MIN_HEIGHT),
            resizable=True, frameless=True, easy_drag=False,
            shadow=True, background_color="#fbfbfa", text_select=True,
            **pos,
        )
    except Exception as err:
        stop_server()
        instance.close()
        _message_box(f"桌面窗口创建失败：\n{err}", 0x10)
        return 1
    bridge._window = window
    startup_mark("window-created")
    lifecycle_lock = threading.RLock()
    lifecycle = {"quitting": False}

    def evaluate_later(script: str) -> None:
        # WinForms closing runs on its UI thread. A synchronous JS evaluation
        # there prevents WebView2 from delivering the bridge callbacks we await.
        def run():
            try:
                window.evaluate_js(script)
            except Exception:
                pass
        threading.Thread(target=run, name="relatum-close-flush", daemon=True).start()

    def show_main_window() -> None:
        try:
            window.show()
            bridge.minimized = False
            bridge.hidden_to_tray = False
            bridge._notify_visibility()
            if sys.platform == "win32":
                hwnd = _hwnd(window)
                if ctypes.windll.user32.IsIconic(hwnd):
                    ctypes.windll.user32.ShowWindow(hwnd, SW_RESTORE)
                ctypes.windll.user32.SetForegroundWindow(hwnd)
        except Exception:
            pass

    activation_router.attach(window, bridge, port, show_main_window)

    def confirm_discard_changes() -> bool:
        with bridge._lock:
            dirty = bridge.dirty
        if not dirty:
            return True
        result = _message_box(
            "当前工作区还有未保存的修改。\n\n确定关闭窗口并放弃这些修改吗？",
            0x131,  # MB_OKCANCEL | MB_ICONWARNING | MB_DEFBUTTON2
        )
        return result != 2

    def request_quit_from_tray() -> None:
        with lifecycle_lock:
            if lifecycle["quitting"]:
                return
        if not bridge._quit_after_flush:
            try:
                evaluate_later(
                    "Promise.resolve(window.RelatumDesktopPreferences ? window.RelatumDesktopPreferences.flush() : true).then(function(ok){"
                    "if(ok !== false && window.pywebview && window.pywebview.api){window.pywebview.api.quit_after_flush();}});"
                )
            except Exception:
                pass
            return
        bridge._quit_after_flush = False
        with bridge._lock:
            dirty = bridge.dirty
            note_workspace_active = bridge.note_workspace_active
        if dirty:
            show_main_window()
            if note_workspace_active:
                try:
                    evaluate_later(
                        "Promise.resolve(window.CanvasDesktop && "
                        "window.CanvasDesktop.flushBeforeClose()).then(function(ok){"
                        "if(ok !== false && window.pywebview && window.pywebview.api){"
                        "window.pywebview.api.quit_application();}});"
                    )
                except Exception:
                    pass
                return
            if not confirm_discard_changes():
                return
        with lifecycle_lock:
            lifecycle["quitting"] = True
        if bridge.wallpaper is not None:
            bridge.wallpaper.stop()
        try:
            window.destroy()
        except Exception:
            stop_server()

    bridge._quit_callback = request_quit_from_tray

    def wallpaper_fatal_error(message: str) -> None:
        show_main_window()
        _message_box(message, 0x30)

    bridge.wallpaper = WallpaperController(
        root=app.ROOT,
        icon_path=app.ASSETS / "app-icon.ico",
        url_builder=lambda event_id, language: _wallpaper_url(port, event_id, language),
        child_command_builder=_wallpaper_child_command,
        show_main=show_main_window,
        request_quit=request_quit_from_tray,
        fatal_error=wallpaper_fatal_error,
    ) if profile.enabled("daily.calendar.wallpaper") else None

    def on_shown() -> None:
        startup_mark("window-shown")
        _install_frameless(window, bridge._queue_window_size_sync)
        # 安装无边框样式会重算非客户区。先在普通态重新落实保存的逻辑尺寸，
        # 再按需最大化，确保稍后 SW_RESTORE 使用的是准确的 normal placement。
        bridge.restored_width, bridge.restored_height = _fit_restored_window(
            window, bridge.restored_width, bridge.restored_height,
        )
        if start_maximized:
            _show_window(window, SW_MAXIMIZE)
            bridge.maximized = _is_maximized(window)
        _apply_corners(window, maximized=bridge.maximized)

    def on_loaded() -> None:
        startup_mark("document-loaded")
        # 页面加载完成、WebView2 完成首次绘制后再补一次圆角，确保立即显形。
        _apply_corners(window, maximized=bridge.maximized)
        bridge._notify_visibility()
        activation_router.mark_ready()

    def on_maximized() -> None:
        bridge.minimized = False
        bridge._notify_visibility()
        bridge.maximized = True
        _apply_corners(window, maximized=True)
        _notify_window_state(window, True)

    def on_restored() -> None:
        bridge.minimized = False
        bridge._notify_visibility()
        bridge.maximized = False
        _apply_corners(window, maximized=False)
        _notify_window_state(window, False)

    def on_minimized() -> None:
        bridge.minimized = True
        bridge._notify_visibility()

    def confirm_close() -> bool | None:
        # 先记住窗口状态，再处理后台隐藏或未保存提示。
        bridge._sync_window_size(persist=True)
        with lifecycle_lock:
            quitting = lifecycle["quitting"]
        wallpaper_active = bool(bridge.wallpaper and bridge.wallpaper.state().get("active"))
        if wallpaper_active and not quitting:
            # 动态背景仍运行时，关闭主窗只是收进托盘。DOM 和 dirty 状态
            # 都留在内存中，因此不需要也不应该询问是否放弃修改。
            try:
                bridge.hidden_to_tray = True
                bridge._notify_visibility()
                window.hide()
            except Exception:
                bridge.hidden_to_tray = False
                bridge._notify_visibility()
            return False
        if quitting:
            return None
        if not bridge._close_after_flush:
            try:
                evaluate_later(
                    "Promise.resolve(window.CanvasDesktop ? window.CanvasDesktop.flushBeforeClose() : "
                    "window.RelatumDesktopPreferences ? window.RelatumDesktopPreferences.flush() : true).then(function(ok){"
                    "if(ok !== false && window.pywebview && window.pywebview.api){window.pywebview.api.close_after_flush();}});"
                )
            except Exception:
                pass
            return False
        bridge._close_after_flush = False
        with bridge._lock:
            note_workspace_active = bridge.note_workspace_active
            dirty = bridge.dirty
        if note_workspace_active and dirty:
            # Alt+F4 / 系统关闭不绕过笔记保存链。首次关闭被拦下，
            # 前端冲刷成功后再调 close_window；写盘失败则窗口保持打开。
            try:
                evaluate_later(
                    "Promise.resolve(window.CanvasDesktop && "
                    "window.CanvasDesktop.flushBeforeClose()).then(function(ok){"
                    "if(ok !== false && window.pywebview && window.pywebview.api){"
                    "window.pywebview.api.close_window();}});"
                )
            except Exception:
                pass
            return False
        return None if confirm_discard_changes() else False

    window.events.shown += on_shown
    window.events.loaded += on_loaded
    window.events.maximized += on_maximized
    window.events.restored += on_restored
    window.events.minimized += on_minimized
    window.events.closing += confirm_close
    if bridge._note_pdf is not None:
        window.events.closed += bridge._note_pdf.close
    window.events.closed += stop_server
    window.events.closed += bridge._close_window_geometry

    try:
        local = os.environ.get("LOCALAPPDATA")
        if app.PACKAGED:
            storage = app.ROOT / "WebView2"
        else:
            storage = (Path(local) / "Canvas" / "WebView2") if local else (app.DATA / "webview")
        if profile.restricted:
            from desktop_instance import instance_root_key
            storage = storage / "sessions" / instance_root_key(app.ROOT) / profile.session_key
        storage.mkdir(parents=True, exist_ok=True)
        _apply_webview_cache_limits()
        icon = app.ASSETS / "app-icon.ico"
        webview.start(
            gui="edgechromium", private_mode=False, storage_path=str(storage),
            icon=str(icon) if icon.is_file() else None,
        )
    except Exception as err:
        _message_box(f"桌面窗口打开失败：\n{err}", 0x10)
        return 1
    finally:
        bridge._close_window_geometry()
        # The GUI loop has ended; no native callback can still be executing.
        _native_window_procs.pop(getattr(window, '_relatum_hwnd', 0), None)
        # closed 事件通常已先执行；finally 兜底覆盖启动失败或事件未触发。
        if bridge.wallpaper is not None:
            bridge.wallpaper.stop()
        try:
            preferences.flush()
        except OSError:
            pass
        stop_server()
        instance.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
