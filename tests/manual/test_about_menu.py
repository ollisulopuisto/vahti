#!/usr/bin/env python3
"""The Vahti app menu starts with the standard About panel, and the bundle metadata it shows is present."""
import pathlib
import plistlib
import re
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[2]


class AboutMenuTest(unittest.TestCase):
    def test_about_is_first_app_menu_item_and_opens_standard_panel(self):
        source = (ROOT / 'app/Window.swift').read_text()
        match = re.search(r'submenu\("Vahti", \[\s*item\("About Vahti", #selector\(NSApplication\.orderFrontStandardAboutPanel\(_:\)\), ""\), \.separator\(\)', source)
        self.assertIsNotNone(match, 'About Vahti must be the first item of the app menu, followed by a separator')

    def test_bundle_metadata_for_the_panel(self):
        info = plistlib.loads((ROOT / 'app/Info.plist').read_bytes())
        self.assertEqual(info['CFBundleName'], 'Vahti')
        self.assertTrue(info['CFBundleIconFile'])
        self.assertRegex(info['CFBundleShortVersionString'], r'^\d+\.\d+\.\d+$')
        self.assertTrue(info['CFBundleVersion'])


if __name__ == '__main__':
    unittest.main()
