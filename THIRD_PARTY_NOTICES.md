# Third-party components

This file records redistributed assets. Dependency versions and hashes are pinned in
`package-lock.json`, `uv.lock` and `requirements*.txt`; their own licenses also apply.

| Component | Use | License and provenance |
| --- | --- | --- |
| reveal.js | Offline slide player | MIT; `vendor/reveal/LICENSE`; https://github.com/hakimel/reveal.js |
| Apache POI DrawingML definitions | Preset shape geometry | Apache-2.0; `vendor/drawingml/LICENSE` and `vendor/drawingml/NOTICE`; https://poi.apache.org/ |
| Liberation Sans 2.1.5 Regular | Default font for clean installations and exports | SIL OFL 1.1; `assets/fonts/OFL-Liberation.txt`; https://github.com/liberationfonts/liberation-fonts/releases/tag/2.1.5 |

The Liberation font is taken from the official `liberation-fonts-ttf-2.1.5.tar.gz` release
(SHA-256: `7191c669bf38899f73a2094ed00f7b800553364f90e2637010a69c0e268f25d0`).
The font's license accompanies offline exports.

Optional PDF support uses PyMuPDF, available under AGPLv3 or a commercial license:
https://pymupdf.io/licensing. Installing the `pdf` extra enables this dependency.
Server tools FFmpeg and Inkscape have their own licensing and redistribution requirements;
see https://ffmpeg.org/legal.html and https://inkscape.org/about/license/.

## Portable Windows build

The Windows ZIP also includes CPython under its PSF license, the pinned Python
packages and their license files, and FFmpeg built with x264 and libwebp.
FFmpeg is built under GPLv3; its library notices and the frontend dependency
notices are included in `licenses/`. CPython's license is in `runtime/LICENSE.txt`.

The matching dependency source archive is provided with the release.
`licenses/sources.json` records its upstream downloads and SHA-256 digests.
The application source and build recipes are included in the Windows ZIP.
