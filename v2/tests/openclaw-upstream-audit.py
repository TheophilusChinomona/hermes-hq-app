"""Offline fixtures for the OpenClaw release check."""

import contextlib
import importlib.util
import io
import json
from pathlib import Path
import unittest

path = Path(__file__).resolve().parents[1] / "scripts/openclaw-upstream-audit.py"
spec = importlib.util.spec_from_file_location("audit", path)
audit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(audit)

PROTOCOL = "export const PROTOCOL_VERSION = 4 as const;\nexport const MIN_CLIENT_PROTOCOL_VERSION = 4 as const;"
DESCRIPTORS = "\n".join(
    f'["{method}", null,\n// compatibility\n"{scope}", "test"],'
    for scope, methods in audit.SCOPES.items() for method in methods
)


class OpenClawAudit(unittest.TestCase):
    def test_missing_duplicate_and_changed_declarations(self):
        self.assertEqual(audit.differences(PROTOCOL, DESCRIPTORS), [])
        for value in [DESCRIPTORS.replace("chat.send", "chat.new"), DESCRIPTORS * 2,
                      DESCRIPTORS.replace("operator.write", "operator.read")]:
            self.assertTrue(audit.differences(PROTOCOL, value))
        self.assertTrue(audit.differences(PROTOCOL.replace("4", "5"), DESCRIPTORS))

    def test_moved_tag_stops_before_reading_source(self):
        with self.assertRaisesRegex(ValueError, "moved"):
            audit.check("2026.12.16", lambda url: json.dumps({"sha": "0" * 40}))

    def test_only_the_original_fixture_declares_read_only_search(self):
        older = DESCRIPTORS.replace('"projects.searchRemote", null,\n// compatibility\n"operator.write"',
                                    '"projects.searchRemote", null,\n// compatibility\n"operator.read"')
        self.assertEqual(audit.differences(PROTOCOL, older, "2026.10.2"), [])
        self.assertTrue(audit.differences(PROTOCOL, older, "2026.11.33"))

    def test_previews_are_never_accepted_as_stable(self):
        for tag in ("2026.12.18-beta.2", "2026.12.17-canary", "../main"):
            with self.assertRaises(ValueError):
                audit.stable(tag)

    def test_partial_failure_continues_other_channel_and_deduplicates(self):
        calls = []

        def fetch(url):
            calls.append(url)
            if url == audit.TAGS:
                return json.dumps({"latest": "2026.12.16", "extended-stable": "2026.11.34", "beta": "2026.12.18-beta.2"})
            if url.endswith("v2026.12.16"):
                raise OSError("fixture outage")
            if "/commits/" in url:
                return json.dumps({"sha": audit.REVIEWED.get(url.split("/v")[-1], "1" * 40)})
            return PROTOCOL if url.endswith("version.ts") else DESCRIPTORS

        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(audit.audit([], fetch), 1)
            self.assertEqual(sum(url.endswith("v2026.12.16") for url in calls), 1)
            self.assertTrue(any(url.endswith("v2026.11.34") for url in calls))
            self.assertFalse(any("beta" in url for url in calls))
            self.assertEqual(audit.audit(["2026.11.34"], fetch), 2)


if __name__ == "__main__":
    unittest.main()
