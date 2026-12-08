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

// GREP find and change, recorded with InDesign and replayed in paged's
// adapter (tests/grep.rs). The patterns arrive as the script argument
// `patterns`, a JSON array of { id, find, change, options }; every pattern
// runs on a fresh copy of one multilingual text in one story. The completion
// value is the JSON text
//
//   { "indesign": <app.version>, "results": { <id>: {
//       "hits": [[index, contents], ...]        story.findGrep()
//       "changed": [[index, contents], ...]     story.changeGrep(), change cases
//       "after": "<story contents>"             after the change
//       "error": { "number": n, "message": "..." }  instead, when it throws
//   } } }
//
// A hit's contents is its text, or { "enum": "<name>" } when InDesign
// answers a special character as an enumeration value. ES3, plain ASCII.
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
        if (typeof v === "number") return isFinite(v) ? String(v) : "null";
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
    function contents(t) {
        var c = t.contents;
        if (typeof c === "string") return c;
        return { "enum": String(c) };
    }
    function ranges(found) {
        var out = [];
        for (var i = 0; i < found.length; i++) out.push([found[i].index, contents(found[i])]);
        return out;
    }
    function failed(e) {
        var isObject = e !== null && typeof e === "object";
        return {
            number: isObject && typeof e.number === "number" ? e.number : null,
            message: String(isObject && e.message !== undefined ? e.message : e)
        };
    }

    // The text: accented Latin, ligature-prone words, numbers, addresses, an
    // empty paragraph, Greek, Cyrillic, CJK, other digits, the special
    // characters InDesign keeps as plain Unicode (a forced line break is
    // "\n"), quotes, repeated words and an astral character.
    var TEXT = [
        "Caf\u00e9 cr\u00e8me br\u00fbl\u00e9e, M\u00fcller & Pe\u00f1a: fa\u00e7ade, \u00d8rsted, \u00e5ngstr\u00f6m, Stra\u00dfe, \u00c9COLE, na\u00efve.",
        "The office \ufb01nal waffle draft; affluent \ufb02ow. UPPER lower Title MiXeD camelCase iPhone ABC abc Abc 123abc abc123.",
        "Prices: 1,234.56 EUR or 1.234,56 \u20ac; 3.14 and -42 (+7); 2026-12-07; 50% off; #tag $5 a_b a/b x*y [br] {c} <b>one</b> and <b>two</b>.",
        "Mail info@example.com or j.doe+news@mail.example.org; see https://www.example.org/path?q=1&r=2.",
        "",
        "\u039a\u03b1\u03bb\u03b7\u03bc\u03ad\u03c1\u03b1 \u03ba\u03cc\u03c3\u03bc\u03b5 \u03a3\u039f\u03a6\u0399\u0391; \u041f\u0440\u0438\u0432\u0435\u0442, \u043c\u0438\u0440 \u0401\u0451; " +
            "\u6771\u4eac\u90fd\u306e\u6f22\u5b57 \u30ab\u30bf\u30ab\u30ca; \u0660\u0661\u0662\u0663 \u06f4\u06f5 \uff11\uff12; x\u00b2 \u2167 \u00bd.",
        "Tab\there\tand a forced\nbreak; em\u2014dash en\u2013dash wait\u2026 \u2022 bullet; nb\u00a0sp fix\u202fnb thin\u2009sp hair\u200asp " +
            "em\u2003sp en\u2002sp; soft\u00adhy non\u2011break; \u00a9 \u00ae \u2122 \u00a7 \u00b6.",
        "Spaces: fig\u2007pun\u2008thi\u2004qua\u2005six\u2006flu\u2001sh; zw\u200bnj\u200cend; e\u0301 combining.",
        "Quotes: \u201cdouble\u201d \u2018single\u2019 \u201eGerman\u201c \u201aalso\u2018 \u00abguill\u00bb \u2039one\u203a straight \"dq\" and 'sq' it's.",
        "Joins: test-case e-mail x+y a=b R&D it's l'eau 3>2 a<b x.y a,b a/b a@b a*b a?b a:b a!b a#b a%b a|b a~!b a^b a$b a\u2010b a\u2012b a\u00b7b.",
        "the the cat sat sat on the mat; aa bb abab xyzzy; Smile \ud83d\ude00 done."
    ].join("\r");

    var patterns = eval("(" + app.scriptArgs.getValue("patterns") + ")");
    var results = {};
    var doc = app.documents.add();
    // Straight quotes stay straight (InDesign would curl them on writing).
    try { doc.textPreferences.typographersQuotes = false; } catch (e) {}
    var frame = doc.pages[0].textFrames.add({ geometricBounds: ["36pt", "36pt", "756pt", "540pt"] });
    var story = frame.parentStory;
    try {
        for (var i = 0; i < patterns.length; i++) {
            var p = patterns[i];
            var r = {};
            try {
                // Through the story: a frame writes only the text it shows.
                story.contents = TEXT;
                app.findGrepPreferences = NothingEnum.nothing;
                app.changeGrepPreferences = NothingEnum.nothing;
                var options = p.options || {};
                if (options.caseSensitive !== undefined) {
                    app.findChangeGrepOptions.caseSensitive = options.caseSensitive;
                }
                app.findGrepPreferences.findWhat = p.find;
                r.hits = ranges(story.findGrep());
                if (p.change !== null && p.change !== undefined) {
                    app.changeGrepPreferences.changeTo = p.change;
                    r.changed = ranges(story.changeGrep());
                    r.after = String(story.contents);
                }
            } catch (e) {
                r = { error: failed(e) };
            }
            results[p.id] = r;
        }
    } finally {
        app.findGrepPreferences = NothingEnum.nothing;
        app.changeGrepPreferences = NothingEnum.nothing;
        doc.close(SaveOptions.NO);
    }
    return json({ indesign: String(app.version), results: results });
})();
