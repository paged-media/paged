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

// Conformance case (engine ADR 1374): a page item's transparency and that
// of its fill, stroke and content, set directly, through `properties` and
// as a new item's record, read back; the errors of a wrong opacity, a wrong
// blend mode and a setting written whole; the general preferences. The
// page as PDF.
var work = app.scriptArgs.getValue("work");
var doc = app.open(File(work + "/input/rulers.idml"), false);
app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;
doc.viewPreferences.rulerOrigin = RulerOrigin.PAGE_ORIGIN;
function blend(s) {
    return String(s.blendingSettings.blendMode) + " " + s.blendingSettings.opacity;
}
function tail(spec) {
    return spec.replace(/^.*\]/, "");
}
function attempt(f) {
    try {
        f();
        return "set";
    } catch (e) {
        return e.number;
    }
}
var out = [];
var page = doc.pages[0];
var under = page.rectangles.add({ geometricBounds: [72, 72, 216, 216], fillColor: "Black", fillTint: 40 });
var box = page.rectangles.add({ geometricBounds: [144, 144, 288, 288], fillColor: "Black", strokeColor: "Black", strokeWeight: 6 });
out.push([blend(box.transparencySettings), blend(box.fillTransparencySettings),
    blend(box.strokeTransparencySettings), blend(box.contentTransparencySettings)].join(" | "));
box.transparencySettings.blendingSettings.blendMode = BlendMode.MULTIPLY;
box.transparencySettings.blendingSettings.opacity = 60;
box.properties = { fillTransparencySettings: { blendingSettings: { opacity: 45, blendMode: BlendMode.DARKEN } } };
box.strokeTransparencySettings.blendingSettings.opacity = 33.5;
out.push([blend(box.transparencySettings), blend(box.fillTransparencySettings),
    blend(box.strokeTransparencySettings)].join(" | "));
var made = page.rectangles.add({
    geometricBounds: [320, 72, 400, 288],
    fillColor: "Black",
    transparencySettings: { blendingSettings: { opacity: 25, blendMode: BlendMode.SCREEN } }
});
out.push(blend(made.transparencySettings));
made.transparencySettings.blendingSettings.blendMode = 2020625769;
out.push(String(made.transparencySettings.blendingSettings.blendMode));
var text = page.textFrames.add({ geometricBounds: [420, 72, 480, 288], contents: "Half" });
// In the face the case brings, not the template's default (Minion Pro).
text.texts[0].appliedFont = "Open Sans\tRegular";
text.contentTransparencySettings.blendingSettings.opacity = 50;
out.push(blend(text.contentTransparencySettings));
var s = box.fillTransparencySettings;
out.push([s.constructor.name, s.blendingSettings.constructor.name,
    s.blendingSettings.parent.constructor.name, s.parent.constructor.name,
    box.transparencySettings === box.transparencySettings,
    tail(s.blendingSettings.toSpecifier())].join(" "));
out.push(attempt(function () { box.transparencySettings.blendingSettings.opacity = 150; }));
out.push(attempt(function () { box.transparencySettings.blendingSettings.opacity = "50"; }));
out.push(attempt(function () { box.transparencySettings.blendingSettings.blendMode = 3; }));
out.push(attempt(function () { box.transparencySettings = { blendingSettings: { opacity: 30 } }; }));
out.push(blend(box.transparencySettings));
var gone = made.transparencySettings.blendingSettings;
made.remove();
out.push(gone.isValid);
var general = app.generalPreferences;
var remembers = general.ungroupRemembersLayers;
general.ungroupRemembersLayers = false;
out.push([remembers, general.ungroupRemembersLayers, typeof general.uiBrightnessPreference,
    general.toSpecifier()].join(" "));
general.ungroupRemembersLayers = remembers;
out.push(attempt(function () { general.ungroupRemembersLayers = 3; }));
Folder(work + "/output").create();
var target = File(work + "/output/transparency.pdf");
var preset = app.pdfExportPresets.item(app.scriptArgs.getValue("preset"));
app.pdfExportPreferences.pageRange = "1";
try {
    doc.exportFile(ExportFormat.PDF_TYPE, target, false, preset);
} finally {
    app.pdfExportPreferences.pageRange = PageRange.ALL_PAGES;
}
out.push(target.exists);
doc.close(SaveOptions.NO);
out;
