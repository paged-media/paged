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

// Conformance case (engine ADR 1373): a document's placed graphics, front
// first, each with its link, kind, type name and frame; a frame's graphics;
// a link's graphic; a picture placed answers its graphic; a placed PDF's
// page, read only (30474); app.pdfPlacePreferences kept for the session.
var work = app.scriptArgs.getValue("work");
app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;
var out = [];

var doc = app.open(File(work + "/input/links-fonts.idml"), false);
var all = doc.allGraphics;
var rows = [];
for (var i = 0; i < all.length; i++) {
    var g = all[i];
    rows.push([g.constructor.name, g.itemLink.name, g.imageTypeName, g.parent.constructor.name].join(":"));
}
out.push(all.length + " " + rows.join(","));
var links = [];
for (var j = 0; j < doc.links.length; j++) {
    links.push(doc.links[j].name + ":" + doc.links[j].parent.constructor.name);
}
out.push(links.sort().join(","));
var first = all[0];
var frame = first.parent;
out.push([frame.graphics.length, frame.allGraphics.length, frame.graphics[0].constructor.name,
    frame.graphics[0].getElements()[0].constructor.name, frame.graphics[0].isValid].join(" "));
out.push([doc.pages[0].allGraphics.length, doc.spreads[0].allGraphics.length,
    first.allGraphics.length, first.allGraphics[0] === first].join(" "));
var link = first.itemLink;
out.push([link.parent.constructor.name, link.parent === first, link.parent.id === first.id,
    first.id !== frame.id, typeof first.id].join(" "));
var pdfPages = [];
for (var k = 0; k < all.length; k++) {
    if (all[k].constructor.name === "PDF") pdfPages.push(all[k].pdfAttributes.pageNumber);
}
out.push(pdfPages.join(","));

var page = doc.pages[0];
var empty = page.rectangles.add({ geometricBounds: [400, 100, 500, 300] });
out.push([empty.graphics.length, empty.allGraphics.length].join(" "));
var placed = empty.place(File(work + "/input/pattern.png"));
out.push([placed.length, placed[0].constructor.name, placed[0].parent === empty,
    placed[0].itemLink.name, placed[0].imageTypeName, empty.graphics.length].join(" "));

var before = app.pdfPlacePreferences.pageNumber;
app.pdfPlacePreferences.pageNumber = 2;
out.push([before, app.pdfPlacePreferences.pageNumber].join(" "));
app.pdfPlacePreferences.pageNumber = 1;
var pdf = null;
for (var p = 0; p < all.length && !pdf; p++) {
    if (all[p].constructor.name === "PDF") pdf = all[p];
}
try {
    pdf.pdfAttributes.pageNumber = 3;
    out.push("set");
} catch (e) {
    out.push(e.number);
}
out.push(pdf.pdfAttributes.pageNumber);
out.push(doc.allGraphics.length);
doc.close(SaveOptions.NO);
out;
