import base64
import json
import os
import stat
import subprocess
import tempfile
import threading
import unittest
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import notes_library
from notes_library import NotesError, NotesStore


@contextmanager
def _tree_scan_fixture(original, folder, overrides, observed):
    with original(folder) as scan:
        entries = []
        for entry in scan:
            target = Path(folder) / entry.name
            read_stat = mock.Mock(wraps=entry.stat)
            if target in overrides:
                value = overrides[target]
                if isinstance(value, BaseException):
                    read_stat.side_effect = value
                else:
                    read_stat.return_value = value
            observed[target] = read_stat
            entries.append(SimpleNamespace(name=entry.name, stat=read_stat))
        yield entries


class NotesLibraryTests(unittest.TestCase):
    def test_word_count_at_script_and_joiner_boundaries(self):
        for text, expected in (
            ("", 0), (" _-'’ ", 0), ("one-two_three’s", 1), ("a--b__c''d", 4),
            ("A中B-文C", 5), ("𠀀あカ한", 4), ("e\u0301lan Ⅳ²", 3),
            ("'a' 中-a-中 a-😀-b", 6), ("ab-" * 10000, 1),
        ):
            with self.subTest(text=text[:24]):
                self.assertEqual(notes_library.note_word_count(text), expected)

    def test_section_reference_resolution_and_move(self):
        self.store.create('', 'Papers', 'folder')
        self.store.create('Papers', 'Source', 'note', content='## Methods\n\nRead this.')
        content = '\n'.join([
            '# Review', '', '![[Source#Methods]]', '', '```md', '![[Source#Code]]', '```', '',
            '<!--', '![[Source#Comment]]', '-->', '', '$$', '![[Source#Math]]', '$$', '',
        ])
        self.store.create('', 'Review', 'note', content=content)
        self.assertEqual(self.store.wiki_target('Source')['path'], 'Papers/Source.md')
        self.assertEqual(self.store.wiki_target('%2E%2E/Source')['state'], 'invalid')
        self.assertEqual([item['rawTarget'] for item in self.store.links('Review.md')['outgoing']], ['Source'])
        self.store.move('Papers/Source.md', 'Papers/Source #2.md')
        self.assertEqual(self.store.load('Review.md')['content'], content.replace('![[Source#Methods]]', '![[Papers/Source %232#Methods]]'))
        self.assertEqual(self.store.wiki_target('Papers/Source %232')['path'], 'Papers/Source #2.md')

    def test_image_header_dimensions_without_pixel_decoding(self):
        def png(width, height):
            return b"\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR" + width.to_bytes(4, 'big') + height.to_bytes(4, 'big')

        webp = lambda kind, data: b'RIFF' + (len(data) + 12).to_bytes(4, 'little') + b'WEBP' + kind + len(data).to_bytes(4, 'little') + data
        fixtures = [
            png(400, 200),
            b'GIF89a' + (400).to_bytes(2, 'little') + (200).to_bytes(2, 'little'),
            b'BM' + bytes(12) + (40).to_bytes(4, 'little') + (400).to_bytes(4, 'little', signed=True) + (-200).to_bytes(4, 'little', signed=True),
            b'BM' + bytes(12) + (12).to_bytes(4, 'little') + (400).to_bytes(2, 'little') + (200).to_bytes(2, 'little') + bytes(4),
            b'\xff\xd8\xff\xe1\x00\x05abc\xff\xff\xc2\x00\x0b\x08\x00\xc8\x01\x90\x01\x01\x11\x00',
            webp(b'VP8X', bytes(4) + (399).to_bytes(3, 'little') + (199).to_bytes(3, 'little')),
            webp(b'VP8L', b'\x2f' + (399 | (199 << 14)).to_bytes(4, 'little')),
            webp(b'VP8 ', bytes(3) + b'\x9d\x01\x2a' + (400).to_bytes(2, 'little') + (200).to_bytes(2, 'little')),
        ]
        for content in fixtures:
            with self.subTest(header=content[:24]):
                self.assertEqual(notes_library._image_dimensions(content), (400, 200))
                notes_library._check_image_dimensions(content)
        for content in (b'', b'\xff\xd8\xff\xe1\x00\x00', b'RIFF\x00\x00\x00\x00WEBPVP8X\xff\xff\xff\xff', b'\x89PNG\r\n\x1a\n' + b'x' * 20):
            self.assertIsNone(notes_library._image_dimensions(content))
        with self.assertRaises(NotesError) as caught:
            notes_library._check_image_dimensions(png(100000, 100000))
        self.assertEqual((caught.exception.status, caught.exception.code), (413, 'too_large'))
        # A JPEG metadata prefix cannot make header scanning walk the whole file.
        self.assertIsNone(notes_library._image_dimensions(b'\xff\xd8' + b'\xff' * (notes_library._IMAGE_HEADER_BYTES + 16)))
        notes_library._check_image_dimensions(png(8192, 8192))

    def test_oversized_image_pixels_rejected_before_upload_import_or_serving(self):
        self.store.create('', 'Pixels', 'note', content='Keep this note.')
        for width, height in ((100000, 1), (10000, 10000)):
            image = b'\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR' + width.to_bytes(4, 'big') + height.to_bytes(4, 'big')
            with self.subTest(size=(width, height)), mock.patch.object(self.store, 'atomic_bytes', wraps=self.store.atomic_bytes) as writes:
                with self.assertRaises(NotesError) as caught:
                    self.store.upload_image('Pixels.md', 'large.png', image, 'image/png')
                self.assertEqual(caught.exception.status, 413)
                writes.assert_not_called()
            token = self.store.begin_import('')['token']
            try:
                with self.assertRaises(NotesError) as caught:
                    self.store.upload_import_file(token, 'large.png', image, 'image/png')
                self.assertEqual(caught.exception.code, 'too_large')
            finally:
                self.store.abort_import(token)
            target = self.root / 'large.png'
            target.write_bytes(image)
            with self.assertRaises(NotesError) as caught:
                self.store.resolve_image('Pixels.md', 'large.png')
            self.assertEqual(caught.exception.status, 413)
            self.assertEqual(target.read_bytes(), image)
        self.assertEqual(self.store.load('Pixels.md')['content'], 'Keep this note.')
        self.assertFalse((self.root / 'Pixels.assets').exists())

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name) / "notes"
        self.recovery = Path(self.temp.name) / "data" / "note-recovery"
        self.store = NotesStore(self.root)
        self.store.ensure_root()

    def tearDown(self):
        self.store.close()
        self.temp.cleanup()

    def drop_index_field(self, path, field):
        document = self.store.index.document(path)
        document.pop(field)
        with self.store.index.write() as conn:
            conn.execute('UPDATE entries SET metadata=? WHERE path=?',
                         (json.dumps({key: value for key, value in document.items() if key not in ('path', 'revision', 'signature')}), path))

    def test_link_index_does_not_retain_note_bodies(self):
        self.store.create('', 'Target', 'note', content='target')
        for index in range(16):
            self.store.create('', f'Large-{index}', 'note', content='plain text\n' * 24000 + '[[Target]]')
        self.assertEqual(len(self.store.links('Target.md')['backlinks']), 16)
        self.assertEqual(len(self.store.index.documents()), 17)
        self.assertFalse(hasattr(self.store, '_document_cache'))
        self.assertTrue(all('text' not in item and 'raw' not in item for item in self.store.index.documents().values()))
        with mock.patch.object(self.store, '_read_note_bytes', wraps=self.store._read_note_bytes) as reads:
            self.store.links('Target.md')
            self.assertEqual(reads.call_count, 1, 'unchanged link index must not reread every body')

    def test_document_scan_reuses_file_metadata_and_relative_paths(self):
        paths = ['Folder-10/Note-2.md', 'Folder-2/Note-10.md', 'Folder-2/Note-2.MD', 'Root.md']
        for relative in paths:
            target = self.root / relative
            target.parent.mkdir(exist_ok=True)
            target.write_text('[[Root]] #study', encoding='utf-8')
        for hidden in ('Hidden.assets', '.relatum-stage', '.trash', 'canvases'):
            (self.root / hidden).mkdir()
            (self.root / hidden / 'Hidden.md').write_text('hidden', encoding='utf-8')
        expected = ['Folder-2/Note-2.MD', 'Folder-2/Note-10.md', 'Folder-10/Note-2.md', 'Root.md']
        self.assertEqual(list(self.store._documents(metadata=True)), expected)
        original_scan, original_stat = os.scandir, Path.stat
        observed = {}
        def file_stat(target, *args, **kwargs):
            if target.suffix.casefold() == '.md':
                self.fail('unchanged index must reuse the directory entry stat')
            return original_stat(target, *args, **kwargs)
        with mock.patch('notes_library.os.scandir', side_effect=lambda folder:
                        _tree_scan_fixture(original_scan, folder, {}, observed)), \
                mock.patch.object(Path, 'stat', file_stat), \
                mock.patch.object(self.store, '_read_note_bytes', wraps=self.store._read_note_bytes) as reads:
            self.assertEqual(list(self.store._documents(metadata=True)), expected)
            reads.assert_not_called()
        for relative in paths:
            observed[self.root / relative].assert_called_once_with(follow_symlinks=False)
        self.assertFalse(any(target.name == 'Hidden.md' for target in observed))
        (self.root / 'Folder-2/Note-10.md').unlink()
        (self.root / 'Root.md').write_text('[[Changed]] #new', encoding='utf-8')
        refreshed = self.store._documents(metadata=True)
        self.assertNotIn('Folder-2/Note-10.md', self.store.index.documents())
        self.assertEqual(refreshed['Root.md']['mentions'][0]['base'], 'Changed')
        self.assertEqual(refreshed['Root.md']['tags'], [{'key': 'new', 'label': 'new'}])

    def test_document_scan_handles_unreadable_entries_and_directories(self):
        for name in ('Live.md', 'Locked.md'):
            (self.root / name).write_text('content', encoding='utf-8')
        folder = self.root / 'Folder'
        folder.mkdir()
        original = os.scandir
        for strict in (False, True):
            with self.subTest(strict=strict):
                with mock.patch('notes_library.os.scandir', side_effect=lambda target:
                                _tree_scan_fixture(original, target,
                                                   {self.root / 'Locked.md': PermissionError('locked')}, {})):
                    if strict:
                        with self.assertRaises(NotesError) as caught:
                            self.store._documents(strict=True)
                        self.assertEqual(caught.exception.code, 'statistics_incomplete')
                    else:
                        self.assertEqual(list(self.store._documents()), ['Live.md'])
        def failed_scan(target):
            if Path(target) == folder:
                raise PermissionError('cannot enumerate directory')
            return original(target)
        with mock.patch('notes_library.os.scandir', side_effect=failed_scan):
            self.assertEqual(set(self.store._documents()), {'Live.md', 'Locked.md'})
            with self.assertRaises(NotesError) as caught:
                self.store._documents(strict=True)
            self.assertEqual(caught.exception.code, 'statistics_incomplete')

    def test_document_scan_excludes_reparse_files_and_rechecks_directories(self):
        (self.root / 'Live.md').write_text('live', encoding='utf-8')
        (self.root / 'FileLink.md').write_text('outside', encoding='utf-8')
        for folder in ('Junction', 'Changed'):
            (self.root / folder).mkdir()
            (self.root / folder / 'Outside.md').write_text('outside', encoding='utf-8')
        overrides = {
            self.root / 'FileLink.md': SimpleNamespace(st_mode=stat.S_IFREG, st_file_attributes=0x400),
            self.root / 'Junction': SimpleNamespace(st_mode=stat.S_IFDIR, st_file_attributes=0x400),
        }
        original_scan, original_reparse = os.scandir, notes_library._is_reparse
        observed = {}
        with mock.patch('notes_library.os.scandir', side_effect=lambda target:
                        _tree_scan_fixture(original_scan, target, overrides, observed)), \
                mock.patch('notes_library._is_reparse', side_effect=lambda target:
                           Path(target) == self.root / 'Changed' or original_reparse(target)):
            self.assertEqual(list(self.store._documents(strict=True)), ['Live.md'])
        self.assertFalse(any(target.name == 'Outside.md' for target in observed))

    def test_unchanged_load_save_and_links_reuse_parsed_fields(self):
        self.store.create('', 'Target', 'note', content='target')
        content = '#study\n[[Target]]\nbody\n'
        self.store.create('', 'Cached', 'note', content=content)
        cached = self.store.index.document('Cached.md')
        with mock.patch('notes_library._wiki_mentions', wraps=notes_library._wiki_mentions) as mentions, \
                mock.patch('notes_library.note_metadata', wraps=notes_library.note_metadata) as metadata, \
                mock.patch.object(self.store, '_decode_note', wraps=self.store._decode_note) as decode, \
                mock.patch('notes_library._revision', wraps=notes_library._revision) as revision, \
                mock.patch.object(self.store, 'atomic_text', wraps=self.store.atomic_text) as writes:
            first = self.store.load('Cached.md')
            self.assertEqual(self.store.load('Cached.md'), first)
            self.assertEqual(self.store.save('Cached.md', content, first['revision'])['revision'], first['revision'])
            self.assertEqual(self.store.links('Cached.md')['outgoing'][0]['path'], 'Target.md')
            self.assertEqual(mentions.call_count, 0)
            self.assertEqual(metadata.call_count, 0)
            self.assertEqual(decode.call_count, 2, 'each load decodes once; save and indexed links need no decode')
            self.assertEqual(revision.call_count, 4, 'each operation hashes the actual bytes once')
            writes.assert_not_called()
        for field in ('mentions', 'tags', 'excerpt'):
            self.assertEqual(self.store.index.document('Cached.md')[field], cached[field])

    def test_revision_reuse_refreshes_signatures_and_missing_metadata(self):
        self.store.create('', 'Cached', 'note', content='#study\n[[Target]]')
        self.store.tags()
        cached = self.store.index.document('Cached.md')
        target = self.root / 'Cached.md'
        before = target.stat()
        os.utime(target, ns=(before.st_atime_ns, before.st_mtime_ns + 10_000_000))
        with mock.patch('notes_library._wiki_mentions', wraps=notes_library._wiki_mentions) as mentions, \
                mock.patch('notes_library.note_metadata', wraps=notes_library.note_metadata) as metadata, \
                mock.patch.object(self.store, '_decode_note', wraps=self.store._decode_note) as decode:
            self.store.tags()
            self.assertEqual(mentions.call_count, 0)
            self.assertEqual(metadata.call_count, 0)
            self.assertEqual(decode.call_count, 0)
            self.assertEqual(self.store.index.document('Cached.md')['signature'][0], target.stat().st_mtime_ns)
            self.drop_index_field('Cached.md', 'excerpt')
            loaded = self.store.load('Cached.md')
            self.assertEqual(metadata.call_count, 1)
            self.assertEqual(mentions.call_count, 0)
            self.assertEqual(loaded['revision'], cached['revision'])
            self.drop_index_field('Cached.md', 'mentions')
            self.store.links('Cached.md')
            self.assertEqual(mentions.call_count, 1)
            self.assertEqual(metadata.call_count, 1, 'missing links do not invalidate existing metadata')

    def test_loaded_revision_detects_changed_bytes_with_unchanged_file_signature(self):
        self.store.create('', 'Cached', 'note', content='#old\n[[Old]]')
        target = self.root / 'Cached.md'
        before = target.stat()
        old_revision = self.store.index.document('Cached.md')['revision']
        target.write_bytes(b'#new\n[[New]]')
        os.utime(target, ns=(before.st_atime_ns, before.st_mtime_ns))
        with mock.patch('notes_library._wiki_mentions', wraps=notes_library._wiki_mentions) as mentions, \
                mock.patch('notes_library.note_metadata', wraps=notes_library.note_metadata) as metadata:
            loaded = self.store.load('Cached.md')
            self.assertNotEqual(loaded['revision'], old_revision)
            self.assertEqual(mentions.call_count, 1)
            self.assertEqual(metadata.call_count, 1)
        indexed = self.store.index.document('Cached.md')
        self.assertEqual(indexed['tags'], [{'key': 'new', 'label': 'new'}])
        self.assertEqual(indexed['mentions'][0]['base'], 'New')

    def test_link_fallback_only_parses_when_index_entry_is_missing(self):
        self.store.create('', 'Cached', 'note', content='[[Missing]]')
        with mock.patch.object(self.store.index, 'document', return_value=None), \
                mock.patch('notes_library._wiki_mentions', wraps=notes_library._wiki_mentions) as mentions:
            self.assertEqual(self.store.links('Cached.md')['outgoing'][0]['state'], 'missing')
            self.assertEqual(mentions.call_count, 1)
        (self.root / 'Invalid.md').write_bytes(b'\xff')
        self.assertNotIn('Invalid.md', self.store._documents(metadata=True))

    def test_move_rejects_body_changed_after_indexing_before_writing(self):
        self.store.create('', 'Target', 'note', content='target')
        self.store.create('', 'Source', 'note', content='[[Target]] original')
        original = self.store.index.document
        def indexed_then_changed(path):
            document = original(path)
            if path == 'Source.md':
                (self.root / 'Source.md').write_text('external [[Target]] new', encoding='utf-8')
            return document
        with mock.patch.object(self.store.index, 'document', side_effect=indexed_then_changed):
            with self.assertRaises(NotesError) as caught:
                self.store.move('Target.md', 'Renamed.md')
        self.assertEqual(caught.exception.code, 'conflict')
        self.assertTrue((self.root / 'Target.md').exists())
        self.assertFalse((self.root / 'Renamed.md').exists())
        self.assertEqual((self.root / 'Source.md').read_text(encoding='utf-8'), 'external [[Target]] new')

    def test_cleanup_unused_images_preserves_live_shared_and_nonimage_files(self):
        png, asset, _, _, _, _, _ = self.image_text_fixture()
        folder = (self.root / asset).parent
        unused = folder / 'unused.png'
        unused.write_bytes(png)
        shared = folder / 'shared.png'
        shared.write_bytes(png)
        (folder / 'document.pdf').write_bytes(b'keep')
        self.store.create('', 'Other', 'note', content='![](Image.assets/images/shared.png)')
        before = (self.root / 'Image.md').read_bytes()
        self.assertFalse(self.recovery.exists())
        result = self.store.cleanup_unused_images('Image.md', self.store.load('Image.md')['revision'])
        self.assertEqual(result['deletedCount'], 1)
        self.assertEqual(result['deletedBytes'], len(png))
        self.assertEqual(result['failedCount'], 0)
        self.assertFalse(unused.exists())
        self.assertTrue(shared.exists())
        self.assertTrue((self.root / asset).exists())
        self.assertTrue((folder / 'document.pdf').exists())
        self.assertEqual((self.root / 'Image.md').read_bytes(), before)
        self.assertFalse(self.recovery.exists())
        self.assertEqual(self.store.cleanup_unused_images('Image.md', self.store.load('Image.md')['revision'])['deletedCount'], 0)

    def test_cleanup_unused_images_understands_markdown_paths_and_nested_assets(self):
        self.store.create('', 'A', 'note')
        folder = self.root / 'A.assets' / 'nested'
        folder.mkdir(parents=True)
        names = ['空 格.png', 'diagram(2).png', 'escaped(3).png', 'wiki.png', 'link.png', 'ref.png', 'code.png', 'comment.png']
        for name in names:
            (folder / name).write_bytes(b'image')
        content = '\n'.join([
            '![a](<A.assets/nested/空 格.png> "title")',
            'inline ![a](A.assets/nested/diagram(2).png) text',
            '![a](A.assets/nested/escaped\\(3\\).png)',
            '![[A.assets/nested/wiki.png|200]]', '[download](A.assets/nested/link.png)',
            '![ref][picture]', '[picture]: A.assets/nested/ref.png',
            '```md', '![](A.assets/nested/code.png)', '```',
            '<!-- ![](A.assets/nested/comment.png) -->',
        ])
        self.store.save('A.md', content, self.store.load('A.md')['revision'])
        result = self.store.cleanup_unused_images('A.md', self.store.load('A.md')['revision'])
        self.assertEqual(result['deletedCount'], 2)
        self.assertEqual({p.name for p in folder.iterdir()}, set(names[:-2]))

    def test_cleanup_unused_images_empty_folder_revision_and_path_guards(self):
        self.store.create('', 'A', 'note')
        revision = self.store.load('A.md')['revision']
        self.assertEqual(self.store.cleanup_unused_images('A.md', revision)['deletedCount'], 0)
        with self.assertRaises(NotesError):
            self.store.cleanup_unused_images('A.md', 'stale')
        with self.assertRaises(NotesError):
            self.store.cleanup_unused_images('../A.md', revision)
        folder = self.root / 'A.assets'
        folder.mkdir()
        (folder / 'a.png').write_bytes(b'image')
        original = notes_library._is_reparse
        with mock.patch('notes_library._is_reparse', side_effect=lambda path: path == folder or original(path)):
            with self.assertRaises(NotesError):
                self.store.cleanup_unused_images('A.md', revision)
        self.assertTrue((folder / 'a.png').exists())

    def test_cleanup_unused_images_reports_partial_failure_and_retries(self):
        self.store.create('', 'A', 'note')
        folder = self.root / 'A.assets'
        folder.mkdir()
        for name in ['a.png', 'b.png']:
            (folder / name).write_bytes(b'image')
        original = Path.unlink
        def unlink(path, *args, **kwargs):
            if path.name == 'a.png':
                raise PermissionError('locked')
            return original(path, *args, **kwargs)
        revision = self.store.load('A.md')['revision']
        with mock.patch.object(Path, 'unlink', unlink):
            result = self.store.cleanup_unused_images('A.md', revision)
        self.assertEqual((result['deletedCount'], result['failedCount']), (1, 1))
        self.assertEqual(self.store.cleanup_unused_images('A.md', revision)['deletedCount'], 1)

    def image_text_fixture(self):
        png = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=')
        self.store.create('', 'Image', 'note')
        asset = self.store.upload_image('Image.md', 'original.png', png, 'image/png')['path']
        def annotation(identifier):
            return notes_library._image_text_comment([{
                'id': identifier, 'text': '中文\nsecond line', 'x': .5, 'y': .5, 'size': 'md', 'color': 'white',
            }])
        selected = f'![原图|700](<{asset}> "title")' + annotation('selected')
        kept = f'![[{asset}|320]]' + annotation('keep')
        content = '\r\n'.join(['# 正文 😀', selected, kept, annotation('orphan'),
                                  '```md', f'![]({asset})' + annotation('code'), '```',
                                  '![](missing.png)' + annotation('missing'), '正文 <!--ordinary-->'])
        saved = self.store.save('Image.md', content, self.store.load('Image.md')['revision'])
        return png, asset, annotation, selected, kept, content, saved

    def test_image_text_cleanup_removes_selected_unused_without_backup(self):
        png, asset, annotation, selected, kept, content, saved = self.image_text_fixture()
        self.assertFalse(self.recovery.exists())
        result = self.store.image_text_operation('Image.md', content, saved['revision'], {'line': 2, 'source': selected})
        self.assertIn(kept, result['content'])
        for identifier in ('selected', 'orphan', 'code', 'missing'):
            self.assertNotIn(annotation(identifier), result['content'])
        self.assertIn('正文 <!--ordinary-->', result['content'])
        self.assertEqual((self.root / 'Image.md').read_bytes(), result['content'].encode('utf-8'))
        self.assertEqual((self.root / asset).read_bytes(), png)
        self.assertFalse(self.recovery.exists())
        # Repeating cleanup with a now-empty selected image is safe.
        clean_source = result['content'].splitlines()[1]
        repeated = self.store.image_text_operation('Image.md', result['content'], result['revision'], {'line': 2, 'source': clean_source})
        self.assertEqual(repeated, result)

    def test_image_text_merge_preserves_original_reference_width_title_and_other_occurrence(self):
        png, asset, annotation, selected, kept, content, saved = self.image_text_fixture()
        result = self.store.image_text_operation('Image.md', content, saved['revision'], {'line': 2, 'source': selected}, png)
        line = result['content'].splitlines()[1]
        self.assertTrue(line.startswith('![原图|700](<Image.assets/images/merged-'))
        self.assertTrue(line.endswith('> "title")'))
        self.assertIn(kept, result['content'])
        self.assertEqual((self.root / asset).read_bytes(), png)
        self.assertEqual(len(list((self.root / 'Image.assets/images').glob('*.png'))), 2)

    def test_image_text_rejects_stale_selection_revision_and_invalid_png_before_cleanup(self):
        png, asset, annotation, selected, kept, content, saved = self.image_text_fixture()
        for revision, selection, image in [
            ('stale', {'line': 2, 'source': selected}, None),
            (saved['revision'], {'line': 3, 'source': selected}, None),
            (saved['revision'], {'line': 2, 'source': selected}, b'not a PNG'),
        ]:
            with self.assertRaises(NotesError):
                self.store.image_text_operation('Image.md', content, revision, selection, image)
            self.assertEqual(self.store.load('Image.md')['content'], content)

    def test_image_text_write_failure_is_retryable_and_does_not_replace_current(self):
        _, _, annotation, selected, _, content, saved = self.image_text_fixture()
        with mock.patch.object(self.store, 'atomic_text', side_effect=OSError('disk full')):
            with self.assertRaises(OSError):
                self.store.image_text_operation('Image.md', content, saved['revision'], {'line': 2, 'source': selected})
        self.assertEqual(self.store.load('Image.md')['content'], content)
        result = self.store.image_text_operation('Image.md', content, saved['revision'], {'line': 2, 'source': selected})
        self.assertNotIn(annotation('selected'), result['content'])

    def test_image_text_full_document_rendered_lines_exclude_html_source(self):
        png, asset, annotation, selected, kept, content, saved = self.image_text_fixture()
        result = self.store.image_text_operation('Image.md', content, saved['revision'],
                                                {'line': 2, 'source': selected}, rendered_lines=[2])
        self.assertNotIn(annotation('keep'), result['content'])

    def test_image_text_cleanup_without_selection_only_removes_unused_data(self):
        png, asset, annotation, selected, kept, content, saved = self.image_text_fixture()
        result = self.store.image_text_operation('Image.md', content, saved['revision'], None,
                                                rendered_lines=[2, 3, 8])
        self.assertIn(selected, result['content'])
        self.assertIn(kept, result['content'])
        for identifier in ('orphan', 'code', 'missing'):
            self.assertNotIn(annotation(identifier), result['content'])
        self.assertEqual((self.root / asset).read_bytes(), png)

    def test_nested_create_tree_and_path_guards(self):
        created = self.store.create("", "课程/数学/极限", "note", create_parents=True)
        self.assertEqual(created["path"], "课程/数学/极限.md")
        tree = self.store.tree()
        self.assertEqual(tree["entries"][0]["name"], "课程")
        with self.assertRaises(NotesError):
            self.store.create("../outside", "bad", "note")
        with self.assertRaises(NotesError):
            self.store.create("", "C:/outside", "note")
        with self.assertRaises(NotesError):
            self.store.create("", "CON", "folder")
        with self.assertRaises(NotesError):
            self.store.create("", "topic.assets", "folder")
        self.store.create("", "大小写", "note")
        with self.assertRaises(NotesError):
            self.store.create("", "大小写.MD", "note")

    def test_tree_preserves_mixed_directory_order_and_metadata(self):
        for folder in ("课程10", "课程2", "Picture.assets", ".relatum-stage", ".trash"):
            (self.root / folder).mkdir()
            (self.root / folder / "Nested.md").write_text("nested", encoding="utf-8")
        for name in ("笔记10.md", "笔记2.MD", "ignore.txt", ".relatum-hidden.md"):
            (self.root / name).write_text("正文\nsecond line", encoding="utf-8")

        def note(relative):
            target = self.root / relative
            metadata = target.stat()
            return {"kind": "note", "name": target.stem, "fileName": target.name,
                    "path": relative, "modifiedNs": metadata.st_mtime_ns,
                    "createdNs": getattr(metadata, "st_birthtime_ns", metadata.st_ctime_ns),
                    "size": metadata.st_size}

        expected = {"version": 1, "entries": [
            {"kind": "folder", "name": folder, "path": folder,
             "children": [note(folder + "/Nested.md")]}
            for folder in ("课程2", "课程10")
        ] + [note("笔记2.MD"), note("笔记10.md")]}
        actual = self.store.tree()
        self.assertEqual(actual['version'], 2)
        def original_fields(entries):
            for item in entries:
                item.pop('revision', None)
                if item['kind'] == 'folder': original_fields(item['children'])
        original_fields(actual['entries'])
        self.assertEqual(actual['entries'], expected['entries'])

    def test_tree_reads_one_nonfollowing_stat_per_visible_entry(self):
        for index in range(20):
            (self.root / f"Note-{index}.md").write_text("note", encoding="utf-8")
        (self.root / "Hidden.assets").mkdir()
        (self.root / "Hidden.assets" / "Nested.md").write_text("hidden", encoding="utf-8")
        original = os.scandir
        observed = {}
        with mock.patch("notes_library.os.scandir", side_effect=lambda folder:
                        _tree_scan_fixture(original, folder, {}, observed)):
            self.assertEqual(len(self.store.tree()["entries"]), 20)
        for target, read_stat in observed.items():
            if target.name == "Hidden.assets":
                read_stat.assert_not_called()
            else:
                read_stat.assert_called_once_with(follow_symlinks=False)
        self.assertNotIn(self.root / "Hidden.assets" / "Nested.md", observed)

    def test_tree_skips_disappeared_or_unreadable_entry(self):
        for name in ("Live.md", "Gone.md", "Locked.md"):
            (self.root / name).write_text(name, encoding="utf-8")
        original = os.scandir
        observed = {}
        overrides = {self.root / "Gone.md": FileNotFoundError("removed during scan"),
                     self.root / "Locked.md": PermissionError("locked during scan")}
        with mock.patch("notes_library.os.scandir", side_effect=lambda folder:
                        _tree_scan_fixture(original, folder, overrides, observed)):
            self.assertEqual([entry["path"] for entry in self.store.tree()["entries"]], ["Live.md"])

    def test_tree_reports_directory_enumeration_failure(self):
        folder = self.root / "Folder"
        folder.mkdir()
        original = os.scandir
        for failing in (self.root, folder):
            with self.subTest(directory=failing):
                def scan(target):
                    if Path(target) == failing:
                        raise PermissionError("directory unavailable")
                    return original(target)
                with mock.patch("notes_library.os.scandir", side_effect=scan):
                    with self.assertRaises(NotesError) as caught:
                        self.store.tree()
                self.assertEqual(caught.exception.code, "read_failed")
                self.assertEqual(caught.exception.status, 500)

        @contextmanager
        def interrupted_scan(target):
            def entries():
                with original(target) as scan:
                    yield next(scan)
                raise OSError("enumeration interrupted")
            yield entries()
        with mock.patch("notes_library.os.scandir", side_effect=interrupted_scan):
            with self.assertRaises(NotesError) as caught:
                self.store.tree()
        self.assertEqual(caught.exception.code, "read_failed")

    def test_tree_rejects_symlink_and_windows_reparse_stat(self):
        (self.root / "Live.md").write_text("live", encoding="utf-8")
        (self.root / "FileLink.md").write_text("outside", encoding="utf-8")
        for folder in ("DirectoryLink", "Junction"):
            (self.root / folder).mkdir()
            (self.root / folder / "Outside.md").write_text("outside", encoding="utf-8")
        overrides = {
            self.root / "FileLink.md": SimpleNamespace(st_mode=stat.S_IFLNK, st_file_attributes=0),
            self.root / "DirectoryLink": SimpleNamespace(st_mode=stat.S_IFLNK, st_file_attributes=0),
            self.root / "Junction": SimpleNamespace(st_mode=stat.S_IFDIR, st_file_attributes=0x400),
        }
        original = os.scandir
        observed = {}
        with mock.patch("notes_library.os.scandir", side_effect=lambda folder:
                        _tree_scan_fixture(original, folder, overrides, observed)):
            self.assertEqual([entry["path"] for entry in self.store.tree()["entries"]], ["Live.md"])
        self.assertFalse(any(target.name == "Outside.md" for target in observed))

    def test_tree_rechecks_directory_before_entering_it(self):
        folder = self.root / "ChangedFolder"
        folder.mkdir()
        (folder / "Outside.md").write_text("outside", encoding="utf-8")
        original = notes_library._is_reparse
        # The nonfollowing DirEntry stat still describes an ordinary directory,
        # but the fresh check sees its replacement before recursion begins.
        with mock.patch("notes_library._is_reparse", side_effect=lambda path:
                        Path(path) == folder or original(path)):
            with mock.patch("notes_library.os.scandir", wraps=os.scandir) as scans:
                self.assertEqual(self.store.tree()["entries"], [])
        scans.assert_called_once_with(self.root)

    def test_tree_excludes_real_file_and_directory_symlinks(self):
        outside = Path(self.temp.name) / "outside"
        outside.mkdir()
        (outside / "Outside.md").write_text("outside", encoding="utf-8")
        try:
            (self.root / "FileLink.md").symlink_to(outside / "Outside.md")
            (self.root / "DirectoryLink").symlink_to(outside, target_is_directory=True)
        except (OSError, NotImplementedError) as err:
            self.skipTest(f"symlink creation unavailable: {err}")
        self.assertEqual(self.store.tree()["entries"], [])
        self.assertEqual((outside / "Outside.md").read_text(encoding="utf-8"), "outside")

    @unittest.skipUnless(os.name == "nt", "Windows junction only")
    def test_tree_excludes_real_windows_junction(self):
        outside = Path(self.temp.name) / "outside"
        outside.mkdir()
        (outside / "Outside.md").write_text("outside", encoding="utf-8")
        junction = self.root / "Junction"
        created = subprocess.run(["cmd", "/c", "mklink", "/J", str(junction), str(outside)],
                                 capture_output=True, check=False)
        if created.returncode:
            self.skipTest("junction creation unavailable")
        try:
            self.assertTrue(notes_library._is_reparse(junction))
            self.assertEqual(self.store.tree()["entries"], [])
            self.assertEqual((outside / "Outside.md").read_text(encoding="utf-8"), "outside")
        finally:
            junction.rmdir()

    def test_stale_revision_editor_wins_without_snapshot(self):
        self.store.create("", "A", "note", content="one")
        loaded = self.store.load("A.md")
        saved = self.store.save("A.md", "two", loaded["revision"])
        self.assertTrue(saved["revision"].startswith("sha256:"))
        overwritten = self.store.save("A.md", "three", loaded["revision"])
        self.assertEqual(self.store.load("A.md")["content"], "three")
        self.assertFalse(self.recovery.exists())
        self.assertEqual(overwritten["revision"], self.store.load("A.md")["revision"])

    def test_multiline_write_preserves_bytes_and_revision(self):
        for newline in ("\n", "\r\n"):
            with self.subTest(newline=repr(newline)):
                content = newline.join(["# 图片文字", "", "![图](A.assets/image.png)", "正文"])
                created = self.store.create("", "Multiline-" + str(len(newline)), "note", content=content)
                note_path = self.root / created["path"]
                self.assertEqual(note_path.read_bytes(), content.encode("utf-8"))
                loaded = self.store.load(created["path"])
                changed = content + newline + "abc"
                saved = self.store.save(created["path"], changed, loaded["revision"])
                self.assertEqual(note_path.read_bytes(), changed.encode("utf-8"))
                self.assertEqual(saved["revision"], self.store.load(created["path"])["revision"])
                before = note_path.stat().st_mtime_ns
                self.store.save(created["path"], changed, saved["revision"])
                self.assertEqual(note_path.stat().st_mtime_ns, before, "unchanged save must not rewrite the note")

    def test_concurrent_revision_writers_are_serialized_without_conflict_ui(self):
        self.store.create("", "Concurrent", "note", content="base")
        revision = self.store.load("Concurrent.md")["revision"]
        barrier = threading.Barrier(2)
        results = []
        result_lock = threading.Lock()
        store_lock = threading.Lock()

        def writer(value):
            barrier.wait()
            with store_lock:
                result = ("saved", self.store.save("Concurrent.md", value, revision))
            with result_lock:
                results.append(result)

        first = threading.Thread(target=writer, args=("one",))
        second = threading.Thread(target=writer, args=("two",))
        first.start()
        second.start()
        first.join()
        second.join()
        self.assertEqual([item[0] for item in results], ["saved", "saved"])
        self.assertIn(self.store.load("Concurrent.md")["content"], {"one", "two"})
        self.assertFalse(self.recovery.exists())

    def test_links_backlinks_and_missing_states(self):
        self.store.create("", "A", "note", content="去 [[folder/B|第二篇]] 和 [[Missing]]")
        self.store.create("folder", "B", "note", content="返回 [[A]]", create_parents=True)
        loaded = self.store.links("A.md")
        self.assertEqual(loaded["outgoing"][0]["path"], "folder/B.md")
        self.assertEqual(loaded["outgoing"][1]["state"], "missing")
        target = self.store.links("folder/B.md")
        self.assertEqual(target["backlinks"][0]["path"], "A.md")

    def test_note_rename_rewrites_links_and_companion_images(self):
        self.store.create("", "Source", "note", content="[[Old#part|别名]]")
        self.store.create("", "Old", "note", content="![图](Old.assets/images/a.png)")
        image = base64.b64decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
        )
        uploaded = self.store.upload_image("Old.md", "a.png", image, "image/png")
        old_text = self.store.load("Old.md")
        self.store.save(
            "Old.md",
            old_text["content"].replace("Old.assets/images/a.png", uploaded["path"]),
            old_text["revision"],
        )
        moved = self.store.move("Old.md", "New.md")
        self.assertGreaterEqual(moved["rewritten"], 2)
        self.assertIn("[[New#part|别名]]", self.store.load("Source.md")["content"])
        self.assertIn("New.assets/images/", self.store.load("New.md")["content"])
        self.assertTrue((self.root / "New.assets" / "images").is_dir())
        self.assertFalse((self.root / "Old.assets").exists())

    def test_note_move_between_folders_keeps_companion_image_resolvable(self):
        self.store.create("", "old", "folder")
        self.store.create("", "new", "folder")
        self.store.create("old", "Picture", "note")
        image = b"\x89PNG\r\n\x1a\n" + b"x" * 20
        uploaded = self.store.upload_image("old/Picture.md", "diagram.png", image, "image/png")
        loaded = self.store.load("old/Picture.md")
        self.store.save(
            "old/Picture.md",
            f"![diagram]({uploaded['path']})",
            loaded["revision"],
        )

        moved = self.store.move("old/Picture.md", "new/Picture.md")

        self.assertEqual(moved["path"], "new/Picture.md")
        moved_note = self.store.load("new/Picture.md")
        self.assertIn(uploaded["path"], moved_note["content"])
        target, media_type = self.store.resolve_image("new/Picture.md", uploaded["path"])
        self.assertEqual(media_type, "image/png")
        self.assertEqual(target.read_bytes(), image)
        self.assertEqual(target.parent, self.root / "new" / "Picture.assets" / "images")
        self.assertFalse((self.root / "old" / "Picture.assets").exists())

    def test_folder_move_rewrites_qualified_link(self):
        self.store.create("", "Index", "note", content="[[old/Topic]]")
        self.store.create("old", "Topic", "note", create_parents=True)
        result = self.store.move("old", "new")
        self.assertEqual(result["path"], "new")
        self.assertIn("[[new/Topic]]", self.store.load("Index.md")["content"])

    def test_filename_upload_resolution_cleanup_and_move_collision(self):
        png = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=')
        self.store.create('old', 'Picture', 'note', create_parents=True)
        self.store.create('', 'new', 'folder')
        note = 'old/Picture.md'
        uploaded = self.store.upload_image(note, 'diagram.png', png, prefer_filename=True)
        short = uploaded['referencePath']
        companion = self.root / 'old' / uploaded['path']
        self.assertEqual(self.store.resolve_image(note, short)[0], companion)
        with self.assertRaises(NotesError):
            self.store.resolve_image(note, './' + short)
        sibling = self.root / 'old' / short
        sibling.write_bytes(png + b'different')
        self.assertEqual(self.store.resolve_image(note, short)[0], sibling)
        self.assertEqual(self.store.resolve_image(note, './' + short)[0], sibling)
        self.assertNotIn('referencePath', self.store.upload_image(note, 'diagram.png', png, prefer_filename=True))
        sibling.unlink()
        with_spaces = companion.with_name('另 一张.png')
        with_spaces.write_bytes(png)
        self.store.save(note, f'![]({short})\n\n![](另 一张.png)', self.store.load(note)['revision'])
        self.assertEqual(self.store.cleanup_unused_images(note, self.store.load(note)['revision'])['deletedCount'], 0)
        (self.root / 'new' / short).write_bytes(png + b'other')
        self.store.move(note, 'new/Renamed.md')
        target = 'Renamed.assets/images/' + short
        self.assertEqual(self.store.load('new/Renamed.md')['content'], f'![]({target})\n\n![](另 一张.png)')
        self.assertEqual(self.store.resolve_image('new/Renamed.md', target)[0].read_bytes(), png)

    def test_single_note_move_archives_only_rendered_sibling_images(self):
        self.store.create('', 'new', 'folder')
        self.store.create('old', 'Note', 'note', create_parents=True, content=(
            'Before ![label|240](<接线 (一).svg> "Title") after\n\n'
            '![[./接线 (一).svg|120]]\n\n![](shared.svg)\n\n'
            '`![](code.svg)`\n\n<!-- ![](code.svg) -->\n\n```md\n![](code.svg)\n```\n'
        ))
        self.store.create('new', 'Other', 'note', content='[Shared image](../old/shared.svg)')
        self.store.create('new', 'Wiki', 'note', content='![[shared.svg]]')
        svg = b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10"><path d="M0 0h20v10z"/></svg>'
        old = self.root / 'old'
        images = old / 'Note.assets' / 'images'
        images.mkdir(parents=True)
        (images / '接线 (一).svg').write_bytes(svg + b'<!-- previous -->')
        for name in ('接线 (一).svg', 'shared.svg', 'code.svg', 'unreferenced.svg'):
            (old / name).write_bytes(svg)
        old_note = 'old/Note.md'
        self.store.move(old_note, 'old/Renamed.md')
        self.assertTrue((old / '接线 (一).svg').exists())
        self.store.move('old/Renamed.md', 'new/Renamed.md')
        moved = self.store.load('new/Renamed.md')['content']
        renamed = 'Renamed.assets/images/%E6%8E%A5%E7%BA%BF%20%28%E4%B8%80%29-2.svg'
        self.assertIn(f'Before ![label|240](<{renamed}> "Title") after', moved)
        self.assertIn(f'![[{renamed}|120]]', moved)
        self.assertIn('![](Renamed.assets/images/shared-2.svg)', moved)
        self.assertEqual(moved.count('![](code.svg)'), 3)
        target = self.root / 'new' / 'Renamed.assets' / 'images'
        self.assertEqual((target / '接线 (一)-2.svg').read_bytes(), svg)
        self.assertEqual((target / '接线 (一).svg').read_bytes(), svg + b'<!-- previous -->')
        self.assertEqual((target / 'shared-2.svg').read_bytes(), svg)
        self.assertFalse((old / '接线 (一).svg').exists())
        self.assertTrue(all((old / name).is_file() for name in ('shared.svg', 'code.svg', 'unreferenced.svg')))
        self.assertEqual(self.store.load('new/Other.md')['content'], '[Shared image](../old/shared.svg)')
        self.assertEqual(self.store.resolve_image('new/Wiki.md', 'shared.svg', syntax='wiki')[0], old / 'shared.svg')

    def test_sibling_image_archive_rolls_back_and_folder_move_keeps_layout(self):
        self.store.create('', 'new', 'folder')
        self.store.create('old', 'Note', 'note', create_parents=True, content='![](image.svg)')
        svg = b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10"/>'
        source = self.root / 'old' / 'image.svg'
        source.write_bytes(svg)
        original = self.store.atomic_text

        def fail_rewrite(path, text):
            if path.parent.name == 'new':
                self.assertFalse(source.exists())
                raise OSError('image archive rewrite failure')
            return original(path, text)

        with mock.patch.object(self.store, 'atomic_text', side_effect=fail_rewrite):
            with self.assertRaisesRegex(OSError, 'image archive rewrite failure'):
                self.store.move('old/Note.md', 'new/Note.md')
        self.assertEqual(source.read_bytes(), svg)
        self.assertFalse((self.root / 'new' / 'Note.assets').exists())
        self.assertEqual(self.store.load('old/Note.md')['content'], '![](image.svg)')
        self.store.move('old', 'moved-folder')
        self.assertEqual(self.store.load('moved-folder/Note.md')['content'], '![](image.svg)')
        self.assertEqual((self.root / 'moved-folder' / 'image.svg').read_bytes(), svg)

    def test_html_embed_is_owned_by_note_and_follows_companion(self):
        self.store.create('', 'Main', 'note')
        self.store.create('', 'Other', 'note')
        self.store.create('', 'Folder', 'folder')
        data = '<!doctype html><title>课表</title>'.encode('utf-8-sig')
        self.assertFalse((self.root / 'Main.assets').exists())
        with self.assertRaises(NotesError):
            self.store.import_html_embed('Main.md', 'not html.png', data)
        with self.assertRaises(NotesError):
            self.store.import_html_embed('Main.md', 'binary.html', b'\xff\x00')
        with self.assertRaises(NotesError):
            self.store.import_html_embed('Main.md', '../escape.html', data)
        self.assertFalse((self.root / 'Main.assets').exists())
        imported = self.store.import_html_embed('Main.md', '我的课表.htm', data)
        identity, name = imported['id'], imported['name']
        self.assertEqual((self.root / 'Main.assets' / 'html' / identity / name).read_bytes(), data)
        with self.assertRaises(NotesError):
            self.store.read_html_embed('Other.md', identity)
        with self.assertRaises(NotesError):
            self.store.read_html_embed('Main.md', '../' + identity)

        fence = f'```html-embed {identity}\n```\n'
        initial = self.store.load('Main.md')
        self.store.save('Main.md', fence, initial['revision'])
        moved = 'Folder/Renamed.md'
        self.store.move('Main.md', 'Renamed.md')
        self.store.move('Renamed.md', moved)
        self.assertEqual(self.store.load(moved)['content'], fence)
        self.assertEqual(self.store.read_html_embed(moved, identity), (name, data))
        self.store.cleanup_unused_images(moved, self.store.load(moved)['revision'])
        _, targets = self.store.trash_targets(moved)
        self.assertEqual([target.name for target in targets], ['Renamed.md', 'Renamed.assets'])
        self.assertEqual((targets[1] / 'html' / identity / name).read_bytes(), data)

    def test_case_only_note_rename_keeps_companion_assets(self):
        self.store.create("", "Topic", "note")
        image = base64.b64decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
        )
        self.store.upload_image("Topic.md", "a.png", image, "image/png")
        result = self.store.move("Topic.md", "topic.md")
        self.assertEqual(result["path"], "topic.md")
        self.assertTrue((self.root / "topic.md").is_file())
        self.assertTrue((self.root / "topic.assets" / "images").is_dir())

    def test_ambiguous_link_is_not_rewritten(self):
        self.store.create("", "Index", "note", content="[[Topic]]")
        self.store.create("one", "Topic", "note", create_parents=True)
        self.store.create("two", "Topic", "note", create_parents=True)
        result = self.store.move("one/Topic.md", "one/Renamed.md")
        self.assertTrue(result["warnings"])
        self.assertEqual(self.store.load("Index.md")["content"], "[[Topic]]")

    def test_asset_resolution_and_hidden_tree(self):
        self.store.create("", "Picture", "note")
        image = b"\x89PNG\r\n\x1a\n" + b"x" * 20
        uploaded = self.store.upload_image("Picture.md", "示例.png", image, "image/png")
        target, media_type = self.store.resolve_image("Picture.md", uploaded["path"])
        self.assertEqual(media_type, "image/png")
        self.assertEqual(target.read_bytes(), image)
        names = [entry["name"] for entry in self.store.tree()["entries"]]
        self.assertEqual(names, ["Picture"])
        with self.assertRaises(NotesError):
            self.store.resolve_image("Picture.md", "https://example.com/a.png")
        with self.assertRaises(NotesError) as caught:
            self.store.upload_image("Picture.md", "forged.png", b"not a png", "image/png")
        self.assertEqual(caught.exception.code, "invalid_image")

    def test_relative_parent_image_stays_inside_vault(self):
        self.store.create("folder", "Picture", "note", create_parents=True)
        image = b"\x89PNG\r\n\x1a\n" + b"x" * 20
        (self.root / "shared.png").write_bytes(image)
        target, media_type = self.store.resolve_image("folder/Picture.md", "../shared.png")
        self.assertEqual(target, self.root / "shared.png")
        self.assertEqual(media_type, "image/png")
        with self.assertRaises(NotesError):
            self.store.resolve_image("folder/Picture.md", "../../outside.png")

    def test_image_parenthesis_compatibility_does_not_expand_lookup(self):
        self.store.create('', 'Picture', 'note')
        folder = self.root / 'images'
        folder.mkdir()
        image = b'\x89PNG\r\n\x1a\n' + b'x' * 20
        target = folder / '电路 (1).png'
        target.write_bytes(image)
        sources = [
            r'![图](<images/电路 \(1\).png> "标题")',
            '![图](<images/电路 (1).png>)',
            '![图](images/%E7%94%B5%E8%B7%AF%20%281%29.png)',
            '![[images\\电路 (1).png|320]]',
        ]
        with mock.patch('notes_library.os.walk', side_effect=AssertionError('explicit paths must not scan directories')):
            for source in sources:
                with self.subTest(source=source):
                    parsed = notes_library._standalone_local_image_target(source)
                    resolved, _ = self.store.resolve_image('Picture.md', parsed,
                        syntax='wiki' if source.startswith('![[') else 'markdown')
                    self.assertEqual(resolved, target)
        self.assertIsNone(notes_library._standalone_local_image_target(r'![图]\(images/a.png)'))
        self.assertIsNone(notes_library._standalone_local_image_target('`![图](images/a.png)`'))
        self.assertIsNone(notes_library._standalone_local_image_target('![图](images/a.png) extra'))
        for source in ['C:/outside.png', 'file:///C:/outside.png', '../outside.png']:
            with self.subTest(source=source), self.assertRaises(NotesError) as error:
                self.store.resolve_image('Picture.md', source)
            self.assertEqual(error.exception.code, 'unsafe_path')
        with mock.patch('notes_library._is_reparse', side_effect=lambda path: Path(path) == target):
            with self.assertRaises(NotesError) as error:
                self.store.resolve_image('Picture.md', 'images/电路 (1).png')
            self.assertEqual(error.exception.code, 'unsafe_path')

    def test_escaped_image_paths_survive_cleanup_merge_rename_and_move(self):
        self.store.create('', 'Old(1)', 'note')
        folder = self.root / 'Old(1).assets' / 'images'
        folder.mkdir(parents=True)
        png = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=')
        (folder / '电路 (1).png').write_bytes(png)
        (folder / 'unused.png').write_bytes(png)
        source = r'  ![原图|320](<Old\(1\).assets/images/电路 \(1\).png> "标题")  '
        overlay = notes_library._image_text_comment([{
            'id': 'caption', 'text': '测试', 'x': .5, 'y': .5, 'size': 'md', 'color': 'white',
        }])
        selected = source.rstrip(' ') + overlay + '  '
        content = '# 示例\r\n' + selected + '\r\n' + source + '\r\n'
        saved = self.store.save('Old(1).md', content, self.store.load('Old(1).md')['revision'])
        cleaned = self.store.cleanup_unused_images('Old(1).md', saved['revision'])
        self.assertEqual(cleaned['deletedCount'], 1)
        self.assertTrue((folder / '电路 (1).png').exists())
        merged = self.store.image_text_operation('Old(1).md', content, saved['revision'], {'line': 2, 'source': selected}, png)
        line = merged['content'].splitlines()[1]
        reference = notes_library._standalone_local_image_reference(line)
        self.assertEqual(line[:reference['targetFrom']], '  ![原图|320](<')
        self.assertEqual(line[reference['targetTo']:], '> "标题")  ')
        self.assertIn(source + '\r\n', merged['content'])
        self.assertEqual(self.store.resolve_image('Old(1).md', reference['target'])[0].read_bytes(), png)
        self.store.move('Old(1).md', 'New(2).md')
        self.store.create('', 'moved', 'folder')
        self.store.move('New(2).md', 'moved/New(2).md')
        loaded = self.store.load('moved/New(2).md')['content']
        self.assertEqual(loaded.count('\r\n'), 3)
        for line in loaded.splitlines()[1:]:
            reference = notes_library._standalone_local_image_reference(line)
            self.assertIn('New%282%29.assets/', reference['target'])
            self.assertTrue(line.endswith('> "标题")  '))
            self.assertEqual(self.store.resolve_image('moved/New(2).md', reference['target'])[0].read_bytes(), png)

    def test_note_link_target_resolves_files_inside_vault_only(self):
        self.store.create("folder", "Index", "note", create_parents=True)
        attachment = self.root / "shared.pdf"
        attachment.write_bytes(b"pdf")
        self.assertEqual(
            self.store.resolve_link_target("folder/Index.md", "../shared.pdf#page=2"),
            attachment,
        )
        with self.assertRaises(NotesError):
            self.store.resolve_link_target("folder/Index.md", "../../outside.pdf")
        with self.assertRaises(NotesError):
            self.store.resolve_link_target("folder/Index.md", "https://example.com/file.pdf")

    def test_move_failure_rolls_back_note_assets_and_rewrites(self):
        self.store.create("", "Index", "note", content="[[Old]]")
        self.store.create("", "Old", "note", content="body")
        image = base64.b64decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
        )
        self.store.upload_image("Old.md", "a.png", image, "image/png")
        original_atomic = self.store.atomic_text
        calls = 0

        def fail_first_write(target, text):
            nonlocal calls
            calls += 1
            if calls == 1:
                raise OSError("simulated write failure")
            original_atomic(target, text)

        self.store.atomic_text = fail_first_write
        with self.assertRaises(OSError):
            self.store.move("Old.md", "New.md")
        self.assertTrue((self.root / "Old.md").is_file())
        self.assertTrue((self.root / "Old.assets" / "images").is_dir())
        self.assertFalse((self.root / "New.md").exists())
        self.assertEqual(self.store.load("Index.md")["content"], "[[Old]]")

    def test_trash_targets_include_companion_and_reject_root(self):
        self.store.create("folder", "A", "note", create_parents=True)
        image = b"\x89PNG\r\n\x1a\n" + b"x" * 20
        self.store.upload_image("folder/A.md", "a.png", image, "image/png")
        normalized, targets = self.store.trash_targets("folder/A.md")
        self.assertEqual(normalized, "folder/A.md")
        self.assertEqual([target.name for target in targets], ["A.md", "A.assets"])
        normalized, targets = self.store.trash_targets("folder")
        self.assertEqual(normalized, "folder")
        self.assertEqual(targets, [self.root / "folder"])
        with self.assertRaises(NotesError):
            self.store.trash_targets("")

    def test_timestamp_note_and_inline_folder_defaults_are_unique(self):
        first = self.store.create_timestamp_note("")
        second = self.store.create_timestamp_note("")
        self.assertRegex(first["path"], r"^\d{4}-\d{2}-\d{2}-\d{6}\.md$")
        self.assertNotEqual(first["path"], second["path"])
        folder = self.store.create_untitled_folder("")
        another = self.store.create_untitled_folder("")
        self.assertEqual(folder["path"], "新建文件夹")
        self.assertEqual(another["path"], "新建文件夹-2")

    def test_custom_new_note_uses_unique_name_without_changing_exact_create_or_move(self):
        first = self.store.create_unique_note("", "Ideas")
        second = self.store.create_unique_note("", "Ideas.md")
        third = self.store.create_unique_note("", "Ideas")
        self.assertEqual([first["path"], second["path"], third["path"]],
                         ["Ideas.md", "Ideas-2.md", "Ideas-3.md"])
        with self.assertRaises(NotesError) as collision:
            self.store.create("", "ideas", "note")
        self.assertEqual(collision.exception.code, "exists")
        self.store.create("", "Other", "note")
        with self.assertRaises(NotesError) as collision:
            self.store.move("Other.md", "Ideas.md")
        self.assertEqual(collision.exception.code, "exists")
        for bad in ("", "../escape", "folder/name", "CON", "trailing."):
            with self.subTest(bad=bad), self.assertRaises(NotesError):
                self.store.create_unique_note("", bad)
        note = next(entry for entry in self.store.tree()["entries"] if entry["path"] == "Ideas.md")
        self.assertIsInstance(note["createdNs"], int)
        self.assertGreater(note["createdNs"], 0)

    def test_save_move_and_image_cleanup_do_not_create_recovery(self):
        _, _, _, selected, _, content, saved = self.image_text_fixture()
        self.store.image_text_operation('Image.md', content, saved['revision'], {'line': 2, 'source': selected})
        self.store.move('Image.md', 'Moved.md')
        self.store.tree()
        self.assertFalse(self.recovery.exists())

    def test_existing_recovery_files_are_not_accessed_or_changed(self):
        _, _, _, selected, _, content, saved = self.image_text_fixture()
        bucket = self.recovery / 'legacy'
        bucket.mkdir(parents=True)
        files = {bucket / 'old.md': b'legacy snapshot', bucket / 'manifest.json': b'legacy manifest'}
        for path, raw in files.items():
            path.write_bytes(raw)
        signatures = {path: path.stat().st_mtime_ns for path in files}
        self.store.save('Image.md', content + '\nlocal edit', 'stale')
        loaded = self.store.load('Image.md')
        self.store.image_text_operation('Image.md', loaded['content'], loaded['revision'], {'line': 2, 'source': selected})
        self.store.move('Image.md', 'Moved.md')
        self.store.tree()
        for path, raw in files.items():
            self.assertEqual(path.read_bytes(), raw)
            self.assertEqual(path.stat().st_mtime_ns, signatures[path])
        self.assertEqual(set(bucket.iterdir()), set(files))

    def test_external_delete_with_active_editor_content_stays_deleted(self):
        self.store.create("", "Deleted", "note", content="one")
        loaded = self.store.load("Deleted.md")
        (self.root / "Deleted.md").unlink()
        with self.assertRaises(NotesError) as caught:
            self.store.save("Deleted.md", "local typing", loaded["revision"])
        self.assertEqual(caught.exception.status, 404)
        self.assertEqual(caught.exception.code, "not_found")
        self.assertFalse((self.root / "Deleted.md").exists())

    def test_staged_external_import_keeps_structure_and_numbers_collisions(self):
        token = self.store.begin_import("")["token"]
        self.store.upload_import_file(token, "course/A.md", "# A".encode("utf-8"))
        self.store.upload_import_file(token, "course/image.png", b"\x89PNG\r\n\x1a\n" + b"x" * 20, "image/png")
        imported = self.store.commit_import(token)
        self.assertIn("course/A.md", imported["notes"])
        self.assertTrue((self.root / "course" / "image.png").is_file())
        second = self.store.begin_import("")["token"]
        self.store.upload_import_file(second, "course/A.md", b"second")
        result = self.store.commit_import(second)
        self.assertEqual(result["items"], ["course-2"])

    def test_staged_import_enforces_total_scope_and_can_abort(self):
        token = self.store.begin_import("")["token"]
        with mock.patch.object(notes_library, "MAX_NOTE_IMPORT_BYTES", 3):
            with self.assertRaises(NotesError) as caught:
                self.store.upload_import_file(token, "A.md", b"four")
        self.assertEqual(caught.exception.code, "import_too_large")
        self.store.abort_import(token)
        self.assertFalse(any(path.name.startswith(".relatum-import-") for path in self.root.iterdir()))


if __name__ == "__main__":
    unittest.main()
