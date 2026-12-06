/*
 * This file is part of paged (https://paged.media).
 *
 * paged is free software: you may redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License, version 3, as published by
 * the Free Software Foundation, OR under the Paged Media Enterprise License
 * (PMEL), a commercial license available from And The Next GmbH. Full
 * copyright and license information is available in LICENSE.md, distributed
 * with this source code.
 *
 * paged is distributed in the hope that it will be useful, but WITHOUT ANY
 * WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS
 * FOR A PARTICULAR PURPOSE. See the licenses for details.
 *
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

// The state a conformance case leaves (engine ADR 1326), `paged.ids-state/1`:
// InDesign (run-conformance.sh) and paged (the conformance runner) both run
// this after the case's script, on the documents it left open, and the two
// dumps are compared, geometry within 0.01 pt and text exactly.
//
//   documents[]   in app.documents order
//     saved       whether it has been saved
//     name        its name once saved (an untitled name depends on the
//                 application's session and language), else null
//     pages       the page count
//     textFrames  each text frame's geometricBounds [y1, x1, y2, x2] in
//                 points, contents and label, ordered by page, then top,
//                 then left
//     stories     each story's contents, sorted
//
// A read that throws is recorded as {"error": <number>}: a member paged
// does not support yet shows where the dumps part. The measurement unit is
// points while it runs and restored after. ES3, plain ASCII; the completion
// value is the JSON text.
(function () {
    function str(s) {
        var t = String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"')
            .replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t");
        return '"' + t.replace(/[^\x20-\x7e]/g, function (c) {
            return "\\u" + ("000" + c.charCodeAt(0).toString(16)).slice(-4);
        }) + '"';
    }
    function json(v) {
        if (v === null || v === undefined) return "null";
        if (typeof v === "string") return str(v);
        if (typeof v === "number") return isFinite(v) ? String(Math.round(v * 10000) / 10000) : "null";
        if (typeof v === "boolean") return v ? "true" : "false";
        if (v instanceof Array) {
            var a = [];
            for (var i = 0; i < v.length; i++) a.push(json(v[i]));
            return "[" + a.join(",") + "]";
        }
        var o = [];
        for (var k in v) if (v.hasOwnProperty(k)) o.push(str(k) + ":" + json(v[k]));
        return "{" + o.join(",") + "}";
    }
    function failed(e) {
        return { error: e !== null && typeof e === "object" && typeof e.number === "number" ? e.number : String(e) };
    }
    function get(fn) {
        try { return fn(); } catch (e) { return failed(e); }
    }
    function isError(v) {
        return v !== null && typeof v === "object" && !(v instanceof Array) && v.hasOwnProperty("error");
    }
    function list(collection, each) {
        var n = get(function () { return collection().length; });
        if (isError(n)) return n;
        var out = [];
        for (var i = 0; i < n; i++) out.push(each(i));
        return out;
    }
    function frame(tf, pageIndex) {
        return {
            page: pageIndex,
            bounds: get(function () {
                var b = tf.geometricBounds;
                return [b[0], b[1], b[2], b[3]];
            }),
            contents: get(function () { return String(tf.contents); }),
            label: get(function () { return String(tf.label); })
        };
    }
    function before(a, b) {
        if (a.page !== b.page) return a.page - b.page;
        if (isError(a.bounds) || isError(b.bounds)) return 0;
        if (a.bounds[0] !== b.bounds[0]) return a.bounds[0] - b.bounds[0];
        return a.bounds[1] - b.bounds[1];
    }
    function sorted(texts) {
        if (isError(texts)) return texts;
        return texts.sort(function (a, b) {
            var x = json(a), y = json(b);
            return x < y ? -1 : (x > y ? 1 : 0);
        });
    }
    function doc(d) {
        var saved = get(function () { return d.saved === true; });
        var frames = [];
        var pages = list(function () { return d.pages; }, function (p) {
            var page = d.pages[p];
            var onPage = list(function () { return page.textFrames; }, function (i) { return frame(page.textFrames[i], p); });
            if (isError(onPage)) frames.push({ page: p, error: onPage.error });
            else for (var i = 0; i < onPage.length; i++) frames.push(onPage[i]);
            return p;
        });
        // A stable order: the dump compares content, not collection order.
        for (var i = 1; i < frames.length; i++) {
            for (var j = i; j > 0 && before(frames[j - 1], frames[j]) > 0; j--) {
                var t = frames[j - 1]; frames[j - 1] = frames[j]; frames[j] = t;
            }
        }
        return {
            saved: saved,
            name: saved === true ? get(function () { return String(d.name); }) : null,
            pages: isError(pages) ? pages : pages.length,
            textFrames: frames,
            stories: sorted(list(function () { return d.stories; }, function (s) {
                return get(function () { return String(d.stories[s].contents); });
            }))
        };
    }
    var prefs = app.scriptPreferences;
    var unit = get(function () { return prefs.measurementUnit; });
    get(function () { prefs.measurementUnit = MeasurementUnits.POINTS; });
    var out = { schema: "paged.ids-state/1", documents: null };
    try {
        out.documents = list(function () { return app.documents; }, function (i) { return doc(app.documents[i]); });
    } finally {
        if (!isError(unit)) get(function () { prefs.measurementUnit = unit; });
    }
    return json(out);
})();
