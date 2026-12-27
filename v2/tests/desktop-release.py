"""Exercise release promotion with tiny files and no network or signing identity."""
import importlib
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
release = importlib.import_module('release-beta')


class DesktopRelease(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        self.previous = {'version': '2.0.1'}
        self.files = {}
        windows = {}
        for arch in ('x64', 'arm64'):
            for platform in ('mac', 'windows'):
                folder = self.base / 'release'
                if platform == 'mac':
                    folder = folder / 'beta' / (arch if arch == 'x64' else '')
                folder.mkdir(parents=True, exist_ok=True)
                suffix = '.zip' if platform == 'mac' else '-setup.exe'
                path = folder / f'HQ-2-Preview-2.0.2-{arch}{suffix}'
                path.write_bytes((platform + arch).encode())
                self.files[platform, arch] = path
                if platform == 'windows':
                    windows[arch] = release.metadata(path)
        self.receipt = self.base / 'release/windows-release.json'
        self.receipt.write_text(json.dumps(dict(source='same', version='2.0.2', windows=windows)))
        env = patch.dict(os.environ, HQ_WINDOWS_RECEIPT_SHA256=release.digest(self.receipt))
        env.start()
        self.addCleanup(env.stop)
        self.mock(release.mac, 'BASE', self.base)
        self.mock(release.mac, 'VERSION', '2.0.2')
        self.mock(release, 'out', self.base)
        self.mock(release, 'source_digest', return_value='same')
        self.mock(release, 'r2_config', return_value={})
        self.read = self.mock(release, 'read_release', return_value=self.previous)
        self.verify = self.mock(release, 'run')
        self.upload = self.mock(release, 'upload_verified')
        self.live = self.mock(release, 'verify_live')
        self.promoted = []
        self.put = self.mock(release, 'r2_put', side_effect=self.promote)

    def mock(self, obj, key, *args, **kwargs):
        item = patch.object(obj, key, *args, **kwargs)
        self.addCleanup(item.stop)
        return item.start()

    def promote(self, key, file, content_type, **kwargs):
        self.assertEqual(self.upload.call_count, 4 if self.receipt.exists() else 2)
        self.assertEqual(key, 'beta/desktop.json')
        self.promoted.append(json.loads(file.read_text()))

    def test_windows_architecture_names(self):
        from mac_arch import mac_arch
        with patch.dict(os.environ, clear=True):
            for machine, arch in [('AMD64', 'x64'), ('ARM64', 'arm64'), ('aarch64', 'arm64')]:
                with patch('platform.machine', return_value=machine):
                    self.assertEqual(mac_arch(), arch)

    def test_untrusted_receipt_or_replaced_artifact(self):
        with patch.dict(os.environ, HQ_WINDOWS_RECEIPT_SHA256=''):
            with self.assertRaisesRegex(SystemExit, 'authenticated'):
                release.publish()
        self.verify.side_effect = lambda *_: self.files['windows', 'arm64'].write_bytes(b'replaced')
        with self.assertRaisesRegex(SystemExit, 'changed during verification'):
            release.publish()
        self.upload.assert_not_called()
        self.put.assert_not_called()

    def test_one_write_after_every_upload(self):
        release.publish()
        self.assertEqual([call.args[-1] for call in self.verify.call_args_list], ['arm64', 'x64'])
        self.assertEqual(len(self.promoted), 1)
        record = self.promoted[0]
        self.assertEqual(record['version'], '2.0.2')
        for (platform, arch), path in self.files.items():
            self.assertEqual(record[platform][arch], release.metadata(path))
        self.live.assert_called_once_with(record, '2.0.1')

    def test_unsigned_or_stale_windows(self):
        for values in [{'version': '2.0.1'}, {'source': 'different'}, {'windows': {}}]:
            original = self.receipt.read_text()
            self.receipt.write_text(json.dumps({**json.loads(original), **values}))
            with patch.dict(os.environ, HQ_WINDOWS_RECEIPT_SHA256=release.digest(self.receipt)):
                with self.assertRaises(SystemExit):
                    release.publish()
            self.receipt.write_text(original)
        self.files['windows', 'arm64'].write_bytes(b'changed')
        with self.assertRaises(SystemExit):
            release.publish()
        self.receipt.unlink()
        with self.assertRaises(SystemExit):
            release.publish()
        self.upload.assert_not_called()
        self.put.assert_not_called()

    def test_awaiting_signing_is_only_for_prelaunch_and_requires_both_builds(self):
        with self.assertRaises(SystemExit):
            release.publish(pending_windows=True)
        self.receipt.unlink()
        with self.assertRaises(SystemExit):
            release.publish(pending_windows=True)
        self.receipt.with_name('windows-check.json').write_text(json.dumps(
            dict(version='2.0.2', source='same', checked=['x64', 'arm64'])))
        self.read.return_value = {**self.previous, 'windows': {}}
        with self.assertRaises(SystemExit):
            release.publish(pending_windows=True)
        self.put.assert_not_called()
        self.read.return_value = self.previous
        release.publish(pending_windows=True)
        self.assertNotIn('windows', self.promoted[0])
        self.assertEqual(set(self.promoted[0]['mac']), {'arm64', 'x64'})

    def test_failed_notarization_or_verification(self):
        self.verify.side_effect = [None, SystemExit('Intel verification failed')]
        with self.assertRaises(SystemExit):
            release.publish()
        self.upload.assert_not_called()
        self.put.assert_not_called()

    def test_interrupted_upload(self):
        self.upload.side_effect = [None, None, None, SystemExit('wrong remote hash')]
        with self.assertRaises(SystemExit):
            release.publish()
        self.put.assert_not_called()

    def test_concurrent_or_old_version(self):
        self.read.side_effect = [self.previous, {'version': '2.0.3'}, {'version': '2.0.2'}]
        for _ in range(2):
            with self.assertRaises(SystemExit):
                release.publish()
        self.put.assert_not_called()


if __name__ == '__main__':
    unittest.main()
