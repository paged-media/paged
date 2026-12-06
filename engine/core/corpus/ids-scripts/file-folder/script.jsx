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

// Conformance case (engine ADR 1326): File and Folder on the job's folder.
// Every step prints what it answered; the files it leaves are compared
// byte for byte. Ends with a var statement: the completion value is
// undefined.
var work = app.scriptArgs.getValue("work");
var dir = Folder(work + "/output/files");
$.writeln("create " + dir.create() + " " + dir.exists + " " + (dir instanceof Folder));
var f = File(dir.fullName + "/notes.txt");
f.encoding = "UTF-8";
f.lineFeed = "Unix";
$.writeln("open " + f.open("w") + " " + f.encoding);
f.writeln("first line");
f.write("second line, café");
$.writeln("tell " + f.tell());
f.close();
$.writeln("length " + f.length + " exists " + f.exists + " name " + f.name);
f.open("r");
var lines = [];
while (!f.eof) lines.push(f.readln());
f.close();
$.writeln("lines " + lines.join("|") + " " + lines.length);
var again = File(dir.fullName + "/notes.txt");
again.open("r");
$.writeln("detected " + again.encoding + " " + again.read(5) + " " + again.tell());
again.close();
var mac = File(dir.fullName + "/mac.txt");
mac.open("w");
mac.writeln("café");
mac.close();
$.writeln("mac " + mac.encoding + " " + mac.lineFeed + " " + mac.length);
var copy = File(dir.fullName + "/copy.txt");
$.writeln("copy " + f.copy(copy) + " " + copy.exists + " " + copy.length);
$.writeln("rename " + copy.rename("renamed.txt") + " " + copy.name + " " + File(dir.fullName + "/copy.txt").exists);
var sub = Folder(dir.fullName + "/sub");
$.writeln("sub " + sub.create() + " " + (File(sub.fullName) instanceof Folder) + " " + sub.parent.name);
var names = [];
var all = dir.getFiles();
for (var i = 0; i < all.length; i++) names.push(all[i].name + (all[i] instanceof Folder ? "/" : ""));
names.sort();
$.writeln("files " + names.join(","));
$.writeln("masked " + dir.getFiles("*.txt").length + " " + dir.getFiles(function (x) { return x instanceof Folder; }).length);
var gone = File(dir.fullName + "/renamed.txt");
$.writeln("remove " + gone.remove() + " " + gone.exists + " " + gone.remove());
$.writeln("folder remove " + sub.remove() + " " + sub.exists);
var missing = File(dir.fullName + "/missing.txt");
$.writeln("missing " + missing.open("r") + " " + missing.error + " " + missing.length);
var closed = File(dir.fullName + "/notes.txt");
$.writeln("closed " + closed.write("x") + " " + closed.error + " [" + closed.read() + "]");
$.writeln("encode " + File.encode("a b/ü") + " " + File.decode("a%20b"));
var done = true;
