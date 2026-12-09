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

// Conformance case (engine ADR 1370): a folder packed as a UCF container
// with a MIME type, unpacked into another folder, an IDML unpacked, and a
// package that is not there.
var work = app.scriptArgs.getValue("work");
var out = [];
function put(path, text) {
    var f = File(path);
    f.encoding = "UTF-8";
    f.open("w");
    f.write(text);
    f.close();
}
function get(path) {
    var f = File(path);
    f.encoding = "UTF-8";
    f.open("r");
    var t = f.read();
    f.close();
    return t;
}
function names(folder, prefix) {
    var o = [];
    var fs = folder.getFiles();
    for (var i = 0; i < fs.length; i++) {
        if (fs[i] instanceof Folder) o = o.concat(names(fs[i], prefix + fs[i].name + "/"));
        else o.push(prefix + fs[i].name);
    }
    return o;
}
Folder(work + "/ucf-src").create();
Folder(work + "/ucf-src/sub").create();
put(work + "/ucf-src/a.txt", "alpha");
put(work + "/ucf-src/sub/b.xml", "<b/>");
var ucf = File(work + "/out.ucf");
var packed = app.packageUCF(Folder(work + "/ucf-src"), ucf, "application/x-paged-test");
out.push([String(packed), ucf.exists, ucf.length > 0].join(" "));
var dst = Folder(work + "/ucf-dst");
var unpacked = app.unpackageUCF(ucf, dst);
out.push([String(unpacked), dst.exists].join(" "));
out.push(names(dst, "").sort().join(","));
out.push(get(work + "/ucf-dst/mimetype"));
out.push(get(work + "/ucf-dst/a.txt") + " " + get(work + "/ucf-dst/sub/b.xml"));
app.unpackageUCF(File(work + "/input/basic.idml"), Folder(work + "/idml"));
out.push(get(work + "/idml/mimetype"));
out.push([File(work + "/idml/designmap.xml").exists, Folder(work + "/idml/Stories").exists].join(" "));
try {
    app.unpackageUCF(File(work + "/missing.ucf"), Folder(work + "/none"));
    out.push("unpacked");
} catch (e) {
    out.push(e.number);
}
out.push(Folder(work + "/none").exists);
out;
