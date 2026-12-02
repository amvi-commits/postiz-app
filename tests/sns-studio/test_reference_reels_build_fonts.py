"""Check the staging-only migration for older SNS Studio layouts."""
from pathlib import Path
import runpy
import unittest


REPO = Path(__file__).resolve().parents[2]
updater = runpy.run_path(str(REPO / 'scripts/windows/apply-reference-reels.py'))
layout = 'src/app/(app)/layout.tsx'
legacy = """import { Plus_Jakarta_Sans } from 'next/font/google';
const jakartaSans = Plus_Jakarta_Sans({
  weight: ['600', '500'],
  style: ['normal', 'italic'],
  subsets: ['latin'],
});
export const className = jakartaSans.className;
"""


class BuilderFontTests(unittest.TestCase):
    def test_both_legacy_weights_use_the_bundled_font_and_keep_local_source(self):
        fonts = {name: (REPO / 'apps/frontend' / name).read_bytes() for name in updater['FONT_HASHES']}
        for weights, newline in [("'600', '500'", '\n'), ("'600', '500', '700'", '\r\n')]:
            with self.subTest(weights=weights):
                source = legacy.replace("'600', '500'", weights).replace('\n', newline)
                result = updater['builder_font_files']({layout: source}, fonts)
                updated = result[layout].decode()
                self.assertNotIn('next/font/google', updated)
                self.assertIn('reference-reel-build/jakarta', updated)
                self.assertTrue(updated.endswith('export const className = jakartaSans.className;' + newline))
                for name, expected in updater['FONT_HASHES'].items():
                    path = 'src/fonts/reference-reel-build/' + Path(name).name
                    self.assertEqual(updater['digest'](result[path]), expected)

    def test_preserves_custom_font_choices_and_already_local_layouts(self):
        for source in [legacy.replace("'latin'", "'vietnamese'"),
                       legacy.replace('Plus_Jakarta_Sans', 'Roboto'),
                       "import { jakartaSans } from '../../fonts/jakarta';\n"]:
            with self.subTest(source=source):
                self.assertEqual(updater['builder_font_files']({layout: source}, {}), {})


if __name__ == '__main__':
    unittest.main()
