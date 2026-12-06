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

// Authors basic.idml, the template of the InDesign Server conformance cases
// (engine ADR 1326): two A4 pages, not facing, three labelled text frames
// set in Open Sans (corpus/fonts/OpenSans.ttf, installed for InDesign), no
// other content. Run it through run-script.sh with `out=<file>.idml`; it
// exports the document as IDML and closes it. ES3, plain ASCII.
(function () {
    var out = app.scriptArgs.getValue("out");
    var font = app.fonts.itemByName("Open Sans\tRegular");
    if (!font.isValid) throw new Error("Open Sans Regular is not installed");
    var doc = app.documents.add(false);
    try {
        var dp = doc.documentPreferences;
        dp.facingPages = false;
        dp.pageWidth = "595.276pt";
        dp.pageHeight = "841.89pt";
        dp.pagesPerDocument = 2;
        var vp = doc.viewPreferences;
        vp.horizontalMeasurementUnits = MeasurementUnits.POINTS;
        vp.verticalMeasurementUnits = MeasurementUnits.POINTS;
        vp.rulerOrigin = RulerOrigin.PAGE_ORIGIN;
        doc.zeroPoint = [0, 0];
        var style = doc.paragraphStyles.add({ name: "Body", appliedFont: font, pointSize: 12, leading: 15 });
        function frame(page, bounds, text, label) {
            var tf = page.textFrames.add({ geometricBounds: bounds, label: label });
            tf.contents = text;
            tf.parentStory.paragraphs.everyItem().appliedParagraphStyle = style;
            return tf;
        }
        frame(doc.pages[0], [72, 72, 120, 523.276], "Hello InDesign Server", "headline");
        frame(doc.pages[0], [140, 72, 400, 523.276], "First paragraph of the body.\rSecond paragraph of the body.", "body");
        frame(doc.pages[1], [72, 72, 200, 523.276], "Page two text.", "");
        doc.exportFile(ExportFormat.INDESIGN_MARKUP, File(out), false);
    } finally {
        doc.close(SaveOptions.NO);
    }
    "written";
})();
