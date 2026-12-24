"""Offline packaging tests. No SDK, private files, key creation or provider calls."""
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from xml.etree import ElementTree

import package_release as release


def sample_config(package):
    return {
        "project_info": {"project_number": "123456789", "project_id": "hq-fictional"},
        "client": [{
            "client_info": {"android_client_info": {"package_name": package},
                            "mobilesdk_app_id": "1:123456789:android:acbd91872f"},
            "api_key": [{"current_key": "fictional-android-project-value"}],
        }],
    }


class ReleaseTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.resources = self.root / "res"
        self.internal = release.APP_ID + ".internal"

    def test_only_matching_android_client_resources_are_included(self):
        config = sample_config(self.internal)
        other = sample_config(release.APP_ID)["client"][0]
        other["api_key"][0]["current_key"] = "should-never-be-written"
        config["client"].insert(0, other)
        release.firebase_resources(config, self.internal, self.resources)
        values = list((self.resources / "values").glob("*.xml"))
        self.assertEqual(1, len(values))
        result = {item.get("name"): item.text for item in ElementTree.parse(values[0]).getroot()}
        self.assertEqual({
            "google_app_id": "1:123456789:android:acbd91872f",
            "gcm_defaultSenderId": "123456789",
            "google_api_key": "fictional-android-project-value",
            "project_id": "hq-fictional",
        }, result)
        keep = (self.resources / "raw/hq_firebase_keep.xml").read_text()
        for name in result:
            self.assertIn("@string/" + name, keep)

    def test_ambiguous_wrong_or_private_configuration_is_rejected_before_staging(self):
        duplicate = sample_config(self.internal)
        duplicate["client"] *= 2
        private = sample_config(self.internal)
        private["private_key"] = "must never reach output"
        for config in [sample_config(release.APP_ID), duplicate, private, None, {}, {"client": 12}]:
            with self.assertRaises(ValueError):
                release.firebase_resources(config, self.internal, self.resources)
            self.assertFalse(self.resources.exists())

    def test_client_must_agree_with_project(self):
        for sender in [None, 123456789, "11111111", "123456789\n", "invalid"]:
            config = sample_config(self.internal)
            config["project_info"]["project_number"] = sender
            with self.assertRaises(ValueError):
                release.firebase_resources(config, self.internal, self.resources)
            self.assertFalse(self.resources.exists())

    def test_invalid_or_ambiguous_keys_fail_closed(self):
        for value in [None, [None], [], [{"current_key": False}], [{"current_key": "<xml>"}],
                      [{"current_key": "x" * 25}] * 2]:
            config = sample_config(self.internal)
            config["client"][0]["api_key"] = value
            with self.assertRaises(ValueError):
                release.firebase_resources(config, self.internal, self.resources)
            self.assertFalse(self.resources.exists())

    def test_release_never_falls_back_to_the_test_identity(self):
        with patch.dict(os.environ, {}, clear=True):
            with self.assertRaises(ValueError):
                release.release_signer()
        with patch.object(release, "INTERNAL_DIRECTORY", self.root), patch.dict(os.environ, {
            "HQ_ANDROID_KEYSTORE": str(self.root / "internal.p12"),
            "HQ_ANDROID_STORE_PASS_FILE": str(self.root / "internal.pass"),
            "HQ_ANDROID_KEY_ALIAS": "example",
        }, clear=True):
            with self.assertRaises(ValueError):
                release.release_signer()

    def test_rejects_material_inside_checkout_or_behind_a_symlink(self):
        project = self.root / "project"
        (project / ".git").mkdir(parents=True)
        link = self.root / "shortcut"
        link.symlink_to(project, target_is_directory=True)
        for path in [release.ROOT, release.ROOT / "private", project / "private", link / "private"]:
            with self.assertRaises(ValueError):
                release.external(path)

    def test_private_signing_files(self):
        value = self.root / "private"
        with self.assertRaises(ValueError):
            release.verify_signing_files(value)
        value.touch(mode=0o600)
        with self.assertRaises(ValueError):
            release.verify_signing_files(value)
        value.write_text("fixture")
        release.verify_signing_files(value)
        value.chmod(0o640)
        with self.assertRaises(ValueError):
            release.verify_signing_files(value)

    def test_release_manifest_must_match_requested_identity_and_version(self):
        valid = ("package: name='com.hqbot.android.internal' versionCode='3' versionName='2.0.0-internal' "
                 "platformBuildVersionCode='36'\nsdkVersion:'26'\ntargetSdkVersion:'36'\n")
        release.verify_manifest(valid, self.internal, 3, "2.0.0-internal")
        for bad in [valid.replace(".internal", ""), valid.replace("'3'", "'9'"),
                    valid.replace("-internal", ""), valid.replace("'36'", "'35'"),
                    valid.replace("'26'", "'28'"), valid + "application-debuggable\n"]:
            with self.assertRaises(ValueError):
                release.verify_manifest(bad, self.internal, 3, "2.0.0-internal")


if __name__ == "__main__":
    unittest.main()
