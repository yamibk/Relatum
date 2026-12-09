"""Relatum 托管 Markdown 笔记库。

本模块只处理 ``ROOT/notes`` 内的普通目录、Markdown 与伴生图片目录；
不依赖 HTTP、DOM 或第三方包。所有公开路径都是相对笔记根的 POSIX 路径，
调用方负责在进程内/跨进程锁中执行变更。
"""
from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import shutil
import sqlite3
import stat
import time
import threading
import unicodedata
import urllib.parse
import uuid
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path, PurePosixPath
from typing import Callable, NamedTuple
from note_metadata import note_metadata, valid_tag
from note_canvas_reference import CANVAS_DIRECTORY, canvas_target, references as canvas_references, rewrite as rewrite_canvas_references
from notes_index import NoteIndex, book_root
from notes_sync import NoteSync
from note_file_colors import NoteFileColors, COLORS as FILE_COLORS
from note_search import projection
from note_svg import MAX_SVG_BYTES, SvgImageError, validate_svg


# Keep graph parsing out of ordinary note sessions; names remain patchable in tests.
def graph_references(text):
    from note_graph import references
    return references(text)


def graph_edges(documents, scope):
    from note_graph import graph_edges as resolve_edges
    return resolve_edges(documents, scope)


def scope_contains(path, scope):
    from note_graph import scope_contains as contains
    return contains(path, scope)


NOTE_SUFFIX = ".md"
NOTEBOOK_CONTAINER = "CustomNotebook"
NOTEBOOK_COLORS = frozenset(("gray", "blue", "cyan", "green", "yellow", "orange", "red", "purple"))
MAX_NOTE_BYTES = 4 * 1024 * 1024
MAX_NOTE_HTML_BYTES = 8 * 1024 * 1024
MAX_NOTE_PDF_BYTES = 100 * 1024 * 1024
HTML_EMBED_ID = re.compile(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}')
MAX_NOTE_IMAGE_BYTES = 40 * 1024 * 1024
MAX_NOTE_IMAGE_PIXELS = 64 * 1024 * 1024
MAX_NOTE_IMAGE_DIMENSION = 32768
_IMAGE_HEADER_BYTES = 1024 * 1024
MAX_NOTE_IMPORT_BYTES = 512 * 1024 * 1024
MAX_NOTE_IMPORT_FILES = 10_000
# Cached topology JSON UTF-8 bytes + 128 wrapper/signature bytes, × 2, is an
# estimate, not process RSS.
# Large single responses remain available to the caller but are not retained.
GRAPH_CACHE_BYTES = 16 * 1024 * 1024
NOTE_IMAGE_TYPES = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".bmp": "image/bmp",
    ".svg": "image/svg+xml",
}


def _check_note_image_content(content: bytes, media_type: str, *, size_hint: bool = False) -> tuple[int, int] | None:
    if media_type == 'image/svg+xml':
        try:
            return validate_svg(content, size_hint=size_hint)
        except SvgImageError as error:
            raise NotesError(str(error), status=413 if error.too_large else 400,
                             code='too_large' if error.too_large else 'invalid_image') from error
    else:
        if _sniff_image_media_type(content) != media_type:
            raise NotesError("图片内容与扩展名不一致", status=400, code="invalid_image")
        _check_image_dimensions(content)


def _sniff_image_media_type(content: bytes) -> str | None:
    """只接受可由文件头确认的栅格图片，不信任上传的扩展名/MIME。"""
    if content.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if content.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if content.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if content.startswith(b"BM"):
        return "image/bmp"
    if len(content) >= 12 and content.startswith(b"RIFF") and content[8:12] == b"WEBP":
        return "image/webp"
    return None


def _image_dimensions(content: bytes) -> tuple[int, int] | None:
    """Read raster dimensions without decoding pixels or trusting the suffix.

    JPEG/WebP metadata scans have a byte budget. Unrecognized/truncated headers
    retain the existing browser failure path; no image decoder is invoked here.
    """
    length = min(len(content), _IMAGE_HEADER_BYTES)
    if content.startswith(b"\x89PNG\r\n\x1a\n") and length >= 24 and content[12:16] == b"IHDR":
        return int.from_bytes(content[16:20], "big"), int.from_bytes(content[20:24], "big")
    if content.startswith((b"GIF87a", b"GIF89a")) and length >= 10:
        return int.from_bytes(content[6:8], "little"), int.from_bytes(content[8:10], "little")
    if content.startswith(b"BM") and length >= 26:
        header = int.from_bytes(content[14:18], "little")
        if header == 12:
            return int.from_bytes(content[18:20], "little"), int.from_bytes(content[20:22], "little")
        if header >= 40:
            return abs(int.from_bytes(content[18:22], "little", signed=True)), abs(int.from_bytes(content[22:26], "little", signed=True))
    if content.startswith(b"RIFF") and content[8:12] == b"WEBP":
        offset = 12
        while offset + 8 <= length:
            kind, size = content[offset:offset + 4], int.from_bytes(content[offset + 4:offset + 8], "little")
            start = offset + 8
            if kind == b"VP8X" and size >= 10 and start + 10 <= length:
                return 1 + int.from_bytes(content[start + 4:start + 7], "little"), 1 + int.from_bytes(content[start + 7:start + 10], "little")
            if kind == b"VP8L" and size >= 5 and start + 5 <= length and content[start] == 0x2f:
                bits = int.from_bytes(content[start + 1:start + 5], "little")
                return 1 + (bits & 0x3fff), 1 + ((bits >> 14) & 0x3fff)
            if kind == b"VP8 " and size >= 10 and start + 10 <= length and content[start + 3:start + 6] == b"\x9d\x01\x2a":
                return int.from_bytes(content[start + 6:start + 8], "little") & 0x3fff, int.from_bytes(content[start + 8:start + 10], "little") & 0x3fff
            offset = start + size + (size & 1)
    if content.startswith(b"\xff\xd8\xff"):
        offset = 2
        while offset < length and content[offset] == 0xff:
            while offset < length and content[offset] == 0xff:
                offset += 1
            if offset >= length:
                break
            marker = content[offset]
            offset += 1
            if marker in (0x00, 0xd9, 0xda):
                break
            if marker == 0x01 or 0xd0 <= marker <= 0xd8:
                continue
            if offset + 2 > length:
                break
            size = int.from_bytes(content[offset:offset + 2], "big")
            if size < 2 or offset + size > length:
                break
            if marker in (0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf) and size >= 8:
                return int.from_bytes(content[offset + 5:offset + 7], "big"), int.from_bytes(content[offset + 3:offset + 5], "big")
            offset += size
    return None


def _check_image_dimensions(content: bytes) -> None:
    dimensions = _image_dimensions(content)
    if dimensions:
        width, height = dimensions
        if width > MAX_NOTE_IMAGE_DIMENSION or height > MAX_NOTE_IMAGE_DIMENSION or width * height > MAX_NOTE_IMAGE_PIXELS:
            raise NotesError("图片像素尺寸过大（单边上限 32768，最多约 6700 万像素），请缩小后插入", status=413, code="too_large")

_WINDOWS_RESERVED = {
    "con", "prn", "aux", "nul",
    *(f"com{i}" for i in range(1, 10)),
    *(f"lpt{i}" for i in range(1, 10)),
}
_INVALID_NAME_CHARS = re.compile(r'[<>:"\\|?*\x00-\x1f]')
_WIKI_RE = re.compile(r"(?<!!)\[\[([^\]\n]+)\]\]")
_NOTE_SECTION_RE = re.compile(r"^ {0,3}!\[\[([^#\[\]|\r\n]+)#([^\[\]|\r\n]+)\]\][ \t]*\r?$", re.MULTILINE)
_FENCE_RE = re.compile(r"^[ \t]{0,3}(`{3,}|~{3,})([^\n]*)$")
_INLINE_CODE_RE = re.compile(r"(`+)(.*?)\1")
_IMAGE_TEXT_COMMENT_RE = re.compile(
    r"[ \t]+<!--relatum:image-text:v(\d+):([A-Za-z0-9_-]+)-->[ \t]*$"
)
_IMAGE_TEXT_ANY_RE = re.compile(r"[ \t]*<!--relatum:image-text:v\d+:[^\r\n]*?-->")


def _image_text_payload(comment: str) -> list[dict] | None:
    match = re.fullmatch(r"\s*<!--relatum:image-text:v1:([A-Za-z0-9_-]+)-->", comment)
    if not match or _decode_image_text_items(match[1]) is None:
        return None
    encoded = match[1]
    return json.loads(base64.urlsafe_b64decode(encoded + "=" * (-len(encoded) % 4)))["items"]


