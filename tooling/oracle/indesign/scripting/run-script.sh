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
# Run one ExtendScript file in InDesign desktop and report what a script
# runner reports: the completion value, its type, the console output and the
# error, as JSON. It is the InDesign half of the scripting conformance
# comparison (PM-0022, engine ADR 1321): the same script runs here and in
# paged, and the two results are compared.
#
#   bash tooling/oracle/indesign/scripting/run-script.sh [options] <script.jsx> [name=value ...]
#
# Options:
#   --out <file>    write the JSON result here (default: stdout)
#   --raw <file>    also write the completion value, as text, here
#   --timeout <s>   seconds to wait for InDesign (default 900)
#   --state <jsx>   after the script, evaluate this file too (before the
#                   documents are closed) and put its completion value, a
#                   string, in the result as `state` (the conformance
#                   harness's dump-state.jsx)
#
# Each name=value argument becomes `app.scriptArgs.setValue(name, value)`
# before the script runs; the script arguments are cleared before and after.
#
# The result:
#
#   { "result": <value>, "resultType": "<type>", "console": "<text>",
#     "error": null | { "number": n, "message": "...", "line": n,
#                       "name": "...", "fileName": "..." } }
#
# `result` is the completion value of `$.evalFile` (the value of the
# script's last expression statement): a string, number or boolean as
# itself, an array element by element, an InDesign object as its
# `toSpecifier()`, anything else as `String(value)`; `resultType` is
# `typeof`, or the class name for an object. `console` is everything the
# script wrote through `$.write`, `$.writeln` and `app.consoleout`
# (InDesign Server's console call, which desktop InDesign does not have).
# A document the script left open is closed without saving and named in
# `closed`.
#
# A `.idjs` file runs as a UXP script (`ScriptLanguage.UXPSCRIPT`, its
# arguments also as `require("uxp").script.args`): `result` is what it
# passes to `require("uxp").script.setResult`, `console` what it writes
# through `console`. Either way the script runs with
# `userInteractionLevel` at NEVER_INTERACT, so no dialog waits for a click.
#
# Takes the InDesign GUI while it runs and the shared lock
# /tmp/paged-indesign.lock (set PAGED_INDESIGN_LOCK_HELD=1 when the caller
# holds it already). macOS only; INDESIGN_APP names another install.
#
# Exit codes: 0 the script ran (its error, if any, is in the result) ·
#             2 usage · 3 InDesign did not answer · 4 no result was written.
set -euo pipefail

die() {
    local code="$1"
    shift
    printf 'run-script: %s\n' "$*" >&2
    exit "$code"
}

OUT=""
RAW=""
STATE=""
TIMEOUT=900
while [ $# -gt 0 ]; do
    case "$1" in
        --out) OUT="${2:?--out needs a file}"; shift 2 ;;
        --raw) RAW="${2:?--raw needs a file}"; shift 2 ;;
        --state) STATE="${2:?--state needs a file}"; shift 2 ;;
        --timeout) TIMEOUT="${2:?--timeout needs seconds}"; shift 2 ;;
        --) shift; break ;;
        -*) die 2 "unknown option $1" ;;
        *) break ;;
    esac
