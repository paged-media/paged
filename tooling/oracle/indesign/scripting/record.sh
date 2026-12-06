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
# Record the desktop semantics probe: generate its two templates with
# paged-gen in a temporary directory, list the template's `Self` ids, run
# semantics-probe.jsx in InDesign through run-script.sh, and write
# recorded/semantics.json. Takes the InDesign GUI for a minute.
#
#   bash tooling/oracle/indesign/scripting/record.sh [out.json]
#
# Exit codes: those of run-script.sh, and 5 when the probe raised instead of
# returning its recording (nothing is written).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
CORE="$(cd "$HERE/../../../../engine/core" && pwd)"
OUT="${1:-$HERE/recorded/semantics.json}"
PROBE="$HERE/semantics-probe.jsx"

n="$(LC_ALL=C tr -d '\11\12\15\40-\176' <"$PROBE" | wc -c | tr -d ' ')"
[ "$n" -eq 0 ] || { echo "record: $n non-ASCII byte(s) in $PROBE" >&2; exit 2; }

WORK="$(mktemp -d -t paged-ids-semantics)"
trap 'rm -rf "$WORK"' EXIT
# The templates: one page of sixteen text frames with their own stories, and
# a second document for the order of app.documents.
A=forced-line-break
B=tab-breaks
(cd "$CORE" && cargo run -q -p paged-gen -- emit --sample "$A" --out "$WORK" &&
    cargo run -q -p paged-gen -- emit --sample "$B" --out "$WORK")
# "<Kind> <Self>" for every u-id the template's spreads, stories and
# designmap declare.
{
    unzip -p "$WORK/$A.idml" 'Spreads/*.xml' 'MasterSpreads/*.xml' 'Stories/*.xml' designmap.xml |
        grep -o '<\(Spread\|MasterSpread\|Page\|TextFrame\|Story\|Layer\) Self="u[0-9a-f]*"' |
        sed 's/^<\([A-Za-z]*\) Self="\(u[0-9a-f]*\)"$/\1 \2/'
} >"$WORK/self-ids.txt"

RESULT="$WORK/result.json"
bash "$HERE/run-script.sh" --out "$RESULT" --raw "$WORK/recording.json" "$PROBE" \
    "idmlA=$WORK/$A.idml" "idmlB=$WORK/$B.idml" "idmlAName=$A.idml" "idmlBName=$B.idml" \
    "selfIds=$WORK/self-ids.txt" \
    "probeSha256=$(shasum -a 256 <"$PROBE" | cut -d' ' -f1)" \
    "date=$(date -u +%Y-%m-%d)"
if ! grep -q '"error": null' "$RESULT"; then
    cat "$RESULT" >&2
    echo "record: the probe raised; nothing written" >&2
    exit 5
fi
grep -q '"schema": "paged.ids-semantics/1"' "$WORK/recording.json" ||
    { echo "record: the probe returned no recording" >&2; exit 5; }
mkdir -p "$(dirname "$OUT")"
cp "$WORK/recording.json" "$OUT"
echo "==> $OUT ($(grep -c '"id":' "$OUT") observations)"
