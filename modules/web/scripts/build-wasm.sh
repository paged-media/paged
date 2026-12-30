#!/usr/bin/env bash
# build-wasm.sh — build the web-render crate to the bundle's two wasm
# artifacts (web ADR 418), both from the same sources:
#
#   web_source  default features: the module's rules (source model, template
#     pass, sanitiser, CSS scans, bake planner), which `web-model` loads with
#     the module. Small, no layout engine.
#   blitz_web   the `blitz` feature: the layout engine (Stylo/Taffy/Parley,
#     the capture sink and the vendored font), loaded on the first render.
#
# Two modes:
#
#   --engine  both: what the bundle ships and every test lane uses.
#   (default) web_source alone, which is quick to build and enough for the
#     specs that lay nothing out.
#
# Both stamp the source hash (tooling/js/source-hash.mjs) into each wasm and
# into bin/SOURCE_HASH, so packages/web-bundle/test/wasm-fresh.spec.ts can
# tell a wasm built from these sources from one built from older ones.
#
# The steps, the pin check against the engine workspace's Cargo.lock
# (docs/development/one-workspace.md), wasm-opt and the size gates are the
# shared tooling/rust/build-wasm.sh. The workspace's `wasm-release` profile
# (release + fat LTO in one codegen unit) is what the shipped size depends on.
# The ceilings are the manifest's `capabilities.wasm[].maxBytes` (read by the
# build, so the two cannot drift): the shipped size plus a small margin, so
# growth fails the build and a raise is a reviewed change. The app-wide sum is
# the editor's concern (its scripts/wasm-budget.mjs).
#
# Output: packages/web-bundle/bin/{web_source,blitz_web}*.{wasm,js}
# (gitignored).
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

build() {
  local name=$1
  shift
  echo "build-wasm: web, $name"
  bash ../../tooling/rust/build-wasm.sh \
    --manifest-path packages/web-render/Cargo.toml \
    --package web-render --artifact web_render --out-name "$name" \
    --profile wasm-release "$@" \
    --out packages/web-bundle/bin \
    --source-hash web --hash-env WEB_RENDER_SOURCE_HASH \
    --manifest packages/web-bundle/manifest.json \
    --ensure-target --brotli
}

build web_source
if [[ "${1:-}" == "--engine" ]]; then
  build blitz_web --features blitz
fi
