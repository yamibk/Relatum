"""Launcher preferences, dependency and server boundaries; all data is temporary."""
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import feature_profile as features
from launcher import launch_command
import launcher


class FeatureProfileTests(unittest.TestCase):
    def only(self, *keys):
        return features.LaunchProfile({key: key in keys for key in features.FEATURES}, restricted=True)

    def test_parent_retains_child_and_direct_default_is_full(self):
        profile = features.LaunchProfile({"canvas": False}, restricted=True)
        self.assertTrue(profile.choices["canvas.editor"])
        self.assertFalse(profile.enabled("editor.ai"))
        self.assertFalse(profile.canvas_home)
        self.assertTrue(features.FULL_PROFILE.enabled("editor.ai"))

    def test_research_labels_have_lightweight_offline_markdown(self):
        profile = self.only('research')
        self.assertTrue(profile.resource_allowed('assets/markdown.js'))
        self.assertTrue(profile.resource_allowed('assets/vendor/mathjax/tex-mml-chtml.js'))

    def test_preload_is_optional_without_changing_workspaces_or_permissions(self):
        profile = features.LaunchProfile({'runtime.preload': False}, restricted=True)
        normal = features.LaunchProfile(restricted=True)
        restored = features.LaunchProfile.decode(profile.encode())
        self.assertFalse(restored.enabled('runtime.preload'))
        self.assertEqual(profile.workspaces, normal.workspaces)
        self.assertEqual(profile.session_key, normal.session_key)
        self.assertTrue(profile.resource_allowed('assets/note-workspace.js'))
        self.assertTrue(profile.write_allowed('/api/save'))
        with self.assertRaises(features.ProfileError):
            self.only('runtime.preload').validate()

    def test_save_restore_corruption_and_new_default(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            profile, warning = features.read_preferences(root)
            self.assertFalse(warning)
            self.assertTrue(all(profile.choices.values()))
            profile.choices["canvas"] = False
            features.save_preferences(root, profile)
            restored, _ = features.read_preferences(root)
            self.assertFalse(restored.choices["canvas"])
            self.assertTrue(restored.choices["canvas.editor"])
            with patch.dict(features.FEATURES, {"future": {"id": "future"}}):
                restored, _ = features.read_preferences(root)
                self.assertTrue(restored.enabled("future"))
            config = root / "data" / features.PROFILE_FILENAME
            config.write_text("{broken", encoding="utf8")
            restored, warning = features.read_preferences(root)
            self.assertTrue(warning)
            self.assertTrue(all(restored.choices.values()))
            self.assertEqual(config.read_text(encoding="utf8"), "{broken")
            self.assertFalse(list(config.parent.glob("*.tmp")))

    def test_invalid_handoff_stops(self):
        for raw in ("bad", "[]", '{"version":2,"features":{}}', '{"version":true,"features":{}}', '{"version":1,"features":{"notes":"yes"}}'):
            with self.subTest(raw=raw), self.assertRaises(features.ProfileError):
                features.LaunchProfile.decode(raw)
        with self.assertRaises(features.ProfileError):
            features.LaunchProfile.decode(self.only().encode())

    def test_launcher_setting_and_quick_launch(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            self.assertFalse(features.read_launcher_settings(root)["skipSelection"])
            profile = self.only("notes")
            features.save_preferences(root, profile)
            with patch.object(launcher.subprocess, "Popen") as spawn:
                self.assertIsNone(launcher.quick_launch(root))
                features.save_launcher_settings(root, True)
                command = launcher.quick_launch(root)
                spawn.assert_not_called()
                handoff = features.LaunchProfile.decode(command[command.index(features.HANDOFF_ARGUMENT) + 1])
                self.assertTrue(handoff.enabled("notes"))
                self.assertFalse(handoff.enabled("canvas.editor"))
                features.save_launcher_settings(root, False)
                self.assertIsNone(launcher.quick_launch(root))
                features.save_launcher_settings(root, True)
                (root / "data" / features.PROFILE_FILENAME).write_text("bad", encoding="utf8")
                self.assertIsNone(launcher.quick_launch(root))
                spawn.assert_not_called()
            target = root / "data" / features.LAUNCHER_SETTINGS_FILENAME
            for raw in ("bad", "[]", '{"version":true,"skipSelection":true}', '{"version":1,"skipSelection":"yes"}'):
                target.write_text(raw, encoding="utf8")
                self.assertFalse(features.read_launcher_settings(root)["skipSelection"])
            self.assertFalse(list(target.parent.glob("*.tmp")))

    def test_editor_quick_launch_and_existing_instance(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            file = root / "test.canvas"
            file.write_text('{"nodes":[],"edges":[]}', encoding="utf8")
            features.save_preferences(root, self.only("canvas", "canvas.editor"), str(file))
            features.save_launcher_settings(root, True)
            with patch.object(launcher.subprocess, "Popen") as spawn:
                self.assertEqual(launcher.quick_launch(root)[-1], str(file.resolve()))
                file.unlink()
                self.assertIsNone(launcher.quick_launch(root))
                spawn.assert_not_called()
            features.save_preferences(root, self.only("notes"))
            with patch.object(launcher.subprocess, "Popen") as spawn:
                self.assertTrue(features.LaunchProfile.decode(launcher.quick_launch(root)[1]).restricted)
                spawn.assert_not_called()

    def test_quick_main_enters_desktop_in_process(self):
        import desktop
        with tempfile.TemporaryDirectory() as directory, patch.object(launcher, "launcher_root", return_value=Path(directory)), patch.object(launcher.sys, "argv", ["launcher.py"]), patch.object(desktop, "main", return_value=7) as main, patch.object(launcher.subprocess, "Popen") as spawn:
            features.save_preferences(Path(directory), self.only("notes"))
            features.save_launcher_settings(Path(directory), True)
            self.assertEqual(launcher.main(), 7)
            self.assertTrue(features.LaunchProfile.decode(launcher.sys.argv[2]).restricted)
            main.assert_called_once_with()
            spawn.assert_not_called()

    def test_desktop_setting_persists_without_changing_features(self):
        import desktop
        with tempfile.TemporaryDirectory() as directory, patch.object(desktop.app, "ROOT", Path(directory)):
            root = Path(directory)
            features.save_preferences(root, self.only("notes"))
            original = (root / "data" / features.PROFILE_FILENAME).read_bytes()
            bridge = desktop.DesktopBridge()
            self.assertFalse(bridge.get_launcher_settings()["skipSelection"])
            self.assertTrue(bridge.set_launcher_skip_selection(True)["skipSelection"])
            self.assertTrue(desktop.DesktopBridge().get_launcher_settings()["skipSelection"])
            self.assertEqual(original, (root / "data" / features.PROFILE_FILENAME).read_bytes())
            with self.assertRaises(features.ProfileError):
                bridge.set_launcher_skip_selection("yes")
            self.assertFalse(bridge.set_launcher_skip_selection(False)["skipSelection"])

    def test_invalid_catalog_dependencies_stop(self):
        workspaces = [{"id": "a", "label": ["a", "A"], "panel": "a"}]
        with self.assertRaisesRegex(features.ProfileError, "形成循环"):
            features.validate_catalog({"version": 1, "features": [{"id": "a", "parent": "a"}], "workspaces": workspaces})
        with self.assertRaisesRegex(features.ProfileError, "依赖不存在"):
            features.validate_catalog({"version": 1, "features": [{"id": "a", "requires": ["missing"]}], "workspaces": workspaces})

    def test_workspace_catalog_bootstrap_and_shared_settings(self):
        profile = self.only("research")
        payload = json.loads(profile.bootstrap().split("Object.freeze(", 1)[1].split(");</script>", 1)[0])
        self.assertEqual(payload["workspaces"], features.WORKSPACES)
        self.assertEqual(tuple(item["id"] for item in payload["workspaces"]), features.WORKSPACE_IDS)
        for resource in ("settings-dialog.js", "settings-dialog.css", "settings-order-list.js", "global-settings.js", "global-settings.css", "start-shell.js",
                         "start-appearance.js", "start-appearance.css"):
            self.assertTrue(profile.resource_allowed(resource), resource)
        self.assertFalse(profile.resource_allowed("note-workspace.js"))
        self.assertFalse(profile.write_allowed("/api/note-save"))

    def test_editor_only_requires_real_canvas(self):
        profile = self.only("canvas", "canvas.editor")
        self.assertFalse(profile.has_home)
        with self.assertRaises(features.ProfileError):
            launch_command(profile)
        with tempfile.TemporaryDirectory() as directory:
            file = Path(directory) / "a.canvas"
            file.write_text('{"nodes":[],"edges":[]}', encoding="utf8")
            command = launch_command(profile, str(file))
            self.assertEqual(command[-1], str(file.resolve()))
            self.assertIn(features.HANDOFF_ARGUMENT, command)
            with self.assertRaises(features.ProfileError):
                launch_command(self.only("notes"), str(file))
        self.assertFalse(profile.resource_allowed("index.html"))
        for resource in ("settings-dialog.js", "settings-dialog.css"):
            self.assertTrue(profile.resource_allowed(resource), resource)

    def test_html_omits_feature_dom_and_keeps_independent_activity(self):
        source = (features.RESOURCE_ROOT / "assets" / "index.html").read_text(encoding="utf8")
        profile = self.only("canvas", "canvas.activity")
        html = features.render_html(source, profile, "index.html")
        self.assertIn('src="study-activity.js"', html)
        for resource in ('start-navigation.js', 'start-spine.js'):
            self.assertTrue(profile.resource_allowed(resource))
            self.assertIn('src="' + resource + '"', html)
            self.assertLess(html.index('src="' + resource + '"'), html.index('src="start.js"'))
        self.assertNotIn('src="study.js"', html)
        self.assertIn('data-role="cadence-view"', html)
        self.assertNotIn('data-role="study-view"', html)
        self.assertNotIn('data-start-workspace-panel="notes"', html)
        self.assertFalse(profile.resource_allowed("research/research-workspace.js"))
        self.assertFalse(profile.resource_allowed("editor.html"))
        self.assertFalse(profile.api_allowed("/api/note"))
        self.assertTrue(profile.api_allowed("/api/study-activity"))
        self.assertFalse(profile.write_allowed("/api/study-task-update"))
        self.assertFalse(profile.write_allowed("/api/note-save"))

    def test_review_controls_are_available_to_home_and_editor_settings(self):
        source = (features.RESOURCE_ROOT / "assets" / "index.html").read_text(encoding="utf8")
        review = self.only('canvas', 'canvas.review')
        other = self.only('canvas', 'canvas.library')
        editor = self.only('canvas', 'canvas.editor')
        html = features.render_html(source, review, 'index.html')
        self.assertLess(html.index('src="review-controls.js"'), html.index('src="review.js"'))
        for resource in ('review-controls.js', 'review-controls.css'):
            self.assertTrue(review.resource_allowed(resource))
            self.assertTrue(other.resource_allowed(resource))
            self.assertTrue(editor.resource_allowed(resource))
            self.assertNotIn(resource, features.render_html(source, other, 'index.html'))

    def test_notes_can_load_shared_choices_without_ai_or_review(self):
        enabled = self.only('notes', 'notes.ai')
        disabled = self.only('notes')
        source = (features.RESOURCE_ROOT / 'assets' / 'index.html').read_text(encoding='utf8')
        cold_html = features.render_html(source, enabled, 'index.html')
        for name in ('review-controls.js', 'review-controls.css'):
            self.assertTrue(enabled.resource_allowed(name))
            self.assertTrue(disabled.resource_allowed(name), 'note themes and extensions also use shared choices')
            self.assertNotIn(name, cold_html, 'shared controls load on demand without review')
        for name in ('note-ai.js', 'note-ai.css'):
            self.assertTrue(enabled.resource_allowed(name))
            self.assertFalse(disabled.resource_allowed(name))
            self.assertNotIn(name, cold_html, 'shared control resources load only when AI is requested')
        for name in ('review.js', 'review-import.js', 'review-import-worker.js'):
            self.assertFalse(enabled.resource_allowed(name))
        self.assertFalse(enabled.write_allowed('/api/review-import'))

    def test_note_theme_resources_follow_notes(self):
        notes, other = self.only('notes'), self.only('canvas', 'canvas.library')
        source = (features.RESOURCE_ROOT / 'assets' / 'index.html').read_text(encoding='utf8')
        for name in ('note-theme.js', 'note-theme.css', 'fonts/source-serif-4-regular.woff2', 'fonts/source-serif-4-italic.woff2',
                     'fonts/inter-variable.woff2', 'fonts/inter-variable-italic.woff2'):
            self.assertTrue(notes.resource_allowed(name), name)
            self.assertFalse(other.resource_allowed(name), name)
        html = features.render_html(source, notes, 'index.html')
        self.assertLess(html.index('src="note-theme.js"'), html.index('href="styles.css"'))
        self.assertNotIn('note-theme.js', features.render_html(source, other, 'index.html'))

    def test_notes_only_uses_shared_shell(self):
        source = (features.RESOURCE_ROOT / "assets" / "index.html").read_text(encoding="utf8")
        html = features.render_html(source, self.only("notes"), "index.html")
        self.assertIn('src="start-shell.js"', html)
        self.assertNotIn('src="start.js"', html)
        self.assertNotIn('src="start-navigation.js"', html)
        self.assertNotIn('src="start-spine.js"', html)
        self.assertNotIn('data-start-workspace-panel="canvas"', html)

    def test_note_graph_child_and_independent_shared_runtime(self):
        source = (features.RESOURCE_ROOT / "assets" / "index.html").read_text(encoding="utf8")
        legacy = features.LaunchProfile.decode('{"version":1,"features":{"notes":true}}')
        self.assertTrue(legacy.enabled('notes.graph'), 'old choices retain the new default')
        profile = self.only('notes')
        html = features.render_html(source, profile, 'index.html')
        for marker in ('data-note-action="toggle-graph"', 'id="note-graph-panel"',
                       'data-role="note-graph-spacing"', 'data-role="note-graph-preload"'):
            self.assertNotIn(marker, html)
        for script in ('note-graph.js', 'graph-engine.js', 'graph-gl.js'):
            self.assertFalse(profile.resource_allowed(script))
        for keys in (('notes', 'notes.graph'), ('canvas', 'canvas.editor', 'editor.graph'),
                     ('canvas', 'canvas.activity'), ('career',)):
            enabled = self.only(*keys)
            self.assertTrue(enabled.resource_allowed('graph-engine.js'))
            self.assertTrue(enabled.resource_allowed('graph-gl.js'))
            self.assertEqual(enabled.resource_allowed('note-graph.js'), 'notes.graph' in keys)
        profile.choices['notes.graph'] = True
        profile.choices['notes'] = False
        self.assertFalse(profile.enabled('notes.graph'))

    def test_note_mermaid_resources_and_legacy_defaults(self):
        legacy = features.LaunchProfile.decode('{"version":1,"features":{"notes":true}}')
        self.assertTrue(legacy.enabled('notes.mermaid'))
        resources = ('note-mermaid.js', 'note-mermaid-worker.js', 'note-mermaid.css', 'vendor/pele/pele.global.js',
                     'vendor/pele/LICENSE', 'vendor/pele/README.md')
        for keys in (('notes',), ('notes', 'notes.mermaid'), ('notes.mermaid',),
                     ('canvas', 'canvas.editor'), ('notes', 'canvas', 'canvas.quicknotes')):
            profile = self.only(*keys)
            for resource in resources:
                self.assertEqual(profile.resource_allowed(resource),
                                 'canvas.editor' in keys or ('notes' in keys and 'notes.mermaid' in keys))
            self.assertEqual(profile.resource_allowed('mermaid-renderer.js'),
                             'canvas.editor' in keys or 'canvas.quicknotes' in keys)
        profile = self.only('notes', 'notes.mermaid')
        self.assertEqual(profile.session_key, self.only('notes').session_key)
        self.assertEqual(profile.payload()['version'], 1)

    def test_note_quiz_resources_defaults_and_independence(self):
        legacy = features.LaunchProfile.decode('{"version":1,"features":{"notes":true}}')
        self.assertTrue(legacy.enabled('notes.quiz'))
        for keys in (('notes',), ('notes', 'notes.quiz'), ('notes.quiz',),
                     ('notes', 'notes.graph', 'notes.mermaid', 'notes.canvas'), ('canvas', 'canvas.editor')):
            profile = self.only(*keys)
            for resource in ('note-quiz-core.js', 'note-quiz.js', 'note-quiz.css'):
                self.assertEqual(profile.resource_allowed(resource), 'notes' in keys and 'notes.quiz' in keys)
        profile = self.only('notes', 'notes.quiz')
        self.assertEqual(profile.session_key, self.only('notes').session_key)
        self.assertFalse(profile.enabled('notes.graph'))
        self.assertFalse(profile.enabled('notes.mermaid'))
        self.assertFalse(profile.enabled('notes.canvas'))

    def test_tree_and_study_share_goal_tree_model(self):
        source = (features.RESOURCE_ROOT / "assets" / "index.html").read_text(encoding="utf8")
        for name, keys in (("tree", ("canvas", "canvas.tree")), ("study", ("canvas", "canvas.study")), ("neither", ("notes",))):
            with self.subTest(name=name):
                profile = self.only(*keys)
                html = features.render_html(source, profile, "index.html")
                model = 'src="study-goal-tree.js"'
                expected = name != "neither"
                self.assertEqual(profile.resource_allowed("study-goal-tree.js"), expected)
                self.assertEqual(model in html, expected)
                for resource in ("study.js", "study-route.js"):
                    self.assertEqual(profile.resource_allowed(resource), name == "study")
                    self.assertEqual(f'src="{resource}"' in html, name == "study")
                self.assertEqual('src="tree-page.js"' in html, name == "tree")
                if name == "tree":
                    self.assertLess(html.index(model), html.index('src="tree-page.js"'))
                    self.assertTrue(profile.api_allowed("/api/tree-page"))
                    self.assertTrue(profile.write_allowed("/api/tree-page-command"))
                    self.assertFalse(profile.write_allowed("/api/study-task-update"))
                elif name == "study":
                    self.assertLess(html.index(model), html.index('src="study-route.js"'))

    def test_full_launch_cannot_reuse_restricted_window(self):
        from desktop import DesktopActivationRouter
        router = DesktopActivationRouter(self.only("notes"))
        self.assertEqual(router.handle({"file": ""})["status"], "restricted-session")


if __name__ == "__main__":
    unittest.main()
