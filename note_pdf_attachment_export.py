"""Add Relatum's page-space annotations to a standalone PDF copy."""
from __future__ import annotations

from math import hypot

from notes_library import NotesError

try:
    from pypdf import PdfReader, PdfWriter
    from pypdf.errors import DependencyError, FileNotDecryptedError, PdfReadError
    from pypdf.generic import (
        ArrayObject, DecodedStreamObject, DictionaryObject, FloatObject,
        NameObject, NumberObject, RectangleObject, TextStringObject,
    )
except ImportError as error:
    raise NotesError('桌面环境缺少 PDF 批注写入组件', code='annotation_writer_unavailable') from error


def _dictionary(**items):
    return DictionaryObject({NameObject('/' + key): value for key, value in items.items()})


def _numbers(values):
    return ArrayObject([FloatObject(value) for value in values])


def _operators(values):
    return ' '.join(f'{value:.4f}'.rstrip('0').rstrip('.') for value in values)


def _pairs(points):
    return [value for point in points for value in point[:2]]


def _path(points, *, close=False):
    first, *rest = points
    commands = [_operators(first) + ' m']
    commands.extend(_operators(point) + ' l' for point in rest)
    if close:
        commands.append('h')
    return '\n'.join(commands)


def _bounds(points, margin):
    x, y = zip(*points)
    return RectangleObject((min(x) - margin, min(y) - margin, max(x) + margin, max(y) + margin))


def _interpolate(start, end, fraction):
    return tuple(a + (b - a) * fraction for a, b in zip(start, end))


def _pen_path(points, width):
    left, right = [], []
    for index, (x, y, pressure) in enumerate(points):
        before = points[max(0, index - 1)]
        after = points[min(len(points) - 1, index + 1)]
        dx, dy = after[0] - before[0], after[1] - before[1]
        length = hypot(dx, dy) or 1
        taper = .55 + .45 * min(index, len(points) - 1 - index, 2) / 2
        pressure = (before[2] + 2 * pressure + after[2]) / 4
        radius = width / 2 * (.22 + .78 * pressure) * taper
        offset_x, offset_y = dy * radius / length, -dx * radius / length
        left.append((x - offset_x, y - offset_y))
        right.append((x + offset_x, y + offset_y))
    return _path(left + right[::-1], close=True) + '\nf'


def _geometry(record):
    """Produce the subtype, geometry, and PDF painting operators for a mark."""
    kind = record['kind']
    if kind in ('highlight', 'underline'):
        quads = record['quads']
        # Relatum stores perimeter order. PDF viewers expect the two upper
        # endpoints followed by the two lower endpoints in reading order.
        quad_points = _pairs(point for a, b, c, d in quads for point in (a, b, d, c))
        geometry = _dictionary(QuadPoints=_numbers(quad_points))
        bounds = _bounds([point for quad in quads for point in quad], .75)
        if kind == 'underline':
            paths = [_path((_interpolate(a, d, .85), _interpolate(b, c, .85))) for a, b, c, d in quads]
            return '/Underline', bounds, geometry, 1, '\n'.join(paths) + '\nS'
        bands = [(_interpolate(a, d, .1), _interpolate(b, c, .1), _interpolate(b, c, .9), _interpolate(a, d, .9))
                 for a, b, c, d in quads]
        return '/Highlight', bounds, geometry, .36, '\n'.join(_path(band, close=True) for band in bands) + '\nf'
    if kind in ('pen', 'highlighter'):
        samples, width = record['points'], record['width']
        points = [point[:2] for point in samples]
        bounds = _bounds(points, width / 2 + .75)
        if len(points) == 1:
            points = points * 2
            width = max(1.2, width * (.22 + .78 * samples[0][2])) if kind == 'pen' else max(1.2, width)
        geometry = _dictionary(InkList=ArrayObject([_numbers(_pairs(points))]),
                               BS=_dictionary(W=FloatObject(width), S=NameObject('/S')))
        if kind == 'pen' and len(samples) > 1:
            paint = _pen_path(samples, width)
        else:
            paint = _operators([width]) + ' w 1 J 1 j\n' + _path(points) + '\nS'
        return '/Ink', bounds, geometry, 1 if kind == 'pen' else .32, paint
    if kind == 'box':
        points = record['quad']
        geometry = _dictionary(Vertices=_numbers(_pairs(points)), BS=_dictionary(W=NumberObject(2), S=NameObject('/S')))
        return '/Polygon', _bounds(points, 1.25), geometry, 1, '2 w 1 j\n' + _path(points, close=True) + '\nS'
    x, y = record['point']
    bounds = RectangleObject((x - 8, y - 8, x + 8, y + 8))
    square = _operators((x - 7, y - 7)) + ' 14 14 re B'
    lines = '\n'.join(_path(((x - 4, y + offset), (x + 4, y + offset))) for offset in (2, -2))
    paint = '.2 .2 .2 RG .75 w\n' + square + '\n' + lines + '\nS'
    return '/Text', bounds, _dictionary(Name=NameObject('/Comment')), 1, paint


def _add_mark(writer, page, record):
    subtype, bounds, annotation, opacity, paint = _geometry(record)
    rgb = tuple(int(record['color'][i:i + 2], 16) / 255 for i in (1, 3, 5))
    color = _operators(rgb)
    state = _dictionary(CA=FloatObject(opacity), ca=FloatObject(opacity))
    if subtype == '/Highlight':
        state[NameObject('/BM')] = NameObject('/Multiply')
    form = DecodedStreamObject()
    form.update(_dictionary(Type=NameObject('/XObject'), Subtype=NameObject('/Form'), BBox=bounds,
                            Resources=_dictionary(ExtGState=_dictionary(Mark=state))))
    form.set_data(f'q /Mark gs {color} rg {color} RG\n{paint}\nQ\n'.encode('ascii'))
    # A PDF appearance stream must be indirect. pypdf exposes registration
    # through this method in the pinned desktop version.
    appearance = _dictionary(N=writer._add_object(form))
    annotation.update(_dictionary(Type=NameObject('/Annot'), Subtype=NameObject(subtype), Rect=bounds,
                                  C=_numbers(rgb), CA=FloatObject(opacity), F=NumberObject(4),
                                  NM=TextStringObject(record['id']), AP=appearance))
    if 'text' in record:
        annotation[NameObject('/Contents')] = TextStringObject(record['text'])
    writer.add_annotation(page, annotation)


def write_annotations(source, output, records):
    try:
        try:
            reader = PdfReader(source)
        except (DependencyError, FileNotDecryptedError) as error:
            raise NotesError('此加密 PDF 无法写入批注', code='encrypted_pdf') from error
        if reader.is_encrypted:
            raise NotesError('此加密 PDF 无法写入批注', code='encrypted_pdf')
        writer = PdfWriter(reader, incremental=True)
        # The incremental section uses an xref stream, introduced in PDF 1.5.
        if reader.pdf_header < '%PDF-1.5' and str(writer.root_object.get('/Version', '')) < '/1.5':
            writer.root_object[NameObject('/Version')] = NameObject('/1.5')
        for record in records:
            page = record['page'] - 1
            if page >= len(writer.pages):
                raise NotesError('批注页码超出 PDF 页数', code='annotation_unreadable')
            _add_mark(writer, page, record)
        writer.write(output)
    except NotesError:
        raise
    except (PdfReadError, ValueError, KeyError, TypeError, IndexError, AttributeError, RecursionError) as error:
        raise NotesError('无法读取 PDF 结构或写入批注', code='annotation_export_failed') from error
