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

// The desktop semantics probe (engine ADR 1321): what InDesign's scripting
// runtime does in the corners a compatible runtime must reproduce, recorded
// as observations with stable ids. record.sh runs it through run-script.sh
// and writes recorded/semantics.json (`paged.ids-semantics/1`).
//
// Script arguments (app.scriptArgs):
//   idmlA, idmlB   two IDML templates (paged-gen output) in a temp directory
//   selfIds        a text file of the `Self` ids in idmlA, "<Kind> <Self>"
//   probeSha256    this file's sha256, date   the recording's provenance
//
// The completion value is the recording, a JSON string. Every document the
// probe opens or makes is closed with SaveOptions.NO. ES3 only, plain ASCII.

(function () {
    var args = app.scriptArgs;
    var IDML_A = args.getValue("idmlA"), IDML_B = args.getValue("idmlB");
    var SELF_IDS = args.getValue("selfIds");
    var observations = [];
    var opened = [];

    // --- JSON ---------------------------------------------------------------
    function str(s) {
        var t = String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"')
            .replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t");
        return '"' + t.replace(/[^\x20-\x7e]/g, function (c) {
            return "\\u" + ("000" + c.charCodeAt(0).toString(16)).slice(-4);
        }) + '"';
    }
    function isDom(v) {
        try { return typeof v.toSpecifier === "function"; } catch (e) { return false; }
    }
    function json(v, depth) {
        if (depth === undefined) depth = 0;
        if (v === undefined) return '"<undefined>"';
        if (v === null) return "null";
        var t = typeof v;
        if (t === "string") return str(v);
        if (t === "number") return isFinite(v) ? String(v) : str("<" + String(v) + ">");
        if (t === "boolean") return v ? "true" : "false";
        if (depth > 6) return str("<deep>");
        if (v instanceof Array) {
            var a = [];
            for (var i = 0; i < v.length; i++) a.push(json(v[i], depth + 1));
            return "[" + a.join(",") + "]";
        }
        if (isDom(v)) {
            try { return str("<" + v.constructor.name + " " + spec(v) + ">"); } catch (e) { return str("<dom>"); }
        }
        if (t === "object" && v.constructor === Object) {
            var o = [];
            for (var k in v) if (v.hasOwnProperty(k)) o.push(str(k) + ":" + json(v[k], depth + 1));
            return "{" + o.join(",") + "}";
        }
        return str("<" + t + " " + String(v) + ">");
    }

    // --- recording ------------------------------------------------------------
    function err(e) {
        var r = {};
        if (e === null || typeof e !== "object") { r.thrown = typeof e; r.value = String(e); return r; }
        r.name = e.name === undefined ? null : String(e.name);
        r.number = typeof e.number === "number" ? e.number : null;
        r.message = e.message === undefined ? null : String(e.message);
        return r;
    }
    // One observation: the value fn returns, or the error it throws.
    function obs(id, fn) {
        try {
            observations.push('{"id":' + str(id) + ',"value":' + json(fn()) + "}");
        } catch (e) {
            observations.push('{"id":' + str(id) + ',"error":' + json(err(e)) + "}");
        }
    }
    // An observation of an expression evaluated in its own eval, so a
    // syntax error is an observation too; line numbers are the eval's own.
    function obsEval(id, src) {
        try {
            observations.push('{"id":' + str(id) + ',"value":' + json(eval(src)) + "}");
        } catch (e) {
            var r = err(e);
            r.line = typeof e.line === "number" ? e.line : null;
            r.isReferenceError = e instanceof ReferenceError;
            r.isTypeError = e instanceof TypeError;
            r.isSyntaxError = e instanceof SyntaxError;
            r.isError = e instanceof Error;
            observations.push('{"id":' + str(id) + ',"error":' + json(r) + "}");
        }
    }
    // Sources stay plain ASCII (they cross an Apple event): characters
    // beyond it are made from their code points.
    function U(code) { return String.fromCharCode(code); }
    function round(n) { return Math.round(n * 1e6) / 1e6; }
    function roundAll(a) { var r = []; for (var i = 0; i < a.length; i++) r.push(round(a[i])); return r; }
    function fourcc(n) {
        if (typeof n !== "number" || n < 0x20000000 || n > 0x7f7f7f7f) return null;
        var s = "";
        for (var i = 3; i >= 0; i--) s += String.fromCharCode((n >>> (i * 8)) & 0xff);
        return /^[\x20-\x7e]{4}$/.test(s) ? s : null;
    }
    function read(path) {
        var f = File(path);
        f.encoding = "UTF-8";
        if (!f.open("r")) return "";
        var s = f.read();
        f.close();
        return s;
    }
    function open(path) {
        var d = app.open(File(path), false);
        opened.push(d);
        return d;
    }
    function make() {
        var d = app.documents.add(false);
        opened.push(d);
        return d;
    }
    function close(d) {
        try { if (d.isValid) d.close(SaveOptions.NO); } catch (e) {}
    }
    // An untitled document's number counts up over the application's
    // session, so the recording keeps only the name's shape.
    function untitled(name) { return String(name).replace(/[0-9]+$/, "<n>"); }
    // A document's id counts up over the session too; ids inside a
    // document come from its own counter and are kept.
    function spec(o) { return o.toSpecifier().replace(/document\[@id=[0-9]+\]/g, "document[@id=<n>]"); }
    function codes(s) {
        var r = [];
        for (var i = 0; i < s.length; i++) r.push(s.charCodeAt(i));
        return r;
    }

    app.scriptPreferences.userInteractionLevel = UserInteractionLevels.NEVER_INTERACT;
    app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;
    var docsBefore = app.documents.length;
    var dollarLocale = $.locale;

    try {
        // --- environment ---------------------------------------------------------
        obs("env.app.name", function () { return app.name; });
        obs("env.app.version", function () { return app.version; });
        obs("env.app.locale", function () { return String(app.locale); });
        obs("env.dollar.os", function () { return $.os; });
        obs("env.dollar.version", function () { return $.version; });
        obs("env.dollar.build", function () { return $.build; });
        obs("env.dollar.locale", function () { return $.locale; });
        obs("env.dollar.engineName", function () { return $.engineName; });
        obs("env.scriptPreferences.version", function () { return String(app.scriptPreferences.version); });
        obs("env.app.typeof", function () { return typeof app; });
        obs("env.app.constructor", function () { return app.constructor.name; });
        obs("env.app.String", function () { return String(app); });
        obs("env.app.reflect.name", function () { return app.reflect.name; });
        obs("env.app.toSpecifier", function () { return spec(app); });
        obs("env.JSON.typeof", function () { return typeof JSON; });
        obs("env.Array.indexOf.typeof", function () { return typeof [].indexOf; });
        obs("env.String.trim.typeof", function () { return typeof "".trim; });
        obs("env.Object.keys.typeof", function () { return typeof Object.keys; });
        obs("env.Enumerator.typeof", function () { return typeof Enumerator; });
        obs("env.UnitValue.typeof", function () { return typeof UnitValue; });

        // --- enumerations ----------------------------------------------------------
        var enums = {
            ExportFormat: ExportFormat, SaveOptions: SaveOptions, NothingEnum: NothingEnum,
            MeasurementUnits: MeasurementUnits, UserInteractionLevels: UserInteractionLevels,
            Justification: Justification, RulerOrigin: RulerOrigin, SpecialCharacters: SpecialCharacters,
            ScriptLanguage: ScriptLanguage, LocationOptions: LocationOptions
        };
        for (var en in enums) {
            (function (name, E) {
                obs("enum." + name + ".members", function () {
                    var props = E.reflect.properties, rows = [];
                    for (var i = 0; i < props.length; i++) {
                        var p = props[i].name;
                        if (p === "reflect" || p === "__proto__" || p === "prototype") continue;
                        var v = E[p], n = Number(v);
                        rows.push([p, n, fourcc(n)]);
                    }
                    // No nested conditional expression: ExtendScript misparses it.
                    rows.sort(function (a, b) {
                        if (a[0] < b[0]) return -1;
                        if (a[0] > b[0]) return 1;
                        return 0;
                    });
                    return rows;
                });
                obs("enum." + name + ".typeof", function () { return typeof E; });
                obs("enum." + name + ".String", function () { return String(E); });
            })(en, enums[en]);
        }
        var samples = {
            "ExportFormat.PDF_TYPE": ExportFormat.PDF_TYPE, "SaveOptions.NO": SaveOptions.NO,
            "Justification.LEFT_ALIGN": Justification.LEFT_ALIGN,
            "MeasurementUnits.MILLIMETERS": MeasurementUnits.MILLIMETERS,
            "NothingEnum.NOTHING": NothingEnum.NOTHING
        };
        for (var sn in samples) {
            (function (name, v) {
                obs("enum.value." + name + ".typeof", function () { return typeof v; });
                obs("enum.value." + name + ".constructor", function () { return v.constructor.name; });
                obs("enum.value." + name + ".toString", function () { return v.toString(); });
                obs("enum.value." + name + ".String", function () { return String(v); });
                obs("enum.value." + name + ".valueOf", function () { return v.valueOf(); });
                obs("enum.value." + name + ".valueOf.typeof", function () { return typeof v.valueOf(); });
                obs("enum.value." + name + ".Number", function () { return Number(v); });
                obs("enum.value." + name + ".plusEmpty", function () { return v + ""; });
                obs("enum.value." + name + ".plusZero", function () { return v + 0; });
                obs("enum.value." + name + ".eqNumber", function () { return v == Number(v); });
                obs("enum.value." + name + ".strictEqNumber", function () { return v === Number(v); });
                obs("enum.value." + name + ".eqName", function () { return v == v.toString(); });
                obs("enum.value." + name + ".strictEqSelf", function () { return v === v; });
                obs("enum.value." + name + ".isEnumerator", function () { return typeof Enumerator === "function" && v instanceof Enumerator; });
            })(sn, samples[sn]);
        }
        obs("enum.compare.SaveOptions.NO==YES", function () { return SaveOptions.NO == SaveOptions.YES; });
        obs("enum.compare.SaveOptions.NO===SaveOptions.NO", function () { return SaveOptions.NO === SaveOptions.NO; });
        obs("enum.compare.NothingEnum.NOTHING==null", function () { return NothingEnum.NOTHING == null; });
        obs("enum.compare.NothingEnum.NOTHING==false", function () { return NothingEnum.NOTHING == false; });
        obs("enum.compare.truthy.NothingEnum.NOTHING", function () { return NothingEnum.NOTHING ? true : false; });
        obs("enum.write.measurementUnit.byNumber", function () {
            app.scriptPreferences.measurementUnit = Number(MeasurementUnits.MILLIMETERS);
            var r = [String(app.scriptPreferences.measurementUnit), app.scriptPreferences.measurementUnit == MeasurementUnits.MILLIMETERS];
            app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;
            return r;
        });
        obs("enum.write.measurementUnit.byName", function () {
            app.scriptPreferences.measurementUnit = "MILLIMETERS";
            var r = String(app.scriptPreferences.measurementUnit);
            app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;
            return r;
        });
        obs("enum.write.measurementUnit.badNumber", function () {
            app.scriptPreferences.measurementUnit = 12345;
            return String(app.scriptPreferences.measurementUnit);
        });
        app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;

        // --- an opened IDML ---------------------------------------------------------
        var doc = open(IDML_A);
        var tfs = doc.textFrames;
        // The template's frame of "indent + spacing": 200 x 20 pt at (72, 48)
        // on its page, held by id (identity.indexReference.* asks what a
        // reference by index does when the collection changes).
        var frame = null;
        for (var fi = 0; fi < tfs.length; fi++) {
            if (tfs[fi].parentStory.contents === "indent + spacing") frame = tfs.itemByID(tfs[fi].id);
        }
        obs("doc.name", function () { return untitled(doc.name); });
        obs("doc.saved", function () { return doc.saved; });
        obs("doc.modified", function () { return doc.modified; });
        obs("doc.fullName", function () { return doc.fullName === undefined ? "<undefined>" : "<a File>"; });
        obs("doc.visible.windows", function () { return doc.windows.length; });
        obs("doc.id.typeof", function () { return typeof doc.id; });
        obs("doc.counts", function () {
            return { pages: doc.pages.length, spreads: doc.spreads.length, textFrames: tfs.length,
                stories: doc.stories.length, layers: doc.layers.length, masterSpreads: doc.masterSpreads.length,
                allPageItems: doc.allPageItems.length, pageItems: doc.pageItems.length };
        });
        obs("app.activeDocument.noWindow", function () { return app.activeDocument === doc; });

        // ids: does InDesign keep the IDML Self ids?
        var selfText = read(SELF_IDS).split(/\r?\n/), selves = {};
        for (var si = 0; si < selfText.length; si++) {
            var parts = selfText[si].split(" ");
            if (parts.length < 2) continue;
            if (!selves[parts[0]]) selves[parts[0]] = {};
            selves[parts[0]][parts[1]] = true;
        }
        function idsOf(kind, coll) {
            var known = selves[kind] || {}, n = 0, idml = 0, kept = 0, examples = [];
            for (var s in known) if (known.hasOwnProperty(s)) idml++;
            for (var i = 0; i < coll.length; i++) {
                var id = coll[i].id, self = "u" + id.toString(16);
                n++;
                if (known[self] === true) kept++;
                if (examples.length < 3) examples.push([id, self, known[self] === true]);
            }
            return { idml: idml, indesign: n, kept: kept, examples: examples };
        }
        obs("ids.idml.Spread", function () { return idsOf("Spread", doc.spreads); });
        obs("ids.idml.Page", function () { return idsOf("Page", doc.pages); });
        obs("ids.idml.TextFrame", function () { return idsOf("TextFrame", tfs); });
        obs("ids.idml.Story", function () { return idsOf("Story", doc.stories); });
        obs("ids.idml.MasterSpread", function () { return idsOf("MasterSpread", doc.masterSpreads); });
        obs("ids.idml.allDistinct", function () {
            var seen = {}, all = doc.allPageItems, n = 0;
            for (var i = 0; i < all.length; i++) { if (!seen[all[i].id]) n++; seen[all[i].id] = true; }
            for (var j = 0; j < doc.stories.length; j++) { if (!seen[doc.stories[j].id]) n++; seen[doc.stories[j].id] = true; }
            return [n, all.length + doc.stories.length];
        });
        // InDesign's own IDML export writes Self="u" + the id in hex; does
        // reopening it keep the ids?
        obs("ids.ownExport.reopen", function () {
            var f = File(Folder.temp.fsName + "/paged-ids-probe-" + (new Date()).getTime() + ".idml");
            doc.exportFile(ExportFormat.INDESIGN_MARKUP, f);
            var d = open(f.fsName);
            try {
                var a = doc.textFrames.everyItem().id, b = d.textFrames.everyItem().id, same = 0;
                var sa = {};
                for (var i = 0; i < a.length; i++) sa[a[i]] = true;
                for (var k = 0; k < b.length; k++) if (sa[b[k]] === true) same++;
                return { frames: a.length, sameIds: same,
                    storiesSame: doc.stories.everyItem().id.join(",") === d.stories.everyItem().id.join(",") };
            } finally { close(d); f.remove(); }
        });
        obs("ids.new.frame", function () {
            var f = doc.pages[0].textFrames.add({ geometricBounds: [500, 300, 520, 400] });
            var max = 0, all = doc.allPageItems;
            for (var i = 0; i < all.length; i++) if (all[i] != f && all[i].id > max) max = all[i].id;
            var r = [f.id > max, f.index];
            f.remove();
            return r;
        });
        obs("ids.itemByID", function () { return tfs.itemByID(frame.id) == frame; });
        obs("ids.itemByID.missing.isValid", function () { return tfs.itemByID(99999999).isValid; });
        obs("ids.itemByID.missing.name", function () { return tfs.itemByID(99999999).name; });
        // An id of another kind resolves to that object, through any collection.
        obs("ids.itemByID.otherKind", function () {
            var o = tfs.itemByID(doc.pages[0].id);
            return [o.isValid, o.constructor.name];
        });

        // How a reference reads as a specifier, by the way it was obtained, and
        // whether one read by index follows its index or its object.
        obs("identity.indexReference.specifiers", function () {
            return {
                index: spec(tfs[0]), item: spec(tfs.item(0)), negative: spec(tfs[-1]), firstItem: spec(tfs.firstItem()),
                getElements: spec(tfs[0].getElements()[0]), itemByID: spec(tfs.itemByID(frame.id)),
                everyItemElement: spec(tfs.everyItem().getElements()[0]), allPageItems: spec(doc.allPageItems[0]),
                pageTextFrames: spec(doc.pages[0].textFrames[0]), parentStory: spec(frame.parentStory),
                textContainer: spec(frame.parentStory.textContainers[0]), document: spec(app.documents[0])
            };
        });
        // Where a new frame lands in doc.textFrames and in its page's list, and
        // whether a reference by index then names it.
        obs("identity.indexReference.shift", function () {
            var first = tfs[0], last = tfs[-1], pageFirst = doc.pages[0].textFrames[0], byId = tfs[0].getElements()[0];
            var ids = [first.id, last.id, pageFirst.id, byId.id];
            var f = doc.pages[0].textFrames.add({ geometricBounds: [500, 300, 520, 400] });
            var all = tfs.everyItem().id, at = -1;
            for (var i = 0; i < all.length; i++) if (all[i] === f.id) at = i;
            var r = { docIndex: at, docLength: all.length, pageIndex: f.index,
                firstNamesNew: first.id === f.id, lastNamesNew: last.id === f.id, pageFirstNamesNew: pageFirst.id === f.id,
                byIdUnchanged: byId.id === ids[3] };
            f.remove();
            return r;
        });
        obs("identity.indexReference.removal", function () {
            var a = doc.pages[0].textFrames.add({ geometricBounds: [500, 300, 520, 400] }), aId = a.id;
            var ref = doc.pages[0].textFrames[0], refId = ref.id;
            a.remove();
            var valid = ref.isValid;
            return [refId === aId, valid, valid ? ref.id : null];
        });

        // collections
        obs("coll.typeof", function () { return typeof tfs; });
        obs("coll.constructor", function () { return tfs.constructor.name; });
        obs("coll.String", function () { return String(tfs); });
        obs("coll.length", function () { return tfs.length; });
        obs("coll.count", function () { return tfs.count(); });
        obs("coll.outOfRange.typeof", function () { return typeof tfs[999]; });
        obs("coll.outOfRange.value", function () { return tfs[999]; });
        obs("coll.outOfRange.item", function () { return tfs.item(999); });
        obs("coll.outOfRange.item.isValid", function () { return tfs.item(999).isValid; });
        obs("coll.outOfRange.item.name", function () { return tfs.item(999).name; });
        obs("coll.negative.index", function () { return tfs[-1]; });
        obs("coll.negative.item", function () { return tfs.item(-1).id == tfs[tfs.length - 1].id; });
        obs("coll.item.name.missing", function () { return tfs.item("missing"); });
        obs("coll.item.name.missing.isValid", function () { return tfs.item("missing").isValid; });
        obs("coll.item.name.missing.name", function () { return tfs.item("missing").name; });
        obs("coll.itemByName.missing", function () { return tfs.itemByName("missing"); });
        obs("coll.itemByName.missing.isValid", function () { return tfs.itemByName("missing").isValid; });
        obs("coll.itemByName.missing.name", function () { return tfs.itemByName("missing").name; });
        obs("coll.itemByName.missing.toSpecifier", function () { return spec(tfs.itemByName("missing")); });
        obs("coll.item.string.number", function () { return tfs.item("0"); });
        obs("coll.isValid.frame", function () { return frame.isValid; });
        obs("coll.firstItem", function () { return tfs.firstItem() == tfs[0]; });
        obs("coll.lastItem", function () { return tfs.lastItem() == tfs[tfs.length - 1]; });
        obs("coll.middleItem", function () { return tfs.middleItem().id; });
        obs("coll.nextItem", function () { return tfs.nextItem(tfs[0]) == tfs[1]; });
        obs("coll.nextItem.last", function () { return tfs.nextItem(tfs[tfs.length - 1]); });
        obs("coll.everyItem.name", function () { return tfs.everyItem().name; });
        obs("coll.everyItem.id.length", function () { return tfs.everyItem().id.length; });
        obs("coll.everyItem.constructor", function () { return tfs.everyItem().constructor.name; });
        obs("coll.everyItem.toSpecifier", function () { return spec(tfs.everyItem()); });
        obs("coll.everyItem.isValid", function () { return tfs.everyItem().isValid; });
        obs("coll.everyItem.getElements", function () {
            var e = tfs.everyItem().getElements();
            return [e instanceof Array, e.length, e[0].constructor.name, e[0] == tfs[0]];
        });
        obs("coll.everyItem.empty.name", function () { return doc.groups.everyItem().name; });
        obs("coll.everyItem.empty.getElements", function () { return doc.groups.everyItem().getElements().length; });
        obs("coll.everyItem.geometricBounds.shape", function () {
            var b = tfs.everyItem().geometricBounds;
            return [b.length, b[0] instanceof Array, b[0].length];
        });
        obs("coll.everyItem.nested.paragraphs.contents", function () {
            var c = doc.stories.everyItem().paragraphs.everyItem().contents;
            return [c.length, c[0] instanceof Array, typeof c[0]];
        });
        obs("coll.everyItem.nested.pages.textFrames.id", function () {
            var c = doc.pages.everyItem().textFrames.everyItem().id;
            return [c.length, c[0] instanceof Array, typeof c[0]];
        });
        obs("coll.everyItem.nested.stories.words.length", function () {
            var c = doc.stories.everyItem().words.everyItem().contents;
            var flat = 0;
            for (var i = 0; i < doc.stories.length; i++) flat += doc.stories[i].words.length;
            return [c.length, flat];
        });
        obs("coll.everyItem.parentStory", function () {
            var c = tfs.everyItem().parentStory;
            return [c instanceof Array, c.length, c[0].constructor.name];
        });
        obs("coll.everyItem.paragraphs.everyItem.contents", function () {
            var c = tfs.everyItem().paragraphs.everyItem().contents;
            return [c instanceof Array, c.length, typeof c[0]];
        });
        obs("coll.itemByRange.id", function () { return tfs.itemByRange(0, 2).id.length; });
        obs("coll.itemByRange.objects", function () { return tfs.itemByRange(tfs[0], tfs[2]).getElements().length; });
        obs("coll.getElements.single", function () {
            var e = frame.getElements();
            return [e instanceof Array, e.length, e[0] == frame];
        });
        obs("coll.pageItem.generic", function () {
            var pi = doc.pages[0].pageItems[0];
            return [pi.constructor.name, pi.getElements()[0].constructor.name];
        });
        obs("coll.allPageItems.constructor", function () { return doc.allPageItems[0].constructor.name; });
        obs("coll.forIn.keys", function () {
            var n = 0;
            for (var k in tfs) n++;
            return n;
        });

        // identity
        obs("identity.index.eq", function () { return tfs[0] == tfs[0]; });
        obs("identity.index.strictEq", function () { return tfs[0] === tfs[0]; });
        obs("identity.index.item.eq", function () { return tfs[0] == tfs.item(0); });
        obs("identity.index.item.strictEq", function () { return tfs[0] === tfs.item(0); });
        obs("identity.byId.eq", function () { return frame == doc.pageItems.itemByID(frame.id); });
        obs("identity.index.vs.id.eq", function () { return tfs[0] == tfs[0].getElements()[0]; });
        obs("identity.index.vs.id.strictEq", function () { return tfs[0] === tfs[0].getElements()[0]; });
        obs("identity.doc.eq", function () { return app.documents[0] == doc; });
        obs("identity.doc.strictEq", function () { return app.documents[0] === doc; });
        obs("identity.story.eq", function () { return frame.parentStory == frame.parentStory; });
        obs("identity.story.strictEq", function () { return frame.parentStory === frame.parentStory; });
        obs("identity.textContainer.eq", function () { return frame.parentStory.textContainers[0] == frame; });
        obs("identity.paragraph.eq", function () { return frame.parentStory.paragraphs[0] == frame.parentStory.paragraphs[0]; });
        obs("identity.paragraph.strictEq", function () { return frame.parentStory.paragraphs[0] === frame.parentStory.paragraphs[0]; });
        obs("identity.differentFrames.eq", function () { return tfs[0] == tfs[1]; });

        // specifiers
        var st = frame.parentStory;
        obs("spec.document", function () { return spec(doc); });
        obs("spec.spread", function () { return spec(doc.spreads[0]); });
        obs("spec.page", function () { return spec(doc.pages[0]); });
        obs("spec.layer", function () { return spec(doc.layers[0]); });
        obs("spec.textFrame", function () { return spec(frame); });
        obs("spec.textFrame.String", function () { return String(frame); });
        obs("spec.story", function () { return spec(st); });
        obs("spec.paragraph", function () { return spec(st.paragraphs[0]); });
        obs("spec.paragraph.second", function () { return spec(doc.stories.itemByID(tfs[1].parentStory.id).paragraphs[1]); });
        obs("spec.word", function () { return spec(st.words[1]); });
        obs("spec.character", function () { return spec(st.characters[3]); });
        obs("spec.insertionPoint", function () { return spec(st.insertionPoints[0]); });
        obs("spec.line", function () { return spec(st.lines[0]); });
        obs("spec.textStyleRange", function () { return spec(st.textStyleRanges[0]); });
        obs("spec.frame.characters", function () { return spec(frame.characters[0]); });
        obs("spec.paragraphStyle", function () { return spec(doc.paragraphStyles[1]); });
        obs("spec.swatch", function () { return spec(doc.swatches.itemByName("Black")); });
        obs("spec.item.name", function () { return spec(tfs.item("missing")); });
        obs("spec.everyItem", function () { return spec(doc.pages.everyItem()); });
        obs("spec.itemByRange", function () { return spec(tfs.itemByRange(0, 1)); });
        obs("spec.text.String", function () { return String(st.paragraphs[0]); });

        // NothingEnum and nulls on reads
        obs("read.nextTextFrame.none", function () { var v = frame.nextTextFrame; return [typeof v, String(v), v === null]; });
        obs("read.paragraphStyle.basedOn.root", function () { var v = doc.paragraphStyles[0].basedOn; return [typeof v, String(v)]; });
        obs("read.paragraphStyle.basedOn.basic", function () { var v = doc.paragraphStyles[1].basedOn; return [typeof v, v.constructor.name, v === doc.paragraphStyles[0]]; });
        obs("read.selection.none", function () { var v = app.selection; return [v instanceof Array, v.length]; });
        obs("read.viewPreferences.rulerOrigin", function () {
            var v = doc.viewPreferences.rulerOrigin;
            return [typeof v, String(v), v == RulerOrigin.SPREAD_ORIGIN || v == RulerOrigin.PAGE_ORIGIN || v == RulerOrigin.SPINE_ORIGIN, v === RulerOrigin.PAGE_ORIGIN || v === RulerOrigin.SPREAD_ORIGIN || v === RulerOrigin.SPINE_ORIGIN];
        });
        obs("read.enum.switch", function () {
            var v = doc.viewPreferences.horizontalMeasurementUnits;
            switch (v) {
                case MeasurementUnits.POINTS: return "POINTS";
                case MeasurementUnits.PICAS: return "PICAS";
                case MeasurementUnits.MILLIMETERS: return "MILLIMETERS";
                case MeasurementUnits.INCHES: return "INCHES";
                default: return "no case matched " + String(v);
            }
        });
        obs("read.missingProperty", function () { return doc.noSuchProperty; });
        obs("read.missingProperty.typeof", function () { return typeof doc.noSuchProperty; });
        obs("read.missingProperty.in", function () { return "noSuchProperty" in doc; });
        obs("read.hasOwnProperty.name", function () { return frame.hasOwnProperty("name"); });
        obs("read.in.name", function () { return "name" in frame; });
        obs("write.missingProperty", function () { doc.noSuchProperty = 1; return typeof doc.noSuchProperty; });
        obs("read.properties.typeof", function () { var p = frame.properties; return [typeof p, p.constructor.name, typeof p.geometricBounds]; });

        // errors
        obs("error.invalidObject.removed", function () {
            var f = doc.pages[0].textFrames.add({ geometricBounds: [500, 300, 520, 400] });
            f.remove();
            return f.name;
        });
        obs("error.invalidObject.removed.isValid", function () {
            var f = doc.pages[0].textFrames.add({ geometricBounds: [500, 300, 520, 400] });
            f.remove();
            return f.isValid;
        });
        obs("error.readOnly.id", function () { frame.id = 5; return frame.id; });
        obs("error.readOnly.app.version", function () { app.version = "1"; return app.version; });
        obs("error.readOnly.length", function () { tfs.length = 1; return tfs.length; });
        obs("error.readOnly.parentStory", function () { frame.parentStory = st; return "no error"; });
        obs("error.wrongType.geometricBounds.string", function () { frame.geometricBounds = "abc"; return frame.geometricBounds; });
        obs("error.wrongType.geometricBounds.short", function () { frame.geometricBounds = [1, 2]; return frame.geometricBounds; });
        obs("error.wrongType.fillTint.string", function () { frame.fillTint = "abc"; return frame.fillTint; });
        obs("error.wrongType.fillTint.numericString", function () { frame.fillTint = "50"; var v = frame.fillTint; frame.fillTint = -1; return v; });
        obs("error.wrongType.name.number", function () { var f = tfs[1]; f.name = 5; var v = [typeof f.name, f.name]; f.name = ""; return v; });
        obs("error.wrongType.contents.number", function () { var f = tfs[2]; var old = f.contents; f.contents = 5; var v = [typeof f.contents, f.contents]; f.contents = old; return v; });
        obs("error.wrongType.enum.string", function () { doc.viewPreferences.rulerOrigin = "nonsense"; return "no error"; });
        obs("error.wrongType.enum.otherEnum", function () { doc.viewPreferences.rulerOrigin = SaveOptions.NO; return "no error"; });
        obs("error.wrongType.object", function () {
            var before = frame.appliedObjectStyle.name;
            frame.appliedObjectStyle = "nonsense";
            var v = frame.appliedObjectStyle;
            return [v.constructor.name, v.name === before];
        });
        obs("error.outOfRange.pointSize", function () { st.pointSize = 100000; return st.pointSize; });
        obs("error.missingMethod", function () { return doc.noSuchMethod(); });
        obs("error.missingMethod.collection", function () { return tfs.noSuchMethod(); });
        obs("error.wrongArgs.add", function () {
            var f = doc.pages[0].textFrames.add("nonsense");
            var v = [f.constructor.name, f.itemLayer == doc.layers[0]];
            f.remove();
            return v;
        });
        obs("error.wrongArgs.itemByRange", function () { return tfs.itemByRange(); });
        obs("error.closeTwice", function () { var d = make(); d.close(SaveOptions.NO); d.close(SaveOptions.NO); return "no error"; });
        obs("error.closedDocument.name", function () { var d = make(); d.close(SaveOptions.NO); return d.name; });
        obs("error.open.missing", function () { return app.open(File(Folder.temp.fsName + "/paged-missing-file.idml"), false); });
        obs("error.documents.item.missing.name", function () { return app.documents.item("paged-missing.indd").name; });
        obs("error.documents.outOfRange", function () { return app.documents[99].name; });
        obs("error.user.Error", function () { throw new Error("probe message"); });
        obs("error.user.string", function () { throw "probe string"; });
        obs("error.user.number", function () { var e = new Error("m"); return [typeof e.number, e.number === undefined]; });
        obsEval("error.js.ReferenceError", "pagedUndefinedVariable + 1");
        obsEval("error.js.ReferenceError.call", "pagedUndefinedFunction()");
        obsEval("error.js.TypeError.null", "var pagedNull = null; pagedNull.x");
        obsEval("error.js.TypeError.undefinedCall", "var pagedObj = {}; pagedObj.missing()");
        obsEval("error.js.TypeError.notFunction", "var pagedNum = 1; pagedNum()");
        obsEval("error.js.SyntaxError.assign", "var = 1");
        obsEval("error.js.SyntaxError.paren", "(1");
        obsEval("error.js.SyntaxError.secondLine", "1;\n2 +;");
        obsEval("error.js.RangeError", "new Array(-1)");
        obs("error.js.instanceof.constructed", function () {
            var t = new TypeError("t");
            return [t instanceof TypeError, t instanceof ReferenceError, t instanceof SyntaxError, t instanceof RangeError,
                new Error("e") instanceof TypeError, t.name, t.constructor === TypeError];
        });
        obsEval("error.js.eval.completion", "1; 2; 'last'");
        obsEval("error.js.eval.completion.var", "var pagedV = 3");
        obsEval("error.js.eval.completion.if", "if (true) { 'then' } else { 'else' }");
        obs("error.toString", function () { try { pagedUndefinedVariable2; } catch (e) { return [e.toString(), String(e)]; } return null; });
        obs("error.fields", function () {
            try { pagedUndefinedVariable3; } catch (e) {
                return { name: e.name, number: e.number, hasLine: typeof e.line, hasSource: typeof e.source, hasFileName: typeof e.fileName, hasStart: typeof e.start };
            }
            return null;
        });
        obs("error.locale.en", function () {
            var msgs = [];
            $.locale = "en_US";
            try {
                try { tfs.item("missing").name; } catch (e1) { msgs.push([e1.number, e1.message]); }
                try { eval("pagedUndefinedVariable4"); } catch (e2) { msgs.push([e2.number, e2.message]); }
                try { frame.geometricBounds = "abc"; } catch (e3) { msgs.push([e3.number, e3.message]); }
                try { doc.noSuchMethod(); } catch (e4) { msgs.push([e4.number, e4.message]); }
            } finally { $.locale = dollarLocale; }
            return msgs;
        });

        // labels
        obs("label.default", function () { return frame.label; });
        obs("label.set", function () { frame.label = "probe label"; return frame.label; });
        obs("label.insert.extract", function () { frame.insertLabel("probe.key", "probe value"); return frame.extractLabel("probe.key"); });
        obs("label.extract.missing", function () { return [frame.extractLabel("probe.missing"), typeof frame.extractLabel("probe.missing")]; });
        obs("label.insert.number", function () { frame.insertLabel("probe.number", 5); var v = frame.extractLabel("probe.number"); return [typeof v, v]; });
        obs("label.keyed.leaves.label", function () { return frame.label; });
        obs("label.document", function () { doc.insertLabel("probe.doc", "d"); return doc.extractLabel("probe.doc"); });
        obs("label.app", function () { app.insertLabel("probe.app", "a"); var v = app.extractLabel("probe.app"); app.insertLabel("probe.app", ""); return v; });
        obs("label.insert.empty.removes", function () { frame.insertLabel("probe.key", ""); return frame.extractLabel("probe.key"); });

        // script arguments
        obs("scriptArgs.getValue.unset", function () { var v = app.scriptArgs.getValue("paged-probe-unset"); return [typeof v, v]; });
        obs("scriptArgs.isDefined.unset", function () { return app.scriptArgs.isDefined("paged-probe-unset"); });
        obs("scriptArgs.setValue.number", function () {
            app.scriptArgs.setValue("paged-probe-number", 5);
            var v = app.scriptArgs.getValue("paged-probe-number");
            return [typeof v, v];
        });
        obs("scriptArgs.typeof", function () { return [typeof app.scriptArgs, app.scriptArgs.constructor.name]; });

        // PDF presets: the built-in names are localised; are the English
        // spellings found on this install?
        obs("presets.pdf.englishNames.resolve", function () {
            var names = ["[High Quality Print]", "[Press Quality]", "[Smallest File Size]", "[PDF/X-1a:2001]", "[PDF/X-4:2008]"], r = {};
            for (var i = 0; i < names.length; i++) r[names[i]] = app.pdfExportPresets.itemByName(names[i]).isValid;
            return r;
        });
        obs("presets.pdf.bracketed.count", function () {
            var n = 0, all = app.pdfExportPresets.everyItem().name;
            for (var i = 0; i < all.length; i++) if (/^\[.*\]$/.test(all[i])) n++;
            return n;
        });

        // --- units and the ruler origin ------------------------------------------------
        // `frame` is 200 x 20 pt at (72, 48) on its page: [48, 72, 68, 272] in
        // points. Each value is [the unit read back, the bounds].
        var unitNames = ["POINTS", "MILLIMETERS", "CENTIMETERS", "INCHES", "INCHES_DECIMAL", "PICAS",
            "CICEROS", "AGATES", "PIXELS", "Q", "HA", "AMERICAN_POINTS", "BAI", "MILS", "U"];
        doc.viewPreferences.rulerOrigin = RulerOrigin.PAGE_ORIGIN;
        doc.zeroPoint = [0, 0];
        obs("units.viewPreferences.default", function () {
            return [String(doc.viewPreferences.horizontalMeasurementUnits), String(doc.viewPreferences.verticalMeasurementUnits)];
        });
        for (var u = 0; u < unitNames.length; u++) {
            (function (un) {
                obs("units.scriptPreferences." + un, function () {
                    app.scriptPreferences.measurementUnit = MeasurementUnits[un];
                    try { return [String(app.scriptPreferences.measurementUnit), roundAll(frame.geometricBounds)]; } finally { app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS; }
                });
            })(unitNames[u]);
        }
        obs("units.auto.read", function () {
            app.scriptPreferences.measurementUnit = AutoEnum.AUTO_VALUE;
            var v = String(app.scriptPreferences.measurementUnit);
            app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;
            return v;
        });
        var viewUnits = ["POINTS", "MILLIMETERS", "INCHES", "PICAS", "CICEROS"];
        for (var vu = 0; vu < viewUnits.length; vu++) {
            (function (un) {
                obs("units.viewPreferences." + un, function () {
                    app.scriptPreferences.measurementUnit = AutoEnum.AUTO_VALUE;
                    doc.viewPreferences.horizontalMeasurementUnits = MeasurementUnits[un];
                    doc.viewPreferences.verticalMeasurementUnits = MeasurementUnits[un];
                    try { return roundAll(frame.geometricBounds); } finally {
                        app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;
                        doc.viewPreferences.horizontalMeasurementUnits = MeasurementUnits.POINTS;
                        doc.viewPreferences.verticalMeasurementUnits = MeasurementUnits.POINTS;
                    }
                });
            })(viewUnits[vu]);
        }
        obs("units.viewPreferences.mixed.mmHorizontal.inchVertical", function () {
            app.scriptPreferences.measurementUnit = AutoEnum.AUTO_VALUE;
            doc.viewPreferences.horizontalMeasurementUnits = MeasurementUnits.MILLIMETERS;
            doc.viewPreferences.verticalMeasurementUnits = MeasurementUnits.INCHES;
            try { return roundAll(frame.geometricBounds); } finally {
                app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;
                doc.viewPreferences.horizontalMeasurementUnits = MeasurementUnits.POINTS;
                doc.viewPreferences.verticalMeasurementUnits = MeasurementUnits.POINTS;
            }
        });
        obs("units.scriptPreferences.wins.over.view", function () {
            doc.viewPreferences.horizontalMeasurementUnits = MeasurementUnits.MILLIMETERS;
            doc.viewPreferences.verticalMeasurementUnits = MeasurementUnits.MILLIMETERS;
            app.scriptPreferences.measurementUnit = MeasurementUnits.INCHES;
            try { return roundAll(frame.geometricBounds); } finally {
                app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;
                doc.viewPreferences.horizontalMeasurementUnits = MeasurementUnits.POINTS;
                doc.viewPreferences.verticalMeasurementUnits = MeasurementUnits.POINTS;
            }
        });
        obs("units.write.strings", function () {
            var f = tfs[3], old = f.geometricBounds;
            f.geometricBounds = ["10mm", "1in", "2cm", "12p"];
            var v = roundAll(f.geometricBounds);
            f.geometricBounds = old;
            return v;
        });
        obs("units.write.string.ciceros", function () {
            var f = tfs[3], old = f.geometricBounds;
            f.geometricBounds = ["1c", "1c0", "2c6", "100pt"];
            var v = roundAll(f.geometricBounds);
            f.geometricBounds = old;
            return v;
        });
        obs("units.write.string.bad", function () {
            var f = tfs[3];
            f.geometricBounds = ["10 furlongs", 0, 10, 10];
            return roundAll(f.geometricBounds);
        });
        obs("units.write.moves.under.mm", function () {
            var f = tfs[4], old = f.geometricBounds;
            app.scriptPreferences.measurementUnit = MeasurementUnits.MILLIMETERS;
            try {
                f.geometricBounds = [10, 20, 30, 40];
                app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;
                return roundAll(f.geometricBounds);
            } finally {
                app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;
                f.geometricBounds = old;
            }
        });
        obs("units.UnitValue.as.pt", function () {
            var names = ["in", "ft", "mm", "cm", "m", "pt", "pc", "tpt", "tpc", "ci", "tci", "px", "Q"], r = {};
            for (var i = 0; i < names.length; i++) {
                try { r[names[i]] = round(new UnitValue(1, names[i]).as("pt")); } catch (e) { r[names[i]] = "<" + e.message + ">"; }
            }
            return r;
        });
        obs("units.UnitValue.parse", function () {
            var v = new UnitValue("2.5 in");
            return [v.value, v.type, round(v.as("mm")), String(v)];
        });
        obs("units.UnitValue.call", function () { var v = UnitValue("3 mm"); return [typeof v, v.type, v.value]; });

        // ruler origin and zero point: a facing three-page document, a frame on
        // the right-hand page of the second spread.
        var fd = make();
        fd.documentPreferences.facingPages = true;
        fd.documentPreferences.pagesPerDocument = 3;
        fd.documentPreferences.pageWidth = 400;
        fd.documentPreferences.pageHeight = 600;
        fd.viewPreferences.rulerOrigin = RulerOrigin.PAGE_ORIGIN;
        fd.zeroPoint = [0, 0];
        // Pages are 400 x 600 pt; page 1 is alone on the first spread, pages 2
        // and 3 share the second. Both frames sit at [100, 50, 200, 250] on
        // their page (written under the page origin).
        var rp = fd.pages[2];
        var rf = rp.textFrames.add({ geometricBounds: [100, 50, 200, 250] });
        var lf = fd.pages[1].textFrames.add({ geometricBounds: [100, 50, 200, 250] });
        var ff = fd.pages[0].textFrames.add({ geometricBounds: [100, 50, 200, 250] });
        obs("ruler.facing.pages.side", function () {
            return [String(fd.pages[0].side), String(fd.pages[1].side), String(fd.pages[2].side), fd.pages[2].parent.pages.length];
        });
        var origins = ["PAGE_ORIGIN", "SPREAD_ORIGIN", "SPINE_ORIGIN"];
        for (var o = 0; o < origins.length; o++) {
            (function (on) {
                obs("ruler.origin." + on + ".frame", function () {
                    fd.viewPreferences.rulerOrigin = RulerOrigin[on];
                    return roundAll(rf.geometricBounds);
                });
                obs("ruler.origin." + on + ".leftPage.frame", function () {
                    fd.viewPreferences.rulerOrigin = RulerOrigin[on];
                    return roundAll(lf.geometricBounds);
                });
                obs("ruler.origin." + on + ".firstPage.frame", function () {
                    fd.viewPreferences.rulerOrigin = RulerOrigin[on];
                    return roundAll(ff.geometricBounds);
                });
                obs("ruler.origin." + on + ".firstPage.bounds", function () {
                    fd.viewPreferences.rulerOrigin = RulerOrigin[on];
                    return roundAll(fd.pages[0].bounds);
                });
                obs("ruler.origin." + on + ".leftPage.bounds", function () {
                    fd.viewPreferences.rulerOrigin = RulerOrigin[on];
                    return roundAll(fd.pages[1].bounds);
                });
                obs("ruler.origin." + on + ".rightPage.bounds", function () {
                    fd.viewPreferences.rulerOrigin = RulerOrigin[on];
                    return roundAll(rp.bounds);
                });
                obs("ruler.origin." + on + ".zeroPoint", function () {
                    fd.viewPreferences.rulerOrigin = RulerOrigin[on];
                    return roundAll(fd.zeroPoint);
                });
            })(origins[o]);
        }
        obs("ruler.zeroPoint.shift", function () {
            fd.viewPreferences.rulerOrigin = RulerOrigin.PAGE_ORIGIN;
            fd.zeroPoint = [10, 20];
            try { return [roundAll(fd.zeroPoint), roundAll(rf.geometricBounds), roundAll(rp.bounds)]; } finally { fd.zeroPoint = [0, 0]; }
        });
        obs("ruler.zeroPoint.shift.spread", function () {
            fd.viewPreferences.rulerOrigin = RulerOrigin.SPREAD_ORIGIN;
            fd.zeroPoint = [10, 20];
            try { return [roundAll(fd.zeroPoint), roundAll(rf.geometricBounds)]; } finally { fd.zeroPoint = [0, 0]; fd.viewPreferences.rulerOrigin = RulerOrigin.PAGE_ORIGIN; }
        });
        obs("ruler.zeroPoint.mm", function () {
            fd.zeroPoint = [10, 20];
            app.scriptPreferences.measurementUnit = MeasurementUnits.MILLIMETERS;
            try { return roundAll(fd.zeroPoint); } finally { app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS; fd.zeroPoint = [0, 0]; }
        });
        obs("ruler.write.bounds.spreadOrigin", function () {
            fd.viewPreferences.rulerOrigin = RulerOrigin.SPREAD_ORIGIN;
            var f = rp.textFrames.add({ geometricBounds: [100, 500, 200, 600] });
            fd.viewPreferences.rulerOrigin = RulerOrigin.PAGE_ORIGIN;
            var v = [roundAll(f.geometricBounds), f.parentPage.name];
            f.remove();
            return v;
        });
        obs("ruler.visibleBounds.stroke", function () {
            rf.strokeWeight = 4;
            rf.strokeColor = fd.swatches.itemByName("Black");
            return [roundAll(rf.geometricBounds), roundAll(rf.visibleBounds), String(rf.strokeAlignment)];
        });
        obs("ruler.documentPreferences.pageWidth.mm", function () {
            app.scriptPreferences.measurementUnit = MeasurementUnits.MILLIMETERS;
            try { return round(fd.documentPreferences.pageWidth); } finally { app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS; }
        });

        // --- text: boundaries and contents ------------------------------------------------
        var tf = fd.pages[0].textFrames.add({ geometricBounds: [20, 20, 580, 380] });
        tf.contents = "Hello, world! It's a test-case: 3.14 and 1,000.50 e-mail@example.com (quoted \"text\") " +
            U(0x2014) + " en" + U(0x2013) + "dash, it" + U(0x2019) + "s " + U(0xAB) + "guill" + U(0xBB) +
            "; semi; colon: well...\rSecond paragraph" + U(0x2026) + " non" + U(0xA0) + "breaking " +
            "soft" + U(0xAD) + "hyphen hard" + U(0x2011) + "hyphen #tag $5 50% a/b a_b caf" + U(0xE9) +
            " na" + U(0xEF) + "ve\rThird\tafter tab.\r\rFifth after empty.";
        var ts = tf.parentStory;
        // Writing `contents` applies the typographer's quotes of the text's
        // language: straight quotes come back curly.
        obs("text.typographersQuotes", function () { return fd.textPreferences.typographersQuotes; });
        obs("text.appliedLanguage", function () { return String(ts.appliedLanguage.name); });
        obs("text.quotes.off", function () {
            fd.textPreferences.typographersQuotes = false;
            var f = fd.pages[0].textFrames.add({ geometricBounds: [20, 20, 60, 380] });
            f.contents = "It's \"x\"";
            var v = codes(f.parentStory.contents);
            fd.textPreferences.typographersQuotes = true;
            f.remove();
            return v;
        });
        obs("text.quotes.englishLanguage", function () {
            var f = fd.pages[0].textFrames.add({ geometricBounds: [20, 20, 60, 380] });
            f.parentStory.appliedLanguage = app.languagesWithVendors.itemByName("English: USA");
            f.contents = "It's \"x\"";
            var v = [String(f.parentStory.appliedLanguage.name), codes(f.parentStory.contents)];
            f.remove();
            return v;
        });
        obs("text.counts", function () {
            return { characters: ts.characters.length, insertionPoints: ts.insertionPoints.length, words: ts.words.length,
                paragraphs: ts.paragraphs.length, length: ts.length, textStyleRanges: ts.textStyleRanges.length };
        });
        obs("text.words", function () { return ts.words.everyItem().contents; });
        obs("text.paragraphs", function () { return ts.paragraphs.everyItem().contents; });
        obs("text.paragraphs.empty", function () { return [ts.paragraphs[3].contents, ts.paragraphs[3].characters.length]; });
        obs("text.contents.returns", function () { return ts.contents; });
        obs("text.contents.lineEnding", function () { return ts.paragraphs[0].contents.charCodeAt(ts.paragraphs[0].contents.length - 1); });
        obs("text.characters.0.typeof", function () { return typeof ts.characters[0].contents; });
        obs("text.words.lastOfParagraph", function () { return ts.paragraphs[0].words[-1].contents; });
        obs("text.lines.count", function () { return ts.lines.length; });

        var sf = fd.pages[0].textFrames.add({ geometricBounds: [20, 20, 300, 380] });
        sf.contents = "A";
        var ss = sf.parentStory;
        ss.insertionPoints[-1].contents = SpecialCharacters.FORCED_LINE_BREAK;
        ss.insertionPoints[-1].contents = "B\tC";
        var anchored = ss.insertionPoints[-1].rectangles.add({ geometricBounds: [0, 0, 10, 10] });
        ss.insertionPoints[-1].contents = "D";
        ss.insertionPoints[-1].contents = SpecialCharacters.AUTO_PAGE_NUMBER;
        ss.insertionPoints[-1].contents = SpecialCharacters.EM_SPACE;
        ss.insertionPoints[-1].contents = SpecialCharacters.NONBREAKING_SPACE;
        ss.insertionPoints[-1].contents = SpecialCharacters.DISCRETIONARY_HYPHEN;
        ss.insertionPoints[-1].contents = SpecialCharacters.RIGHT_INDENT_TAB;
        ss.insertionPoints[-1].contents = SpecialCharacters.INDENT_HERE_TAB;
        ss.insertionPoints[-1].contents = SpecialCharacters.END_NESTED_STYLE;
        ss.insertionPoints[-1].contents = SpecialCharacters.COLUMN_BREAK;
        ss.insertionPoints[-1].contents = "E";
        obs("special.anchored.constructor", function () { return anchored.constructor.name; });
        obs("special.story.contents", function () { return ss.contents; });
        obs("special.story.charCodes", function () { return codes(ss.contents); });
        // The column break sends "E" to the next column: the frame's contents
        // are the text it holds, the story's are all of it.
        obs("special.frame.charCodes", function () { return [codes(sf.contents), sf.overflows]; });
        obs("special.characters", function () {
            var r = [];
            for (var i = 0; i < ss.characters.length; i++) {
                var v = ss.characters[i].contents;
                r.push([typeof v, typeof v === "string" ? v.length : String(v), typeof v === "string" ? v.charCodeAt(0) : Number(v)]);
            }
            return r;
        });
        obs("special.write.string.controls", function () {
            var f = fd.pages[0].textFrames.add({ geometricBounds: [320, 20, 400, 380] });
            f.contents = "x\ny" + U(0x2028) + "z" + U(0x18) + "w" + U(0x09) + "v";
            return [codes(f.parentStory.contents), f.parentStory.paragraphs.length];
        });
        obs("special.write.string.crlf", function () {
            var f = fd.pages[0].textFrames.add({ geometricBounds: [320, 20, 400, 380] });
            f.contents = "a\r\nb";
            return [codes(f.parentStory.contents), f.parentStory.paragraphs.length];
        });
        obs("special.contents.enum.write.read", function () {
            var f = fd.pages[0].textFrames.add({ geometricBounds: [420, 20, 500, 380] });
            f.contents = SpecialCharacters.SECTION_MARKER;
            var v = f.parentStory.characters[0].contents;
            return [typeof v, String(v), f.parentStory.contents.charCodeAt(0)];
        });

        // --- the document list --------------------------------------------------------
        // Without windows (as a server opens them): the list is in opening order.
        var countBefore = app.documents.length;
        var dA = open(IDML_A), dB = open(IDML_B);
        obs("documents.noWindow.order", function () {
            var n = app.documents.length;
            return { added: n - countBefore, aIndex: dA.index - countBefore, bIndex: dB.index - countBefore,
                firstIsA: app.documents[countBefore] == dA, lastIsB: app.documents[n - 1] == dB, zeroIsB: app.documents[0] == dB };
        });
        obs("documents.noWindow.names", function () { return [untitled(dA.name), untitled(dB.name)]; });
        obs("documents.noWindow.sameTemplateTwice", function () {
            var d2 = open(IDML_A);
            var v = [d2.name === dA.name, untitled(d2.name)];
            close(d2);
            return v;
        });
        obs("documents.noWindow.activeDocument", function () { return app.activeDocument == dB; });
        obs("documents.noWindow.add.index", function () { var n = make(); var v = n.index === app.documents.length - 1; close(n); return v; });
        obs("documents.itemByName", function () { return app.documents.itemByName(dA.name) == dA; });
        close(dB);
        close(dA);
        // With windows (as the desktop opens them): the front window's
        // document is the active one.
        obs("documents.window.order", function () {
            var wA = app.open(File(IDML_A), true);
            opened.push(wA);
            var wB = app.open(File(IDML_B), true);
            opened.push(wB);
            try {
                return { aIndex: wA.index, bIndex: wB.index, zeroIsB: app.documents[0] == wB,
                    activeIsB: app.activeDocument == wB, windows: [wA.windows.length, wB.windows.length] };
            } finally { close(wB); close(wA); }
        });
    } finally {
        $.locale = dollarLocale;
        for (var i = opened.length - 1; i >= 0; i--) close(opened[i]);
        app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;
    }
    obs("cleanup.documents", function () { return app.documents.length === docsBefore; });

    return "{\n" +
        '  "schema": "paged.ids-semantics/1",\n' +
        '  "indesign": {"name": ' + str(app.name) + ', "version": ' + str(app.version) + ', "locale": ' + str(String(app.locale)) +
        ', "os": ' + str($.os) + ', "extendscript": ' + str($.version) + "},\n" +
        '  "date": ' + str(args.getValue("date")) + ",\n" +
        '  "probe": {"file": "tooling/oracle/indesign/scripting/semantics-probe.jsx", "sha256": ' + str(args.getValue("probeSha256")) + "},\n" +
        '  "fixtures": {"idmlA": ' + str(args.getValue("idmlAName")) + ', "idmlB": ' + str(args.getValue("idmlBName")) + "},\n" +
        '  "observations": [\n    ' + observations.join(",\n    ") + "\n  ]\n}\n";
})();
