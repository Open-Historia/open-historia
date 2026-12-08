"""The flag creator outlines text with the fonts the game already ships
(src/assets/fonts: Fontsource 5.3.0 builds of Cinzel and EB Garamond, SIL OFL 1.1).
Its font reader takes TrueType, so this writes each shipped .woff2 out as a .ttf in
public/flagcraft/fonts. Same glyphs, only the WOFF2 compression undone.

    python -m pip install fonttools brotli
    python scripts/flagcraft/fonts-to-ttf.py
"""
import pathlib
import shutil

from fontTools.ttLib import woff2

ROOT = pathlib.Path(__file__).resolve().parents[2]
SRC = ROOT / "src" / "assets" / "fonts"
DEST = ROOT / "public" / "flagcraft" / "fonts"
DEST.mkdir(parents=True, exist_ok=True)
for font in sorted(SRC.glob("*.woff2")):
    woff2.decompress(str(font), str(DEST / (font.stem + ".ttf")))
    print(font.name, "->", font.stem + ".ttf")
for licence in sorted(SRC.glob("OFL-*.txt")):
    shutil.copyfile(licence, DEST / licence.name)
