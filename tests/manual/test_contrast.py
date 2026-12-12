#!/usr/bin/env python3
"""Every text level in app/Design.swift passes WCAG AA (4.5:1) on every surface it can sit on (Selkeä's contrast rule).

The surfaces are the solid ones (page, sidebar, raised, and the opaque selected and hovered row fills) and a card, a
translucent white fill composited over each base surface it is laid on, so the worst case counts.
"""
import pathlib
import re
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[2]
TEXT = ['bright', 'text', 'dim', 'faint']
BASES = ['page', 'sidebar', 'raised']
SOLID = BASES + ['selected', 'hovered']


def tokens():
    design = (ROOT / 'app/Design.swift').read_text()
    palette = design[design.index('enum Vahti {'):design.index('\nextension Font')]
    hexes = {name: int(value, 16) for name, value in re.findall(r'static let (\w+) = hex\(0x([0-9a-fA-F]{6})\)', palette)}
    card = float(re.search(r'func surface\(radius[^{]*\{\s*background\([^)]*\)\.fill\(Color\.white\.opacity\(([\d.]+)\)\)', design).group(1))
    return hexes, card


def rgb(value):
    return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff]


def over(alpha, base):
    return [alpha * 255 + (1 - alpha) * c for c in base]


def luminance(color):
    def channel(c):
        c /= 255
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    r, g, b = (channel(c) for c in color)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def contrast(a, b):
    la, lb = sorted((luminance(a), luminance(b)), reverse=True)
    return (la + 0.05) / (lb + 0.05)


class ContrastTest(unittest.TestCase):
    def test_every_text_level_passes_aa_on_every_surface(self):
        hexes, card = tokens()
        for name in TEXT + SOLID:
            self.assertIn(name, hexes, f'Vahti.{name} must be a solid hex(0x...) token so its contrast can be checked')
        backgrounds = {}
        for solid in SOLID:
            base = rgb(hexes[solid])
            backgrounds[solid] = base
            if solid in BASES:
                backgrounds[f'card on {solid}'] = over(card, base)
        failures = []
        for text in TEXT:
            for where, background in backgrounds.items():
                ratio = contrast(rgb(hexes[text]), background)
                if ratio < 4.5:
                    failures.append(f'{text} on {where}: {ratio:.2f}:1')
        self.assertEqual(failures, [])


if __name__ == '__main__':
    unittest.main()
