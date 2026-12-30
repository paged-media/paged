#!/usr/bin/env bash
# build-wasm.sh — build the PDF reader (pdf-import) to the pdf bundle's wasm
# artifact.
#
# pdf-import reads a PDF or Illustrator file: the whole of it into native
# `.paged` bytes (File ▸ Open, publish ADR 661), or one page into an engine
# snippet (place as vectors, publish ADR 658). The native `paged` links the
# same crate. This script compiles it to wasm32 and runs wasm-bindgen
# `--target web`, producing the glue + module the bundle's `engine-loader.ts`
# imports.
#
# pdf-import is a member of the engine's Cargo workspace (there is no Cargo.toml
# in this module's directory), so the build is told which manifest to start from
# and takes Cargo.lock and the target directory from that workspace; -p selects
# just the reader.
# The steps, the pin check, wasm-opt and the size gate are the shared
# tooling/rust/build-wasm.sh. The profile is the shipped `wasm-release` (fat
# LTO, one codegen unit), as image-js's.
#
# Output: packages/pdf-bundle/bin/pdf_import.js + pdf_import_bg.wasm
# (manifest `capabilities.wasm`; gitignored build output, built by
# `moon run publish:wasm` and in CI by .github/actions/module-wasm).
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

exec bash ../../tooling/rust/build-wasm.sh \
  --manifest-path crates/pdf-import/Cargo.toml \
  --package pdf-import --artifact pdf_import --profile wasm-release \
  --out packages/pdf-bundle/bin \
  --ensure-target
