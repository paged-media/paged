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

// Conformance case (engine ADR 1371): ExtendScript's UnitValue (every unit
// and spelling, text and value forms, as, convert, the base unit, the
// errors), `reflect` on the DOM and on plain objects, and an error's
// number.
function r(n) {
    return Math.round(n * 1e6) / 1e6;
}
var out = [];
var spellings = ["in", "inches", "FT", "yard", "mi", "mm", "millimeters", "millimetre", "cm", "m",
    "km", "pt", "Points", "pc", "pica", "tpt", "traditional pica", "ci", "ciceros", "px",
    "pixel", "%", "percent", "q", "bogus"];
for (var i = 0; i < spellings.length; i++) {
    var v = new UnitValue(2, spellings[i]);
    out.push(spellings[i] + " " + v.type + " " + r(v.value) + " " + r(v.as("pt")) + " " + v.toString());
}
var forms = [UnitValue("3 mm"), UnitValue("3mm"), UnitValue("  -2.5e1 pt "), UnitValue("12"),
    UnitValue("abc"), UnitValue(5), UnitValue(), UnitValue(10, MeasurementUnits.MILLIMETERS),
    UnitValue(UnitValue("1 in"))];
for (var j = 0; j < forms.length; j++) {
    out.push(forms[j].type + " " + r(forms[j].value));
}
var mm = UnitValue("3 mm");
out.push([typeof mm, mm.constructor.name, mm instanceof UnitValue, r(mm.as("pt")), r(mm.as("in")), r(mm.as("ci"))].join(" "));
var inch = UnitValue("1 in");
out.push([inch.convert("mm"), inch.type, r(inch.value)].join(" "));
out.push([r(UnitValue("72 pt").as("px")), r(UnitValue("1 in").as("px")), r(UnitValue("50 %").as("pt"))].join(" "));
out.push([String(inch.baseUnit.type), r(inch.baseUnit.as("pt"))].join(" "));
var pct = UnitValue("50 %");
pct.baseUnit = UnitValue("200 pt");
out.push([r(pct.as("pt")), r(pct.as("%"))].join(" "));
out.push([mm > 2, mm < 2, mm == 3].join(" "));
var tries = [
    function () { return UnitValue("1 in").as("bogus"); },
    function () { return UnitValue("1 in").as(); },
    function () { return UnitValue("1 in").convert("bogus"); },
    function () { var x = UnitValue("1 in"); x.type = "cm"; return x.type; }
];
for (var k = 0; k < tries.length; k++) {
    try {
        out.push(tries[k]());
    } catch (e) {
        out.push(e.number + " " + e.message);
    }
}
var keys = [];
for (var key in mm) keys.push(key);
out.push(keys.length);
// reflect
out.push([app.reflect.name, app.scriptPreferences.reflect.name, mm.reflect.name, UnitValue.reflect.name,
    ({}).reflect.name, [].reflect.name, Math.reflect.name].join(" "));
var found = app.scriptPreferences.reflect.find("measurementUnit");
out.push([found.constructor.name, found.name, found.type, app.reflect.properties.length > 10,
    app.reflect.methods.length > 3, app.reflect.constructor.name].join(" "));
var own = [];
var ps = ({ a: 1, b: 2 }).reflect.properties;
for (var p = 0; p < ps.length; p++) own.push(ps[p].name);
out.push(own.join(","));
try {
    null.x;
} catch (e) {
    out.push([e.reflect.name, e.number, typeof e.number].join(" "));
}
out;
