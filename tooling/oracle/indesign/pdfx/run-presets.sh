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
# Engine ADR 1359 — InDesign's export of the comparison's documents through
# each of its six built-in PDF presets, the oracle of paged's export
# through the same presets (the adapter's preset mapping):
#
#   bash tooling/oracle/indesign/pdfx/run-presets.sh <work-dir>
#
# 1. puts the documents into <work-dir>/idml: the conformance template
#    `basic`, and the paged-gen fixtures `transparency` and `images` with
#    the pictures they place (the checker, and the photo paged-gen draws);
# 2. exports each through each preset into <work-dir>/indesign, by
#    export-presets.jsx through scripting/run-script.sh (which takes the
#    shared InDesign lock);
# 3. prints the command that runs the same script in paged, compares and
#    records the measurements and the PDFs' metadata:
#
#      PAGED_INDESIGN_PRESETS_DIR=<work-dir> PAGED_INDESIGN_PRESETS_WRITE=1 \
#        cargo nextest run -p paged-compat-ids-dom --test conformance --run-ignored only presets
#
# The built-in presets' names are the ones a German InDesign gives them (it
# translates them; the PDF/X presets keep theirs), as the conformance cases
# name them. The PDF/X exports embed Adobe's output-intent profile: the
# PDFs stay in the work directory and are never committed; the recording
# keeps their digests and the metrics. macOS with InDesign only; CI replays
# the recording.
set -euo pipefail

WORK="${1:?usage: run-presets.sh <work-dir>}"
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../../.." && pwd)"
CORE="$ROOT/engine/core"
PRESETS="hqp=[Qualitativ hochwertiger Druck]|press=[Druckausgabequalität]|small=[Kleinste Dateigröße]|x1a=[PDF/X-1a:2001]|x3=[PDF/X-3:2002]|x4=[PDF/X-4:2008]"
DOCS="basic|transparency|images"

mkdir -p "$WORK/idml" "$WORK/indesign"
WORK="$(cd "$WORK" && pwd)"
cp "$CORE/corpus/ids-scripts/templates/basic.idml" "$WORK/idml/"
for f in transparency images; do
    (cd "$CORE" && cargo run -q -p paged-gen --bin paged-gen -- emit --sample "$f" --out "$WORK/idml")
    # The pictures paged-gen draws for the document (engine ADR 1375).
    (cd "$CORE" && cargo run -q -p paged-gen --bin paged-gen -- links --sample "$f" --out "$WORK/idml")
done
cp "$CORE/corpus/generated-fixtures/checker-128.png" "$WORK/idml/"

bash "$HERE/../scripting/run-script.sh" --out "$WORK/indesign/run.json" \
    "$HERE/export-presets.jsx" dir="$WORK/idml" out="$WORK/indesign" docs="$DOCS" presets="$PRESETS"
cat "$WORK/indesign/run.json"
echo
echo "compare and record:"
echo "  (cd $CORE && PAGED_INDESIGN_PRESETS_DIR=$WORK PAGED_INDESIGN_PRESETS_WRITE=1 \\"
echo "     cargo nextest run -p paged-compat-ids-dom --test conformance --run-ignored only presets)"
