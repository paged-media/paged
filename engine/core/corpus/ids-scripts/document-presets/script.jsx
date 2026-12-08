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

// Conformance case (engine ADR 1359): the built-in document preset (by
// index: InDesign translates its name), a preset of the session and the
// documents made from it, with properties (InDesign then makes the
// document from the application's preferences), and a document's setup:
// a page size resizes its pages, the orientation swaps the sides, the
// start page numbers them. Lengths in points, rounded to 1/1000.
app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;
function r3(x) {
    return Math.round(x * 1000) / 1000;
}
function all3(a) {
    var out = [];
    for (var i = 0; i < a.length; i++) out.push(r3(a[i]));
    return out.join(",");
}
var result = [];
var made = [];
var preset = null;
try {
    var d = app.documentPresets.item(0);
    result.push(d.isValid, d.pageSize, String(d.pageOrientation), r3(d.pageWidth), r3(d.pageHeight));
    result.push(d.facingPages, d.pagesPerDocument, r3(d.top), r3(d.left), r3(d.columnGutter), d.columnCount);
    result.push(d.documentBleedUniformSize, d.documentSlugUniformSize, String(d.intent));
    preset = app.documentPresets.add({
        name: "paged-case-preset",
        pageWidth: 400,
        pageHeight: 600,
        facingPages: false,
        pagesPerDocument: 3,
        top: 20,
        documentBleedTopOffset: 9
    });
    result.push(preset.name, String(preset.pageOrientation), preset.documentBleedOutsideOrRightOffset);
    try {
        app.documentPresets.add({ name: "paged-case-preset" });
        result.push("no error");
    } catch (e) {
        result.push(e.number);
    }
    var a = app.documents.add(false, preset);
    made.push(a);
    var ap = a.documentPreferences;
    result.push(ap.pageWidth, ap.pageHeight, ap.facingPages, a.pages.length);
    result.push(a.pages[0].marginPreferences.top, ap.documentBleedBottomOffset);
    var b = app.documents.add(false, preset, { documentPreferences: { pageWidth: 500 } });
    made.push(b);
    var bp = b.documentPreferences;
    result.push(bp.pageWidth, r3(bp.pageHeight), bp.facingPages, b.pages.length);
    bp.pageWidth = 300;
    result.push(all3(b.pages[0].bounds), String(bp.pageOrientation));
    bp.pageOrientation = PageOrientation.LANDSCAPE;
    result.push(r3(bp.pageWidth), r3(bp.pageHeight));
    result.push(bp.overprintBlack);
    bp.overprintBlack = false;
    result.push(bp.overprintBlack);
    bp.startPageNumber = 5;
    result.push(bp.startPageNumber, b.pages[0].name);
    bp.pagesPerDocument = 3;
    result.push(b.pages.length, b.pages[2].name);
    try {
        bp.pageWidth = 20000;
        result.push("no error");
    } catch (e) {
        result.push(e.number);
    }
} finally {
    for (var i = 0; i < made.length; i++) made[i].close(SaveOptions.NO);
    if (preset !== null && preset.isValid) preset.remove();
    app.scriptPreferences.measurementUnit = AutoEnum.AUTO_VALUE;
}
result;
