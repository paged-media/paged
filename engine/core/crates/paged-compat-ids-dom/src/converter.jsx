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

// paged's InDesign document converter (PM-0022 §3, engine ADR 1332).
//
// Run it in your own InDesign (the Scripts panel, or a script runner that
// passes arguments): it converts every InDesign document (.indd, .indt) of a
// folder into IDML, which paged opens in the document's place, and writes
// conversion-report.json beside the IDML files: per document its status,
// the links that were missing and the fonts that were not installed when it
// was converted. Nothing is sent anywhere; the documents are not changed.
//
// Script arguments (app.scriptArgs), each optional:
//   source     the folder to convert (else the one it was generated with,
//              else a dialog asks)
//   target     the folder to write into (else the source folder)
//   recursive  "true": the source's subfolders too
//   pdf        a PDF export preset's name: a reference PDF beside each IDML
//   overwrite  "true": convert a document whose IDML is already there again
//
// The IDML of brochure.indd is brochure.indd.idml.

(function () {
  var CONFIG = /*PAGED_CONVERTER_CONFIG*/ null;

  function arg(name, fallback) {
    try {
      if (app.scriptArgs.isDefined(name)) {
        return app.scriptArgs.getValue(name);
      }
    } catch (e) {}
    return fallback;
  }

  function flag(v) {
    return v === true || v === "true" || v === "1" || v === "yes";
  }

  function quote(s) {
    var out = '"';
    for (var i = 0; i < s.length; i++) {
      var c = s.charAt(i);
      var n = s.charCodeAt(i);
      if (c === '"' || c === "\\") {
        out += "\\" + c;
      } else if (c === "\n") {
        out += "\\n";
      } else if (c === "\r") {
        out += "\\r";
      } else if (c === "\t") {
        out += "\\t";
      } else if (n < 32) {
        var h = n.toString(16);
        out += "\\u" + "0000".substring(h.length) + h;
      } else {
        out += c;
      }
    }
    return out + '"';
  }

  // JSON text of plain data (ExtendScript has no JSON).
  function json(v, indent) {
    var pad = indent || "";
    var inner = pad + "  ";
    if (v === null || v === undefined) return "null";
    if (typeof v === "string") return quote(v);
    if (typeof v === "number") return isFinite(v) ? String(v) : "null";
    if (typeof v === "boolean") return v ? "true" : "false";
    var parts = [];
    if (v instanceof Array) {
      if (v.length === 0) return "[]";
      for (var i = 0; i < v.length; i++) parts.push(inner + json(v[i], inner));
      return "[\n" + parts.join(",\n") + "\n" + pad + "]";
    }
    for (var k in v) {
      if (v.hasOwnProperty(k)) parts.push(inner + quote(k) + ": " + json(v[k], inner));
    }
    if (parts.length === 0) return "{}";
    return "{\n" + parts.join(",\n") + "\n" + pad + "}";
  }

  function byName(a, b) {
    var x = decodeURI(a.name).toLowerCase();
    var y = decodeURI(b.name).toLowerCase();
    return x < y ? -1 : x > y ? 1 : 0;
  }

  // The InDesign documents under `folder`, by their path below the source.
  function documents(folder, rel, recursive, out) {
    var entries = folder.getFiles();
    entries.sort(byName);
    for (var i = 0; i < entries.length; i++) {
      var f = entries[i];
      var name = decodeURI(f.name);
      if (f instanceof Folder) {
        if (recursive) documents(f, rel + name + "/", recursive, out);
      } else if (/\.(indd|indt)$/i.test(name)) {
        out.push({ file: f, rel: rel + name, name: name });
      }
    }
    return out;
  }

  function folderOf(base, rel) {
    var at = rel.lastIndexOf("/");
    var folder = at < 0 ? base : Folder(base.fsName + "/" + rel.substring(0, at));
    if (!folder.exists) folder.create();
    return folder;
  }

  function convert(entry, target, preset, overwrite) {
    var row = {
      document: entry.rel,
      idml: entry.rel + ".idml",
      status: "converted",
      pdf: null,
      pages: null,
      missingLinks: [],
      missingFonts: [],
      error: null
    };
    var folder = folderOf(target, entry.rel);
    var idml = File(folder.fsName + "/" + entry.name + ".idml");
    if (idml.exists && !overwrite) {
      row.status = "skipped";
      return row;
    }
    var doc = null;
    try {
      doc = app.open(entry.file, false);
      row.pages = doc.pages.length;
      var links = doc.links.everyItem().getElements();
      for (var l = 0; l < links.length; l++) {
        var link = links[l];
        if (link.status === LinkStatus.LINK_MISSING || link.status === LinkStatus.LINK_INACCESSIBLE) {
          row.missingLinks.push({ name: link.name, filePath: link.filePath, status: String(link.status) });
        }
      }
      // A font that is not available throws on its style name: its name is
      // the family and the style, tab-separated.
      var fonts = doc.fonts.everyItem().getElements();
      for (var k = 0; k < fonts.length; k++) {
        var font = fonts[k];
        if (font.status !== FontStatus.INSTALLED) {
          var parts = String(font.name).split("\t");
          row.missingFonts.push({
            name: font.name,
            fontFamily: parts[0],
            fontStyleName: parts.length > 1 ? parts[1] : "",
            status: String(font.status)
          });
        }
      }
      doc.exportFile(ExportFormat.INDESIGN_MARKUP, idml, false);
      if (preset) {
        var p = app.pdfExportPresets.itemByName(preset);
        if (!p.isValid) throw new Error("no PDF export preset named " + preset);
        doc.exportFile(ExportFormat.PDF_TYPE, File(folder.fsName + "/" + entry.name + ".pdf"), false, p);
        row.pdf = entry.rel + ".pdf";
      }
      if (row.missingLinks.length || row.missingFonts.length) row.status = "converted with warnings";
    } catch (e) {
      row.status = "failed";
      row.error = String(e.message || e);
    } finally {
      if (doc !== null && doc.isValid) doc.close(SaveOptions.NO);
    }
    return row;
  }

  var config = CONFIG || {};
  var sourcePath = arg("source", config.source || null);
  var source = sourcePath
    ? Folder(sourcePath)
    : Folder.selectDialog("The folder of InDesign documents to convert to IDML");
  if (!source || !source.exists) {
    throw new Error("paged converter: no source folder" + (sourcePath ? " " + sourcePath : ""));
  }
  var targetPath = arg("target", config.target || null);
  var target = targetPath ? Folder(targetPath) : source;
  if (!target.exists) target.create();
  var recursive = flag(arg("recursive", config.recursive));
  var preset = arg("pdf", config.pdf || null);
  var overwrite = flag(arg("overwrite", config.overwrite));

  var report = {
    schema: "paged.ids-conversion-report/1",
    converter: config.version || null,
    indesign: app.version,
    documents: []
  };
  var interaction = app.scriptPreferences.userInteractionLevel;
  app.scriptPreferences.userInteractionLevel = UserInteractionLevels.NEVER_INTERACT;
  try {
    var list = documents(source, "", recursive, []);
    for (var i = 0; i < list.length; i++) {
      report.documents.push(convert(list[i], target, preset, overwrite));
    }
  } finally {
    app.scriptPreferences.userInteractionLevel = interaction;
  }
  report.documents.sort(function (a, b) {
    return a.document < b.document ? -1 : a.document > b.document ? 1 : 0;
  });
  var counts = { converted: 0, "converted with warnings": 0, failed: 0, skipped: 0 };
  for (var d = 0; d < report.documents.length; d++) counts[report.documents[d].status] += 1;
  report.summary = counts;
  var out = File(target.fsName + "/conversion-report.json");
  out.encoding = "UTF-8";
  out.lineFeed = "Unix";
  out.open("w");
  out.write(json(report) + "\n");
  out.close();
  return (
    report.documents.length + " document(s): " + counts.converted + " converted, " +
    counts["converted with warnings"] + " with warnings, " + counts.failed + " failed, " +
    counts.skipped + " skipped; report in " + out.fsName
  );
})();