def _image_text_comment(items: list[dict]) -> str:
    if not items:
        return ""
    raw = json.dumps({"items": items}, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return " <!--relatum:image-text:v1:" + base64.urlsafe_b64encode(raw).decode().rstrip("=") + "-->"
_REMOTE_IMAGE_TARGET_RE = re.compile(r"^(?:[a-z][a-z0-9+.-]*:|//)", re.IGNORECASE)
_IMAGE_TEXT_SIZES = {"sm", "md", "lg", "xl", "xxl", "xxxl"}
_IMAGE_TEXT_COLORS = {
    "black", "white", "yellow", "orange", "red",
    "purple", "blue", "cyan", "green", "gray",
}
_MAX_IMAGE_TEXT_BYTES = 48 * 1024
_MAX_IMAGE_TEXT_ITEMS = 64
_MAX_IMAGE_TEXT_LENGTH = 1000


# Match the CJK ranges used by the Notes status bar, including supplementary Han.
_CJK_RUN = re.compile(
    r"[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\U00020000-\U0002FA1F"
    r"\u3040-\u30FF\u31F0-\u31FF\uFF66-\uFF9D"
    r"\u1100-\u11FF\u3130-\u318F\uA960-\uA97F\uAC00-\uD7FF]+"
)
# Count the last letter or number of each word. Looking ahead at most two
# characters also bounds memory for long strings of hyphenated words.
_WORD_END = re.compile(r"[^\W_](?![^\W_]|['’_-][^\W_])")


def _markdown_image_references(value: str):
    """Yield image targets and their original source spans in linear passes.

    Keep Windows separators intact; only parentheses have the new Markdown
    escape compatibility. Never apply this unescape again in resolve_image().
    """
    offset = 0
    for original in value.splitlines(keepends=True):
        line = original.rstrip('\r\n')
        if '![' not in line:
            offset += len(original)
            continue
        pairs, stacks, escaped = {}, {'[': [], '(': []}, set()
        position = 0
        while position < len(line):
            char = line[position]
            if char == '\\' and position + 1 < len(line):
                escaped.add(position + 1)
                position += 2
                continue
            if char in stacks:
                stacks[char].append(position)
            elif char in '])':
                stack = stacks['[' if char == ']' else '(']
                if stack:
                    pairs[stack.pop()] = position
            position += 1
        position = 0
        while True:
            start = line.find('![', position)
            if start < 0:
                break
            position = start + 2
            if start in escaped or line[start + 2:start + 3] == '[':
                continue
            label_end = pairs.get(start + 1, -1)
            if label_end < 0 or line[label_end + 1:label_end + 2] != '(':
                continue
            end = pairs.get(label_end + 1, -1)
            if end < 0:
                continue
            destination = line[label_end + 2:end]
            source = destination.strip()
            angle = re.fullmatch(r'<([^>\n]+)>(?:[ \t]+(?:"([^"]*)"|\x27([^\x27]*)\x27))?', source)
            titled = re.fullmatch(r'(\S+)[ \t]+(?:"([^"]*)"|\x27([^\x27]*)\x27)', source)
            raw_target = angle[1].strip() if angle else titled[1] if titled else source
            if not raw_target:
                continue
            target_from = label_end + 2 + destination.index(raw_target)
            yield {'from': offset + start, 'to': offset + end + 1,
                   'targetFrom': offset + target_from, 'targetTo': offset + target_from + len(raw_target),
                   'rawTarget': raw_target, 'target': re.sub(r'\\([()])', r'\1', raw_target)}
            position = end + 1
        offset += len(original)


def _standalone_local_image_reference(value: str) -> dict | None:
    token = value.strip(" \t")
    if token.startswith("![[") and token.endswith("]]"):
        target = token[3:-2].split('|', 1)[0].strip()
        start = len(value) - len(value.lstrip(' \t')) + 3
        start += len(token[3:-2]) - len(token[3:-2].lstrip())
        reference = {'target': target, 'targetFrom': start, 'targetTo': start + len(target)}
    else:
        reference = next(_markdown_image_references(value), None)
        if not reference or value[:reference['from']].strip(' \t') or value[reference['to']:].strip(' \t'):
            return None
        target = reference['target']
    return reference if target and not _REMOTE_IMAGE_TARGET_RE.match(target) else None


def _standalone_local_image_target(value: str) -> str | None:
    """Return the relative target for a complete standalone image token."""
    reference = _standalone_local_image_reference(value)
    return reference['target'] if reference else None


def _rendered_image_references(text: str):
    from note_graph import _protected_source

    visible = _protected_source(text)
    for reference in _markdown_image_references(visible):
        yield dict(reference, syntax='markdown')
    for match in re.finditer(r'(?<!\\)!\[\[([^\]\n]+)\]\]', visible):
        raw = match[1].split('|', 1)[0]
        target = raw.strip()
        if target:
            start = match.start(1) + len(raw) - len(raw.lstrip())
            yield {'from': match.start(), 'to': match.end(), 'target': target,
                   'targetFrom': start, 'targetTo': start + len(target), 'syntax': 'wiki'}


def _image_file_stamp(path: Path) -> tuple[int, int, int, int]:
    info = path.stat(follow_symlinks=False)
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns


class _SiblingImage(NamedTuple):
    name: str
    stamp: tuple[int, int, int, int]
    shared: bool


def _attachment_references(content: str) -> tuple[set[str], set[str]]:
    """Local Markdown destinations, including links and reference definitions.

    Called by attachment cleanup and sibling image moves. Code and HTML comments are not
    rendered attachments. Keep reference definitions conservatively even when
    their label is unused, so uncommon Markdown forms cannot lose their files.
    """
    lines = []
    fence = ""
    for line in content.split('\n'):
        bare = line.rstrip('\r')
        marker = _FENCE_RE.match(bare)
        if fence:
            if re.fullmatch(r"[ \t]{0,3}" + re.escape(fence[0]) + "{" + str(len(fence)) + r",}[ \t]*", bare):
                fence = ""
            continue
        if marker:
            fence = marker[1]
            continue
        # Indentation may belong to a nested list rather than a code block.
        # Retain its destinations conservatively instead of risking live images.
        lines.append(bare)
    source = re.sub(r'<!--[\s\S]*?-->', '', '\n'.join(lines))
    source = re.sub(r'(`+)[\s\S]*?\1', '', source)
    targets = set()
    for match in re.finditer(r'(?<!\\)!?\[\[([^\]\n]+)\]\]', source):
        targets.add(match[1].split('|', 1)[0].strip())
    # Parse balanced parentheses and escaped delimiters instead of truncating
    # filenames such as "diagram(2).png" at the first closing parenthesis.
    for match in re.finditer(r'(?<!\\)\]\(\s*|^[ \t]{0,3}\[[^\]\n]+\]:[ \t]*', source, re.MULTILINE):
        start = match.end()
        if source[start:start + 1] == '<':
            end = source.find('>', start + 1)
            if end >= 0:
                targets.add(re.sub(r'\\([()])', r'\1', source[start + 1:end]))
            continue
        end, depth = start, 0
        while end < len(source):
            char = source[end]
            if char == '\\' and end + 1 < len(source):
                end += 2
                continue
            if char.isspace() or (char == ')' and depth == 0):
                break
            if char == '(':
                depth += 1
            elif char == ')':
                depth -= 1
            end += 1
        if end > start:
            targets.add(re.sub(r'\\([!"#$%&\'()*+,\-./:;<=>?@\[\]\\^_`{|}~])', r'\1', source[start:end]))
    wiki = set()
    if '![' in content:
        for reference in _rendered_image_references(content):
            targets.add(reference['target'])
            if reference['syntax'] == 'wiki':
                wiki.add(reference['target'])
    return {value for value in targets if value and not _REMOTE_IMAGE_TARGET_RE.match(value)}, wiki


def _decode_image_text_items(encoded: str) -> list[str] | None:
    try:
        padding = "=" * ((4 - len(encoded) % 4) % 4)
        raw = base64.b64decode(encoded + padding, altchars=b"-_", validate=True)
        if len(raw) > _MAX_IMAGE_TEXT_BYTES:
            return None
        payload = json.loads(raw.decode("utf-8"))
    except (ValueError, UnicodeDecodeError, json.JSONDecodeError):
        return None
    if (
        not isinstance(payload, dict) or set(payload) != {"items"}
        or not isinstance(payload.get("items"), list)
    ):
        return None
    items = payload["items"]
    if len(items) > _MAX_IMAGE_TEXT_ITEMS:
        return None
    texts: list[str] = []
    identifiers: set[str] = set()
    for item in items:
        if not isinstance(item, dict) or set(item) != {"id", "text", "x", "y", "size", "color"}:
            return None
        identifier = item.get("id")
        text = item.get("text")
        x, y = item.get("x"), item.get("y")
        if (
            not isinstance(identifier, str) or not identifier.strip() or len(identifier.strip()) > 80
            or identifier.strip() in identifiers
            or not isinstance(text, str) or not text.strip() or len(text) > _MAX_IMAGE_TEXT_LENGTH
            or isinstance(x, bool) or not isinstance(x, (int, float)) or not 0 <= x <= 1
            or isinstance(y, bool) or not isinstance(y, (int, float)) or not 0 <= y <= 1
            or item.get("size") not in _IMAGE_TEXT_SIZES
            or item.get("color") not in _IMAGE_TEXT_COLORS
        ):
            return None
        identifiers.add(identifier.strip())
        texts.append(text.replace("\r\n", "\n").replace("\r", "\n"))
    return texts


def note_visible_text(value: object) -> str:
    """Replace valid image-text metadata with its visible plain text for statistics."""
    text = str(value or "")
    if "<!--relatum:image-text:v" not in text:
        return text
    lines: list[str] = []
    for line in text.split("\n"):
        metadata = _IMAGE_TEXT_COMMENT_RE.search(line) if "<!--relatum:image-text:v" in line else None
        if not metadata:
            lines.append(line)
            continue
        image_source = line[:metadata.start()]
        texts = None
        local_target = _standalone_local_image_target(image_source)
        if not local_target:
            lines.append(line)
            continue
        if metadata.group(1) == "1":
            texts = _decode_image_text_items(metadata.group(2))
        lines.append(image_source + (("\n" + "\n".join(texts)) if texts else ""))
    return "\n".join(lines)


def _visible_word_count(text: str) -> int:
    count = 0
    start = 0
    for run in _CJK_RUN.finditer(text):
        if start < run.start():
            count += sum(1 for _ in _WORD_END.finditer(text, start, run.start()))
        count += run.end() - run.start()
        start = run.end()
    return count + sum(1 for _ in _WORD_END.finditer(text, start))


def note_word_count(value: object) -> int:
    """Count visible words exactly like the browser Notes status bar.

    CJK characters count individually. Other letters and numbers form runs;
    apostrophes, hyphens and underscores may join a run but never create one.
    """
    return _visible_word_count(note_visible_text(value))


class NotesError(ValueError):
    """可安全回传给本地前端的笔记错误。"""

    def __init__(self, message: str, *, status: int = 400, code: str = "invalid") -> None:
        super().__init__(message)
        self.status = status
        self.code = code


def _default_atomic_text(target: Path, text: str) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_name(f".relatum-note-{os.getpid()}-{uuid.uuid4().hex[:10]}.tmp")
    try:
        # Keep persisted bytes identical to the content used for revision hashes.
        tmp.write_text(text, encoding="utf-8", newline="")
        os.replace(tmp, target)
    finally:
        try:
            tmp.unlink(missing_ok=True)
        except OSError:
            pass


def _default_atomic_bytes(target: Path, content: bytes) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_name(f".relatum-note-{os.getpid()}-{uuid.uuid4().hex[:10]}.tmp")
    try:
        tmp.write_bytes(content)
        os.replace(tmp, target)
    finally:
        try:
            tmp.unlink(missing_ok=True)
        except OSError:
            pass


def _is_reparse(path: Path) -> bool:
    try:
        stat = path.lstat()
    except OSError:
        return False
    if path.is_symlink():
        return True
    attrs = int(getattr(stat, "st_file_attributes", 0) or 0)
    return bool(attrs & 0x400)  # FILE_ATTRIBUTE_REPARSE_POINT


def _revision(content: bytes) -> str:
    return "sha256:" + hashlib.sha256(content).hexdigest()


def _natural_key(name: str) -> tuple:
    return tuple((1, int(part)) if part.isdigit() else (0, part.casefold())
                 for part in re.split(r"(\d+)", name))


def _strip_note_suffix(value: str) -> str:
    return value[:-3] if value.casefold().endswith(NOTE_SUFFIX) else value


def _split_wiki_target(value: str) -> tuple[str, str, str]:
    """返回 ``(路径主体, #/^ 后缀, 别名)``。"""
    target, separator, alias = value.partition("|")
    target = target.strip()
    positions = [index for index in (target.find("#"), target.find("^")) if index >= 0]
    split_at = min(positions) if positions else len(target)
    return target[:split_at].strip(), target[split_at:], alias.strip() if separator else ""


def _wiki_mentions(text: str) -> list[dict]:
    mentions: list[dict] = []
    offset = 0
    fence_marker = ""
    for line_number, line in enumerate(text.splitlines(keepends=True), start=1):
        bare = line.rstrip("\r\n")
        fence = _FENCE_RE.match(bare)
        if fence:
            marker = fence.group(1)
            if not fence_marker:
                fence_marker = marker[0] * len(marker)
            elif marker[0] == fence_marker[0] and len(marker) >= len(fence_marker):
                fence_marker = ""
            offset += len(line)
            continue
        if fence_marker:
            offset += len(line)
            continue
        code_spans = [(match.start(), match.end()) for match in _INLINE_CODE_RE.finditer(bare)]
        for match in _WIKI_RE.finditer(bare):
            if any(start <= match.start() < end for start, end in code_spans):
                continue
            inner = match.group(1)
            base, suffix, alias = _split_wiki_target(inner)
            if not base:
                continue
            mentions.append({
                "start": offset + match.start(),
                "end": offset + match.end(),
                "inner": inner,
                "base": base,
                "suffix": suffix,
                "alias": alias,
                "line": line_number,
                "excerpt": bare.strip()[:240],
            })
        offset += len(line)
    if _NOTE_SECTION_RE.search(text):
        from note_graph import _protected_source

        visible = _protected_source(text)
        line = 1
        previous = 0
        for match in _NOTE_SECTION_RE.finditer(text):
            start = match.start() + match[0].index('!')
            end = match.start(2) + len(match[2]) + 2
            if visible[start:end] != text[start:end] or not match[1].strip() or not match[2].strip() or match[2].lstrip().startswith('^'):
                continue
            line += text.count('\n', previous, start)
            previous = start
            mentions.append({
                'start': start, 'end': end, 'inner': text[start + 3:end - 2],
                'base': match[1].strip(), 'suffix': '#' + match[2], 'alias': '',
                'line': line, 'excerpt': match[0].strip()[:240], 'section': True,
            })
        mentions.sort(key=lambda item: item['start'])
    return mentions


class NotesStore:
    def __init__(
        self,
        root: Path,
        *,
        atomic_text: Callable[[Path, str], None] | None = None,
        atomic_bytes: Callable[[Path, bytes], None] | None = None,
        index_path: Path | None = None,
        background_index: bool = False,
    ) -> None:
        from note_database import NoteDatabases

        self.root = Path(root)
        self.atomic_text = atomic_text or _default_atomic_text
        self.atomic_bytes = atomic_bytes or _default_atomic_bytes
        self.index = NoteIndex(index_path or self.root.parent / 'data' / 'note-index.sqlite3', self.root,
                               persistent=background_index)
        self.sync = NoteSync(self, background=background_index)
        self.database = NoteDatabases(self)
        self.file_colors = NoteFileColors(self.root.parent / 'data' / 'note-file-colors.sqlite3')
        self.file_color_warning = ''
        self.graph_index_enabled = True
        self._graph_cache: dict[str, tuple[tuple, dict, int]] = {}
        self._graph_cache_bytes = 0
        self._graph_lock = threading.RLock()
        self._notebook_settings: dict | None = None
        self._notebook_settings_needs_write = False

    def query_file_colors(self, paths):
        if not isinstance(paths, list) or len(paths) > 512:
            raise NotesError('文件颜色查询每批最多 512 项')
        paths = list(dict.fromkeys(self.normalize_path(path) for path in paths))
        return self.file_colors.query(paths)

    def clear_file_colors(self):
        result = self.file_colors.clear()
        self.file_color_warning = ''
        return result

    def set_file_color(self, path, color):
        relative = self.normalize_path(path)
        if color is not None and (not isinstance(color, str) or color not in FILE_COLORS):
            raise NotesError('文件颜色无效')
        target = self._absolute(relative)
        try:
            data = target.stat(follow_symlinks=False)
        except (FileNotFoundError, NotADirectoryError) as error:
            raise NotesError('文件或文件夹不存在', status=404, code='not_found') from error
        kind = 'folder' if stat.S_ISDIR(data.st_mode) else 'note'
        if kind == 'note' and (not stat.S_ISREG(data.st_mode) or target.suffix.casefold() != NOTE_SUFFIX):
            raise NotesError('只能为 Markdown 文件和普通文件夹设置颜色')
        relative = target.resolve(strict=True).relative_to(self.root.resolve()).as_posix()
        result = self.file_colors.set(relative, kind, color)
        self.file_color_warning = ''
        return result

    def sync_file_colors(self, action, *args):
        # Metadata failures must never turn an already committed disk move/trash
        # into a failed file operation (and an incorrect frontend rollback).
        try:
            getattr(self.file_colors, action)(*args)
            self.file_color_warning = ''
        except (OSError, sqlite3.Error, RuntimeError):
            self.file_color_warning = '文件配色同步失败，颜色数据已保留；可稍后刷新重试'

    @staticmethod
    def _default_notebook_settings() -> dict:
        return {"version": 1, "colors": {}, "visible": {}, "ui": {
            "open": False, "mode": "notebooks", "selectedRoot": "", "expanded": [],
        }}

    def _notebook_setting_path(self, raw: object, *, root_only: bool = False) -> str:
        relative = self.normalize_path(raw, allow_root=not root_only)
        parts = PurePosixPath(relative).parts
        if (parts and parts[0].casefold() == NOTEBOOK_CONTAINER.casefold()
                and (len(parts) < 2 or root_only and len(parts) != 2)):
            raise NotesError("笔记本路径无效")
        if root_only and (len(parts) != 2 or parts[0].casefold() != NOTEBOOK_CONTAINER.casefold()):
            raise NotesError("只允许自定义笔记本的颜色")
        return relative

    def notebook_settings(self) -> dict:
        """配置按进程加载一次；笔记本目录不登记在配置中。"""
        if self._notebook_settings is None:
            value = self._default_notebook_settings()
            settings_path = self.root.parent / "data" / "note-notebooks.json"
            try:
                if _is_reparse(settings_path.parent) or _is_reparse(settings_path):
                    raise OSError("不读取链接配置")
                raw = json.loads(settings_path.read_text(encoding="utf-8"))
                if isinstance(raw, dict) and raw.get("version") == 1:
                    for path, color in (raw.get("colors") or {}).items():
                        try:
                            relative = self._notebook_setting_path(path, root_only=True)
                            if color in NOTEBOOK_COLORS:
                                value["colors"][relative] = color
                        except (NotesError, TypeError):
                            continue
                    visibility = raw.get("visible")
                    if isinstance(visibility, dict):
                        for path, visible in visibility.items():
                            try:
                                relative = self._notebook_setting_path(path, root_only=path != "")
                                if visible is False:
                                    value["visible"][relative] = False
                            except (NotesError, TypeError):
                                continue
                    self._merge_notebook_ui(value["ui"], raw.get("ui"), strict=False)
                    self._notebook_settings_needs_write = isinstance(raw.get("ui"), dict) and raw["ui"].get("mode") == "history"
            except (OSError, ValueError, TypeError, AttributeError):
                pass
            self._notebook_settings = value
        return json.loads(json.dumps(self._notebook_settings))

    def _merge_notebook_ui(self, target: dict, patch: object, *, strict: bool) -> None:
        if not isinstance(patch, dict):
            if strict:
                raise NotesError("笔记本界面配置无效")
            return
        for key, value in patch.items():
            try:
                if key == "open" and isinstance(value, bool):
                    target[key] = value
                elif key == "mode" and value in ("notebooks", "links", "canvas", "guide", "outline", "ai"):
                    target[key] = value
                elif key == "mode" and value == "history" and not strict:
                    target[key] = "notebooks"
                elif key == "selectedRoot" and value is None:
                    target[key] = None
                elif key == "selectedRoot" and isinstance(value, str):
                    target[key] = self._notebook_setting_path(value, root_only=bool(value))
                elif key == "expanded" and isinstance(value, list):
                    target[key] = list(dict.fromkeys(self._notebook_setting_path(path) for path in value))
                else:
                    raise NotesError("笔记本界面配置无效")
            except (NotesError, TypeError):
                if strict:
                    raise NotesError("笔记本界面配置无效")

    def update_notebook_settings(self, patch: dict) -> dict:
        if not isinstance(patch, dict):
            raise NotesError("笔记本配置格式无效")
        value = self.notebook_settings()
        if "colors" in patch:
            colors = patch["colors"]
            if not isinstance(colors, dict):
                raise NotesError("笔记本颜色配置无效")
            for path, color in colors.items():
                relative = self._notebook_setting_path(path, root_only=True)
                if color is None:
                    value["colors"].pop(relative, None)
                else:
                    if not isinstance(color, str) or color not in NOTEBOOK_COLORS:
                        raise NotesError("笔记本颜色无效")
                    if not self._absolute(relative).is_dir():
                        raise NotesError("笔记本不存在", status=404, code="not_found")
                    value["colors"][relative] = color
        if "visible" in patch:
            visibility = patch["visible"]
            if not isinstance(visibility, dict):
                raise NotesError("笔记本显隐配置无效")
            for path, visible in visibility.items():
                relative = self._notebook_setting_path(path, root_only=path != "")
                if not isinstance(visible, bool):
                    raise NotesError("笔记本显隐值必须是布尔值")
                if visible:
                    value["visible"].pop(relative, None)
                else:
                    if not self._absolute(relative, allow_root=True).is_dir():
                        raise NotesError("笔记本不存在", status=404, code="not_found")
                    value["visible"][relative] = False
        if "ui" in patch:
            self._merge_notebook_ui(value["ui"], patch["ui"], strict=True)
        # 前端只传入同一轮成功文件树中缺失的路径；逐个确认不存在，
        # 不把权限/读取失败当删除，也不为配置再扫描整棵目录。
        missing = patch.get("pruneMissing", [])
        pruned = []
        if not isinstance(missing, list):
            raise NotesError("失效笔记本路径无效")
        for raw_path in missing:
            relative = self._notebook_setting_path(raw_path)
            if not relative:
                continue
            try:
                target = self._absolute(relative)
                metadata = target.stat(follow_symlinks=False)
                absent = not stat.S_ISDIR(metadata.st_mode) or _is_reparse(target)
                if not absent:
                    # Windows 的旧大小写路径仍可访问；颜色按真实路径命名，
                    # 大小写改名同样清理旧键，不留下每轮复查的幽灵配置。
                    actual = target.resolve(strict=True).relative_to(self.root.resolve()).as_posix()
                    absent = actual != relative
            except NotesError as err:
                if err.code != "unsafe_path":
                    raise
                if isinstance(err.__cause__, OSError) and not isinstance(err.__cause__, (FileNotFoundError, NotADirectoryError)):
                    continue
                absent = True
            except (FileNotFoundError, NotADirectoryError):
                absent = True
            except ValueError:
                absent = True
            except OSError:
                continue
            if absent:
                pruned.append(relative)
                value["colors"].pop(relative, None)
                value["visible"].pop(relative, None)
                value["ui"]["expanded"] = [path for path in value["ui"]["expanded"]
                                            if path != relative and not path.startswith(relative + "/")]
                if value["ui"]["selectedRoot"] == relative:
                    value["ui"]["selectedRoot"] = ""
        if value != self._notebook_settings or self._notebook_settings_needs_write:
            settings_path = self.root.parent / "data" / "note-notebooks.json"
            if _is_reparse(settings_path.parent) or _is_reparse(settings_path):
                raise NotesError("笔记本配置不能是链接或重解析点", status=403, code="unsafe_path")
            self.atomic_text(settings_path, json.dumps(value, ensure_ascii=False, indent=2) + "\n")
            self._notebook_settings = value
            self._notebook_settings_needs_write = False
        result = self.notebook_settings()
        if "pruneMissing" in patch:
            result["prunedPaths"] = pruned
        return result

    def ensure_root(self) -> None:
        self.root.mkdir(parents=True, exist_ok=True)
        if _is_reparse(self.root):
            raise NotesError("笔记根目录不能是链接或重解析点", status=403, code="unsafe_path")

    def normalize_path(self, raw: object, *, allow_root: bool = False,
                       allow_assets: bool = False) -> str:
        if not isinstance(raw, str):
            raise NotesError("路径格式无效")
        value = unicodedata.normalize("NFC", raw.strip())
        if not value:
            if allow_root:
                return ""
            raise NotesError("缺少笔记路径")
        if "\\" in value or value.startswith("/") or re.match(r"^[A-Za-z]:", value):
            raise NotesError("只允许笔记库内的相对路径", status=403, code="unsafe_path")
        path = PurePosixPath(value)
        parts = path.parts
        if parts and parts[0].casefold() == CANVAS_DIRECTORY and not allow_assets:
            raise NotesError("画布资源目录不能作为普通笔记操作", status=403, code="reserved_canvas_directory")
        if not parts or any(part in ("", ".", "..") for part in parts):
            raise NotesError("路径不能包含空段、. 或 ..", status=403, code="unsafe_path")
        clean: list[str] = []
        for part in parts:
            if part.endswith((" ", ".")) or _INVALID_NAME_CHARS.search(part):
                raise NotesError(f"名称包含 Windows 不支持的字符：{part}")
            stem = part.split(".", 1)[0].casefold()
            if stem in _WINDOWS_RESERVED:
                raise NotesError(f"名称是 Windows 保留名：{part}")
            low = part.casefold()
            if low.startswith(".relatum-") or low == ".trash":
                raise NotesError("该名称由 Relatum 内部保留", status=403, code="unsafe_path")
            if not allow_assets and low.endswith(".assets"):
                raise NotesError("伴生素材目录不能作为普通笔记路径操作", status=403, code="unsafe_path")
            clean.append(part)
        return PurePosixPath(*clean).as_posix()

    def _absolute(self, relative: object, *, allow_root: bool = False,
                  allow_assets: bool = False, require_safe_existing: bool = True) -> Path:
        normalized = self.normalize_path(relative, allow_root=allow_root, allow_assets=allow_assets)
        self.ensure_root()
        candidate = self.root.joinpath(*PurePosixPath(normalized).parts) if normalized else self.root
        current = self.root
        if require_safe_existing and _is_reparse(current):
            raise NotesError("笔记路径包含链接或重解析点", status=403, code="unsafe_path")
        for part in PurePosixPath(normalized).parts:
            current = current / part
            if require_safe_existing and os.path.lexists(current) and _is_reparse(current):
                raise NotesError("笔记路径包含链接或重解析点", status=403, code="unsafe_path")
        try:
            candidate.resolve(strict=False).relative_to(self.root.resolve())
        except (OSError, ValueError) as err:
            raise NotesError("路径超出笔记库", status=403, code="unsafe_path") from err
        return candidate

    @staticmethod
    def _case_collision(parent: Path, name: str, *, ignore: Path | None = None) -> Path | None:
        try:
            entries = list(parent.iterdir())
        except FileNotFoundError:
            return None
        target_key = unicodedata.normalize("NFC", name).casefold()
        for entry in entries:
            if ignore is not None:
                try:
                    if entry.samefile(ignore):
                        continue
                except OSError:
                    if entry == ignore:
                        continue
            if unicodedata.normalize("NFC", entry.name).casefold() == target_key:
                return entry
        return None

    @contextmanager
    def _open_note_file(self, target: Path):
        if not target.is_file() or target.suffix.casefold() != NOTE_SUFFIX:
            raise NotesError("笔记不存在", status=404, code="not_found")
        if _is_reparse(target):
            raise NotesError("笔记不能是链接或重解析点", status=403, code="unsafe_path")
        try:
            with target.open("rb") as file:
                if os.fstat(file.fileno()).st_size > MAX_NOTE_BYTES:
                    raise NotesError("笔记过大（单文件上限 4MB）", status=413, code="too_large")
                yield file
        except OSError as err:
            raise NotesError(f"读取笔记失败：{err}", status=500, code="read_failed") from err

    def _read_note_bytes(self, target: Path) -> bytes:
        with self._open_note_file(target) as file:
            content = file.read(MAX_NOTE_BYTES + 1)
        if len(content) > MAX_NOTE_BYTES:
            raise NotesError("笔记过大（单文件上限 4MB）", status=413, code="too_large")
        return content

    def checked_note_path(self, relative: object) -> Path:
        """Verify a readable owner for an attachment or link without loading its Markdown."""
        target = self._absolute(relative)
        with self._open_note_file(target):
            return target

    @staticmethod
    def _decode_note(content: bytes) -> str:
        try:
            return content.decode("utf-8-sig")
        except UnicodeDecodeError as err:
            raise NotesError("笔记不是有效的 UTF-8 文本", status=409, code="invalid_encoding") from err

    def _note_files(self, *, strict: bool = False, scope: str | None = None) -> list[tuple[Path, str, tuple]]:
        self.ensure_root()
        notes = []

        def failed_scan(error):
            if strict:
                raise NotesError("统计未完成：有笔记目录或文件无法读取，请重试", status=409,
                                 code="statistics_incomplete") from error

        # Carry relative names, natural order and file signatures through one
        # scan instead of rebuilding paths and restatting every indexed note.
        def visit(folder: Path, prefix: str, order: tuple) -> None:
            try:
                entries = []
                with os.scandir(folder) as scan:
                    for entry in scan:
                        low = entry.name.casefold()
                        if not prefix and low == CANVAS_DIRECTORY:
                            continue
                        if scope == "" and not prefix and low == NOTEBOOK_CONTAINER.casefold():
                            continue
                        if low.endswith(".assets") or low.startswith(".relatum-") or low == ".trash":
                            continue
                        try:
                            metadata = entry.stat(follow_symlinks=False)
                        except OSError as error:
                            failed_scan(error)
                            continue
                        attrs = int(getattr(metadata, "st_file_attributes", 0) or 0)
                        if stat.S_ISLNK(metadata.st_mode) or attrs & 0x400:
                            continue
                        entries.append((entry.name, metadata))
            except OSError as error:
                failed_scan(error)
                return
            for name, metadata in entries:
                target = folder / name
                relative = prefix + name
                if stat.S_ISDIR(metadata.st_mode):
                    if not _is_reparse(target):
                        visit(target, relative + "/", order + (_natural_key(name),))
                elif stat.S_ISREG(metadata.st_mode) and name.casefold().endswith(NOTE_SUFFIX):
                    notes.append((target, relative, (metadata.st_mtime_ns, metadata.st_size),
                                  order + (_natural_key(name),)))

        directory = self._absolute(scope, allow_root=True) if scope is not None else self.root
        visit(directory, scope + "/" if scope else "", ())
        notes.sort(key=lambda item: item[3])
        return [(target, relative, signature) for target, relative, signature, _ in notes]

    def _note_paths(self, *, strict: bool = False) -> list[Path]:
        return [target for target, _, _ in self._note_files(strict=strict)]

    def tree(self, view=None, *, pin=None) -> dict:
        if self.sync.background:
            self._prepare_index()
        else:
            try:
                self.sync.scan()
                if self.sync._directory_failed:
                    raise NotesError('笔记目录读取未完成', status=500, code='read_failed')
            except NotesError as error:
                raise NotesError(str(error), status=500, code='read_failed') from error
        if self.sync.background or view is not None:
            return self._tree_page(view or {}, pin=pin)
        rows = self.index.rows(folders=True)
        items = {row['path']: self.index.entry(row) for row in rows}
        entries = []
        for path, item in items.items():
            parent = str(PurePosixPath(path).parent)
            (items[parent]['children'] if parent in items else entries).append(item)
        def sort(items):
            items.sort(key=lambda item: (item['kind'] != 'folder', _natural_key(item['name'])))
            for item in items:
                if item['kind'] == 'folder':
                    sort(item['children'])
        sort(entries)
        return {"version": 2, "entries": entries, "generation": self.index.status()['generation'],
                "index": self.sync.status()}

    def _tree_page(self, view, *, pin=None):
        """Notebook roots, requested directory pages and pinned ancestors."""
        if not isinstance(view, dict):
            raise NotesError('目录视图无效')
        expanded, pins = view.get('expanded', []), view.get('pins', [])
        if not isinstance(expanded, list) or len(expanded) > 4096 or not isinstance(pins, list) or len(pins) > 256:
            raise NotesError('目录视图超出范围')
        if pin and pin not in pins:
            pins = [pin, *pins[:255]]
        parents = set(self.normalize_path(p, allow_root=True) for p in expanded)
        parents.add('')
        pins = [self.normalize_path(p) for p in pins if isinstance(p, str) and not p.startswith('relatum:')]
        if not self.sync._scanned:
            selected = self.notebook_settings().get('ui', {}).get('selectedRoot', '')
            for path in pins + ([selected] if selected else []):
                try:
                    self._publish_path(path)
                    self.sync.enqueue(path, priority=True)
                except (OSError, NotesError):
                    pass
        items, pagination = {}, {}
        with self.index.read() as conn:
            generation = int(conn.execute("SELECT value FROM settings WHERE key='generation'").fetchone()[0])
            columns = 'e.path,e.kind,e.name,e.modified,e.created,e.size,e.revision'
            for row in conn.execute('SELECT ' + columns + " FROM entries e JOIN books b ON b.id=e.book WHERE b.deleted=0 AND e.kind='folder' AND (e.key=b.key OR e.key='customnotebook')"):
                items[row['path']] = self.index.entry(row)
            wanted = set(pins) | parents
            for path in tuple(wanted):
                wanted.update(str(p) for p in PurePosixPath(path).parents if str(p) != '.')
            if wanted:
                for row in conn.execute('SELECT ' + columns + ' FROM entries e JOIN books b ON b.id=e.book WHERE b.deleted=0 AND e.key IN ('
                        + ','.join('?' for _ in wanted) + ')', [unicodedata.normalize('NFC', p).casefold() for p in wanted]):
                    items[row['path']] = self.index.entry(row)
            for parent in parents:
                page = self.index.children(parent, sort=view.get('sort', 'name-asc'),
                                           name_priority=view.get('namePriority', 'auto'),
                                           shared_prefix_priority=view.get('sharedPrefixPriority', 'auto'), connection=conn)
                pagination[parent] = {'offset': len(page['items']), 'total': page['total'], 'hasMore': page['hasMore'], 'generation': page['generation']}
                for item in page['items']:
                    if item['path'] not in items:
                        items[item['path']] = item
        entries = []
        for path, item in items.items():
            parent = str(PurePosixPath(path).parent)
            (items[parent]['children'] if parent in items else entries).append(item)
        def sort(items):
            items.sort(key=lambda item: (item['kind'] != 'folder', _natural_key(item['name'])))
            for item in items:
                if item['kind'] == 'folder':
                    sort(item['children'])
        sort(entries)
        return {'version': 2, 'entries': entries, 'pagination': pagination,
                'generation': generation, 'index': self.sync.status()}

    def _documents(self, *, metadata: bool = False, strict: bool = False,
                   scope: str | None = None, graph: bool = False) -> dict[str, dict]:
        self._prepare_index(scope, strict=strict, graph=graph)
        return self.index.documents(scope)

    def _prepare_index(self, scope=None, *, strict=False, graph=False):
        if self.sync.background:
            self.sync.start()
            if graph:
                self.sync.complete(scope, graph=True)
            elif strict and self.sync.status()['phase'] != 'ready':
                raise NotesError('正在整理笔记，请稍后重试', status=409, code='statistics_incomplete')
        else:
            if graph:
                self.sync.graph(scope or '')
            self.sync.scan(scope, strict=strict, drain=True)
            if graph:
                self.sync.complete(scope, graph=True)

    def _index_document(self, relative: str, content: bytes, signature: tuple,
                        *, metadata: bool, text: str | None = None,
                        revision: str | None = None, graph: bool = False,
                        expected_book: str | None = None, valid=None) -> dict:
        revision = revision if revision is not None else _revision(content)
        cached = self.index.document(relative)
        # File timestamps can change without changing the bytes. Keep parsed
        # fields only when the actual content revision matches, never by size.
        document = dict(cached) if cached and cached.get("revision") == revision else {
            "path": relative, "revision": revision,
        }
        document["signature"] = signature
        needs_mentions = "mentions" not in document or not document.get('sectionMentions')
        needs_metadata = "tags" not in document or "excerpt" not in document
        needs_canvas = "canvasTargets" not in document or not document.get('wikiCanvasReferences')
        graph = graph or bool(cached and 'graphReferences' in cached)
        needs_graph = graph and "graphReferences" not in document
        if not (needs_mentions or needs_metadata or needs_canvas or needs_graph):
            self.index.verified(relative, signature, expected_book, valid)
            return document
        if needs_mentions or needs_metadata or needs_canvas or needs_graph:
            text = text if text is not None else self._decode_note(content)
            if needs_mentions:
                self.sync.cooperate()
                document["mentions"] = _wiki_mentions(text)
                document['sectionMentions'] = True
            if needs_metadata:
                self.sync.cooperate()
                document.update(note_metadata(text))
            if needs_canvas:
                targets = {canvas_target(relative, ref["target"]) for ref in canvas_references(text)} \
                    if ".canvas" in text.lower() or "%" in text else set()
                document["canvasTargets"] = sorted(target for target in targets if target)
                document["hasCanvasReferences"] = bool(document["canvasTargets"])
                document['wikiCanvasReferences'] = True
            if needs_graph:
                self.sync.cooperate()
                document["graphReferences"] = graph_references(text)
        if not cached or cached['revision'] != revision:
            self.sync.cooperate()
            text = text if text is not None else self._decode_note(content)
            visible = note_visible_text(text)
            document['words'] = _visible_word_count(visible)
            document['characters'] = len(visible)
            search_text, source_map = projection(text, self.sync.cooperate)
        else:
            with self.index.read() as conn:
                row = conn.execute('SELECT body,source_map FROM entries e JOIN books b ON b.id=e.book WHERE e.key=? AND b.deleted=0',
                                   (unicodedata.normalize('NFC', relative).casefold(),)).fetchone()
                import zlib
                search_text = row['body'] if row else ''
                source_map = json.loads(zlib.decompress(row['source_map'])) if row and row['source_map'] else []
        fields = {key: value for key, value in document.items() if key not in ('path', 'revision', 'signature')}
        self.index.record(relative, revision, fields, search_text, source_map, signature, expected_book, valid)
        return document

    def _cache_document(self, relative: str, content: bytes, *,
                        text: str | None = None, revision: str | None = None) -> None:
        target = self._absolute(relative)
        try:
            stat = target.stat()
            signature = (stat.st_mtime_ns, stat.st_size)
        except OSError:
            self.sync.retire(relative)
            return
        if self.sync.background:
            self.sync.enqueue(relative, priority=True, content=content, signature=signature)
        else:
            self._publish_path(relative)
            self._index_document(relative, content, signature, metadata=True, text=text, revision=revision)

    def _publish_path(self, relative):
        paths = list(reversed(PurePosixPath(relative).parents)) + [PurePosixPath(relative)]
        records = []
        for path in paths:
            if str(path) == '.':
                continue
            target = self._absolute(str(path))
            data = target.stat(follow_symlinks=False)
            kind = 'folder' if stat.S_ISDIR(data.st_mode) else 'note'
            records.append((str(path), kind, data.st_mtime_ns,
                            getattr(data, 'st_birthtime_ns', data.st_ctime_ns), data.st_size if kind == 'note' else 0))
        self.index.register(records)

    def tags(self) -> dict:
        self._prepare_index()
        return self.index.tags()

    def query(self, body: object) -> dict:
        if not isinstance(body, dict) or ('paths' in body and 'tag' in body):
            raise NotesError('查询格式无效')
        body = dict(body)
        if body.get('mode') == 'link-completion':
            body['sourcePath'] = self.normalize_path(body.get('sourcePath'))
            if body.get('selectedPath') is not None:
                body['selectedPath'] = self.normalize_path(body['selectedPath'])
        if 'paths' in body:
            if not isinstance(body['paths'], list) or len(body['paths']) > 50:
                raise NotesError('每次最多查询 50 篇笔记')
            body['paths'] = list(dict.fromkeys(self.normalize_path(path) for path in body['paths']))
        if 'tag' in body and (not isinstance(body['tag'], str) or not valid_tag(body['tag'])):
            raise NotesError('标签无效')
        scope = body.get('scope')
        if isinstance(scope, dict) and scope.get('kind') != 'all':
            scope = dict(scope)
            scope['path'] = self.normalize_path(scope.get('path', ''), allow_root=True)
            if scope.get('kind') == 'notebook':
                scope['path'] = self._notebook_setting_path(scope['path'], root_only=bool(scope['path']))
            body['scope'] = scope
        expected = body.pop('expectedRevision', None)
        if expected is not None:
            if not isinstance(expected, str) or len(body.get('paths', [])) != 1:
                raise NotesError('定位需要单篇笔记及其修订号')
            path = body['paths'][0]
            cached = self.index.document(path)
            if not cached or cached['revision'] != expected:
                target = self._absolute(path)
                before = target.stat()
                raw = self._read_note_bytes(target)
                after = target.stat()
                if _revision(raw) != expected or (before.st_mtime_ns, before.st_size) != (after.st_mtime_ns, after.st_size):
                    raise NotesError('正文已变化，请重新打开搜索结果', status=409, code='revision_changed')
                self._publish_path(path)
                self._index_document(path, raw, (after.st_mtime_ns, after.st_size), metadata=True, revision=expected)
        self._prepare_index()
        if self.sync.background and scope and scope.get('kind') != 'all':
            self.sync.prioritize(scope['path'])
        try:
            result = self.index.query(body)
        except ValueError as error:
            raise NotesError(str(error), status=409 if '已更新' in str(error) else 400,
                             code='query_changed' if '已更新' in str(error) else 'invalid') from error
        result['index'] = self.sync.status()
        if not self.sync._scanned:
            result.pop('missingRecent', None)
        return result

    def invalidate(self) -> None:
        """Reconcile changed paths without discarding the persistent index."""
        self.sync.request_scan()
        # Per-book identity/topology versions invalidate only affected scenes.

    def removed(self, relative):
        self.sync.retire(relative, notebook=bool(relative and book_root(relative) == relative))

    def _drop_graph_cache(self, relative):
        with self._graph_lock:
            removed = self._graph_cache.pop(relative, None)
            if removed:
                self._graph_cache_bytes -= removed[2]

    def close(self):
        self.sync.close()

    def index_status(self):
        return self.sync.status()

    def index_changes(self, since, *, file_colors=False):
        result = self.index.changes(since)
        result['index'] = self.sync.status()
        if file_colors:
            try:
                result['fileColorGeneration'] = self.file_colors.generation()
            except (OSError, sqlite3.Error, RuntimeError):
                result['fileColorWarning'] = '无法读取文件颜色数据，原数据已保留'
            if self.file_color_warning:
                result['fileColorWarning'] = self.file_color_warning
        return result

    def children(self, parent='', offset=0, limit=50, sort='name-asc', generation=None, folders_only=False, *,
                 name_priority='auto', shared_prefix_priority='auto'):
        parent = self.normalize_path(parent, allow_root=True)
        self._prepare_index()
        try:
            result = self.index.children(parent, offset=offset, limit=limit, sort=sort, generation=generation,
                                         folders_only=folders_only, name_priority=name_priority,
                                         shared_prefix_priority=shared_prefix_priority)
            return result
        except ValueError as error:
            raise NotesError(str(error), status=409 if '已更新' in str(error) else 400, code='query_changed' if '已更新' in str(error) else 'invalid') from error

    def graph(self, root: object = "", known_signature: str = "") -> dict:
        """A content-free graph for one notebook, with lazy incremental parsing."""
        scope = self._notebook_setting_path(root, root_only=bool(root))
        target = self._absolute(scope, allow_root=True)
        try:
            metadata = target.stat(follow_symlinks=False)
            if not stat.S_ISDIR(metadata.st_mode):
                raise FileNotFoundError
            if scope:
                scope = target.resolve(strict=True).relative_to(self.root.resolve()).as_posix()
        except (FileNotFoundError, NotADirectoryError):
            raise NotesError("笔记本不存在", status=404, code="not_found")
        except OSError as error:
            raise NotesError("统计未完成：笔记本无法读取，请重试", status=409,
                             code="statistics_incomplete") from error
        self._prepare_index(scope=scope, graph=True, strict=True)
        documents, input_signature = self.index.documents(scope, snapshot=True)
        with self._graph_lock:
            return self._graph_response(scope, documents, input_signature, known_signature)

    def _graph_response(self, scope, documents, input_signature, known_signature):
        cached = self._graph_cache.get(scope)
        if cached and cached[0] == input_signature:
            result = cached[1]
            self._graph_cache.pop(scope)
            self._graph_cache[scope] = cached
        else:
            nodes = [{"id": path, "path": path, "title": PurePosixPath(path).stem}
                     for path in documents]
            edges = graph_edges(documents, scope)
            encoded = json.dumps([scope, nodes, edges], ensure_ascii=False,
                                 separators=(",", ":")).encode("utf-8")
            result = {"root": scope, "nodes": nodes, "edges": edges,
                      "signature": hashlib.sha256(encoded).hexdigest()}
            previous = self._graph_cache.pop(scope, None)
            if previous:
                self._graph_cache_bytes -= previous[2]
            estimate = (len(encoded) + 128) * 2
            if estimate <= GRAPH_CACHE_BYTES:
                while self._graph_cache and (len(self._graph_cache) >= 24
                                             or self._graph_cache_bytes + estimate > GRAPH_CACHE_BYTES):
                    evicted = self._graph_cache.pop(next(iter(self._graph_cache)))
                    self._graph_cache_bytes -= evicted[2]
                self._graph_cache[scope] = (input_signature, result, estimate)
                self._graph_cache_bytes += estimate
        if known_signature == result["signature"]:
            return {"root": scope, "signature": result["signature"], "unchanged": True}
        return result

    def _indexed_text(self, relative: str, document: dict) -> str:
        """Read a body only for explicit statistics/rewrites, guarding index offsets."""
        raw = self._read_note_bytes(self._absolute(relative))
        if _revision(raw) != document["revision"]:
            raise NotesError("笔记已被外部修改，请刷新后重试", status=409, code="conflict")
        return self._decode_note(raw)

    @staticmethod
    def _resolver(paths: list[str]) -> tuple[dict[str, str], dict[str, list[str]]]:
        exact: dict[str, str] = {}
        stems: dict[str, list[str]] = {}
        for path in paths:
            without_suffix = _strip_note_suffix(path)
            exact[without_suffix.casefold()] = path
            stem = PurePosixPath(path).stem.casefold()
            stems.setdefault(stem, []).append(path)
        return exact, stems

    @staticmethod
    def _resolve_wiki(base: str, exact: dict[str, str], stems: dict[str, list[str]]) -> tuple[str | None, str]:
        clean = urllib.parse.unquote(base.strip()).replace("\\", "/").strip("/")
        clean = _strip_note_suffix(clean)
        if not clean or clean.startswith(".") or "/../" in f"/{clean}/":
            return None, "invalid"
        exact_target = exact.get(clean.casefold())
        if exact_target:
            return exact_target, "resolved"
        if "/" in clean:
            return None, "missing"
        candidates = stems.get(clean.casefold(), [])
        if len(candidates) == 1:
            return candidates[0], "resolved"
        if len(candidates) > 1:
            return None, "ambiguous"
        return None, "missing"

    def load(self, relative: object) -> dict:
        normalized = self.normalize_path(relative)
        target = self._absolute(normalized)
        raw = self._read_note_bytes(target)
        content = self._decode_note(raw)
        revision = _revision(raw)
        self._cache_document(normalized, raw, text=content, revision=revision)
        return {
            "path": normalized,
            "content": content,
            "revision": revision,
            "ancestors": [{'kind': 'folder', 'path': str(parent), 'name': parent.name, 'children': []}
                          for parent in reversed(PurePosixPath(normalized).parents) if str(parent) != '.'],
            "entry": {'kind': 'note', 'path': normalized, 'name': PurePosixPath(normalized).stem,
                      'fileName': PurePosixPath(normalized).name, 'modifiedNs': target.stat().st_mtime_ns, 'size': len(raw), 'revision': revision},
        }

    def links(self, relative: object) -> dict:
        normalized = self.normalize_path(relative)
        if self.sync.background:
            self._prepare_index()
            result = self.index.links(normalized)
            if result is None:
                self.sync.enqueue(normalized, priority=True)
                return {'path': normalized, 'revision': '', 'outgoing': [], 'backlinks': [], 'index': self.sync.status()}
            result['index'] = self.sync.status()
            return result
        target = self._absolute(normalized)
        raw = self._read_note_bytes(target)
        revision = _revision(raw)
        self._prepare_index()
        self._cache_document(normalized, raw, revision=revision)
        result = self.index.links(normalized) or {'path': normalized, 'outgoing': [], 'backlinks': []}
        result['revision'] = revision
        return result

    def wiki_target(self, target: str) -> dict:
        if not target or len(target) > 4096:
            return {'state': 'invalid'}
        self._prepare_index()
        result = self.index.wiki_target(target)
        if result['state'] == 'missing' and self.sync.background and self.sync.status()['phase'] != 'ready':
            return {'state': 'indexing'}
        return result

    def report_statistics(self) -> dict:
        """Return content-free aggregates for the frozen Career report.

        The result intentionally contains only counts and a small set of note
        names. Markdown bodies, excerpts and absolute paths never leave this
        data layer.
        """
        paths = self._note_paths()
        documents = self._documents()
        exact, stems = self._resolver(list(documents))
        lengths: list[dict] = []
        folder_names: set[str] = set()
        modified_months: dict[str, int] = {}
        for relative, document in documents.items():
            text = self._indexed_text(relative, document)
            visible_text = note_visible_text(text)
            words = _visible_word_count(visible_text)
            lengths.append({
                "path": relative,
                "title": PurePosixPath(relative).stem[:160],
                "words": words,
                "characters": len(visible_text),
            })
            parent = PurePosixPath(relative).parent
            if str(parent) != ".":
                parts: list[str] = []
                for part in parent.parts:
                    parts.append(part)
                    folder_names.add("/".join(parts))
            signature = document.get("signature")
            try:
                modified = datetime.fromtimestamp(
                    int(signature[0]) / 1_000_000_000,
                ).strftime("%Y-%m")
            except (IndexError, TypeError, ValueError, OSError):
                modified = ""
            if modified:
                modified_months[modified] = modified_months.get(modified, 0) + 1

        edges: set[tuple[str, str]] = set()
        degree = {relative: 0 for relative in documents}
        for source, document in documents.items():
            for mention in document.get("mentions", []):
                target, state = self._resolve_wiki(mention.get("base", ""), exact, stems)
                if state != "resolved" or not target or target == source:
                    continue
                edge = (source, target)
                if edge in edges:
                    continue
                edges.add(edge)
                degree[source] = degree.get(source, 0) + 1
                degree[target] = degree.get(target, 0) + 1

        by_path = {item["path"]: item for item in lengths}
        ranked_paths = sorted(
            documents,
            key=lambda relative: (
                degree.get(relative, 0),
                by_path.get(relative, {}).get("words", 0),
                relative.casefold(),
            ),
            reverse=True,
        )[:24]
        selected = set(ranked_paths)
        report_ids = {relative: f"note-{index + 1}" for index, relative in enumerate(ranked_paths)}
        network_nodes = [{
            "id": report_ids[relative],
            "title": PurePosixPath(relative).stem[:80],
            "degree": degree.get(relative, 0),
            "words": by_path.get(relative, {}).get("words", 0),
        } for relative in ranked_paths]
        network_edges = [
            {"from": report_ids[source], "to": report_ids[target]}
            for source, target in sorted(edges)
            if source in selected and target in selected
        ][:80]

        buckets = {"short": 0, "medium": 0, "long": 0}
        for item in lengths:
            if item["words"] < 500:
                buckets["short"] += 1
            elif item["words"] < 2000:
                buckets["medium"] += 1
            else:
                buckets["long"] += 1
        top = sorted(
            lengths,
            key=lambda item: (item["words"], item["characters"], item["title"].casefold()),
            reverse=True,
        )[:5]
        return {
            "count": len(documents),
            "skippedCount": max(0, len(paths) - len(documents)),
            "folderCount": len(folder_names),
            "wordCount": sum(item["words"] for item in lengths),
            "characterCount": sum(item["characters"] for item in lengths),
            "linkCount": len(edges),
            "orphanCount": sum(1 for value in degree.values() if value == 0),
            "lengthBuckets": buckets,
            "top": [{
                "title": item["title"],
                "words": item["words"],
                "characters": item["characters"],
            } for item in top],
            "inferredModifiedMonths": [
                {"month": month, "count": modified_months[month]}
                for month in sorted(modified_months)
            ],
            "network": {"nodes": network_nodes, "edges": network_edges},
        }

    def create(self, parent: object, name: object, kind: object, *, content: object = "",
               create_parents: bool = False) -> dict:
        parent_relative = self.normalize_path(parent, allow_root=True)
        if not isinstance(name, str) or not name.strip():
            raise NotesError("请输入名称")
        clean_name = unicodedata.normalize("NFC", name.strip())
        requested_kind = str(kind or "note")
        if requested_kind not in ("note", "folder"):
            raise NotesError("kind 只能是 note 或 folder")
        if requested_kind == "note" and not clean_name.casefold().endswith(NOTE_SUFFIX):
            clean_name += NOTE_SUFFIX
        relative = PurePosixPath(parent_relative, clean_name).as_posix() if parent_relative else clean_name
        normalized = self.normalize_path(relative)
        if normalized.casefold() == NOTEBOOK_CONTAINER.casefold():
            raise NotesError("CustomNotebook 是笔记本专用目录", status=403, code="reserved_notebook_container")
        if parent_relative.casefold() == NOTEBOOK_CONTAINER.casefold() and requested_kind != "folder":
            raise NotesError("请在具体笔记本内新建笔记")
        target = self._absolute(normalized)
        parent_target = target.parent
        if create_parents:
            # 逐层创建并在每一步复查大小写冲突及重解析点。
            current = self.root
            for part in target.relative_to(self.root).parts[:-1]:
                collision = self._case_collision(current, part)
                if collision and not collision.is_dir():
                    raise NotesError(f"已有同名文件：{collision.name}", status=409, code="exists")
                current = collision or (current / part)
                current.mkdir(exist_ok=True)
                if _is_reparse(current):
                    raise NotesError("路径包含链接或重解析点", status=403, code="unsafe_path")
            parent_target = current
        if not parent_target.is_dir():
            raise NotesError("目标文件夹不存在", status=404, code="parent_missing")
        collision = self._case_collision(parent_target, target.name)
        if collision:
            raise NotesError(f"已有同名项目：{collision.name}", status=409, code="exists")
        if requested_kind == "folder":
            target.mkdir()
            self._publish_path(normalized)
        else:
            if target.suffix.casefold() != NOTE_SUFFIX:
                raise NotesError("笔记文件必须使用 .md 后缀")
            text = content if isinstance(content, str) else ""
            if len(text.encode("utf-8")) > MAX_NOTE_BYTES:
                raise NotesError("笔记过大（单文件上限 4MB）", status=413, code="too_large")
            self.atomic_text(target, text)
            if self.sync.background:
                self._publish_path(normalized)
            self._cache_document(normalized, text.encode("utf-8"))
        return {"path": normalized, "kind": requested_kind}

    def create_timestamp_note(self, parent: object, *, content: object = "",
                              timestamp: datetime | None = None) -> dict:
        base = (timestamp or datetime.now()).strftime("%Y-%m-%d-%H%M%S")
        return self.create_unique_note(parent, base, content=content)

    def create_unique_note(self, parent: object, base_name: object, *, content: object = "") -> dict:
        parent_relative = self.normalize_path(parent, allow_root=True)
        parent_target = self._absolute(parent_relative, allow_root=True)
        if not parent_target.is_dir():
            raise NotesError("目标文件夹不存在", status=404, code="parent_missing")
        if not isinstance(base_name, str) or not base_name.strip():
            raise NotesError("请输入名称")
        base = unicodedata.normalize("NFC", base_name.strip())
        if base.casefold().endswith(NOTE_SUFFIX):
            base = base[:-len(NOTE_SUFFIX)]
        if not base or base.endswith((".", " ")) or "/" in base or "\\" in base:
            raise NotesError("笔记名称不能包含路径分隔符")
        self.normalize_path(base + NOTE_SUFFIX)
        name = base + NOTE_SUFFIX
        counter = 2
        while self._case_collision(parent_target, name):
            name = f"{base}-{counter}{NOTE_SUFFIX}"
            counter += 1
        return self.create(parent_relative, name, "note", content=content)

    def create_untitled_folder(self, parent: object, *, base_name: str = "新建文件夹") -> dict:
        parent_relative = self.normalize_path(parent, allow_root=True)
        parent_target = self._absolute(parent_relative, allow_root=True)
        if not parent_target.is_dir():
            raise NotesError("目标文件夹不存在", status=404, code="parent_missing")
        name = base_name
        counter = 2
        while self._case_collision(parent_target, name):
            name = f"{base_name}-{counter}"
            counter += 1
        return self.create(parent_relative, name, "folder")

    def save(self, relative: object, content: object, expected_revision: object, *, database_language='zh') -> dict:
        self.sync.foreground()
        normalized = self.normalize_path(relative)
        target = self._absolute(normalized)
        if target.suffix.casefold() != NOTE_SUFFIX:
            raise NotesError("只能保存 Markdown 笔记")
        if not isinstance(content, str):
            raise NotesError("content 必须是文本")
        encoded = content.encode("utf-8")
        if len(encoded) > MAX_NOTE_BYTES:
            raise NotesError("笔记过大（单文件上限 4MB）", status=413, code="too_large")
        if not target.exists():
            # A save belongs to an already-open document.  Creation has its own
            # endpoint, so an external delete must win instead of letting a late
            # autosave silently recreate the removed file.
            raise NotesError("笔记不存在", status=404, code="not_found")
        current = self._read_note_bytes(target)
        current_revision = _revision(current)
        if current == encoded:
            self._cache_document(normalized, current, text=content, revision=current_revision)
            return {"path": normalized, "revision": current_revision}
        if not target.exists():
            raise NotesError("笔记不存在", status=404, code="not_found")
        self.atomic_text(target, content)
        revision = _revision(encoded)
        self._cache_document(normalized, encoded, text=content, revision=revision)
        result = {"path": normalized, "revision": revision}
        result.update(self.database.auto_create(target, current, content, database_language))
        return result

    def _post_move_paths(self, paths: list[str], source: str, destination: str,
                         source_is_folder: bool) -> dict[str, str]:
        mapping: dict[str, str] = {}
        prefix = source.rstrip("/") + "/"
        for path in paths:
            if path == source:
                mapping[path] = destination
            elif source_is_folder and path.startswith(prefix):
                mapping[path] = destination.rstrip("/") + "/" + path[len(prefix):]
            else:
                mapping[path] = path
        return mapping

    def _image_replacements_for_move(self, source: str, destination: str, text: str,
                                     sibling_images: dict[Path, _SiblingImage] | None):
        if '![' not in text:
            return
        old_note, new_note = self._absolute(source), self._absolute(destination)
        old_assets, new_assets = old_note.with_suffix('.assets'), new_note.with_suffix('.assets')
        images = old_assets / 'images'
        siblings = {}
        pending = []
        resolved = {}
        for reference in _rendered_image_references(text):
            target, separator, fragment = reference['target'].partition('#')
            decoded = urllib.parse.unquote(target).replace('\\', '/')
            path = PurePosixPath(decoded)
            replacement = None
            if old_assets.name != new_assets.name and path.parts[:1] == (old_assets.name,):
                replacement = PurePosixPath(new_assets.name, *path.parts[1:]).as_posix()
            elif sibling_images is not None:
                syntax = reference['syntax']
                key = (target, syntax)
                if key not in resolved:
                    try:
                        candidates = self._image_candidates(source, target, syntax, wiki_fallback=False)
                        resolved[key] = candidates[0] if len(candidates) == 1 else None
                    except NotesError:
                        resolved[key] = None
                image = resolved[key]
                if image is None:
                    continue
                if image.parent == old_note.parent:
                    if image not in siblings:
                        try:
                            stamp = _image_file_stamp(image)
                            self._validate_resolved_image(image)
                        except NotesError:
                            resolved[key] = None
                            continue
                        siblings[image] = stamp
                    pending.append((reference, image, separator + fragment))
                elif (image.parent == images and '/' not in decoded
                      and os.path.lexists(new_note.parent / image.name)):
                    replacement = f'{new_assets.name}/images/{image.name}'
            if replacement:
                encoded = urllib.parse.quote(replacement, safe='/.-_~')
                yield reference['targetFrom'], reference['targetTo'], encoded + separator + fragment

        if not siblings:
            return
        self._absolute(images.relative_to(self.root).as_posix(), allow_assets=True)
        occupied = {entry.name.casefold() for entry in images.iterdir()} if images.exists() else set()
        shared, wiki_names = self._shared_sibling_images(old_note, set(siblings))
        for image, stamp in siblings.items():
            # A duplicate basename can make an existing vault-wide wiki lookup ambiguous.
            name = image.name
            number = 2
            while (name.casefold() in occupied or
                   name.casefold() in wiki_names and (image in shared or name != image.name)):
                name = f'{image.stem}-{number}{image.suffix}'
                number += 1
            occupied.add(name.casefold())
            sibling_images[image] = _SiblingImage(name, stamp, image in shared)
        for reference, image, fragment in pending:
            target = f'{new_assets.name}/images/{sibling_images[image].name}'
            yield reference['targetFrom'], reference['targetTo'], urllib.parse.quote(target, safe='/.-_~') + fragment

    def _shared_sibling_images(self, note: Path, images: set[Path]) -> tuple[set[Path], set[str]]:
        """Retain originals when other notes reference them or the scan is uncertain."""
        names = {path.name.casefold() for path in images}
        shared = set()
        wiki_names = set()
        try:
            snapshot = self._note_files(strict=True)
            for path, relative, _ in snapshot:
                if path == note:
                    continue
                text = self._decode_note(self._read_note_bytes(path))
                references, wiki = _attachment_references(text)
                for target in wiki:
                    filename = urllib.parse.unquote(target.partition('#')[0]).replace('\\', '/')
                    if '/' not in filename:
                        wiki_names.add(filename.casefold())
                for target in references:
                    decoded = urllib.parse.unquote(target.partition('#')[0]).replace('\\', '/')
                    if PurePosixPath(decoded).name.casefold() not in names:
                        continue
                    shared.update(images.intersection(self._image_candidates(relative, target)))
                    if target in wiki:
                        shared.update(images.intersection(self._image_candidates(relative, target, 'wiki')))
            if snapshot == self._note_files(strict=True):
                return shared, wiki_names
        except (NotesError, OSError):
            pass
        return images, wiki_names | names

    def _rewrite_for_move(self, documents: dict[str, dict], mapping: dict[str, str],
                          archive_source: str, sibling_images: dict[Path, _SiblingImage]) -> tuple[dict[str, str], list[str]]:
        old_exact, old_stems = self._resolver(list(mapping))
        post_paths = list(mapping.values())
        new_exact, new_stems = self._resolver(post_paths)
        moved_targets = {old: new for old, new in mapping.items() if old != new}
        updates: dict[str, str] = {}
        warnings: list[str] = []

        for old_source, document in documents.items():
            text = None
            replacements: list[tuple[int, int, str]] = []
            for mention in document["mentions"]:
                old_target, old_state = self._resolve_wiki(mention["base"], old_exact, old_stems)
                if old_state == "ambiguous":
                    warnings.append(f"{old_source}:{mention['line']} 的双链存在重名歧义，未改写")
                    continue
                if old_state != "resolved" or old_target not in moved_targets:
                    continue
                new_target = moved_targets[old_target]
                still_resolved, new_state = self._resolve_wiki(mention["base"], new_exact, new_stems)
                if new_state == "resolved" and still_resolved == new_target:
                    continue
                new_base = _strip_note_suffix(new_target)
                if mention.get('section'):
                    new_base = re.sub(r'[%#^|\[\]]', lambda match: urllib.parse.quote(match[0], safe=''), new_base)
                inner = new_base + mention["suffix"]
                if mention["alias"]:
                    inner += "|" + mention["alias"]
                prefix = '![[' if mention.get('section') else '[['
                replacements.append((mention["start"], mention["end"], prefix + inner + "]]"))

            new_source = mapping[old_source]
            if replacements:
                text = self._indexed_text(old_source, document)
            if old_source in moved_targets:
                old_stem = PurePosixPath(old_source).stem
                new_stem = PurePosixPath(new_source).stem
                archive = old_source == archive_source
                if old_stem != new_stem or archive:
                    if text is None:
                        text = self._indexed_text(old_source, document)
                    replacements.extend(self._image_replacements_for_move(old_source, new_source, text,
                                                                          sibling_images if archive else None))

            if replacements:
                for start, end, replacement in sorted(replacements, reverse=True):
                    text = text[:start] + replacement + text[end:]
                updates[new_source] = text
            if old_source != new_source and document.get("hasCanvasReferences", True):
                if text is None:
                    text = self._indexed_text(old_source, document)
                changed = rewrite_canvas_references(text, old_source, new_note=new_source)
                if changed != text:
                    updates[new_source] = changed
        # 同一句歧义只报告一次，避免长文重复刷屏。
        return updates, list(dict.fromkeys(warnings))[:50]

    def move(self, source: object, destination: object, *, detach_images: Callable[[list[Path]], None] | None = None) -> dict:
        source_rel = self.normalize_path(source)
        destination_rel = self.normalize_path(destination)
        if NOTEBOOK_CONTAINER.casefold() in (source_rel.casefold(), destination_rel.casefold()):
            raise NotesError("不能移动或改名笔记本容器", status=403, code="reserved_notebook_container")
        if source_rel == destination_rel:
            return {"path": destination_rel, "rewritten": 0, "warnings": []}
        source_path = self._absolute(source_rel)
        destination_path = self._absolute(destination_rel)
        if not source_path.exists():
            raise NotesError("要移动的项目不存在", status=404, code="not_found")
        if _is_reparse(source_path):
            raise NotesError("不能移动链接或重解析点", status=403, code="unsafe_path")
        source_rel = source_path.resolve(strict=True).relative_to(self.root.resolve()).as_posix()
        source_is_folder = source_path.is_dir()
        if source_path.is_file() and source_path.suffix.casefold() != NOTE_SUFFIX:
            raise NotesError("只能移动笔记或普通文件夹")
        if source_path.is_file() and destination_path.suffix.casefold() != NOTE_SUFFIX:
            raise NotesError("笔记目标路径必须使用 .md 后缀")
        if source_is_folder:
            try:
                destination_path.resolve(strict=False).relative_to(source_path.resolve())
            except ValueError:
                pass
            else:
                raise NotesError("不能把文件夹移动到它自身内部")
        if not destination_path.parent.is_dir():
            raise NotesError("目标文件夹不存在", status=404, code="parent_missing")
        collision = self._case_collision(destination_path.parent, destination_path.name, ignore=source_path)
        if collision:
            raise NotesError(f"目标位置已有同名项目：{collision.name}", status=409, code="exists")

        self._prepare_index(strict=True)
        with self.index.read() as conn:
            paths = [row[0] for row in conn.execute("SELECT e.path FROM entries e JOIN books b ON b.id=e.book WHERE b.deleted=0 AND e.kind='note'")]
            key = unicodedata.normalize('NFC', source_rel).casefold()
            candidates = conn.execute("SELECT e.id,e.stem_key,e.path_stem_key FROM entries e JOIN books b ON b.id=e.book WHERE b.deleted=0 AND (e.key=? OR e.key>=? AND e.key<?)",
                                     (key, key + '/', key + '/\U0010ffff')).fetchall()
            ids = [row[0] for row in candidates]
            sources = set()
            for begin in range(0, len(ids), 128):
                group = ids[begin:begin + 128]
                if group:
                    placeholders = ','.join('?' for _ in group)
                    sql = "SELECT DISTINCT e.path FROM entries e JOIN books b ON b.id=e.book WHERE b.deleted=0 AND e.kind='note' AND (e.id IN (" + placeholders + ") OR e.id IN (SELECT entry FROM refs WHERE consumer='wiki' AND resolved IN (" + placeholders + ")))"
                    for row in conn.execute(sql, group + group):
                        sources.add(row[0])
            lookups = list({value for row in candidates for value in (row['stem_key'], row['path_stem_key'])})
            for begin in range(0, len(lookups), 128):
                group = lookups[begin:begin + 128]
                sql = "SELECT DISTINCT e.path FROM refs r JOIN entries e ON e.id=r.entry JOIN books b ON b.id=e.book WHERE b.deleted=0 AND consumer='wiki' AND lookup IN (" + ','.join('?' for _ in group) + ')'
                sources.update(row[0] for row in conn.execute(sql, group))
        documents = {path: self.index.document(path) for path in sources}
        mapping = self._post_move_paths(paths, source_rel, destination_rel, source_is_folder)
        sibling_images = {}
        archive_source = source_rel if not source_is_folder and source_path.parent != destination_path.parent else ''
        updates, warnings = self._rewrite_for_move(documents, mapping, archive_source, sibling_images)
        reverse_mapping = {new: old for old, new in mapping.items()}
        source_companion = source_path.with_name(source_path.stem + ".assets") if source_path.is_file() else None
        destination_companion = destination_path.with_name(destination_path.stem + ".assets") if source_path.is_file() else None
        companion_case_only = bool(
            source_companion and destination_companion
            and source_companion.parent == destination_companion.parent
            and source_companion.name.casefold() == destination_companion.name.casefold()
        )
        if source_companion and os.path.lexists(source_companion):
            if _is_reparse(source_companion):
                raise NotesError("伴生素材目录不能是链接或重解析点", status=403, code="unsafe_path")
        if (destination_companion and os.path.lexists(destination_companion) and not companion_case_only
                and (source_companion.exists() or sibling_images)):
            raise NotesError("目标伴生素材目录已存在", status=409, code="exists")
        stage = self.root / f".relatum-txn-{uuid.uuid4().hex}"
        stage.mkdir()
        backups: list[tuple[Path, str, str]] = []
        database_applied: list[tuple[Path, Path]] = []
        staged_images: dict[Path, Path] = {}
        created_images: list[tuple[Path, tuple[int, int]]] = []
        created_directories: list[Path] = []
        rollback_failed = False
        moved = False
        companion_moved = False
        # Keep notification cleanup out of intermediate paths in this structural
        # disk transaction. A walk begun earlier must retry after the handoff.
        self.sync._condition.acquire()
        self.sync._epoch += 1
        try:
            database_changes = self.database.prepare_move(mapping, source_rel, stage, warnings)
            for index, post_relative in enumerate(updates):
                pre_relative = reverse_mapping.get(post_relative, post_relative)
                pre_path = self._absolute(pre_relative)
                backup = stage / f"{index}.bak"
                shutil.copyfile(pre_path, backup)
                backups.append((backup, pre_relative, post_relative))
            # 只复检真实参与移动或引用改写的文档；未变化文件不会阻塞拖放。
            affected = set(updates)
            affected.update(path for path, moved_path in mapping.items() if path != moved_path)
            for relative in affected:
                pre_relative = reverse_mapping.get(relative, relative)
                document = documents.get(pre_relative)
                if not document:
                    continue
                current = self._read_note_bytes(self._absolute(pre_relative))
                if _revision(current) != document["revision"]:
                    raise NotesError("移动期间有笔记被外部修改，请重试", status=409, code="move_changed")

            if sibling_images:
                exclusive = [path for path, image in sibling_images.items() if not image.shared]
                if detach_images and exclusive:
                    detach_images(exclusive)
                for index, path in enumerate(exclusive):
                    self._absolute(path.relative_to(self.root).as_posix(), allow_assets=True)
                    if _image_file_stamp(path) != sibling_images[path].stamp:
                        raise NotesError('移动期间图片已修改，请重试', status=409, code='move_changed')
                    staged = stage / f'sibling-{index}'
                    path.rename(staged)
                    staged_images[path] = staged

            case_only = (source_path.parent == destination_path.parent
                         and source_path.name.casefold() == destination_path.name.casefold())
            if case_only:
                intermediate = source_path.with_name(f".relatum-case-{uuid.uuid4().hex}")
                source_path.rename(intermediate)
                intermediate.rename(destination_path)
            else:
                source_path.rename(destination_path)
            moved = True
            if source_companion and source_companion.exists():
                if companion_case_only:
                    intermediate_assets = source_companion.with_name(f".relatum-case-{uuid.uuid4().hex}")
                    source_companion.rename(intermediate_assets)
                    intermediate_assets.rename(destination_companion)
                else:
                    source_companion.rename(destination_companion)
                companion_moved = True
            if sibling_images:
                image_directory = destination_companion / 'images'
                self._absolute(image_directory.relative_to(self.root).as_posix(), allow_assets=True)
                for directory in (destination_companion, image_directory):
                    if not directory.is_dir():
                        directory.mkdir()
                        created_directories.append(directory)
                for path, image in sibling_images.items():
                    original = staged_images.get(path, path)
                    self._absolute(path.relative_to(self.root).as_posix(), allow_assets=True)
                    if _image_file_stamp(original) != image.stamp:
                        raise NotesError('移动期间图片已修改，请重试', status=409, code='move_changed')
                    target = image_directory / image.name
                    with original.open('rb') as reader, target.open('xb') as writer:
                        info = os.fstat(writer.fileno())
                        created_images.append((target, (info.st_dev, info.st_ino)))
                        shutil.copyfileobj(reader, writer, length=256 * 1024)
                    if _image_file_stamp(original) != image.stamp:
                        raise NotesError('移动期间图片已修改，请重试', status=409, code='move_changed')
            for post_relative, text in updates.items():
                self.atomic_text(self._absolute(post_relative), text)
            self.database.apply_move(database_changes, source_rel, destination_rel, database_applied)
            moved_paths = self.index.remap(source_rel, destination_rel)
            self.sync_file_colors('remap', source_rel, destination_rel)
            for path in moved_paths:
                self.sync.enqueue(destination_rel + path[len(source_rel):], priority=True)
            for path in updates:
                self.sync.enqueue(path, priority=True)
            self.invalidate()
        except Exception:
            for database, backup in reversed(database_applied):
                try:
                    os.replace(backup, database)
                except OSError:
                    rollback_failed = True
            for backup, pre_relative, post_relative in reversed(backups):
                current_relative = post_relative if moved else pre_relative
                try:
                    if backup.exists() and self._absolute(current_relative).exists():
                        self.atomic_bytes(self._absolute(current_relative), backup.read_bytes())
                except Exception:
                    rollback_failed = True
            for image, identity in reversed(created_images):
                try:
                    if _image_file_stamp(image)[:2] == identity:
                        image.unlink()
                except FileNotFoundError:
                    pass
                except OSError:
                    rollback_failed = True
            for directory in reversed(created_directories):
                try:
                    directory.rmdir()
                except OSError:
                    rollback_failed = True
            for original, staged in staged_images.items():
                try:
                    if os.path.lexists(original):
                        raise FileExistsError(original)
                    staged.rename(original)
                except OSError:
                    rollback_failed = True
            if companion_moved and destination_companion and destination_companion.exists() and source_companion:
                try:
                    if companion_case_only:
                        intermediate_assets = destination_companion.with_name(f".relatum-case-{uuid.uuid4().hex}")
                        destination_companion.rename(intermediate_assets)
                        intermediate_assets.rename(source_companion)
                    else:
                        destination_companion.rename(source_companion)
                except OSError:
                    rollback_failed = True
            if moved and destination_path.exists() and not source_path.exists():
                try:
                    destination_path.rename(source_path)
                except OSError:
                    rollback_failed = True
            raise
        finally:
            self.sync._condition.release()
            if not rollback_failed:
                shutil.rmtree(stage, ignore_errors=True)
        return {
            "path": destination_rel,
            "rewritten": len(updates),
            "warnings": warnings + ([self.file_color_warning] if self.file_color_warning else []),
        }

    def image_text_operation(self, relative: object, content: object, expected_revision: object,
                             selected: object, png: bytes | None = None,
                             rendered_lines: object = None) -> dict:
        """Destructive image-text edit without creating a backup.

        Selection uses a 1-based line and its exact source, avoiding JS/Python
        UTF-16 offset differences. Caller holds the notes mutation lock.
        """
        normalized = self.normalize_path(relative)
        target = self._absolute(normalized)
        if target.suffix.casefold() != NOTE_SUFFIX or not isinstance(content, str):
            raise NotesError("只能处理 Markdown 笔记")
        if len(content.encode("utf-8")) > MAX_NOTE_BYTES:
            raise NotesError("笔记过大", status=413, code="too_large")
        current = self._read_note_bytes(target)
        if expected_revision != _revision(current):
            raise NotesError("笔记已在外部修改，请重新载入后重试", status=409, code="revision_conflict")
        if selected is not None and (not isinstance(selected, dict) or type(selected.get("line")) is not int):
            raise NotesError("缺少选中图片")
        if selected is None and png is not None:
            raise NotesError("合并前请先选中图片")
        lines = re.findall(r"[^\n]*\n|[^\n]+$", content)
        if rendered_lines is not None and (not isinstance(rendered_lines, list)
                or any(type(line) is not int or not 1 <= line <= len(lines) for line in rendered_lines)):
            raise NotesError("图片语法位置无效")
        rendered = set(rendered_lines) if rendered_lines is not None else None
        index = selected["line"] - 1 if selected is not None else -1
        if selected is not None and (not 0 <= index < len(lines) or lines[index].rstrip("\r\n") != selected.get("source")):
            raise NotesError("选中图片已经改变", status=409, code="selection_changed")

        # The editor's image-text projection is a standalone local image block.
        # Fences, indented code and display math never project image text.
        valid: dict[int, tuple[str, str, list[dict]]] = {}
        fence = ""
        math = ''
        for number, line in enumerate(lines):
            bare = line.rstrip("\r\n")
            if rendered is not None:
                if number + 1 not in rendered:
                    continue
            marker = _FENCE_RE.match(bare)
            if rendered is None and fence:
                if re.fullmatch(r"[ \t]{0,3}" + re.escape(fence[0]) + "{" + str(len(fence)) + r",}[ \t]*", bare):
                    fence = ""
                continue
            if rendered is None and marker:
                fence = marker[1]
                continue
            if rendered is None and bare.strip() in ('$$', '\\[', '\\]'):
                marker = bare.strip()
                if math == marker:
                    math = ''
                elif not math and marker != '\\]':
                    math = '$$' if marker == '$$' else '\\]'
                continue
            if rendered is None and (math or bare.startswith(("    ", "\t"))):
                continue
            matches = list(_IMAGE_TEXT_ANY_RE.finditer(bare))
            source = _IMAGE_TEXT_ANY_RE.sub("", bare)
            image_target = _standalone_local_image_target(source)
            if not image_target or len(matches) > 1:
                continue
            items = _image_text_payload(matches[0][0]) if matches else []
            if items is None:
                continue
            try:
                self.resolve_image(normalized, image_target, syntax='wiki' if source.strip().startswith('![[') else 'markdown')
            except (NotesError, OSError):
                continue
            valid[number] = (source, image_target, items)
        if selected is not None and index not in valid:
            raise NotesError("选中的图片无法加载或不支持图片文字")
        source, image_target, items = valid[index] if selected is not None else ('', '', [])
        replacement = source
        if png is not None:
            if not items:
                raise NotesError("图片没有可合并的文字框")
            uploaded = self.upload_image(normalized, "merged.png", png, "image/png")
            # Preserve Obsidian width, alt text, title and surrounding whitespace.
            if source.strip().startswith("![["):
                start = source.index("![[") + 3
                end = source.find("|", start)
                if end < 0:
                    end = source.index("]]", start)
                replacement = source[:start] + uploaded["path"] + source[end:]
            else:
                reference = _standalone_local_image_reference(source)
                replacement = source[:reference['targetFrom']] + uploaded['path'] + source[reference['targetTo']:]

        for number, line in enumerate(lines):
            if number == index:
                ending = line[len(line.rstrip("\r\n")):]
                lines[number] = replacement + ending
            elif number not in valid:
                lines[number] = _IMAGE_TEXT_ANY_RE.sub("", line)
        updated = "".join(lines)

        self.atomic_text(target, updated)
        encoded = updated.encode("utf-8")
        self._cache_document(normalized, encoded)
        return {"path": normalized, "content": updated, "revision": _revision(encoded)}

    def _embed_root(self, note: object, kind: str) -> Path:
        path = self._absolute(self.normalize_path(note))
        if path.suffix.casefold() != NOTE_SUFFIX or not path.is_file():
            raise NotesError("笔记不存在", status=404, code="not_found")
        relative = path.with_suffix('.assets').relative_to(self.root).as_posix()
        return self._absolute(relative + '/' + kind, allow_assets=True)

    def _html_embed_root(self, note: object) -> Path:
        return self._embed_root(note, 'html')

    @staticmethod
    def _validate_pdf_stream(stream) -> None:
        size = stream.seek(0, os.SEEK_END)
        if size > MAX_NOTE_PDF_BYTES:
            raise NotesError("PDF 超过 100 MiB", status=413, code="too_large")
        stream.seek(0)
        if not re.search(rb'%PDF-[12]\.[0-9](?:[\r\n \t]|$)', stream.read(1024)):
            raise NotesError("文件缺少有效的 PDF 文件头", code="invalid_pdf")
        stream.seek(0)

    def import_pdf_embed(self, note: object, name: object, stream, revision: object) -> dict:
        normalized = self.normalize_path(name, allow_assets=True)
        if '/' in normalized or Path(normalized).suffix.casefold() != '.pdf':
            raise NotesError("请选择 .pdf 文件", code="invalid_pdf")
        self._validate_pdf_stream(stream)
        root = self._embed_root(note, 'pdf')
        target_note = self._absolute(self.normalize_path(note))
        if _revision(self._read_note_bytes(target_note)) != revision:
            raise NotesError("笔记已在磁盘上更改，请同步后重试", status=409, code="revision_conflict")
        identity = str(uuid.uuid4())
        directory = root / identity
        directory.mkdir(parents=True)
        temporary = directory / ('.tmp-' + uuid.uuid4().hex)
        try:
            with temporary.open('xb') as output:
                shutil.copyfileobj(stream, output, 256 * 1024)
            os.replace(temporary, directory / normalized)
        except OSError:
            temporary.unlink(missing_ok=True)
            directory.rmdir()
            raise
        return {"id": identity, "name": normalized}

    def resolve_pdf_embed(self, note: object, identity: object) -> Path:
        if not isinstance(identity, str) or not HTML_EMBED_ID.fullmatch(identity):
            raise NotesError("PDF 嵌入 ID 无效", code="invalid_pdf")
        root = self._embed_root(note, 'pdf')
        relative = (root / identity).relative_to(self.root).as_posix()
        directory = self._absolute(relative, allow_assets=True)
        if directory.is_dir():
            candidates = [entry.name for entry in directory.iterdir() if entry.suffix.casefold() == '.pdf']
            if len(candidates) == 1:
                target = self._absolute(relative + '/' + candidates[0], allow_assets=True)
                if target.is_file():
                    return target
        raise NotesError("PDF 文件不存在", status=404, code="not_found")

    @staticmethod
    def _validate_html_embed(content: bytes) -> None:
        if len(content) > MAX_NOTE_HTML_BYTES:
            raise NotesError("HTML 文件超过 8 MiB", status=413, code="too_large")
        try:
            if not content.decode('utf-8-sig').strip() or b'\0' in content:
                raise ValueError('empty or binary HTML')
        except ValueError as error:
            raise NotesError("HTML 文件必须是非空 UTF-8 文本", code="invalid_html") from error

    def import_html_embed(self, note: object, name: str, content: bytes) -> dict:
        normalized = self.normalize_path(name, allow_assets=True)
        if normalized != name or '/' in normalized or Path(normalized).suffix.casefold() not in ('.html', '.htm'):
            raise NotesError("请选择 .html 或 .htm 文件", code="invalid_html")
        self._validate_html_embed(content)
        root = self._html_embed_root(note)
        identity = str(uuid.uuid4())
        directory = root / identity
        directory.mkdir(parents=True)
        try:
            self.atomic_bytes(directory / name, content)
        except OSError:
            if not any(directory.iterdir()):
                directory.rmdir()
            raise
        return {"id": identity, "name": name}

    def read_html_embed(self, note: object, identity: object) -> tuple[str, bytes]:
        if not isinstance(identity, str) or not HTML_EMBED_ID.fullmatch(identity):
            raise NotesError("HTML 嵌入 ID 无效", code="invalid_html")
        root = self._html_embed_root(note)
        relative = (root / identity).relative_to(self.root).as_posix()
        directory = self._absolute(relative, allow_assets=True)
        if not directory.is_dir():
            raise NotesError("HTML 文件不存在", status=404, code="not_found")
        candidates = [entry.name for entry in directory.iterdir() if entry.suffix.casefold() in ('.html', '.htm')]
        if len(candidates) != 1:
            raise NotesError("HTML 文件缺失或存在多个入口", status=404, code="not_found")
        target = self._absolute(relative + '/' + candidates[0], allow_assets=True)
        if not target.is_file():
            raise NotesError("HTML 文件不存在", status=404, code="not_found")
        with target.open('rb') as stream:
            content = stream.read(MAX_NOTE_HTML_BYTES + 1)
        self._validate_html_embed(content)
        return target.name, content

    def unused_html_embeds(self, note: object) -> tuple[str, dict]:
        """List managed HTML directories from a saved note under the mutation lock."""
        root = self._html_embed_root(note)
        document = self.load(note)
        revision = document['revision']
        if not root.exists():
            return revision, {}
        if not root.is_dir():
            raise NotesError("HTML 素材路径不是目录", code="invalid_html")
        # Keep UUIDs mentioned in any source context, including a fence under edit.
        used = {match[0] for match in HTML_EMBED_ID.finditer(document['content'].lower())}
        candidates = {}
        for directory in root.iterdir():
            identity = directory.name
            if not HTML_EMBED_ID.fullmatch(identity) or identity in used or _is_reparse(directory) or not directory.is_dir():
                continue
            files = directory.iterdir()
            entry = next(files, None)
            if (entry is None or next(files, None) is not None or entry.suffix.casefold() not in ('.html', '.htm')
                    or _is_reparse(entry) or not entry.is_file()):
                continue
            directory_stat, file_stat = directory.stat(), entry.stat()
            signature = tuple((info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns)
                              for info in (directory_stat, file_stat))
            candidates[identity] = (directory, entry.name, signature)
        return revision, candidates

    def upload_image(self, note: object, name: object, content: bytes, media_type: object = "",
                     *, prefer_filename: bool = False) -> dict:
        note_path = self.checked_note_path(note)
        if not isinstance(name, str) or not name.strip():
            raise NotesError("缺少图片名称")
        original_name = unicodedata.normalize("NFC", name.strip())
        if Path(original_name).name != original_name:
            raise NotesError("图片名称不能包含路径")
        self.normalize_path(original_name, allow_assets=True)
        suffix = Path(original_name).suffix.casefold()
        expected_type = NOTE_IMAGE_TYPES.get(suffix)
        if not expected_type:
            raise NotesError("只支持 PNG、JPEG、WebP、GIF、BMP 或静态 SVG 图片", status=403, code="unsupported_type")
        if media_type and str(media_type).split(";", 1)[0].strip().casefold() != expected_type:
            raise NotesError("图片类型与扩展名不一致")
        if not content:
            raise NotesError("图片为空")
        if len(content) > MAX_NOTE_IMAGE_BYTES:
            raise NotesError("图片过大（上限 40MB）", status=413, code="too_large")
        _check_note_image_content(content, expected_type)
        digest = hashlib.sha256(content).hexdigest()[:12]
        safe_stem = re.sub(r"[^\w\-.\u4e00-\u9fff]+", "-", Path(original_name).stem,
                           flags=re.UNICODE).strip("-.") or "image"
        asset_root = note_path.with_name(note_path.stem + ".assets")
        if asset_root.exists() and _is_reparse(asset_root):
            raise NotesError("伴生素材目录不能是链接或重解析点", status=403, code="unsafe_path")
        images = asset_root / "images"
        images.mkdir(parents=True, exist_ok=True)
        if _is_reparse(images):
            raise NotesError("图片目录不能是链接或重解析点", status=403, code="unsafe_path")
        target = images / f"{safe_stem}-{digest}{suffix}"
        if target.exists():
            if target.read_bytes() != content:
                target = images / f"{safe_stem}-{digest}-{uuid.uuid4().hex[:6]}{suffix}"
        if not target.exists():
            self.atomic_bytes(target, content)
        markdown_path = os.path.relpath(target, note_path.parent).replace("\\", "/")
        result = {"path": markdown_path, "name": original_name, "mediaType": expected_type}
        if prefer_filename and not os.path.lexists(note_path.parent / target.name):
            result['referencePath'] = target.name
        return result

    def _image_candidates(self, note: object, source: object, syntax: str = 'markdown',
                          *, wiki_fallback: bool = True) -> list[Path]:
        note_rel = self.normalize_path(note)
        note_path = self._absolute(note_rel)
        if syntax not in ('markdown', 'wiki'):
            raise NotesError('图片语法无效')
        if not isinstance(source, str) or not source.strip():
            raise NotesError("缺少图片路径")
        raw = urllib.parse.unquote(source.strip().split("#", 1)[0])
        if re.match(r"^[A-Za-z][A-Za-z0-9+.-]*:", raw) or raw.startswith(("/", "\\")):
            raise NotesError("只允许笔记库内的本地图片", status=403, code="unsafe_path")
        parts = list(PurePosixPath(note_path.parent.relative_to(self.root).as_posix()).parts)
        for part in raw.replace("\\", "/").split("/"):
            if not part or part == ".":
                continue
            if part == "..":
                if not parts:
                    raise NotesError("图片路径越界", status=403, code="unsafe_path")
                parts.pop()
                continue
            parts.append(part)
        combined = "/".join(parts)
        normalized = self.normalize_path(combined, allow_assets=True)
        target = self._absolute(normalized, allow_assets=True)
        media_type = NOTE_IMAGE_TYPES.get(target.suffix.casefold())
        if not media_type:
            raise NotesError("不支持这种图片格式", status=403, code="unsupported_type")
        if target.is_file():
            return [target]
        if syntax == 'markdown' and '/' not in raw and '\\' not in raw:
            companion = note_path.with_suffix('.assets') / 'images' / raw
            companion = self._absolute(companion.relative_to(self.root).as_posix(), allow_assets=True)
            if companion.is_file():
                return [companion]
        if syntax == 'wiki' and wiki_fallback and '..' not in raw.replace('\\', '/').split('/'):
            vault_target = self._absolute(self.normalize_path(raw.replace('\\', '/'), allow_assets=True), allow_assets=True)
            if vault_target.is_file():
                return [vault_target]
            if '/' not in raw.replace('\\', '/'):
                matches = []
                for base, directories, filenames in os.walk(self.root, followlinks=False):
                    folder = Path(base)
                    directories[:] = [name for name in directories if name != '.trash' and not name.startswith('.relatum-') and not _is_reparse(folder / name)]
                    for name in filenames:
                        if name.casefold() == raw.casefold():
                            candidate = folder / name
                            if not _is_reparse(candidate) and candidate.is_file():
                                matches.append(self._absolute(candidate.relative_to(self.root).as_posix(), allow_assets=True))
                return matches
        return []

    def resolve_image(self, note: object, source: object, *, syntax: str = 'markdown') -> tuple[Path, str]:
        target = self._resolve_image_path(note, source, syntax)
        return target, self._validate_resolved_image(target)

    def _resolve_image_path(self, note, source, syntax, *, wiki_fallback=True):
        self.checked_note_path(note)
        candidates = self._image_candidates(note, source, syntax, wiki_fallback=wiki_fallback)
        if len(candidates) > 1:
            raise NotesError('图片文件名不唯一，请使用库内完整路径', status=409, code='ambiguous_image')
        if not candidates:
            raise NotesError("图片不存在", status=404, code="not_found")
        return candidates[0]

    def image_layout(self, note, source, syntax):
        # An opportunistic lookup must not scan the vault for a bare Wiki alias.
        target = self._resolve_image_path(note, source, syntax, wiki_fallback=False)
        _, dimensions = self._read_image_header(target, size_hint=True)
        return dimensions if dimensions and min(dimensions) > 0 else None

    def _validate_resolved_image(self, target: Path) -> str:
        return self._read_image_header(target)[0]

    def _read_image_header(self, target: Path, *, size_hint=False):
        media_type = NOTE_IMAGE_TYPES[target.suffix.casefold()]
        if _is_reparse(target):
            raise NotesError("图片不能是链接或重解析点", status=403, code="unsafe_path")
        if target.stat().st_size > MAX_NOTE_IMAGE_BYTES:
            raise NotesError("图片过大（上限 40MB）", status=413, code="too_large")
        with target.open("rb") as image:
            if media_type == 'image/svg+xml':
                budget = 128 * 1024 if size_hint else MAX_SVG_BYTES
                content = image.read(budget + 1)
                if size_hint and len(content) > budget:
                    return media_type, None
                return media_type, _check_note_image_content(content, media_type, size_hint=size_hint)
            header = image.read(32)
            detected = _sniff_image_media_type(header)
            if detected in ("image/jpeg", "image/webp") and _image_dimensions(header) is None:
                header += image.read(_IMAGE_HEADER_BYTES - len(header))
            _check_image_dimensions(header)
            # The decoder is authoritative for EXIF-oriented images.
            dimensions = _image_dimensions(header) if size_hint and not (detected in ('image/jpeg', 'image/webp')
                and (b'Exif\x00\x00' in header or b'EXIF' in header)) else None
        return media_type, dimensions

    def resolve_link_target(self, note: object, source: object) -> Path:
        """Resolve a Markdown file link relative to its note, within the vault."""
        note_path = self.checked_note_path(note)
        if not isinstance(source, str) or not source.strip():
            raise NotesError("缺少链接路径")
        raw = urllib.parse.unquote(source.strip().split("#", 1)[0].split("?", 1)[0])
        if re.match(r"^[A-Za-z][A-Za-z0-9+.-]*:", raw) or raw.startswith(("/", "\\")):
            raise NotesError("只允许笔记库内的本地链接", status=403, code="unsafe_path")
        parts = list(PurePosixPath(note_path.parent.relative_to(self.root).as_posix()).parts)
        for part in raw.replace("\\", "/").split("/"):
            if not part or part == ".":
                continue
            if part == "..":
                if not parts:
                    raise NotesError("链接路径越界", status=403, code="unsafe_path")
                parts.pop()
                continue
            parts.append(part)
        normalized = self.normalize_path("/".join(parts), allow_assets=True)
        target = self._absolute(normalized, allow_assets=True)
        if not target.is_file():
            raise NotesError("链接文件不存在", status=404, code="not_found")
        if _is_reparse(target):
            raise NotesError("链接文件不能是链接或重解析点", status=403, code="unsafe_path")
        return target

    def cleanup_unused_images(self, note: object, expected_revision: object) -> dict:
        """Permanently delete unused images in this note's companion directory.

        Caller holds NOTES_MUTATION_LOCK. Other live notes protect shared
        references within the current library.
        """
        from note_database import DATABASE_DIRECTORY, LEGACY_DATABASE_DIRECTORY

        normalized = self.normalize_path(note)
        note_path = self._absolute(normalized)
        raw = self._read_note_bytes(note_path)
        if expected_revision != _revision(raw):
            raise NotesError("笔记已修改，请重试清理", status=409, code="revision_conflict")
        asset_root = note_path.with_name(note_path.stem + '.assets')
        result = {"path": normalized, "deletedCount": 0, "deletedBytes": 0, "failedCount": 0}
        if not asset_root.exists():
            return result
        self._absolute(asset_root.relative_to(self.root).as_posix(), allow_assets=True)
        if not asset_root.is_dir():
            raise NotesError("伴生素材路径不是目录")
        candidates = {}
        for base, directories, filenames in os.walk(asset_root, followlinks=False):
            directory = Path(base)
            directories[:] = [name for name in directories
                              if name.casefold() not in (DATABASE_DIRECTORY, LEGACY_DATABASE_DIRECTORY)
                              and not (directory == asset_root and name.casefold() in ('html', 'pdf'))
                              and not _is_reparse(directory / name)]
            for name in filenames:
                path = directory / name
                if path.suffix.casefold() not in NOTE_IMAGE_TYPES or _is_reparse(path) or not path.is_file():
                    continue
                relative = path.relative_to(self.root).as_posix()
                self._absolute(relative, allow_assets=True)
                candidates[relative.casefold()] = (relative, path.stat())
        if not candidates:
            return result
        protected = set()
        revisions = []
        # Shared-image references elsewhere must not be broken by cleaning this
        # note. This read happens only on the user's explicit cleanup action.
        for document in self._note_paths():
            document_relative = document.relative_to(self.root).as_posix()
            document_raw = raw if document == note_path else self._read_note_bytes(document)
            revisions.append((document, _revision(document_raw)))
            document_text = self._decode_note(document_raw)
            references, wiki_sources = _attachment_references(document_text)
            for source in references:
                decoded = urllib.parse.unquote(source.split('#', 1)[0]).replace('\\', '/')
                for syntax, should_resolve in (('wiki', source in wiki_sources), ('markdown', '/' not in decoded)):
                    if should_resolve:
                        try:
                            for image in self._image_candidates(document_relative, source, syntax):
                                protected.add(image.relative_to(self.root).as_posix().casefold())
                        except (NotesError, OSError):
                            pass
                # Resolve paths without the display-size limit: a referenced
                # image must be retained even if it is currently too large to load.
                if decoded.startswith('/') or _REMOTE_IMAGE_TARGET_RE.match(decoded):
                    continue
                parts = list(document.parent.relative_to(self.root).parts)
                escaped = False
                for part in decoded.split('/'):
                    if part in ('', '.'):
                        continue
                    if part == '..':
                        if not parts:
                            escaped = True
                            break
                        parts.pop()
                    else:
                        parts.append(part)
                if not escaped:
                    protected.add('/'.join(parts).casefold())
        # Abort before the first unlink if an external edit raced the scan.
        for document, revision in revisions:
            if _revision(self._read_note_bytes(document)) != revision:
                raise NotesError("扫描期间笔记发生修改，请重试", status=409, code="revision_conflict")
        for key, (relative, original) in candidates.items():
            if key in protected:
                continue
            try:
                path = self._absolute(relative, allow_assets=True)
                stat = path.stat()
                if (stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime_ns) != (
                        original.st_dev, original.st_ino, original.st_size, original.st_mtime_ns):
                    result['failedCount'] += 1
                    continue
                path.unlink()
                result['deletedCount'] += 1
                result['deletedBytes'] += stat.st_size
            except (OSError, NotesError):
                result['failedCount'] += 1
        return result

    def assets_directory(self, note: object) -> Path:
        note_path = self.checked_note_path(note)
        target = note_path.with_name(note_path.stem + ".assets")
        if not target.is_dir():
            raise NotesError("当前笔记还没有伴生素材", status=404, code="not_found")
        if _is_reparse(target):
            raise NotesError("伴生素材目录不能是链接或重解析点", status=403, code="unsafe_path")
        return target

    def reveal_target(self, relative: object) -> Path:
        normalized = self.normalize_path(relative, allow_root=True)
        target = self._absolute(normalized, allow_root=True)
        if not target.exists():
            raise NotesError("笔记或文件夹不存在", status=404, code="not_found")
        if _is_reparse(target):
            raise NotesError("不能显示链接或重解析点", status=403, code="unsafe_path")
        if target.is_file() and target.suffix.casefold() != NOTE_SUFFIX:
            raise NotesError("只能显示笔记或普通文件夹", status=403, code="unsupported_type")
        return target

    def trash_media(self, note: object, expected_revision: object, source: object, recycle,
                    *, kind: str, syntax: str = 'markdown', canvas_revision: object = None) -> dict:
        """Recycle a file and remove only this note's live embeds. Caller holds mutation locks."""
        normalized = self.normalize_path(note)
        note_path = self._absolute(normalized)
        raw = self._read_note_bytes(note_path)
        if expected_revision != _revision(raw):
            raise NotesError('笔记已在外部修改，请重试', status=409, code='revision_conflict')
        text = self._decode_note(raw)
        if kind == 'canvas':
            from note_canvases import NoteCanvasStore
            store = NoteCanvasStore(self)
            current = store.read(source)
            if canvas_revision != current['revision']:
                raise NotesError('画布已被其他程序修改，请重试', status=409, code='revision_conflict')
            target = store.reveal_target(source)
            refs = [ref for ref in canvas_references(text)
                    if (canvas_target(normalized, ref['target']) or '').casefold() == current['path'].casefold()]
        elif kind == 'image':
            target, _ = self.resolve_image(normalized, source, syntax=syntax)
            resolved, refs = {}, []
            for ref in _rendered_image_references(text):
                key = (ref['target'], ref['syntax'])
                if key not in resolved:
                    try:
                        matches = self._image_candidates(normalized, *key)
                        resolved[key] = len(matches) == 1 and matches[0] == target
                    except (NotesError, OSError):
                        resolved[key] = False
                if not resolved[key]:
                    continue
                ref = dict(ref)
                start = text.rfind('\n', 0, ref['from']) + 1
                end = text.find('\n', ref['to'])
                end = len(text) if end < 0 else end
                tail = text[ref['to']:end].rstrip('\r')
                metadata = _IMAGE_TEXT_ANY_RE.fullmatch(tail.rstrip(' \t'))
                if not text[start:ref['from']].strip() and metadata:
                    ref['to'] += metadata.end()
                refs.append(ref)
        else:
            raise NotesError('回收目标类型无效')
        if not refs:
            raise NotesError('当前笔记已没有该文件的有效嵌入，请重新选择', status=409, code='selection_changed')

        targets = store.trash_targets(source) if kind == 'canvas' else [target]
        refs.sort(key=lambda ref: ref['from'])
        pieces, changes, position, utf16 = [], [], 0, 0
        for ref in refs:
            start, end = ref['from'], ref['to']
            if start < position:
                continue
            pieces.append(text[position:start])
            # CodeMirror uses LF and UTF-16 positions; files retain their original newlines.
            utf16 += len(text[position:start].replace('\r\n', '\n').replace('\r', '\n').encode('utf-16-le')) // 2
            length = len(text[start:end].replace('\r\n', '\n').replace('\r', '\n').encode('utf-16-le')) // 2
            changes.append({'from': utf16, 'to': utf16 + length, 'insert': ''})
            utf16 += length
            position = end
        pieces.append(text[position:])
        updated = ''.join(pieces)
        self.sync.foreground()
        if self._read_note_bytes(note_path) != raw:
            raise NotesError('笔记已在外部修改，请重试', status=409, code='revision_conflict')
        if kind == 'canvas' and store.read(source)['revision'] != canvas_revision:
            raise NotesError('画布已被其他程序修改，请重试', status=409, code='revision_conflict')
        # Do not recycle if saving failed. Recycle failure restores the exact original bytes.
        self.atomic_text(note_path, updated)
        try:
            recycle(targets)
        except Exception:
            self.atomic_bytes(note_path, raw)
            self.sync.enqueue(normalized, priority=True)
            raise
        encoded = updated.encode('utf-8')
        self._cache_document(normalized, encoded)
        return {'path': normalized, 'content': updated, 'revision': _revision(encoded),
                'changes': changes, 'target': target.relative_to(self.root).as_posix()}

    def trash_targets(self, relative: object) -> tuple[str, list[Path]]:
        normalized = self.normalize_path(relative)
        if normalized.casefold() == NOTEBOOK_CONTAINER.casefold():
            raise NotesError("不能删除笔记本容器", status=403, code="reserved_notebook_container")
        target = self._absolute(normalized)
        if not target.exists():
            raise NotesError("要移到回收站的项目不存在", status=404, code="not_found")
        if _is_reparse(target):
            raise NotesError("不能处理链接或重解析点", status=403, code="unsafe_path")
        if target.is_file() and target.suffix.casefold() != NOTE_SUFFIX:
            raise NotesError("只能处理 Markdown 笔记或普通文件夹")
        targets = [target]
        if target.is_file():
            companion = target.with_name(target.stem + ".assets")
            if companion.exists():
                if not companion.is_dir() or _is_reparse(companion):
                    raise NotesError("伴生素材目录不安全", status=403, code="unsafe_path")
                targets.append(companion)
        return normalized, targets

    def begin_import(self, destination: object) -> dict:
        destination_rel = self.normalize_path(destination, allow_root=True)
        target = self._absolute(destination_rel, allow_root=True)
        if not target.is_dir() or _is_reparse(target):
            raise NotesError("导入目标文件夹不存在", status=404, code="parent_missing")
        token = uuid.uuid4().hex
        stage = self.root / f".relatum-import-{token}"
        stage.mkdir()
        self.atomic_text(stage / "manifest.json", json.dumps({
            "version": 1,
            "destination": destination_rel,
            "createdEpoch": time.time(),
        }, ensure_ascii=False))
        return {"token": token}

    def _import_stage(self, token: object) -> tuple[Path, dict]:
        if not isinstance(token, str) or not re.fullmatch(r"[0-9a-f]{32}", token):
            raise NotesError("导入会话无效", status=404, code="not_found")
        stage = self.root / f".relatum-import-{token}"
        manifest_path = stage / "manifest.json"
        if not stage.is_dir() or _is_reparse(stage) or not manifest_path.is_file():
            raise NotesError("导入会话不存在", status=404, code="not_found")
        try:
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        except (OSError, ValueError) as err:
            raise NotesError("导入会话损坏", status=409, code="invalid_session") from err
        return stage, manifest

    def upload_import_file(self, token: object, relative: object, content: bytes,
                           media_type: object = "") -> dict:
        stage, manifest = self._import_stage(token)
        normalized = self.normalize_path(relative, allow_assets=True)
        if any(part.startswith(".") for part in PurePosixPath(normalized).parts):
            raise NotesError("不能导入隐藏文件")
        suffix = PurePosixPath(normalized).suffix.casefold()
        if suffix == NOTE_SUFFIX:
            if len(content) > MAX_NOTE_BYTES:
                raise NotesError("Markdown 文件过大（上限 4MB）", status=413, code="too_large")
            self._decode_note(content)
        elif suffix in NOTE_IMAGE_TYPES:
            if len(content) > MAX_NOTE_IMAGE_BYTES:
                raise NotesError("图片过大（上限 40MB）", status=413, code="too_large")
            expected = NOTE_IMAGE_TYPES[suffix]
            claimed = str(media_type or "").split(";", 1)[0].strip().casefold()
            if claimed and claimed != expected:
                raise NotesError("图片类型与扩展名不一致")
            _check_note_image_content(content, expected)
        else:
            raise NotesError("只支持 Markdown、栅格图片和静态 SVG", status=403, code="unsupported_type")
        target = stage.joinpath(*PurePosixPath(normalized).parts)
        if target.exists():
            raise NotesError("导入会话中存在同名文件", status=409, code="exists")
        current_bytes = int(manifest.get("uploadedBytes", 0) or 0)
        current_files = int(manifest.get("uploadedFiles", 0) or 0)
        if current_files >= MAX_NOTE_IMPORT_FILES or current_bytes + len(content) > MAX_NOTE_IMPORT_BYTES:
            raise NotesError("导入内容超出单次范围", status=413, code="import_too_large")
        self.atomic_bytes(target, content)
        manifest["uploadedBytes"] = current_bytes + len(content)
        manifest["uploadedFiles"] = current_files + 1
        self.atomic_text(stage / "manifest.json", json.dumps(manifest, ensure_ascii=False))
        return {"path": normalized}

    def _unique_import_target(self, parent: Path, name: str) -> Path:
        candidate = parent / name
        if not self._case_collision(parent, name):
            return candidate
        path = Path(name)
        counter = 2
        while True:
            candidate_name = f"{path.stem}-{counter}{path.suffix}" if path.suffix else f"{name}-{counter}"
            if not self._case_collision(parent, candidate_name):
                return parent / candidate_name
            counter += 1

    def commit_import(self, token: object) -> dict:
        stage, manifest = self._import_stage(token)
        destination_rel = self.normalize_path(manifest.get("destination", ""), allow_root=True)
        destination = self._absolute(destination_rel, allow_root=True)
        children = [item for item in stage.iterdir() if item.name != "manifest.json"]
        if not children:
            shutil.rmtree(stage, ignore_errors=True)
            return {"items": [], "notes": []}
        moved: list[tuple[Path, Path]] = []
        result: list[str] = []
        try:
            imported_files = 0
            imported_bytes = 0
            for base, directories, filenames in os.walk(stage, followlinks=False):
                base_path = Path(base)
                for directory in directories:
                    if _is_reparse(base_path / directory):
                        raise NotesError("导入范围包含链接或重解析点", status=403, code="unsafe_path")
                for filename in filenames:
                    if filename == "manifest.json" and base_path == stage:
                        continue
                    item = base_path / filename
                    if _is_reparse(item):
                        raise NotesError("导入范围包含链接或重解析点", status=403, code="unsafe_path")
                    imported_files += 1
                    imported_bytes += item.stat().st_size
            if imported_files > MAX_NOTE_IMPORT_FILES or imported_bytes > MAX_NOTE_IMPORT_BYTES:
                raise NotesError("导入内容超出单次范围", status=413, code="import_too_large")
            for child in sorted(children, key=lambda item: _natural_key(item.name)):
                target = self._unique_import_target(destination, child.name)
                child.rename(target)
                moved.append((target, child))
                result.append(target.relative_to(self.root).as_posix())
        except Exception:
            for target, original in reversed(moved):
                try:
                    if target.exists() and not original.exists():
                        target.rename(original)
                except OSError:
                    pass
            raise
        finally:
            if moved:
                shutil.rmtree(stage, ignore_errors=True)
        self.invalidate()
        note_paths: list[str] = []
        for root_path in result:
            target = self._absolute(root_path, allow_assets=True)
            if target.is_file() and target.suffix.casefold() == NOTE_SUFFIX:
                note_paths.append(root_path)
            elif target.is_dir():
                note_paths.extend(item.relative_to(self.root).as_posix()
                                  for item in target.rglob("*.md") if item.is_file() and not _is_reparse(item))
        return {"items": result, "notes": note_paths}

    def abort_import(self, token: object) -> dict:
        stage, _ = self._import_stage(token)
        shutil.rmtree(stage)
        return {"ok": True}
