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

// Conformance case (engine ADR 1371): ExtendScript's XML objects read from
// text, navigated by name, method, attribute step and XPath, written back
// as text. Left out, where paged differs: `typeof` (InDesign answers "xml"),
// `===` between two reads of one node, `elements(name)` (InDesign 20.0.1
// answers none) and XPath functions beyond the engine's subset.
var out = [];
var src = '<?xml version="1.0" encoding="UTF-8"?>\n<Query version="1">\n' +
    '  <Description>\n    <FindExpression value="a+"/>\n    <ReplaceExpression value="b"/>\n' +
    '    <FindFormatSettings>\n      <TextAttribute type="pstyle" value="Body"/>\n' +
    '      <TextAttribute type="cstyle" value="Bold"/>\n    </FindFormatSettings>\n' +
    '    <Note>Two &amp; three &lt;4&gt;</Note>\n  </Description>\n' +
    '  <Item id="1">one</Item>\n  <Item id="2" kind="x">two<b>x</b>tail</Item>\n</Query>';
var x = XML(src);
out.push([x instanceof XML, String(x.name()), x.name().localName, x.localName(), x.nodeKind(),
    x.length()].join(" "));
out.push(String(x.xpath("/Query/Description/FindExpression/@value")));
out.push(String(x.xpath("/Query/Description/FindFormatSettings/TextAttribute[@type='cstyle']/@value")));
var items = x.xpath("//Item");
out.push([items.length(), items[0].toString(), items instanceof XMLList, items instanceof XML].join(" "));
var one = x.xpath("//Description");
var none = x.xpath("//Zip");
out.push([one.length(), one instanceof XML, none.length(), String(none) === ""].join(" "));
var at = x.xpath("//Item/@id");
var tx = x.xpath("//Item/text()");
out.push([at.length(), String(at), at[0].nodeKind(), tx.length(), String(tx), tx[0].nodeKind()].join(" "));
out.push([x.Item.length(), x.Item[0].toString(), String(x.Item[1].@id), x.Item[1].@kind == "x",
    x.Item.@id.toString()].join(" "));
out.push([x.children().length(), x.elements().length(), x.child("Item").length(),
    x.descendants("TextAttribute").length()].join(" "));
out.push([x.Item[5] === undefined, x.Nope.length(), x.@nope.toString() === "", x.@nope.length()].join(" "));
out.push(x.Description.Note.toString());
out.push(x.Description.Note.toXMLString());
out.push([x.Description.Note.text().length(), x.Description.Note.text().toString()].join(" "));
out.push(x.Description.FindFormatSettings.toXMLString());
out.push(x.Item.toXMLString());
out.push(x.Item.toString());
out.push(x.Item[1].toString());
out.push([x.Item[1].text().length(), x.Item[1].children().length(), x.Item[1].hasSimpleContent(),
    x.hasComplexContent(), x.Item[0].hasSimpleContent(), x.Item[0].hasComplexContent()].join(" "));
out.push([x.attribute("version").toString(), x.attributes().length(), x.@version == "1",
    x.Item[0] == "one", x.Item[0].@id == 1, x.@version + 1].join(" "));
out.push([x.Item[0].parent() == x, x.Item[0].parent().localName(), x.Item[1].childIndex(),
    x.parent() === null].join(" "));
var y = new XML("<a/>");
y.appendChild(new XML("<b>t</b>"));
y.appendChild(new XML("<c/>"));
out.push(y.toXMLString());
out.push(y.toString());
var t = XML("plain");
var e = XML();
out.push([t.nodeKind(), t.toString(), t.toXMLString(), e.nodeKind(), e.toXMLString() === "",
    e.length()].join(" "));
var w = XML("<r>\n  <a> spaced </a>\n</r>");
out.push([w.a.toString().length, w.children().length(), w.toXMLString()].join(" "));
try {
    XML("<a><b></a>");
    out.push("parsed");
} catch (err) {
    out.push(err.number + " " + err.name);
}
out.push([XML.prettyPrinting, XML.prettyIndent, XML.ignoreWhitespace, XML.ignoreComments].join(" "));
XML.prettyIndent = 4;
out.push(x.Description.FindFormatSettings.toXMLString());
XML.prettyIndent = 2;
XML.prettyPrinting = false;
out.push(x.Description.FindFormatSettings.toXMLString());
XML.prettyPrinting = true;
var copy = x.Item[0].copy();
out.push([copy.parent() === null, copy.toXMLString(), x.Item.length()].join(" "));
out;
