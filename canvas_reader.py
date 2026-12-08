"""Persistence for Markdown attachments opened in the canvas reader."""

import codecs
import hashlib
import json
import re

from notes_library import NotesError


MARKDOWN_SIDECAR = '.reader-text.json'
PDF_SIDECAR = '.reader-pdf.json'
MAX_MARKDOWN_BYTES = 100 * 1024 * 1024
MAX_ANNOTATION_BYTES = 8 * 1024 * 1024
COLORS = {'yellow', 'green', 'blue', 'pink'}
REVISION = re.compile(r'[0-9a-f]{64}\Z')


def digest(value):
    return hashlib.sha256(value).hexdigest()


def read_markdown(target):
    with target.open('rb') as stream:
        raw = stream.read(MAX_MARKDOWN_BYTES + 1)
    if len(raw) > MAX_MARKDOWN_BYTES:
        raise NotesError('Markdown 附件超过大小限制。', status=413, code='too_large')
    try:
        source = raw.decode('utf-8-sig')
    except UnicodeDecodeError as error:
        raise NotesError('请先将 Markdown 附件转换为 UTF-8。', status=422, code='encoding') from error
    newline = '\r\n' if source.count('\r\n') > source.count('\n') / 2 else '\n'
    return digest(raw), source.replace('\r\n', '\n').replace('\r', '\n'), raw.startswith(codecs.BOM_UTF8), newline


def validate_records(records, source):
    if not isinstance(records, list) or len(records) > 10_000:
        raise NotesError('文字批注格式无效。', status=422, code='invalid_annotation')
    if not records:
        return records
    length = len(source.encode('utf-16-le')) // 2
    keys = set()
    for record in records:
        if isinstance(record, dict):
            key = record.get('id')
            start, end = record.get('from'), record.get('to')
            kind, color, text = record.get('kind'), record.get('color'), record.get('text', '')
            if (isinstance(key, str) and re.fullmatch(r'[a-zA-Z0-9_-]{1,64}', key) and key not in keys
                    and type(start) is int and type(end) is int and 0 <= start < end <= length
                    and isinstance(kind, str) and kind in {'highlight', 'underline', 'note'}
                    and isinstance(color, str) and color in COLORS and isinstance(text, str) and len(text) <= 4000):
                keys.add(key)
                continue
        raise NotesError('文字批注格式无效。', status=422, code='invalid_annotation')
    return records


def read_sidecar(sidecar):
    try:
        with sidecar.open('rb') as stream:
            raw = stream.read(MAX_ANNOTATION_BYTES + 1)
        if len(raw) > MAX_ANNOTATION_BYTES:
            raise ValueError('sidecar size')
        data = json.loads(raw)
        versions = data['versions']
        if (data['version'] != 1 or not isinstance(versions, dict) or len(versions) > 2
                or any(not REVISION.fullmatch(key) or not isinstance(value, list) for key, value in versions.items())):
            raise ValueError('invalid sidecar')
        return versions
    except FileNotFoundError:
        return {}
    except (ValueError, KeyError, TypeError) as error:
        raise NotesError('无法读取 Markdown 批注文件。', status=422, code='annotation_unreadable') from error


def annotation_revision(records):
    return digest(json.dumps(records, ensure_ascii=True, sort_keys=True, separators=(',', ':')).encode('ascii'))


def markdown_document(target, sidecar, body, atomic_bytes):
    revision, source, bom, newline = read_markdown(target)
    versions = read_sidecar(sidecar)
    records = validate_records(versions.get(revision, []), source)
    current = annotation_revision(records)
    if body is None:
        return {'content': source, 'revision': revision, 'annotationRevision': current, 'annotations': records,
                'annotationsStale': revision not in versions and any(versions.values())}

    value = body.get('content')
    if not isinstance(value, str) or '\r' in value:
        raise NotesError('Markdown 正文格式无效。', status=422, code='invalid_text')
    try:
        raw = (codecs.BOM_UTF8 if bom else b'') + value.replace('\n', newline).encode('utf-8')
    except UnicodeEncodeError as error:
        raise NotesError('Markdown 正文含无效字符。', status=422, code='invalid_text') from error
    if len(raw) > MAX_MARKDOWN_BYTES:
        raise NotesError('Markdown 附件超过大小限制。', status=413, code='too_large')
    next_revision = digest(raw) if value != source else revision
    wanted = validate_records(body.get('annotations'), value)
    next_annotations = annotation_revision(wanted)
    if next_revision == revision and next_annotations == current:
        return {'revision': revision, 'annotationRevision': current}
    if body.get('revision') != revision or body.get('annotationRevision') != current:
        raise NotesError('附件或批注已在其他窗口修改。草稿仍保留在阅读器中。', status=409, code='markdown_conflict')

    # Publish both projections before changing the Markdown. A failed source
    # write leaves its old projection active and can be retried unchanged.
    previous = next(reversed(versions)) if revision not in versions and versions else revision
    snapshots = {previous: versions.get(previous, records), next_revision: wanted}
    sidecar_content = json.dumps({'version': 1, 'versions': snapshots}, ensure_ascii=True,
                                 separators=(',', ':')).encode('ascii')
    if len(sidecar_content) > MAX_ANNOTATION_BYTES:
        raise NotesError('Markdown 批注超过大小限制。', status=413, code='too_large')
    if (versions or records or wanted) and snapshots != versions:
        atomic_bytes(sidecar, sidecar_content)
    if next_revision != revision:
        atomic_bytes(target, raw)
    return {'revision': next_revision, 'annotationRevision': next_annotations}
