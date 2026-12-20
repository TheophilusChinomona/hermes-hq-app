"""Offline checks for the daily upstream watcher. Run with python3 -B tests/hermes-upstream-audit.py."""

from contextlib import redirect_stdout
import importlib.util
import io
import json
from pathlib import Path
import unittest
from unittest.mock import patch

script = Path(__file__).resolve().parents[1] / "scripts" / "hermes-upstream-audit.py"
spec = importlib.util.spec_from_file_location("audit", script)
audit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(audit)


class UpstreamAuditTests(unittest.TestCase):
    def check_release(self, latest, references, **flags):
        release = {"tag_name": latest, "draft": False, "prerelease": False, **flags}
        with patch.object(audit.urllib.request, "urlopen", return_value=io.BytesIO(json.dumps(release).encode())), \
             patch.object(audit, "git", return_value=references), redirect_stdout(io.StringIO()):
            return audit.check_latest("v1.0.8", "commit")

    def test_current_release_checks_annotated_and_lightweight_tags(self):
        tag, revision = audit.baseline()
        self.assertTrue(audit.version(tag))
        self.assertEqual(len(revision), 40)
        self.assertEqual(self.check_release("v1.0.8", "tag refs/tags/v1.0.8\ncommit refs/tags/v1.0.8^{}"), 0)
        self.assertEqual(self.check_release("v1.0.8", "commit refs/tags/v1.0.8"), 0)

    def test_new_release_triggers_review(self):
        self.assertEqual(self.check_release("v1.0.10", "commit refs/tags/v1.0.8"), 2)

    def test_unverified_results_cannot_report_current(self):
        for refs in ("", "other refs/tags/v1.0.8"):
            with self.assertRaises(ValueError):
                self.check_release("v1.0.8", refs)
        for tag in ("v1.0.7", "v1.1.0-rc1"):
            with self.assertRaises(ValueError):
                self.check_release(tag, "commit refs/tags/v1.0.8")
        with self.assertRaises(ValueError):
            self.check_release("v1.1.0", "commit refs/tags/v1.0.8", prerelease=True)

    def test_diff_distinguishes_payload_changes_and_new_events(self):
        previous = {"chat": "OldPayload", "other": "Other"}
        current = audit.events("export interface BackendGatewayEventMap {\n  'chat': NewPayload\n  'added': New\n}")
        self.assertEqual(audit.changes(previous, current),
                         {"added": ["added"], "removed": ["other"], "changed": ["chat"]})


if __name__ == "__main__":
    unittest.main()
