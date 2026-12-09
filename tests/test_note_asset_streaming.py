"""Note and image responses must not block other operations on the isolated library."""
import base64
import importlib
import json
import os
import tempfile
import threading
import unittest
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from unittest import mock

from notes_library import MAX_NOTE_BYTES, NotesStore


class NoteAssetStreamingTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.import_root = tempfile.TemporaryDirectory(prefix='relatum-asset-import-')
        cls.addClassCleanup(cls.import_root.cleanup)
        with mock.patch.dict(os.environ, {'RELATUM_DATA_ROOT': cls.import_root.name}):
            cls.app = importlib.import_module('app')

    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory(prefix='relatum-asset-stream-')))
        self.store = NotesStore(self.root / 'notes')
        self.addCleanup(self.store.close)
        self.store.create('中文 目录', '含图 笔记', 'note', create_parents=True)
        self.note = '中文 目录/含图 笔记.md'
        # More than two stream chunks, with a valid small PNG header.
        self.image = base64.b64decode(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
        ) + bytes(range(256)) * 2048
        uploaded = self.store.upload_image(self.note, '图片.png', self.image, 'image/png')
        self.source = uploaded['path']
        self.store.save(self.note, f'![图片]({self.source})', self.store.load(self.note)['revision'])
        self.enterContext(mock.patch.multiple(
            self.app, ROOT=self.root, NOTES_STORE=self.store, _usage_remap=mock.Mock(),
        ))
        self.server = self.app.CanvasServer(('127.0.0.1', 0), self.app.Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self.stop_server)
        self.url = f'http://127.0.0.1:{self.server.server_address[1]}'

    def stop_server(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=5)

    def asset_url(self, note, source):
        return self.url + '/api/note-asset?' + urllib.parse.urlencode({'note': note, 'src': source})

    def move(self, source, destination):
        request = urllib.request.Request(
            self.url + '/api/note-move',
            data=json.dumps({'path': source, 'destination': destination}).encode(),
            headers={'Content-Type': 'application/json'},
        )
        try:
            response = urllib.request.urlopen(request, timeout=5)
        except urllib.error.HTTPError as error:
            response = error
        with response:
            return response.status, json.load(response)

    def test_asset_layout_is_ordered_bounded_and_uses_the_note_sandbox(self):
        svg = self.store.upload_image(self.note, 'layout.svg',
            b'<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"/>', 'image/svg+xml')
        images = [{'src': source, 'syntax': 'markdown'} for source in
            (self.source, 'missing.png', '../../outside.png', svg['path'], self.source)]

        def layout(note, targets):
            request = urllib.request.Request(self.url + '/api/note-asset-layout',
                data=json.dumps({'path': note, 'images': targets}).encode(), headers={'Content-Type': 'application/json'})
            with urllib.request.urlopen(request, timeout=5) as response:
                return json.load(response)['sizes']

        self.assertEqual(layout(self.note, images), [[1, 1], None, None, [600, 400], [1, 1]])
        self.assertEqual(layout('absent.md', images), [None] * len(images))
        with self.assertRaises(urllib.error.HTTPError) as raised:
            layout(self.note, [images[0]] * 13)
        with raised.exception as response:
            self.assertEqual(response.code, 400)

    def test_note_response_does_not_block_other_reads_and_saves(self):
        original = self.store.load(self.note)
        other = self.store.create('', 'Other', 'note', content='# Other')
        note_route = '/api/note?' + urllib.parse.urlencode({'path': self.note})
        other_route = '/api/note?' + urllib.parse.urlencode({'path': other['path']})
        opened, release = threading.Event(), threading.Event()
        send_headers = self.app.Handler.end_headers

        def pause_note_response(handler):
            send_headers(handler)
            if handler.path == note_route:
                opened.set()
                release.wait(timeout=10)

        def save(path, content, revision):
            request = urllib.request.Request(
                self.url + '/api/note-save',
                data=json.dumps({'path': path, 'content': content, 'revision': revision}).encode('utf-8'),
                headers={'Content-Type': 'application/json'},
            )
            with urllib.request.urlopen(request, timeout=5) as response:
                self.assertEqual(response.status, 200)
                return json.load(response)

        with mock.patch.object(self.app.Handler, 'end_headers', pause_note_response):
            with urllib.request.urlopen(self.url + note_route, timeout=5) as pending:
                try:
                    self.assertEqual(pending.status, 200)
                    self.assertTrue(opened.wait(timeout=5), 'first response did not reach the transfer gate')
                    with urllib.request.urlopen(self.url + other_route, timeout=5) as response:
                        self.assertEqual(response.status, 200)
                        loaded = json.load(response)
                    self.assertEqual(loaded['content'], '# Other')
                    updated = save(other['path'], '# Updated other note', loaded['revision'])
                    self.assertNotEqual(updated['revision'], loaded['revision'])
                    changed = save(self.note, '# Updated first note', original['revision'])
                    self.assertNotEqual(changed['revision'], original['revision'])
                finally:
                    release.set()
                self.assertEqual(json.load(pending), original, 'the held response must return its original snapshot')

        with urllib.request.urlopen(self.url + other_route, timeout=5) as response:
            persisted = json.load(response)
        self.assertEqual(persisted['content'], '# Updated other note')
        self.assertEqual(persisted['revision'], updated['revision'])

    def stream_during_move(self, source, destination, moved_note, *, byte_range=None,
                           after_read=False, expected_error=None):
        opened, release = threading.Event(), threading.Event()
        asset_url = self.asset_url(self.note, self.source)
        asset_path = urllib.parse.urlsplit(asset_url).path + '?' + urllib.parse.urlsplit(asset_url).query
        original = self.app.Handler.end_headers

        def pause_transfer(handler):
            original(handler)
            if not after_read and handler.path == asset_path:
                opened.set()
                release.wait(timeout=10)

        original_read = self.app._NoteAssetStream.read
        target, _ = self.store.resolve_image(self.note, self.source)

        def pause_read(stream, size):
            chunk = original_read(stream, size)
            if after_read and stream.path == target and not opened.is_set():
                opened.set()
                release.wait(timeout=10)
            return chunk

        headers = {'Range': byte_range} if byte_range else {}
        with mock.patch.object(self.app.Handler, 'end_headers', pause_transfer), \
                mock.patch.object(self.app._NoteAssetStream, 'read', pause_read):
            request = urllib.request.Request(asset_url, headers=headers)
            with urllib.request.urlopen(request, timeout=5) as response:
                try:
                    self.assertTrue(opened.wait(timeout=5), 'image stream was not opened')
                    status, result = self.move(source, destination)
                    self.assertEqual(status, 500 if expected_error else 200, result)
                    if expected_error:
                        self.assertIn(expected_error, result['error'])
                    else:
                        self.assertEqual(result['path'], destination)
                finally:
                    release.set()
                expected = self.image[17:300018] if byte_range else self.image
                self.assertEqual(response.status, 206 if byte_range else 200)
                self.assertEqual(response.read(), expected, 'the original transfer must finish after the move')

        content = self.store.load(moved_note)['content']
        new_source = content.split('](', 1)[1].rsplit(')', 1)[0]
        with urllib.request.urlopen(self.asset_url(moved_note, new_source), timeout=5) as response:
            self.assertEqual(response.status, 200)
            self.assertEqual(response.read(), self.image, 'the rewritten image must load from the new path')
        self.assertFalse((self.store.root / (destination if expected_error else source)).exists())

    def test_note_rename_while_image_response_is_open(self):
        self.stream_during_move(self.note, '中文 目录/新 笔记.md', '中文 目录/新 笔记.md')

    def test_folder_move_while_image_range_response_is_open(self):
        self.stream_during_move(
            '中文 目录', '目标 目录', '目标 目录/含图 笔记.md', byte_range='bytes=17-300017',
        )

    @unittest.skipUnless(os.name == 'nt', 'Windows file sharing')
    def test_single_note_archives_sibling_image_while_its_response_is_open(self):
        self.source = '同级.png'
        sibling = self.store.root / '中文 目录' / self.source
        sibling.write_bytes(self.image)
        self.store.save(self.note, f'![图片]({self.source})', self.store.load(self.note)['revision'])
        self.store.create('', '目标', 'folder')
        self.stream_during_move(self.note, '目标/含图 笔记.md', '目标/含图 笔记.md', after_read=True)
        self.assertFalse(sibling.exists())

    @unittest.skipUnless(os.name == 'nt', 'Windows directory sharing')
    def test_note_rename_after_first_image_chunk(self):
        self.stream_during_move(
            self.note, '中文 目录/读到一半.md', '中文 目录/读到一半.md', after_read=True,
        )

    @unittest.skipUnless(os.name == 'nt', 'Windows directory sharing')
    def test_snapshot_failure_preserves_note_and_in_progress_image(self):
        def fail_copy(source, destination, length):
            destination.write(source.read(31))
            raise OSError('fixture snapshot failure')

        with mock.patch.object(self.app.shutil, 'copyfileobj', side_effect=fail_copy):
            self.stream_during_move(
                self.note, '中文 目录/不应存在.md', self.note,
                after_read=True, expected_error='fixture snapshot failure',
            )

    @unittest.skipUnless(os.name == 'nt', 'Windows directory sharing')
    def test_external_reader_still_causes_safe_rollback(self):
        target, _ = self.store.resolve_image(self.note, self.source)
        with target.open('rb'):
            self.stream_during_move(
                self.note, '中文 目录/不应存在.md', self.note, expected_error='WinError 5',
            )

    @unittest.skipUnless(os.name == 'nt', 'Windows directory sharing')
    def test_unrelated_reader_is_not_copied(self):
        self.store.create('', 'Other', 'note')
        target, _ = self.store.resolve_image(self.note, self.source)
        with self.app.NOTES_MUTATION_LOCK:
            stream = self.app._open_note_asset(target)
        try:
            with mock.patch.object(self.app.tempfile, 'TemporaryFile') as snapshot:
                status, result = self.move('Other.md', 'Renamed.md')
                self.assertEqual(status, 200, result)
                snapshot.assert_not_called()
        finally:
            stream.close()

    def test_cancelled_response_releases_image(self):
        target, media_type = self.store.resolve_image(self.note, self.source)
        with self.app.NOTES_MUTATION_LOCK:
            stream = self.app._open_note_asset(target)
        self.addCleanup(stream.close)
        handler = object.__new__(self.app.Handler)
        handler.headers = {}
        handler.send_response = mock.Mock()
        handler.send_header = mock.Mock()
        handler.end_headers = mock.Mock()
        handler.wfile = mock.Mock()
        handler.wfile.write.side_effect = BrokenPipeError('fixture cancelled transfer')
        handler._send_local_file(target, media_type, 'fixture image', opened_file=stream)
        self.assertNotIn(stream, self.app._NOTE_ASSET_STREAMS)
        closed = stream.file.closed if isinstance(stream, self.app._NoteAssetStream) else stream.closed
        self.assertTrue(closed)

    def test_cache_and_invalid_range_release_image(self):
        url = self.asset_url(self.note, self.source)
        with mock.patch.object(self.app.tempfile, 'TemporaryFile') as snapshot:
            with urllib.request.urlopen(url, timeout=5) as response:
                self.assertEqual(response.read(), self.image)
                etag = response.headers['ETag']
            snapshot.assert_not_called()
        for headers, expected in (({'If-None-Match': etag}, 304), ({'Range': 'bytes=9999999-'}, 416)):
            with self.subTest(headers=headers):
                with self.assertRaises(urllib.error.HTTPError) as caught:
                    urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=5)
                with caught.exception as response:
                    self.assertEqual(response.status, expected)
                    self.assertEqual(response.read(), b'')
        status, result = self.move(self.note, '中文 目录/已释放.md')
        self.assertEqual(status, 200, result)

    def test_image_requests_validate_owner_without_reading_markdown(self):
        second = self.store.upload_image(self.note, 'second.svg',
            b'<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"/>')
        with mock.patch.object(self.store, '_read_note_bytes', wraps=self.store._read_note_bytes) as read_note:
            for source in (self.source, second['path']):
                url = self.asset_url(self.note, source)
                with urllib.request.urlopen(url, timeout=5) as response:
                    self.assertEqual(response.status, 200)
                    etag = response.headers['ETag']
                    response.read()
                with self.assertRaises(urllib.error.HTTPError) as cached:
                    urllib.request.urlopen(urllib.request.Request(url, headers={'If-None-Match': etag}), timeout=5)
                with cached.exception as response:
                    self.assertEqual(response.status, 304)
                    self.assertEqual(response.read(), b'')

            owner = self.root / 'notes' / self.note
            with owner.open('wb') as file:
                file.truncate(MAX_NOTE_BYTES + 1)
            with self.assertRaises(urllib.error.HTTPError) as oversized:
                urllib.request.urlopen(self.asset_url(self.note, self.source), timeout=5)
            with oversized.exception as response:
                self.assertEqual(response.status, 413)
                self.assertEqual(json.load(response)['code'], 'too_large')
            owner.unlink()
            with self.assertRaises(urllib.error.HTTPError) as missing:
                urllib.request.urlopen(self.asset_url(self.note, self.source), timeout=5)
            with missing.exception as response:
                self.assertEqual(response.status, 404)
                self.assertEqual(json.load(response)['code'], 'not_found')
            read_note.assert_not_called()

    def test_svg_response_headers_also_cover_ranges_and_cache_hits(self):
        image = b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10"><path d="M0 0h20v10z"/></svg>'
        uploaded = self.store.upload_image(self.note, 'drawing.svg', image)
        url = self.asset_url(self.note, uploaded['path'])
        etag = ''
        for headers, expected in (({}, 200), ({'Range': 'bytes=0-19'}, 206),
                                  ({'If-None-Match': None}, 304), ({'Range': 'bytes=99999-'}, 416)):
            if 'If-None-Match' in headers:
                headers['If-None-Match'] = etag
            with self.subTest(status=expected):
                try:
                    response = urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=5)
                except urllib.error.HTTPError as error:
                    response = error
                with response:
                    self.assertEqual(response.status, expected)
                    self.assertEqual(response.headers['Content-Security-Policy'], "sandbox; default-src 'none'; style-src 'unsafe-inline'")
                    self.assertEqual(response.headers['X-Content-Type-Options'], 'nosniff')
                    if expected == 200:
                        etag = response.headers['ETag']
                        self.assertEqual(response.headers['Content-Type'], 'image/svg+xml')
                        self.assertEqual(response.read(), image)
                    elif expected == 206:
                        self.assertEqual(response.read(), image[:20])


if __name__ == '__main__':
    unittest.main()
