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

// Conformance case (engine ADR 1358): a headline and a letter frame tagged
// with new elements, `input/data.xml` merged into the structure, the
// structure read (tags and their colours, elements and their text, what
// they tag), queried with XPath and exported as XML. The markers InDesign
// keeps around tagged text (U+FEFF) are taken out of what is printed.
var work = app.scriptArgs.getValue("work");
var doc = app.open(File(work + "/input/basic.idml"), false);
app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;
var FEFF = String.fromCharCode(0xFEFF);
function plain(s) {
    return String(s).split(FEFF).join("");
}
var page = doc.pages[0];
var head = page.textFrames.add({ geometricBounds: [72, 72, 120, 400] });
head.contents = "Summer Sale";
var body = page.textFrames.add({ geometricBounds: [140, 72, 300, 400] });
body.contents = "Dear customer";
var root = doc.xmlElements.item(0);
var headline = root.xmlElements.add(doc.xmlTags.add("Headline"));
var letter = root.xmlElements.add(doc.xmlTags.add("Letter"));
head.markup(headline);
body.markup(letter);
var out = [];
out.push("tagged " + plain(headline.contents) + " / " + plain(letter.contents));
doc.importXML(File(work + "/input/data.xml"));
out.push("frames " + plain(head.contents) + " / " + plain(body.contents));
var kids = root.xmlElements;
for (var i = 0; i < kids.length; i++) {
    var k = kids.item(i);
    out.push(i + " " + k.markupTag.name + " " + plain(k.contents) + " " + k.xmlElements.length);
}
out.push("content " + headline.xmlContent.constructor.name);
var tags = doc.xmlTags;
for (var t = 0; t < tags.length; t++) {
    out.push("tag " + tags.item(t).name + " " + String(tags.item(t).tagColor));
}
var notes = root.evaluateXPathExpression("//Note[@kind='b']");
out.push("xpath " + notes.length + " " + plain(notes[0].contents));
var inLetter = root.evaluateXPathExpression("//Letter/*");
out.push("xpath " + inLetter.length + " " + inLetter[0].markupTag.name + " " + inLetter[1].markupTag.name);
try {
    root.evaluateXPathExpression("//[");
    out.push("no error");
} catch (e) {
    out.push("syntax " + e.number);
}
Folder(work + "/output").create();
var target = File(work + "/output/structure.xml");
doc.exportFile(ExportFormat.XML, target);
target.encoding = "UTF-8";
target.open("r");
out.push(target.read());
target.close();
out;
