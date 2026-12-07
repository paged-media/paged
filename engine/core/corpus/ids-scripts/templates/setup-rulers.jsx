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

// Authors rulers.idml, the template of the unit and ruler-origin cases
// (engine ADR 1342): three 400 x 600 pt pages with facing pages, so the
// first spread holds one right-hand page and the second a left-hand and a
// right-hand page; on each page a stroked rectangle labelled with its page
// ("p1", "p2", "p3") and an unstroked one ("q1", ...), one item on the
// second spread's pasteboard-free middle, no text. Rulers in points at the
// spread origin, the zero point at [0, 0]. Run it through run-script.sh
// with `out=<file>.idml`; it exports the document as IDML and closes it.
// ES3, plain ASCII.
(function () {
    var out = app.scriptArgs.getValue("out");
    var doc = app.documents.add(false);
    try {
        var dp = doc.documentPreferences;
        dp.facingPages = true;
        dp.pageWidth = "400pt";
        dp.pageHeight = "600pt";
        dp.pagesPerDocument = 3;
        var vp = doc.viewPreferences;
        vp.horizontalMeasurementUnits = MeasurementUnits.POINTS;
        vp.verticalMeasurementUnits = MeasurementUnits.POINTS;
        vp.rulerOrigin = RulerOrigin.PAGE_ORIGIN;
        doc.zeroPoint = [0, 0];
        var black = doc.swatches.itemByName("Black");
        var none = doc.swatches.itemByName("None");
        for (var i = 0; i < doc.pages.length; i++) {
            var page = doc.pages[i];
            var p = page.rectangles.add({ geometricBounds: [100, 50, 200, 250], label: "p" + (i + 1) });
            p.strokeWeight = 4;
            p.strokeColor = black;
            p.strokeAlignment = StrokeAlignment.CENTER_ALIGNMENT;
            p.fillColor = none;
            var q = page.rectangles.add({ geometricBounds: [300, 100, 360, 300], label: "q" + (i + 1) });
            q.strokeWeight = 0;
            q.strokeColor = none;
            q.fillColor = none;
        }
        vp.rulerOrigin = RulerOrigin.SPREAD_ORIGIN;
        doc.exportFile(ExportFormat.INDESIGN_MARKUP, File(out), false);
    } finally {
        doc.close(SaveOptions.NO);
    }
    "written";
})();