done
[ $# -ge 1 ] || die 2 "usage: run-script.sh [--out file] [--raw file] [--state jsx] [--timeout s] <script.jsx> [name=value ...]"
if [ -n "$STATE" ]; then
    [ -f "$STATE" ] || die 2 "no such state script: $STATE"
    STATE="$(cd "$(dirname "$STATE")" && pwd)/$(basename "$STATE")"
fi
[ "$(uname -s)" = "Darwin" ] || die 2 "this drives Adobe InDesign through osascript; macOS only"
[ -f "$1" ] || die 2 "no such script: $1"
SCRIPT="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
shift
APP="${INDESIGN_APP:-Adobe InDesign 2025}"

WORK="$(mktemp -d -t paged-ids-run)"
RESULT="$WORK/result.json"
RAWOUT="$WORK/raw.txt"
SHIM="$WORK/shim.jsx"
case "$SCRIPT$WORK" in
    *\"* | *\\*) die 2 "paths may not contain a double quote or a backslash" ;;
esac
# A `.idjs` file is a UXP script: the UXP lane below. Its wrapper and the
# file it answers in live in a folder under the home directory (UXP reads
# and writes there; the temporary directory it may not).
UXP=0
UXPDIR="$WORK"
case "$SCRIPT" in *.idjs)
    UXP=1
    UXPDIR="$(mktemp -d "${PAGED_UXP_HOME:-$HOME}/.paged-uxp-run.XXXXXX")"
    case "$UXPDIR" in *\"* | *\\*) die 2 "paths may not contain a double quote or a backslash" ;; esac
    ;;
esac
UXPWRAP="$UXPDIR/uxp.idjs"
UXPRESULT="$UXPDIR/uxp-result.txt"
SAVED="$WORK/saved.txt"

