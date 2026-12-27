"""Regenerate the offline first-load face with python3, fonttools and Brotli."""
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont

fonts = Path(__file__).resolve().parents[1] / 'src/assets/fonts'
font = TTFont(fonts / 'NotoSansSC-Variable.ttf', recalcTimestamp=False)
# GB 2312 level one and common punctuation. Other glyphs are served by
# the offline unicode-range WOFF2 files, including less frequent Chinese.
points = set(range(0x20, 0x250))
for start, end in [(0x2000, 0x2070), (0x3000, 0x3040), (0xff00, 0xffef)]:
    points.update(range(start, end))
for row in range(0xb0, 0xd8):
    for col in range(0xa1, 0xff):
        points.update(map(ord, bytes([row, col]).decode('gb2312', errors='ignore')))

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
