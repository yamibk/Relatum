"""Exercise large canvas saves through the real HTTP routes with isolated data."""

import json
import unittest
from pathlib import Path
from unittest import mock
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import Request, urlopen

import app
from tests.usage_v2_test_support import IsolatedUsage


class CanvasLargeSaveTests(unittest.TestCase):
    def setUp(self):
        self.fixture = self.enterContext(IsolatedUsage())
        self.path = self.fixture.canvases / "手写.canvas"
        self.data = {
            "version": 2,
            "nodes": [{"id": "a", "kind": "card", "text": "中文\n换行\r\n𠮷"}],
            "edges": [],
        }

    def save(self, data, *, length=None, path=None):
        wire = json.dumps(
            {"path": str(path or self.path), "data": data},
            ensure_ascii=False,
            separators=(",", ":"),
        ).encode("utf-8")
        if length is not None:
            # JSON whitespace controls Content-Length without changing the document.
            self.assertLessEqual(len(wire), length)
            wire = wire.ljust(length)
        request = Request(
            self.fixture.url + "/api/save", data=wire,
            headers={"Content-Type": "application/json"},
        )
        try:
            with urlopen(request, timeout=20) as response:
                return response.status, json.load(response)
        except HTTPError as error:
            with error:
                return error.code, json.load(error)

    def assert_reopens(self, expected, saved):
        status, result = self.fixture.request("/api/load?path=" + quote(str(self.path)))
        self.assertEqual(status, 200)
        self.assertEqual(Path(saved["path"]), self.path)
        self.assertEqual(saved["orphanCount"], 0)
        self.assertEqual(saved["orphanAnnotationCount"], 0)
        self.assertEqual(result["canvasActivity"], saved["canvasActivity"])
        self.assertEqual(result["data"], {**expected, "updatedAt": saved["savedAt"]})

    def test_request_bytes_control_format_even_after_a_large_file(self):
        limit = app.LARGE_JSON_BODY_BYTES
        self.path.write_bytes(json.dumps(self.data).encode().ljust(limit + 1))
        status, saved = self.save(self.data, length=limit)
        self.assertEqual(status, 200)
        expected = {**self.data, "updatedAt": saved["savedAt"]}
        self.assertEqual(self.path.read_text(encoding="utf-8"),
                         json.dumps(expected, ensure_ascii=False, indent=2))

        status, saved = self.save(self.data, length=limit + 1)
        self.assertEqual(status, 200)
        expected = {**self.data, "updatedAt": saved["savedAt"]}
        self.assertEqual(self.path.read_bytes(),
                         json.dumps(expected, ensure_ascii=False, separators=(",", ":")).encode())
        self.assert_reopens(self.data, saved)
        self.assertEqual(self.fixture.store.snapshot()["events"], [])

        outside = self.fixture.root / "unauthorized.canvas"
        self.assertEqual(self.save(self.data, length=limit + 1, path=outside)[0], 403)
        self.assertFalse(outside.exists())

    def test_compact_round_trip_preserves_mixed_points_and_extension_fields(self):
        batch_size = 2048
        points = [
            {"y": -index / 4, "x": index + 0.125, "p": 0.5, "tilt": 0.25}
            for index in range(2 * batch_size)
        ]
        points.extend([
            [8, 9, 0.4, 0.7, "旧点"],
            {"x": 1, "y": 2, "custom": {"笔头": ["对齐\r保留", None, False]}},
            {"x": 10, "y": 11},
        ])
        data = {**self.data, "ink": {
            "strokes": [
                {"id": "笔一", "points": points, "custom": ["末尾", 0]},
                {"points": []},
                {"points": {"custom": "历史数据"}},
                ["扩展笔画"],
            ],
            "arrows": [{"start": {"x": 1, "y": 2}, "end": {"x": 3, "y": 4}}],
        }, "extension": {"文字": "制表\t引号\"斜杠\\", "points": [[0, 1]]}}
        status, saved = self.save(data, length=app.LARGE_JSON_BODY_BYTES + 1)
        self.assertEqual(status, 200)
        expected = {**data, "updatedAt": saved["savedAt"]}
        self.assertEqual(self.path.read_bytes(),
                         json.dumps(expected, ensure_ascii=False, separators=(",", ":")).encode())
        self.assert_reopens(data, saved)

    def test_interrupted_write_and_failed_replace_keep_last_good_file(self):
        self.path.write_text(json.dumps(self.data), encoding="utf-8")
        before = self.path.read_bytes()
        changed = {**self.data, "extension": "未完成"}
        large_length = app.LARGE_JSON_BODY_BYTES + 1
        temp_paths = []
        replace = app.os.replace

        def interrupt_write(stream, data):
            temp_paths.append(Path(stream.name))
            stream.write('{"partial":')
            raise OSError("injected write failure")

        def fail_replace(source, destination):
            if destination == self.path:
                temp_paths.append(source)
                raise OSError("injected replace failure")
            replace(source, destination)

        for injected, reason in [
            (mock.patch.object(app, "_write_compact_canvas_json", interrupt_write), "write"),
            (mock.patch.object(app.os, "replace", fail_replace), "replace"),
        ]:
            with injected:
                status, result = self.save(changed, length=large_length)
            self.assertEqual(status, 500)
            self.assertIn("injected " + reason, result["error"])
            self.assertEqual(self.path.read_bytes(), before)
            self.assertEqual(list(self.path.parent.glob(".relatum-*.tmp")), [])
        self.assertEqual([temp.parent for temp in temp_paths], [self.path.parent] * 2)
        self.assertEqual(self.fixture.store.snapshot()["events"], [])

        first = {**self.data, "extension": "自动保存一"}
        last = {**self.data, "extension": "自动保存二"}
        self.assertEqual(self.save(first, length=large_length)[0], 200)
        status, saved = self.save(last, length=large_length)
        self.assertEqual(status, 200)
        self.assert_reopens(last, saved)
        self.assertEqual(list(self.path.parent.glob(".relatum-*.tmp")), [])


if __name__ == "__main__":
    unittest.main()
