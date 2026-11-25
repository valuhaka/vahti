"""Shrink an image to a thumbnail, for `make site images` (site/scripts/images.ts).

    uv run python site/scripts/thumbnail.py <in> <out.jpg> <min side in px>

Halves the image while both sides stay at least the given size (PyMuPDF,
already a pipeline dependency, so there is nothing new to install) and
writes a JPEG.
"""

import sys

import pymupdf


def main(src: str, out: str, side: int) -> None:
    pix = pymupdf.Pixmap(src)
    if pix.alpha:
        pix = pymupdf.Pixmap(pix, 0)
    if pix.colorspace and pix.colorspace.n not in (1, 3):
        pix = pymupdf.Pixmap(pymupdf.csRGB, pix)
    while min(pix.width, pix.height) // 2 >= side:
        pix.shrink(1)
    pix.save(out, jpg_quality=82)
    print(f"{out}: {pix.width}x{pix.height}")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2], int(sys.argv[3]))
