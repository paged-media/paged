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
# Engine ADR 1336 — InDesign's own PDF/X-1a of the paged-gen fixtures, the
# oracle of paged's PDF/X-1a export:
#
#   bash tooling/oracle/indesign/pdfx/run-pdfx.sh <work-dir> [preset]
#
# 1. emits the fixtures the comparison names (paged-gen) into
#    <work-dir>/idml, with the links they place beside them;
# 2. exports each through InDesign's preset (default "[PDF/X-1a:2001]",
#    which keeps its name in every locale) into <work-dir>/indesign, by
#    export-pdfx.jsx through scripting/run-script.sh (which takes the
#    shared InDesign lock);
# 3. prints the command that compares paged's export against them and
#    records the measurements:
#
#      PAGED_INDESIGN_PDFX_DIR=<work-dir>/indesign PAGED_INDESIGN_PDFX_WRITE=1 \
#        cargo nextest run -p paged-export-pdf --run-ignored only indesign_pdfx
#
# InDesign's PDFs embed Adobe's output-intent profile: they stay in the
# work directory and are never committed; the recording keeps their
# digests and the metrics. macOS with InDesign only; CI replays the
# recording.
set -euo pipefail

WORK="${1:?usage: run-pdfx.sh <work-dir> [preset]}"
PRESET="${2:-[PDF/X-1a:2001]}"
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../../.." && pwd)"
CORE="$ROOT/engine/core"
FIXTURES=(text strokes-fills gradients images placed-pdf swatches tints transparency effects
    transparency-targets feather-strokes rect-shadows line-shadows)

mkdir -p "$WORK/idml" "$WORK/indesign"
WORK="$(cd "$WORK" && pwd)"
for f in "${FIXTURES[@]}"; do
    (cd "$CORE" && cargo run -q -p paged-gen --bin paged-gen -- emit --sample "$f" --out "$WORK/idml")
    # The pictures paged-gen draws for the fixture (engine ADR 1375).
    (cd "$CORE" && cargo run -q -p paged-gen --bin paged-gen -- links --sample "$f" --out "$WORK/idml")
done
# The links the fixtures place: the checker beside the IDMLs, the placed
# PDF where its absolute link points.
cp "$CORE/corpus/generated-fixtures/checker-128.png" "$WORK/idml/"
mkdir -p /tmp/paged-placed-art
cp "$CORE/corpus/generated/placed-pdf-Links/placed-art.pdf" /tmp/paged-placed-art/

bash "$HERE/../scripting/run-script.sh" --out "$WORK/indesign/run.json" \
    "$HERE/export-pdfx.jsx" dir="$WORK/idml" out="$WORK/indesign" preset="$PRESET"
cat "$WORK/indesign/run.json"
echo
echo "compare and record:"
echo "  (cd $CORE && PAGED_INDESIGN_PDFX_DIR=$WORK/indesign PAGED_INDESIGN_PDFX_WRITE=1 \\"
echo "     cargo nextest run -p paged-export-pdf --run-ignored only indesign_pdfx)"
