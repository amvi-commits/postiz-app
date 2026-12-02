"""Regression checks for a Docker disk that cannot hold the webpack cache."""
import csv
import hashlib
import importlib.util
import io
import os
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch


SCRIPT = Path(__file__).resolve().parents[2] / 'scripts/windows/apply-reference-reels.py'
spec = importlib.util.spec_from_file_location('reel_update', SCRIPT)
updater = importlib.util.module_from_spec(spec)
spec.loader.exec_module(updater)


class StorageTests(unittest.TestCase):
    def test_docker_mount_uses_a_private_host_directory(self):
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp) / 'user space, with comma'
            option, argument = updater.bind_directory(folder, '/app/apps/frontend/.next', 'sentinel')
            self.assertEqual(option, '--mount')
            self.assertEqual(next(csv.reader([argument])), [
                'type=bind', 'source=' + str(folder.resolve()), 'target=/app/apps/frontend/.next',
            ])
            self.assertTrue((folder / 'sentinel').is_file())

    def test_capacity_uses_the_allocated_runtime_files(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / 'runtime.tar'
            with tarfile.open(path, 'w') as archive:
                item = tarfile.TarInfo('./BUILD_ID')
                item.size = 5000
                archive.addfile(item, io.BytesIO(b'x' * item.size))
            space = {'block': 4096, 'free': 8191, 'inodes': 100, 'oldBytes': 0}
            with self.assertRaisesRegex(RuntimeError, 'to stage'):
                updater.check_staging_space(path, space, {})
            space['free'] = 8192
            updater.check_staging_space(path, space, {})
            space['inodes'] = 0
            with self.assertRaisesRegex(RuntimeError, 'free inodes'):
                updater.check_staging_space(path, space, {})

    def test_reuses_only_a_verified_archive_for_the_same_inputs(self):
        with tempfile.TemporaryDirectory() as temp, patch.dict(os.environ, {'LOCALAPPDATA': temp}):
            def build(image, env, src, signature, files, fonts, code, path):
                path.write_bytes(b'build output')
                return {'build': 'new'}

            state = {'build': 'old', 'env': {}, 'hashes': {}}
            args = ('revision', 'image', state, [], 'sources', {}, {}, b'helper')
            with patch.object(updater, 'build_candidate', side_effect=build) as builder:
                archive, _ = updater.prepared_candidate(*args)
                resumed, _ = updater.prepared_candidate(*args)
                self.assertEqual(archive, resumed)
                self.assertEqual(builder.call_count, 1)
                archive.write_bytes(b'changed')
                replacement, _ = updater.prepared_candidate(*args)
                self.assertNotEqual(archive, replacement)
                self.assertEqual(builder.call_count, 2)
                self.assertEqual(updater.hash_file(replacement), hashlib.sha256(b'build output').hexdigest())
                updater.prepared_candidate('revision', 'image', state, [], 'different sources', {}, {}, b'helper')
                self.assertEqual(builder.call_count, 3)


if __name__ == '__main__':
    unittest.main()
