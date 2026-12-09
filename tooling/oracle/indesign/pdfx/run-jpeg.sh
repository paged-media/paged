#!/usr/bin/env bash
#
# This file is part of paged (https://paged.media).
#
# paged is free software: you may redistribute it and/or modify it under the
# terms of the GNU Affero General Public License, version 3, as published by
# the Free Software Foundation, OR under the Paged Media Enterprise License
# (PMEL), a commercial license available from And The Next GmbH. Full
# copyright and license information is available in LICENSE.md, distributed
# with this source code.
#
# paged is distributed in the hope that it will be useful, but WITHOUT ANY
# WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS
# FOR A PARTICULAR PURPOSE. See the licenses for details.
#
#  @copyright  Copyright (c) And The Next GmbH
#  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
#
# Engine ADR 1378 — InDesign's JPEG export of the presets lane's documents,
# every page at 72, 150 and 300 ppi, the oracle of paged's JPEG export
# through the same script:
#
#   bash tooling/oracle/indesign/pdfx/run-jpeg.sh <work-dir>
#
# 1. puts the documents into <work-dir>/idml (as run-presets.sh does);
# 2. exports every page at each resolution into <work-dir>/indesign, by
#    export-jpeg.jsx through scripting/run-script.sh (which takes the shared
#    InDesign lock);
# 3. prints the command that runs the same script in paged, compares each
#    image pixel by pixel (ΔE2000, SSIM) and records the measurements:
#
#      PAGED_INDESIGN_JPEG_DIR=<work-dir> PAGED_INDESIGN_JPEG_WRITE=1 \
#        cargo nextest run -p paged-compat-ids-dom --test conformance --run-ignored only jpeg
#
# The images stay in the work directory and are never committed; the
# recording keeps their digests and the metrics. macOS with InDesign only;
# CI replays the recording.
set -euo pipefail

WORK="${1:?usage: run-jpeg.sh <work-dir>}"
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../../.." && pwd)"
CORE="$ROOT/engine/core"
DOCS="basic|transparency|images"
PPIS="72|150|300"

mkdir -p "$WORK/idml" "$WORK/indesign"
WORK="$(cd "$WORK" && pwd)"
cp "$CORE/corpus/ids-scripts/templates/basic.idml" "$WORK/idml/"
for f in transparency images; do
    (cd "$CORE" && cargo run -q -p paged-gen --bin paged-gen -- emit --sample "$f" --out "$WORK/idml")
    (cd "$CORE" && cargo run -q -p paged-gen --bin paged-gen -- links --sample "$f" --out "$WORK/idml")
done
cp "$CORE/corpus/generated-fixtures/checker-128.png" "$WORK/idml/"

bash "$HERE/../scripting/run-script.sh" --out "$WORK/indesign/run.json" \
    "$HERE/export-jpeg.jsx" dir="$WORK/idml" out="$WORK/indesign" docs="$DOCS" ppis="$PPIS"
cat "$WORK/indesign/run.json"
echo
echo "compare and record:"
echo "  (cd $CORE && PAGED_INDESIGN_JPEG_DIR=$WORK PAGED_INDESIGN_JPEG_WRITE=1 \\"
echo "     cargo nextest run -p paged-compat-ids-dom --test conformance --run-ignored only jpeg)"
