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

// Conformance case (engine ADR 1358): elements made under the root with
// text and attributes, one retagged, one placed in a text frame, one
// untagged (its text stays in its parent) and one removed; a tag with a bad
// name and a taken one refused; a file that is not well-formed refused. The
// markers InDesign keeps around tagged text (U+FEFF) are taken out of what
// is printed; errors print their numbers.
var work = app.scriptArgs.getValue("work");
var doc = app.open(File(work + "/input/basic.idml"), false);
app.scriptPreferences.measurementUnit = MeasurementUnits.POINTS;
var FEFF = String.fromCharCode(0xFEFF);
function plain(s) {
    return String(s).split(FEFF).join("");
}
var out = [];
var root = doc.xmlElements.item(0);
var item = root.xmlElements.add("item");
var name = item.xmlElements.add("name", "Chair");
var price = item.xmlElements.add("price", "40");
out.push("made " + plain(item.contents) + " " + item.xmlElements.length + " " + name.index + " " + price.index);
out.push("parent " + name.parent.markupTag.name + " " + root.parent.constructor.name);
var sku = item.xmlAttributes.add("sku", "b1");
item.xmlAttributes.add("size", "L");
sku.value = "b2";
out.push("attributes " + item.xmlAttributes.length + " " + item.xmlAttributes.item(0).name + "=" + item.xmlAttributes.item(0).value);
item.xmlAttributes.itemByName("size").remove();
out.push("attributes " + item.xmlAttributes.length);
price.markupTag = doc.xmlTags.add("cost");
out.push("retagged " + price.markupTag.name + " " + doc.xmlTags.itemByName("cost").isValid);
name.contents = "Table";
out.push("contents " + plain(item.contents));
var frame = doc.pages[0].textFrames.add({ geometricBounds: [420, 72, 520, 400] });
item.placeXML(frame);
out.push("placed " + plain(frame.contents) + " " + item.xmlContent.constructor.name);
// Placing makes the children anew (InDesign: 30476 on the old ones); take them again.
name = item.xmlElements.item(0);
price = item.xmlElements.item(1);
price.untag();
out.push("untagged " + item.xmlElements.length + " " + plain(item.contents));
name.remove();
out.push("removed " + item.xmlElements.length + " " + plain(item.contents) + " " + plain(frame.contents));
try {
    doc.xmlTags.add("two words");
    out.push("no error");
} catch (e) {
    out.push("tag name " + e.number);
}
try {
    doc.xmlTags.add("item");
    out.push("no error");
} catch (e) {
    out.push("tag taken " + e.number);
}
try {
    doc.importXML(File(work + "/input/bad.xml"));
    out.push("no error");
} catch (e) {
    out.push("malformed " + e.number);
}
out;
