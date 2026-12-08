import codecs
import tempfile
import unittest
from pathlib import Path

from canvas_reader import MARKDOWN_SIDECAR, markdown_document
from notes_library import NotesError


class CanvasMarkdownReaderTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.path = Path(temporary.name) / 'attachment.md'
        self.sidecar = self.path.with_name(self.path.name + MARKDOWN_SIDECAR)
        self.original = codecs.BOM_UTF8 + '开头\r\n😀文段\r\n'.encode()
        self.path.write_bytes(self.original)

    @staticmethod
    def write(path, raw):
        temporary = path.with_suffix('.tmp')
        temporary.write_bytes(raw)
        temporary.replace(path)

    def load(self):
        return markdown_document(self.path, self.sidecar, None, self.write)

    def save(self, document, write=None, **changes):
        return markdown_document(self.path, self.sidecar, {**document, **changes}, write or self.write)

    def test_attachment_edit_binds_annotations_to_utf16_source_and_keeps_disk_format(self):
        original = self.load()
        value = '新' + original['content']
        marks = [{'id': 'first', 'kind': 'note', 'color': 'yellow', 'from': 4, 'to': 8, 'text': '批注'}]
        saved = self.save(original, content=value, annotations=marks)
        self.assertEqual(self.path.read_bytes(), codecs.BOM_UTF8 + value.replace('\n', '\r\n').encode())
        self.assertEqual(self.load()['annotations'], marks)
        self.assertEqual(self.save(original, content=value, annotations=marks), saved)

    def test_failed_markdown_replacement_leaves_old_projection_available(self):
        original = self.load()
        mark = {'id': 'first', 'kind': 'underline', 'color': 'blue', 'from': 0, 'to': 2}
        self.save(original, annotations=[mark])
        marked = self.load()

        def fail_source(path, data):
            if path == self.path:
                raise PermissionError('source is locked')
            self.write(path, data)

        with self.assertRaises(PermissionError):
            self.save(marked, write=fail_source, content='changed', annotations=[])
        self.assertEqual(self.path.read_bytes(), self.original)
        self.assertEqual(self.load()['annotations'], [mark])
        self.save(marked, content='changed', annotations=[])
        self.assertEqual(self.load()['content'], 'changed')
        self.assertEqual(self.load()['annotations'], [])

    def test_external_edits_and_other_readers_cannot_be_overwritten(self):
        original = self.load()
        self.save(original, annotations=[{'id': 'first', 'kind': 'highlight', 'color': 'pink', 'from': 0, 'to': 2}])
        with self.assertRaisesRegex(NotesError, '其他窗口'):
            self.save(original, content='stale edit')
        self.path.write_bytes(b'changed outside')
        fresh = self.load()
        self.assertTrue(fresh['annotationsStale'])
        self.assertEqual(fresh['annotations'], [])
        with self.assertRaisesRegex(NotesError, '其他窗口'):
            self.save(original, content='stale edit')
        self.assertEqual(self.path.read_bytes(), b'changed outside')