# Every argument crosses into the shim percent-encoded byte by byte, so a
# value may hold quotes, newlines or non-ASCII text; decodeURIComponent
# turns the UTF-8 bytes back into the string.
pct() { printf '%s' "$1" | od -An -v -tx1 | tr -d ' \n' | sed 's/\(..\)/%\1/g'; }
ARGS=""
for a in "$@"; do
    case "$a" in
        *=*) ;;
        *) die 2 "script arguments are name=value: $a" ;;
    esac
    ARGS="$ARGS[\"$(pct "${a%%=*}")\", \"$(pct "${a#*=}")\"],"
done
# No trailing comma: ExtendScript is ES3.
ARGS="${ARGS%,}"

# The shim in one of three modes: `es` runs an ExtendScript file;
# `uxp-start` and `uxp-finish` are the two halves of the UXP lane.
write_shim() {
    local MODE="$1"
    cat >"$2" <<JSX
// The run-script.sh shim (generated): script arguments, console capture,
// the completion value and the error, written as JSON to the result file.
//
// \$.evalFile runs a file in the scope of the function that calls it, so
// the script runs in a function of its own, where its variables cannot
// replace the shim's.
function pagedRunScriptFile(pagedFile) { return \$.evalFile(pagedFile); }
(function () {
    var RESULT = "$RESULT", RAW = "$RAWOUT", SCRIPT = "$SCRIPT", STATE = "$STATE";
    var MODE = "$MODE", UXPWRAP = "$UXPWRAP", UXPRESULT = "$UXPRESULT", SAVED = "$SAVED";
    var ARGS = [$ARGS];
    var out = [];
    function str(s) {
        var t = String(s).replace(/\\\\/g, "\\\\\\\\").replace(/"/g, '\\\\"')
            .replace(/\\n/g, "\\\\n").replace(/\\r/g, "\\\\r").replace(/\\t/g, "\\\\t");
        return '"' + t.replace(/[\\x00-\\x1f\\u2028\\u2029]/g, function (c) {
            return "\\\\u" + ("000" + c.charCodeAt(0).toString(16)).slice(-4);
        }) + '"';
    }
    function className(v) {
        try { if (v.constructor && v.constructor.name) return String(v.constructor.name); } catch (e) {}
        return "object";
    }
    function typeName(v) {
        if (v === null) return "null";
        var t = typeof v;
        if (t !== "object") return t;
        if (v instanceof Array) return "Array";
        return className(v);
    }
    function value(v, depth) {
        if (v === null || v === undefined) return "null";
        var t = typeof v;
        if (t === "string") return str(v);
        if (t === "number") return isFinite(v) ? String(v) : str(String(v));
        if (t === "boolean") return v ? "true" : "false";
        if (v instanceof Array) {
            if (depth > 8) return str("[deep array]");
            var a = [];
            for (var i = 0; i < v.length; i++) a.push(value(v[i], depth + 1));
            return "[" + a.join(",") + "]";
        }
        try { if (typeof v.toSpecifier === "function") return str(v.toSpecifier()); } catch (e) {}
        return str(String(v));
    }
    function write(path, text) {
        var f = File(path);
        f.encoding = "UTF-8";
        f.lineFeed = "Unix";
        if (!f.open("w")) return;
        f.write(text);
        f.close();
    }
    function read(path) {
        var f = File(path);
        f.encoding = "UTF-8";
        if (!f.exists || !f.open("r")) return "";
        var t = f.read();
        f.close();
        return t;
    }
    function docNames() {
        var n = [];
        for (var i = 0; i < app.documents.length; i++) {
            try { n.push(String(app.documents[i].name)); } catch (e) { n.push(""); }
        }
        return n;
    }
    // Each argument as String() gives it, as \$.write itself prints them
    // (join would print null and undefined as nothing).
    function joined(args) {
        var s = "";
        for (var i = 0; i < args.length; i++) s += String(args[i]);
        return s;
    }
    function errorOf(e) {
        var isObject = e !== null && typeof e === "object";
        return "{" + '"number":' + (typeof e.number === "number" ? e.number : "null") +
            ',"message":' + str(e.message === undefined ? e : e.message) +
            ',"line":' + (typeof e.line === "number" ? e.line : "null") +
            ',"name":' + (isObject && e.name !== undefined ? str(e.name) : "null") +
            ',"fileName":' + (isObject && e.fileName !== undefined ? str(e.fileName) : "null") + "}";
    }
    var sp = app.scriptPreferences;
    var saved, before;
    if (MODE === "uxp-finish") {
        // What the start step kept.
        var kept = eval("(" + read(SAVED) + ")");
        saved = kept.saved;
        before = kept.before;
    } else {
        saved = { level: sp.userInteractionLevel, unit: sp.measurementUnit, redraw: sp.enableRedraw };
        before = docNames();
        // No dialog or alert may wait for a click: one that does blocks every
        // later call to InDesign (30486) until someone dismisses it.
        sp.userInteractionLevel = UserInteractionLevels.NEVER_INTERACT;
        app.scriptArgs.clear();
        for (var i = 0; i < ARGS.length; i++) {
            app.scriptArgs.setValue(decodeURIComponent(ARGS[i][0]), decodeURIComponent(ARGS[i][1]));
        }
    }
    if (MODE === "uxp-start") {
        // Keep what the finish step restores, then start the UXP script
        // (its arguments are app.scriptArgs, set above; doScript is given
        // none): doScript returns at the script's first await, and the
        // shell waits for the rest.
        var names = [];
        for (var n = 0; n < before.length; n++) names.push(str(before[n]));
        write(SAVED, '{"saved":{"level":' + Number(saved.level) + ',"unit":' + Number(saved.unit) +
            ',"redraw":' + (saved.redraw ? "true" : "false") + '},"before":[' + names.join(",") + "]}");
        try {
            app.doScript(File(UXPWRAP), ScriptLanguage.UXPSCRIPT);
        } catch (e) {
            // A script that does not compile throws here, before it runs.
            write(UXPRESULT, 'null\\n"undefined"\\n""\\n' + errorOf(e));
        }
        return;
    }
    var result, error = "null", type = "undefined", resultJson = null, consoleText = null;
    if (MODE === "uxp-finish") {
        // The wrapper's four lines: the result, its type, the console, the error.
        var lines = read(UXPRESULT).split("\\n");
        if (lines.length === 4) {
            resultJson = lines[0];
            result = eval("(" + resultJson + ")");
            type = eval(lines[1]);
            consoleText = eval(lines[2]);
            error = lines[3];
        } else {
            error = '{"number":null,"message":"the UXP script wrote no result","line":null,"name":null,"fileName":null}';
        }
    } else {
        var hadWrite = \$.write, hadWriteln = \$.writeln;
        \$.write = function () { out.push(joined(arguments)); };
        \$.writeln = function () { out.push(joined(arguments) + "\\n"); };
        // An expando on app is dropped without an error; the class's prototype
        // takes one.
        Application.prototype.consoleout = function (s) { out.push(String(s) + "\\n"); };
        try {
            result = pagedRunScriptFile(File(SCRIPT));
            type = typeName(result);
        } catch (e) {
            error = errorOf(e);
        }
        \$.write = hadWrite;
        \$.writeln = hadWriteln;
        delete Application.prototype.consoleout;
    }
    app.scriptArgs.clear();
    // The state the script left, read before anything is closed.
    var state = "";
    if (STATE !== "") {
        try {
            state = ',\\n  "state": ' + str(pagedRunScriptFile(File(STATE)));
        } catch (e) {
            state = ',\\n  "state": ' + str('{"error":' + (typeof e.number === "number" ? e.number : 0) + "}");
        }
    }
    // Close what the script left open, newest first, without saving.
    var closed = [];
    for (var d = app.documents.length - 1; d >= 0; d--) {
        var name = "";
        try { name = String(app.documents[d].name); } catch (e) {}
        var known = false;
        for (var b = 0; b < before.length; b++) if (before[b] === name) known = true;
        if (!known) {
            try { app.documents[d].close(SaveOptions.NO); closed.push(str(name)); } catch (e) {}
        }
    }
    sp.userInteractionLevel = saved.level;
    sp.measurementUnit = saved.unit;
    sp.enableRedraw = saved.redraw;
    var json = "{\\n" + '  "result": ' + (resultJson !== null ? resultJson : value(result, 0)) + ",\\n" +
        '  "resultType": ' + str(type) + ",\\n" +
        '  "console": ' + str(consoleText !== null ? consoleText : out.join("")) + ",\\n" +
        '  "error": ' + error + state +
        (closed.length ? ',\\n  "closed": [' + closed.join(",") + "]" : "") + "\\n}\\n";
    write(RESULT, json);
    if (result !== undefined && result !== null) write(RAW, String(result));
})();
JSX
}

# The UXP lane. A UXP script runs after `doScript` returns, and an error
# that escapes it opens a modal alert, which blocks InDesign until someone
# clicks it away. So the script runs as the body of an async function whose
# `require` and `console` are the wrapper's: a throw or a rejection is
# caught, `require("uxp").script.setResult` is kept (`args` passed on), and
# the result, its type, the console and the error are written as four JSON
# lines to a file the shell waits for, while InDesign is free to run it.
# The wrapper awaits that function at its top level: InDesign 20.0.1 keeps
# a UXP script's context only while its top-level promise is pending, and a
# promise left floating never resumes (engine ADR 1370).
if [ "$UXP" = 1 ]; then
    {
        printf '// The run-script.sh UXP wrapper (generated).\nawait (async (pagedDir) => {\n'
        cat <<'UXPHEAD'
const pagedRun = { result: undefined, console: "", error: null };
let pagedUxp = null;
const pagedAnswer = async () => {
    const type = (v) => v === null ? "null" : typeof v !== "object" ? typeof v
        : Array.isArray(v) ? "Array" : (v.constructor && v.constructor.name) || "object";
    let result = "null";
    try {
        result = pagedRun.result === undefined ? "null" : JSON.stringify(pagedRun.result, (k, x) =>
            x && typeof x === "object" && typeof x.toSpecifier === "function" ? x.toSpecifier() : x);
    } catch (e) {}
    const lines = [result, JSON.stringify(type(pagedRun.result)), JSON.stringify(pagedRun.console),
        JSON.stringify(pagedRun.error)].join("\n");
    const fs = (pagedUxp || require("uxp")).storage.localFileSystem;
    for (const url of ["file://" + pagedDir, "file:" + pagedDir]) {
        try {
            const folder = await fs.getEntryWithUrl(url);
            const file = await folder.createFile("uxp-result.txt", { overwrite: true });
            await file.write(lines);
            return;
        } catch (e) {}
    }
};
try {
    pagedUxp = require("uxp");
    const script = { args: pagedUxp.script.args, setResult: (v) => { pagedRun.result = v; } };
    const module = { script };
    for (const k of ["storage", "shell", "host", "versions", "entrypoints", "dialog", "os"]) {
        try {
            if (pagedUxp[k] !== undefined) module[k] = pagedUxp[k];
        } catch (e) {}
    }
    const write = (...a) => { pagedRun.console += a.map(String).join(" ") + "\n"; };
    const console = { log: write, info: write, warn: write, error: write };
    const required = (name) => (name === "uxp" ? module : require(name));
    await (async (require, console) => {
UXPHEAD
        cat "$SCRIPT"
        cat <<'UXPTAIL'

    })(required, console);
} catch (e) {
    pagedRun.error = {
        number: e && typeof e.number === "number" ? e.number : null,
        message: String(e && e.message !== undefined ? e.message : e),
        line: e && typeof e.line === "number" ? e.line : null,
        name: e && e.name !== undefined ? String(e.name) : null,
        fileName: null,
    };
}
await pagedAnswer();
UXPTAIL
        printf '})("%s").catch(() => {});\n' "$UXPDIR"
    } >"$UXPWRAP"
fi

# The shared lock: one InDesign, several sessions.
if [ "${PAGED_INDESIGN_LOCK_HELD:-}" != "1" ]; then
    until mkdir /tmp/paged-indesign.lock 2>/dev/null; do sleep 15; done
    trap 'rmdir /tmp/paged-indesign.lock; rm -rf "$WORK" "$UXPDIR"' EXIT
else
    trap 'rm -rf "$WORK" "$UXPDIR"' EXIT
fi

# `do script` is spelled by its raw event code and the reply timeout lifted
# with `with timeout`: see ../run-export.sh for why.
run_shim() {
    local rc=0
    osascript >"$WORK/osascript.out" 2>"$WORK/osascript.err" <<OSA || rc=$?
with timeout of $TIMEOUT seconds
    tell application "$APP"
        «event K2  dosc» (POSIX file "$1") given «class doLg»:«constant ****JSLg»
    end tell
end timeout
OSA
    if [ "$rc" -ne 0 ]; then
        cat "$WORK/osascript.err" >&2
        die 3 "InDesign did not answer (osascript exit $rc); a modal dialog may be open"
    fi
}
# InDesign must have finished launching: a script sent while it still was
# made it quit (-609). Two answers to `get version` in a row, each within
# ten seconds.
answers=0
waited=0
until [ "$answers" -ge 2 ]; do
    if osascript -e "with timeout of 10 seconds" -e "tell application \"$APP\" to get version" \
        -e "end timeout" >/dev/null 2>&1; then
        answers=$((answers + 1))
    else
        answers=0
    fi
    [ "$answers" -ge 2 ] && break
    waited=$((waited + 2))
    [ "$waited" -ge "$TIMEOUT" ] && die 3 "InDesign did not answer get version twice in a row"
    sleep 2
done
if [ "$UXP" = 1 ]; then
    write_shim uxp-start "$WORK/start.jsx"
    write_shim uxp-finish "$WORK/finish.jsx"
    run_shim "$WORK/start.jsx"
    waited=0
    until [ -s "$UXPRESULT" ] || [ "$waited" -ge "$TIMEOUT" ]; do
        sleep 1
        waited=$((waited + 1))
    done
    run_shim "$WORK/finish.jsx"
else
    write_shim es "$SHIM"
    run_shim "$SHIM"
fi
[ -s "$RESULT" ] || die 4 "the shim wrote no result (did the script stop InDesign's engine?)"
if [ -n "$RAW" ]; then
    if [ -f "$RAWOUT" ]; then cp "$RAWOUT" "$RAW"; else : >"$RAW"; fi
fi
if [ -n "$OUT" ]; then cp "$RESULT" "$OUT"; else cat "$RESULT"; fi
