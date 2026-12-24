"""Offline checks for the daily upstream watcher. Run with python3 -B tests/hermes-upstream-audit.py."""

from contextlib import redirect_stdout
import importlib.util
import io
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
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

    def test_routes_include_calls_and_decorators_that_continue(self):
        routes = audit.routes_in("\n".join([
            "--- a/routes.py", "+++ b/routes.py", '-@router.get("/api/old")',
            '+@router.post(', '+    "/api/long",', "+)",
            "+router.add_api_route('/api/review', missing(1), methods=['POST', 'PUT'])",
            '+app.add_api_route("/api/plain", handler)', '+text = "@router.get"',
        ]))
        self.assertEqual(routes["-"], {"GET /api/old"})
        self.assertEqual(routes["+"], {"POST /api/long", "POST /api/review", "PUT /api/review", "GET /api/plain"})

    def compare(self, repo):
        out = io.StringIO()
        with redirect_stdout(out):
            audit.compare(repo, "v1.0.0", "v1.0.1")
        return json.loads(out.getvalue())

    def test_a_checkout_without_shared_history_omits_only_the_commit_list(self):
        with TemporaryDirectory(prefix="hq-audit-") as temp:
            repo = Path(temp, "source")
            repo.mkdir()

            def git(*args, at=repo):
                subprocess.run(["git", "-C", str(at), "-c", "user.name=Test", "-c", "user.email=test@example.com",
                                "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", *args],
                               check=True, capture_output=True)

            def release(tag, methods):
                spec = {"methods": [{"name": name} for name in methods], "x-canonical-methods": [],
                        "x-server-requests": [], "x-notifications": [], "components": {"schemas": {}}}
                contract = repo / audit.SPEC
                contract.parent.mkdir(parents=True, exist_ok=True)
                contract.write_text(json.dumps(spec))
                contract.with_name("gateway-contract.generated.ts").write_text(
                    "export interface BackendGatewayEventMap {\n  'chat': Chat\n}")
                git("add", "-A")
                git("commit", "-m", "Release " + tag)
                git("tag", tag)

            git("init", "-q", "-b", "main")
            release("v1.0.0", ["chat"])
            release("v1.0.1", ["chat", "skills"])
            full = self.compare(repo)
            self.assertEqual([line.split(" ", 1)[1] for line in full["client_commits"]], ["Release v1.0.1"])
            self.assertNotIn("notes", full)

            shallow = Path(temp, "shallow")
            subprocess.run(["git", "clone", "-q", "--depth", "1", "--branch", "v1.0.1", repo.as_uri(), str(shallow)],
                           check=True, capture_output=True)
            git("fetch", "-q", "--depth", "1", "origin", "refs/tags/v1.0.0:refs/tags/v1.0.0", at=shallow)
            result = self.compare(shallow)
            self.assertEqual(result["methods"]["added"], ["skills"])
            self.assertIsNone(result["client_commits"])
            self.assertRegex(result["notes"][0], "Shallow")

            git("checkout", "-q", "--orphan", "other")
            git("tag", "-d", "v1.0.1")
            git("commit", "-q", "--allow-empty", "-m", "Unrelated")
            release("v1.0.1", ["chat", "skills", "tools"])
            self.assertRegex(self.compare(repo)["notes"][0], "no history")


if __name__ == "__main__":
    unittest.main()
