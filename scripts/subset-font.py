"""Regenerate the offline first-load face with python3, fonttools and Brotli."""
import json
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont

fonts = Path(__file__).resolve().parents[1] / 'src/assets/fonts'
font = TTFont(fonts / 'NotoSansSC-Variable.ttf', recalcTimestamp=False)
# Combine the most common Chinese ranges from the bundled, version-locked
# Fontsource package. Keep less frequent glyphs in the existing offline
# unicode-range faces so the welcome page only decodes one small font.
ranges = json.loads((fonts.parents[2] / 'node_modules/@fontsource-variable/noto-sans-sc/unicode.json').read_text())
points = set(range(0x20, 0x250))
for start, end in [(0x2000, 0x2070), (0x3000, 0x3040), (0xff00, 0xffef)]:
    points.update(range(start, end))
for index in range(108, 120):
    for item in ranges[f'[{index}]'].split(','):
        span = item.strip().removeprefix('U+').split('-')
        points.update(range(int(span[0], 16), int(span[-1], 16) + 1))

options = subset.Options()
options.name_IDs = ['*']
options.name_languages = ['*']
subsetter = subset.Subsetter(options=options)
subsetter.populate(unicodes=points)
subsetter.subset(font)
names = font['name']
renamed = {
    1: 'Inkspace Sans Thin', 3: '2.004;Inkspace;InkspaceSans-Thin',
    4: 'Inkspace Sans Thin', 6: 'InkspaceSans-Thin',
    16: 'Inkspace Sans', 25: 'InkspaceSans',
}
for entry in names.names:
    if entry.nameID in renamed:
        entry.string = renamed[entry.nameID].encode(entry.getEncoding())
font.flavor = 'woff2'
font.save(fonts / 'InkspaceSans.woff2')
