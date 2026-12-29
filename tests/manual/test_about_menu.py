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
        match = re.search(r'var about: \[NSMenuItem\] = \[item\("About Vahti", #selector\(NSApplication\.orderFrontStandardAboutPanel\(_:\)\), ""\)\][\s\S]*let rest: \[NSMenuItem\] = \[\.separator\(\)[^\n]*\n\s*submenu\("Vahti", about \+ rest\)', source)
        self.assertIsNotNone(match, 'About Vahti must be the first item of the app menu, then updates and a separator')

    def test_updates_are_offered_from_every_menu_and_setup_only_when_they_work(self):
        source = {name: (ROOT / f'app/{name}.swift').read_text() for name in ('Window', 'main', 'Orb', 'Views', 'Updater')}
        self.assertRegex(source['Window'], r'if bundled && Updater\.available \{ about\.append\(item\("Check for Updates…", #selector\(checkUpdates\)')
        self.assertIn('if let updater { UpdatesPanel(', source['Views'])
        for name in ('Window', 'main', 'Orb', 'Views'):
            self.assertIn('.menuTitle', source[name], name)
            self.assertIn('.checkNow()', source[name], name)
        # One wording, kept where the update is known.
        self.assertEqual([name for name in source if '"Update to Vahti ' in source[name]], ['Updater'])

    def test_bundle_metadata_for_the_panel(self):
        info = plistlib.loads((ROOT / 'app/Info.plist').read_bytes())
        self.assertEqual(info['CFBundleName'], 'Vahti')
        self.assertTrue(info['CFBundleIconFile'])
        self.assertRegex(info['CFBundleShortVersionString'], r'^\d+\.\d+\.\d+$')
        self.assertTrue(info['CFBundleVersion'])


if __name__ == '__main__':
    unittest.main()
