"""Daily capability isolation and retry receipts; never opens real user files."""
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import app
from feature_profile import FEATURES, LaunchProfile
from desktop_preferences import managed_key


class DailyWorkspaceTests(unittest.TestCase):
    def only(self, *ids):
        return LaunchProfile({key: key in ids for key in FEATURES}, restricted=True)

    def test_daily_without_canvas(self):
        profile = self.only("daily", "daily.tasks")
        self.assertTrue(profile.has_home)
        self.assertFalse(profile.canvas_home)
        self.assertEqual(profile.workspaces, ("daily",))
        self.assertTrue(profile.resource_allowed("daily-tasks.js"))
        self.assertFalse(profile.resource_allowed("calendar.js"))
        self.assertFalse(profile.resource_allowed("focus-service.js"))
        self.assertFalse(profile.resource_allowed("ledger.js"))
        self.assertTrue(profile.write_allowed("/api/daily-create"))
        self.assertFalse(profile.write_allowed("/api/ledger-entry-create"))

    def test_empty_daily_does_not_make_a_home(self):
        profile = self.only("daily")
        self.assertTrue(profile.enabled("daily"), "parent remains enabled so its children can be selected")
        self.assertFalse(profile.workspace_available("daily"))
        self.assertFalse(profile.has_home)
        self.assertEqual(profile.workspaces, ())

    def test_image_markup_is_independent_and_has_no_write_api(self):
        profile = self.only("daily", "daily.images")
        profile.validate()
        self.assertTrue(profile.has_home)
        self.assertEqual(profile.workspaces, ("daily",))
        for name in ("image-markup-core.js", "daily-images.js", "daily-images.css"):
            self.assertTrue(profile.resource_allowed(name))
            self.assertFalse(self.only("daily", "daily.tasks").resource_allowed(name))
        for name in ("review-controls.js", "review-controls.css"):
            self.assertTrue(profile.resource_allowed(name))
            self.assertTrue(self.only("daily", "daily.tasks").resource_allowed(name))
        self.assertFalse(profile.resource_allowed("note-workspace.js"))
        self.assertFalse(profile.resource_allowed("canvas.js"))
        self.assertFalse(profile.write_allowed("/api/daily-create"))
        self.assertFalse(profile.write_allowed("/api/ledger-entry-create"))

    def test_focus_independent_from_tasks(self):
        profile = self.only("daily", "daily.focus")
        self.assertTrue(profile.resource_allowed("focus-service.js"))
        self.assertFalse(profile.api_allowed("/api/daily"))
        self.assertFalse(profile.write_allowed("/api/daily-add-minutes"))
        self.assertTrue(managed_key("daily:focusRuntime"))

    def test_focus_and_task_minutes_retry_receipts(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            with mock.patch.multiple(app, FOCUS_FILE=root / "focus.json", DAILY_FILE=root / "daily.json", DAILY_BACKUP_FILE=root / "daily.backup.json"):
                session = {"id": "daily-stable-session", "mode": "countup", "durationSec": 120, "endedAt": "2026-10-25T10:00:00Z"}
                app.append_focus_session(session)
                focus = app.append_focus_session(session)
                self.assertEqual(len(focus["sessions"]), 1)
                daily = app.daily_create({"name": "读书"})
                task_id = daily["tasks"][0]["id"]
                request = {"id": task_id, "minutes": 2, "requestId": session["id"]}
                app.daily_add_minutes(request)
                payload = app.daily_add_minutes(request)
                self.assertEqual(payload["tasks"][0]["totalMinutes"], 2)
                self.assertNotIn("focusMinuteRequests", payload["tasks"][0])

    def test_lightweight_read_projections_match_full_payloads(self):
        data = {"date": "2026-10-25", "groups": [], "tasks": [{
            "id": "task", "name": "读书", "doneDates": ["2026-10-25"], "minutesByDate": {"2026-10-25": 20},
        }]}
        full = app.daily_public_payload(data)
        summary = app.daily_public_payload(data, include_history=False)
        self.assertEqual({**summary["tasks"][0], **app.daily_task_history(data["tasks"][0])}, full["tasks"][0])
        self.assertNotIn("doneDates", summary["tasks"][0])
        self.assertNotIn("minutesByDate", summary["tasks"][0])

        with mock.patch.multiple(app, load_focus=mock.Mock(return_value={}),
                                 study_activity_records=mock.Mock(return_value=({}, [])),
                                 diary_index=mock.Mock(return_value=[]), canvas_activity_snapshot=mock.Mock(return_value={}),
                                 load_daily=mock.Mock(return_value=data), load_countdown=mock.Mock(return_value=None),
                                 load_diary=mock.Mock(return_value=None)):
            args = (2026, 10, "2026-10-25")
            full = app.calendar_payload(*args)
            app.load_diary.reset_mock()
            app.load_countdown.reset_mock()
            month = app.calendar_payload(*args, view="month")
            self.assertEqual(month, {key: full[key] for key in ("year", "month", "today", "days")})
            app.load_diary.assert_not_called()
            app.load_countdown.assert_not_called()
            app.diary_index.reset_mock()
            self.assertEqual(app.calendar_payload(*args, view="day"), {"today": full["today"], "day": full["day"]})
            app.diary_index.assert_not_called()
            app.load_countdown.assert_not_called()

if __name__ == "__main__":
    unittest.main()
