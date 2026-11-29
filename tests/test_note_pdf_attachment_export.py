import os
import sys
import tempfile
import unittest
import uuid
from importlib.util import find_spec
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import note_pdf_annotations as annotations
from note_pdf import NotePdfExport, _copy_pdf_source
from notes_library import NotesStore


class SavePdfAttachmentTests(unittest.TestCase):
    def setUp(self):
        import app

        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.store = NotesStore(self.root / 'notes')
        self.addCleanup(self.store.close)
        self.enterContext(mock.patch.multiple(app, ROOT=self.root, NOTES_STORE=self.store))
        self.enterContext(mock.patch.dict(sys.modules, {'webview': SimpleNamespace(SAVE_DIALOG=7)}))
        self.enterContext(mock.patch('note_database._downloads_directory', return_value=self.root))
        self.store.create('', 'Test.md', 'note')
        self.source = b'%PDF-1.7\nFixture'
        self.identity, self.target = self.import_pdf(self.source, 'Source.pdf')
        self.version = annotations.asset_revision(self.target.stat())
        self.destination = self.root / 'Output.pdf'
        self.owner = mock.Mock()
        self.owner.create_file_dialog.return_value = [str(self.destination)]
        self.pdf = NotePdfExport('', self.store, mermaid=False)

    def import_pdf(self, source, name):
        saved = self.store.import_pdf_embed('Test.md', name, BytesIO(source), self.store.load('Test.md')['revision'])
        return saved['id'], self.store.resolve_pdf_embed('Test.md', saved['id'])

    def save(self, mode='original', revision=None):
        return self.pdf.save_attachment(self.owner, 'Test.md', self.identity, 'embed', self.version, mode, revision, 'en')

    def store_note_mark(self):
        sidecar = self.target.with_name(annotations.FILENAME)
        mark = {'kind': 'note', 'id': str(uuid.uuid4()), 'page': 1, 'color': '#f4b740',
                'point': [50, 50], 'text': '中文便签'}
        return annotations.save(sidecar, annotations.read(sidecar),
                                annotations.fingerprint(self.target, self.version),
                                {'revision': None, 'upsert': [mark], 'remove': []}, self.store.atomic_bytes)

    def test_no_annotations_copies_original_bytes_without_writer(self):
        self.assertEqual(self.save('annotated'), {'status': 'saved', 'name': self.destination.name})
        self.assertEqual(self.destination.read_bytes(), self.source)
        self.assertEqual(self.owner.create_file_dialog.call_args.kwargs['save_filename'], 'Source (annotated).pdf')

    def test_original_and_annotations_are_checked_again_after_dialog(self):
        self.destination.write_bytes(b'previous output')

        def change_annotations(*args, **kwargs):
            self.store_note_mark()
            return [str(self.destination)]

        self.owner.create_file_dialog.side_effect = change_annotations
        self.assertEqual(self.save('annotated')['code'], 'annotation_conflict')
        self.assertEqual(self.destination.read_bytes(), b'previous output')

        def change_pdf(*args, **kwargs):
            self.target.write_bytes(self.source + b' changed while picking')
            return [str(self.destination)]

        self.owner.create_file_dialog.side_effect = change_pdf
        self.assertEqual(self.save()['code'], 'pdf_changed')
        self.assertEqual(self.destination.read_bytes(), b'previous output')
        self.assertFalse(list(self.root.glob('.relatum-pdf-*')))

    def test_copy_failure_and_destination_changes_preserve_existing_files(self):
        self.destination.write_bytes(b'previous output')
        with mock.patch('note_pdf.shutil.copyfileobj', side_effect=PermissionError('disk write rejected')), \
                self.assertLogs('note_pdf', 'ERROR'):
            self.assertEqual(self.save()['code'], 'write_failed')
        self.assertEqual(self.destination.read_bytes(), b'previous output')

        def change_destination(*args):
            _copy_pdf_source(*args)
            self.destination.write_bytes(b'external update')

        with mock.patch('note_pdf._copy_pdf_source', side_effect=change_destination):
            self.assertEqual(self.save()['code'], 'destination-changed')
        self.assertEqual(self.destination.read_bytes(), b'external update')
        self.assertFalse(list(self.root.glob('.relatum-pdf-*')))

    def test_second_save_is_busy_and_first_can_be_cancelled(self):
        def choose(*args, **kwargs):
            self.assertEqual(self.save('annotated'), {'status': 'busy'})
            return None

        self.owner.create_file_dialog.side_effect = choose
        self.assertEqual(self.save(), {'status': 'cancelled'})
        self.assertFalse(self.destination.exists())
        self.owner.create_file_dialog.side_effect = None
        self.assertEqual(self.save()['status'], 'saved')

    @unittest.skipUnless(find_spec('pypdf'), 'requires the desktop PDF writer')
    def test_encrypted_pdf_with_annotations_can_only_be_copied(self):
        from pypdf import PdfWriter

        pdf = PdfWriter()
        pdf.add_blank_page(200, 200)
        pdf.encrypt('', 'owner_password', algorithm='RC4-128')
        data = BytesIO()
        pdf.write(data)
        self.identity, self.target = self.import_pdf(data.getvalue(), 'Encrypted.pdf')
        self.version = annotations.asset_revision(self.target.stat())
        marks = self.store_note_mark()
        self.assertEqual(self.save('annotated', marks['revision'])['code'], 'encrypted_pdf')
        self.assertFalse(self.destination.exists())
        self.assertEqual(self.save()['status'], 'saved')
        self.assertEqual(self.destination.read_bytes(), data.getvalue())

    def test_hard_link_to_source_is_rejected(self):
        try:
            os.link(self.target, self.destination)
        except OSError as error:
            self.skipTest(f'Hard links unavailable: {error}')
        self.assertEqual(self.save()['code'], 'source_destination')
        self.assertEqual(self.target.read_bytes(), self.source)
