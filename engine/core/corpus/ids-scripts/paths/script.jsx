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

// Conformance case (engine ADR 1372): page items' paths and points read
// and written. A rectangle's, an oval's and a text frame's paths read; a
// polygon's first path written open through `properties`, a second path
// added and both types switched; points moved, their handles set, a point
// added, removed, made plain and smooth; a graphic line drawn by its two
// points in millimetres; a path removed. Points from the page origin, to a
// thousandth; page 1 exported as PDF.
var work = app.scriptArgs.getValue("work");
var doc = app.open(File(work + "/input/rulers.idml"), false);
app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;
doc.viewPreferences.rulerOrigin = RulerOrigin.PAGE_ORIGIN;
function r(v) {
    if (v instanceof Array) {
        var out = [];
        for (var i = 0; i < v.length; i++) out.push(r(v[i]));
        return "[" + out.join(",") + "]";
    }
    return String(Math.round(v * 1000) / 1000);
}
var out = [];
var page = doc.pages[0];
var box = page.rectangles.add({ geometricBounds: [100, 100, 200, 300], strokeWeight: 2, strokeColor: "Black" });
var p0 = box.paths[0];
out.push([box.paths.length, String(p0.pathType), p0.pathPoints.length, p0.index, p0.parent.constructor.name].join(" "));
out.push(r(p0.entirePath));
var a = p0.pathPoints[2];
out.push([r(a.anchor), r(a.leftDirection), r(a.rightDirection), String(a.pointType), a.index, a.parent.constructor.name].join(" "));

var poly = page.polygons.add({ strokeWeight: 2, strokeColor: "Black" });
poly.paths[0].properties = { entirePath: [[100, 400], [150, 300], [200, 400]], pathType: PathType.OPEN_PATH };
out.push([poly.paths.length, String(poly.paths[0].pathType), r(poly.geometricBounds), r(poly.paths[0].entirePath)].join(" "));
var added = poly.paths.add({ entirePath: [[250, 300], [300, 400], [350, 300]] });
out.push([poly.paths.length, added.index, String(poly.paths[1].pathType), r(poly.paths[1].entirePath), r(poly.geometricBounds)].join(" "));
poly.paths[1].pathType = PathType.OPEN_PATH;
poly.paths[0].pathType = PathType.CLOSED_PATH;
out.push([String(poly.paths[0].pathType), String(poly.paths[1].pathType)].join(" "));

var pts = poly.paths[0].pathPoints;
pts[1].anchor = [150, 320];
out.push([r(pts[1].anchor), r(pts[1].leftDirection), r(pts[1].rightDirection)].join(" "));
pts[1].leftDirection = [130, 320];
pts[1].rightDirection = [170, 320];
out.push([r(pts[1].leftDirection), r(pts[1].rightDirection), String(pts[1].pointType)].join(" "));
pts[1].rightDirection = [170, 340];
out.push(String(pts[1].pointType));
var np = pts.add({ anchor: [175, 450] });
out.push([pts.length, np.index, r(np.anchor), String(np.pointType)].join(" "));
pts[0].remove();
out.push([pts.length, r(poly.paths[0].entirePath)].join(" "));
pts[0].pointType = PointType.PLAIN;
out.push([r(pts[0].anchor), r(pts[0].leftDirection), r(pts[0].rightDirection), String(pts[0].pointType)].join(" "));
pts[1].pointType = PointType.SMOOTH;
out.push(String(pts[1].pointType));
out.push(r(poly.paths[1].pathPoints.everyItem().anchor));
poly.paths[1].remove();
out.push(poly.paths.length);

var line = page.graphicLines.add({ strokeWeight: 1, strokeColor: "Black" });
line.paths[0].pathPoints[0].anchor = ["20mm", "180mm"];
line.paths[0].pathPoints[1].anchor = ["90mm", "200mm"];
out.push([String(line.paths[0].pathType), r(line.paths[0].entirePath), r(line.geometricBounds)].join(" "));

var oval = page.ovals.add({ geometricBounds: [500, 300, 600, 400], strokeWeight: 1, strokeColor: "Black" });
var op = oval.paths[0];
out.push([String(op.pathType), op.pathPoints.length, String(op.pathPoints[0].pointType), r(op.entirePath)].join(" "));
var tf = page.textFrames.add({ geometricBounds: [600, 100, 650, 250], contents: "Path" });
// In the face the case brings, not the template's default (Minion Pro).
tf.texts[0].appliedFont = "Open Sans\tRegular";
out.push([tf.paths.length, String(tf.paths[0].pathType), tf.paths[0].pathPoints.length].join(" "));

app.scriptPreferences.measurementUnit = MeasurementUnits.MILLIMETERS;
out.push(r(box.paths[0].pathPoints[0].anchor));
app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;
try {
    poly.paths[0].entirePath = 5;
    out.push("set");
} catch (e) {
    out.push(e.number);
}

Folder(work + "/output").create();
var target = File(work + "/output/paths.pdf");
var preset = app.pdfExportPresets.item(app.scriptArgs.getValue("preset"));
app.pdfExportPreferences.pageRange = "1";
try {
    doc.exportFile(ExportFormat.PDF_TYPE, target, false, preset);
} finally {
    app.pdfExportPreferences.pageRange = PageRange.ALL_PAGES;
}
out.push(target.exists);
out;
