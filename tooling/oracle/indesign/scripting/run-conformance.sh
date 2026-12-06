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
# Record the scripting conformance cases with the local InDesign (engine ADR
# 1326): each case's script runs through run-script.sh with dump-state.jsx,
# and recorded/indesign.json (plus the exports the case compares by
# content) is written next to it. CI replays the recordings; only this
# script needs InDesign.
#
#   bash tooling/oracle/indesign/scripting/run-conformance.sh [case ...]
#   bash tooling/oracle/indesign/scripting/run-conformance.sh --cases <dir> [case ...]
#
# Without names every case is recorded; --cases records a private lane's
# folder ($PAGED_CORPUS_DIR/ids-scripts) instead of
# engine/core/corpus/ids-scripts. Takes the shared lock
# /tmp/paged-indesign.lock once for all cases (PAGED_INDESIGN_LOCK_HELD=1
# when the caller holds it). macOS only.
#
# Exit codes: those of run-script.sh; 1 when a case could not be recorded.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
[ "$(uname -s)" = "Darwin" ] || { echo "run-conformance: macOS only (it drives InDesign)" >&2; exit 2; }
command -v bun >/dev/null || { echo "run-conformance: bun is not on PATH" >&2; exit 2; }

if [ "${PAGED_INDESIGN_LOCK_HELD:-}" != "1" ]; then
    until mkdir /tmp/paged-indesign.lock 2>/dev/null; do sleep 15; done
    trap 'rmdir /tmp/paged-indesign.lock' EXIT
fi
PAGED_INDESIGN_LOCK_HELD=1 bun "$HERE/conformance.mjs" record "$@"
