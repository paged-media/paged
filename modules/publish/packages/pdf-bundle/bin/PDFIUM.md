# PDFium (`pdfium.esm.js`, `pdfium.esm.wasm`)

The PDF reader of this bundle ([ADR 655](../../../docs/adr/655-pdfium-reader.md)): PDFium
compiled to WebAssembly with Emscripten, committed as a prebuilt binary. It is third-party
code and is not under this package's licence. Its licence texts are
[`PDFIUM-LICENSES.txt`](PDFIUM-LICENSES.txt), beside it.

| | |
| --- | --- |
| What | PDFium, the PDF library of the Chromium project |
| Upstream | <https://pdfium.googlesource.com/pdfium/> |
| Built by | the `paulocoutinhox/pdfium-lib` project (<https://github.com/paulocoutinhox/pdfium-lib>) |
| Release | `7902`, published 2026-06-20 (tag commit `a566bd4c30f420c88b86a3a9d160268bcc828ea9`) |
| Asset | <https://github.com/paulocoutinhox/pdfium-lib/releases/download/7902/wasm.tgz>, 13 165 561 bytes, SHA-256 `153871da7e958a9440c84648eb45ddd9ad603efda9fcd8f021766dba5a9157a2` |
| Files taken | `release/node/pdfium.esm.wasm` and `release/node/pdfium.esm.js` of that archive, unchanged |
| PDFium revision | branch `chromium/7902` (the release's `modules/config.py`: `pdfium_git_branch`) |
| Toolchain | Emscripten 6.0.0 (the same file: `emsdk_version`) |
| Added | 2026-07-24, with the move from pdf.js to PDFium |
| `pdfium.esm.wasm` | 5 218 943 bytes, SHA-256 `f3fe52ae7f150e912a8379ec4478cac9c11b4135dc56fdc039b0ff885f1c0981` |
| `pdfium.esm.js` | 253 501 bytes, SHA-256 `2dfd76eaee7e3466b13b0ad067055be1fa264e8f8a609a8d3e065e1c005e39f0` |

## How the version was established (2026-11-29)

Nothing in this repository named the release, so the files were matched against the releases
of `pdfium-lib`. The `wasm.tgz` of the three releases before 2026-07-24 was unpacked and
hashed:

| Release | Published | `node/pdfium.esm.wasm` | `node/pdfium.esm.js` |
| --- | --- | --- | --- |
| `7902` | 2026-06-20 | 5 218 943 bytes, `f3fe52ae…0981`: **identical** | 253 501 bytes, `2dfd76ea…39f0`: **identical** |
| `7623` | 2026-01-08 | 3 984 252 bytes, `14ca2adb…734e` | 198 651 bytes, `ace636c6…04f7` |
| `7442c` | 2025-12-21 | 3 987 793 bytes, `26571e5b…358c` | 197 678 bytes, `f1672fc8…7796` |

Both committed files are byte for byte the two files of release `7902`. (In that archive
`node/pdfium.wasm` is the same file as `node/pdfium.esm.wasm`.)

What a release does not record is the PDFium commit: its configuration names the branch
`chromium/7902` only. On 2026-11-29 the head of that branch was commit
`7053128ea390e462a97ce00f15ddb92986502db6`, dated 2026-06-18, two days before the release.
The licence texts were read at that commit; that the build took exactly that commit is
likely and not proven.

## Licence

[`PDFIUM-LICENSES.txt`](PDFIUM-LICENSES.txt) holds the texts, each under a heading that names
the file and the revision it was read at. What they say:

- **PDFium**: its `LICENSE` is the 3-clause BSD licence of The PDFium Authors, followed by the
  Apache License 2.0. The file names no third-party library.
- **`pdfium-lib`**, the build project: MIT.
- **Libraries PDFium builds in.** The dependencies of a build without V8, XFA and Skia (what
  the release's WebAssembly configuration asks for), read from PDFium's build files at the
  commit above, each at the revision PDFium's `DEPS` pins or from PDFium's own tree:
  Anti-Grain Geometry 2.3 (its own permissive notice), FreeType (the FreeType License, the
  one of its two licences that is not the GPL; it asks that the documentation credit the
  FreeType Project), Little CMS (MIT), OpenJPEG (2-clause BSD), libjpeg-turbo (the IJG
  licence and the 3-clause BSD licence), zlib (the zlib licence), ICU (Unicode License V3,
  with the licences of the data it bundles), Abseil (Apache 2.0) and fast_float (Apache 2.0,
  Boost 1.0 or MIT).
- **Emscripten 6.0.0**, which wrote `pdfium.esm.js` and links its system libraries into the
  wasm: MIT or the University of Illinois/NCSA licence; musl libc is MIT; libc++, libc++abi
  and compiler-rt are Apache 2.0 with LLVM exceptions.

FreeType's credit, as its licence words it: portions of this software are copyright © 2026
The FreeType Project (<https://freetype.org>). All rights reserved.

Two limits. The list of libraries comes from the build files, not from a link map, so it may
name one of which nothing is left in the binary. And the release links with Emscripten's
`USE_ZLIB` and `USE_LIBJPEG` ports as well; if the port of libjpeg (the Independent JPEG
Group's, under the IJG licence reproduced in `README.ijg`) or of zlib contributed code, its
licence is among the texts already.

## Where the notices travel

- This package's `files` lists `bin`, so a pack of it carries the binary, this file and the
  texts.
- A bundler build follows the reader's two references (`src/pdfium.ts`): the wasm and, through
  `pdfiumLicencesUrl`, the texts. The editor and the published `@paged-media/editor` so get
  `assets/PDFIUM-LICENSES-<hash>.txt` beside `assets/pdfium.esm-<hash>.wasm`;
  `tooling/release/verify-tarballs.mjs` refuses an editor tarball that has the one without the
  other.

## Replacing the binary

Take both files from one `pdfium-lib` release, and in the same change record here the
release tag, the PDFium branch and commit it names, the download URL and the new checksums,
and rebuild `PDFIUM-LICENSES.txt` from the licence files at the new revisions (PDFium's
`LICENSE`, `DEPS` and build files say which).
