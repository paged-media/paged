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

// Calls of the modules' commands and objects, as a program makes them: the
// same functions run in the editor's modules and in a native script
// (`surface-commands.test.ts`). A chain is sent to the script as its text,
// so it uses nothing from outside itself.

const DECKS = "modules/slide/slide-conformance/fixtures";
const LETTERS = "modules/doc/packages/doc-bundle/test/fixtures";
const BOOKS = "modules/sheet/corpus/xlsx-corpus";

/** What a chain asks of the surface it runs on. */
export interface Modules {
  /** The command `id`, without `media.paged.`. A refusal answers
   *  `{refused}` and is compared too. */
  run(id: string, args?: object): Promise<any>;
  /** A property of an object: a module's (`slide/slide/u1`) or an address. */
  get(object: string, path: string): Promise<any>;
  /** The ids of a module's objects of one kind (`slide/slide`). */
  list(kind: string): Promise<string[]>;
  /** One batch of writes: `[object, path, value]` sets, `[object]` deletes,
   *  anything else is the operation itself. */
  write(...ops: (unknown[] | object)[]): Promise<any>;
  /** An operation of the engine. */
  op(tag: string, args: object): Promise<any>;
  /** The rows of one of the document's collections. */
  rows(collection: string): Promise<any[]>;
  /** The addresses a selector names. */
  query(selector: string): Promise<string[]>;
  /** One of the chain's files as the picture in `frame`. */
  fill(frame: string, file: string): Promise<void>;
  /** One of the chain's files, its bytes as a script passes them. */
  file(name: string): string;
}

export interface Calls {
  /** The file it starts from; a blank page without one. */
  on?: string;
  /** What that file is called here, where a call answers with the name. */
  as?: string;
  /** Parts it is saved with besides, by their path in the container. */
  parts?: Record<string, unknown>;
  /** Files the calls bring, by a short name: one of the repository, or a zip
   *  of the parts given. */
  files?: Record<string, string | { name: string; data: string }[]>;
  run(m: Modules): Promise<void>;
}

/** Calls, or a script the native host's own test runs, by its name under
 *  `paged-host/tests/scripts`. */
export type Chain = Calls | { script: string };

const ns = (name: string) =>
  `xmlns:${name}="urn:oasis:names:tc:opendocument:xmlns:${name}:1.0"`;
const ODS = `<office:document-content ${ns("office")} ${ns("table")} ${ns("text")}><office:body><office:spreadsheet><table:table table:name="T"><table:table-row><table:table-cell office:value-type="string"><text:p>größer</text:p></table:table-cell><table:table-cell office:value-type="float" office:value="7"><text:p>7</text:p></table:table-cell></table:table-row></table:table></office:spreadsheet></office:body></office:document-content>`;

export const CHAINS: Record<string, Chain> = {
  "slide: slides, layouts and sections": {
    on: `${DECKS}/placeholders.pptx`,
    run: async (m) => {
      const slides = await m.list("slide/slide");
      const layouts = await m.run("slide.layouts");
      const layout = (await m.list("slide/layout"))[1];
      await m.run("slide.newSlide", { after: slides[0], layout });
      await m.run("slide.duplicateSlide", { slide: slides[0] });
      await m.run("slide.changeLayout", { slide: slides[1], layout });
      await m.run("slide.command.resetSlide", { slide: slides[1] });
      await m.run("slide.renameLayout", { layout, name: "Agenda, größer" });
      await m.run("slide.setPreserve", { layout, preserve: true });
      await m.run("slide.insertPlaceholder", { layout, type: "body" });
      await m.run("slide.setPlaceholderStyle", {
        layout,
        type: "body",
        size: 21,
        fontStyle: "Bold",
      });
      const unused = layouts.layouts.find(
        (l: { kind: string; slides: number }) =>
          l.kind === "layout" && l.slides === 0,
      );
      await m.run("slide.deleteLayout", { layout: unused.layout });
      await m.run("slide.command.addSection", { name: "One", slide: 1 });
      await m.run("slide.command.addSection", { name: "Two", slide: 2 });
      await m.run("slide.renameSection", { name: "Two", to: "Zwei" });
      await m.run("slide.moveSection", { name: "Zwei", by: "up" });
      await m.run("slide.sections");
      await m.run("slide.deleteSection", { name: "One" });
    },
  },
  "slide: comments, shapes, shows and files": {
    on: `${DECKS}/comments.pptx`,
    files: {
      red: "modules/data/conformance/indesign-merge/images/red.png",
      icon: "engine/core/corpus/generated-fixtures/svg-vectors/art.svg",
    },
    run: async (m) => {
      const [slide, second] = await m.list("slide/slide");
      const made = await m.run("slide.command.addComment", {
        text: "Größe prüfen",
        slide,
        author: "Ada Example",
        x: 20,
        y: 30,
      });
      const comment = made.comment ?? made.id;
      await m.run("slide.command.replyComment", {
        slide,
        comment,
        text: "Done",
        author: "Ben Example",
      });
      await m.run("slide.command.resolveComment", { slide, comment });
      await m.run("slide.command.deleteComment", { slide, comment });
      await m.run("slide.command.deleteComment", { slide, comment: "none" });
      await m.run("slide.insertShape", { prst: "star5", slide, x: 40, y: 50 });
      await m.run("slide.insertShape", { prst: "noSuchShape", slide });
      await m.run("slide.command.insertPicture", {
        data: m.file("red"),
        slide: second,
        x: 10,
        y: 10,
        w: 60,
        h: 40,
      });
      await m.run("slide.setCustomShow", { name: "Short", slides: [2, 1] });
      await m.run("slide.renameCustomShow", { name: "Short", to: "Kurz" });
      await m.run("slide.command.customShows");
      await m.run("slide.deleteCustomShow", { name: "Short" });
      await m.run("slide.deleteCustomShow", { name: "Kurz" });
      await m.run("slide.command.insertIcon", {
        data: m.file("icon"),
        slide,
        x: 200,
        y: 10,
      });
      // The first bytes of a video and of a sound: what they hold is the
      // player's business.
      for (const [command, name] of [
        ["insertVideo", "clip.mp4"],
        ["insertAudio", "ton.m4a"],
        ["insertAudio", "notes.txt"],
      ])
        await m.run(`slide.command.${command}`, {
          data: "AAAAGGZ0eXBtcDQy",
          name,
          slide,
          w: 160,
          h: 90,
        });
      await m.run("slide.exportPdf", { layout: "notes", paper: "a4" });
      await m.run("slide.exportPdf", {
        layout: "handouts",
        perPage: 4,
        slides: [2],
      });
      await m.run("slide.exportOutline", { format: "txt" });
      await m.run("slide.exportOutline", { format: "rtf" });
      await m.run("slide.exportPptx");
      await m.run("slide.command.saveAsTemplate");
    },
  },
  "slide: animations and themes": {
    on: `${DECKS}/animations.pptx`,
    files: { theme: `${DECKS}/patterns.pptx` },
    run: async (m) => {
      const [slide] = await m.list("slide/slide");
      const [shape] = await m.query("frame");
      await m.run("slide.listAnimations", { slide });
      await m.run("slide.addAnimation", {
        slide,
        shape,
        effect: "fade",
        start: "with",
        durationMs: 750,
      });
      await m.run("slide.setAnimationTiming", {
        slide,
        index: 0,
        start: "click",
        delayMs: 100,
      });
      await m.run("slide.moveAnimation", { slide, from: 0, to: 1 });
      await m.run("slide.removeAnimation", { slide, index: 0 });
      await m.run("slide.removeAnimation", { slide, index: 99 });
      const { themes } = await m.run("slide.themes");
      await m.run("slide.applyTheme", { theme: themes.at(-1).id });
      await m.run("slide.command.browseThemes", { data: m.file("theme") });
      await m.run("slide.remapThemeReference", {
        from: "accent1",
        to: "accent2",
      });
      await m.run("slide.listAnimations", { slide });
    },
  },
  "slide: SmartArt text": {
    on: `${DECKS}/smartart.pptx`,
    run: async (m) => {
      for (const group of await m.query("group")) {
        const { points } = await m.run("slide.smartArtPoints", {
          diagram: group,
        });
        if (!points?.[0]) continue;
        await m.run("slide.setSmartArtText", {
          diagram: group,
          point: points[0].id,
          text: "Größer\nZweite Zeile",
        });
        return;
      }
    },
  },
  "doc: changes and comments": {
    on: `${LETTERS}/review-body.docx`,
    run: async (m) => {
      await m.run("doc.command.review.markupNone");
      await m.run("doc.command.review.markupAll");
      await m.run("doc.command.review.markupOriginal");
      await m.run("doc.command.review.markupSimple");
      await m.run("doc.command.review.toggleTrackChanges");
      const [story] = await m.query("story");
      await m.op("insertComment", {
        storyId: story!.replace("story:", ""),
        start: 0,
        end: 3,
        comment: {
          id: "c-here",
          text: "Bitte prüfen",
          author: "Ada Example",
          date: "2026-12-30T10:00:00Z",
        },
      });
      const [first, second] = await m.rows("trackedChanges");
      await m.run("doc.command.review.acceptChange", { id: first.id });
      await m.run("doc.command.review.rejectChange", { id: second.id });
      await m.run("doc.command.review.acceptChange", { id: "none" });
      await m.run("doc.command.review.replyComment", { id: "none", text: "x" });
      await m.run("doc.command.review.replyComment", {
        id: "c-here",
        text: "Erledigt",
      });
      await m.run("doc.command.review.resolveComment", { id: "c-here" });
      await m.run("doc.command.review.deleteComment", { id: "c-here" });
      await m.run("doc.command.review.acceptAll", { author: "Nobody" });
      await m.run("doc.command.review.rejectAll");
      await m.run("doc.command.saveAsDocx");
    },
  },
  "doc: a letter, a paste and a placed file": {
    on: `${LETTERS}/merge-letter.docx`,
    files: { memo: `${LETTERS}/memo.rtf`, second: `${LETTERS}/structure.docx` },
    run: async (m) => {
      const [document] = await m.list("doc/docxDocument");
      for (const kind of ["mergeField", "block", "run"])
        await m.list(`doc/${kind}`);
      const fields: Record<string, string> = {};
      for (const field of await m.list("doc/mergeField")) {
        const name = await m.get(field, "name");
        if (typeof name === "string") fields[name] = `Wert für ${name}`;
      }
      await m.run("doc.command.fillMergeFields", { document, values: fields });
      const [story] = await m.query("story");
      await m.run("doc.command.pasteRtf", {
        rtf: "{\\rtf1\\ansi{\\b Fett} und {\\i kursiv}\\par Neu}",
        story,
        offset: 0,
      });
      await m.run("doc.command.exportDocx", { document });
      await m.run("doc.command.placeDoc", {
        bytes: m.file("second"),
        fileName: "structure.docx",
      });
    },
  },
  "sheet: cells, rows and columns": {
    on: `${BOOKS}/16-structure.xlsx`,
    run: async (m) => {
      const sheets = await m.list("sheet/sheet");
      const sheet = decodeURIComponent(sheets[0]!.split("/").pop()!);
      const cell = (at: string) =>
        `sheet/cell/${encodeURIComponent(sheet)}!${at}`;
      await m.write(
        [cell("B2"), "value", "4711"],
        [cell("C3"), "formula", "=B2*2"],
      );
      await m.get(cell("C3"), "value");
      await m.run("sheet.command.insertRows", { sheet, at: 2, count: 2 });
      await m.run("sheet.command.insertColumns", { sheet, at: 1 });
      await m.run("sheet.command.deleteRows", { sheet, at: 2 });
      await m.run("sheet.command.deleteColumns", { sheet, at: 1 });
      await m.run("sheet.command.fillDown", { range: `${sheet}!A1:B4` });
      await m.run("sheet.command.fillRight", { range: `${sheet}!A1:C2` });
      await m.run("sheet.command.clearCells", { range: `${sheet}!D1:D2` });
      await m.run("sheet.command.sortRange", {
        range: `${sheet}!A2:C5`,
        ascending: false,
      });
      await m.run("sheet.command.mergeCells", { range: "E1:F2" });
      await m.run("sheet.command.unmergeCells", { range: "E1:F2" });
      await m.run("sheet.command.setBorders", {
        range: "A1:B2",
        edges: "outline",
        style: "medium",
        color: "#FF0000",
      });
      await m.run("sheet.command.setColumnWidth", {
        sheet,
        first: 0,
        size: 90,
      });
      await m.run("sheet.command.setRowHeight", { sheet, first: 1, size: 31 });
      await m.run("sheet.command.findInSheet", { needle: "4711" });
      await m.run("sheet.command.findReplace", {
        needle: "4711",
        replacement: "815",
      });
      await m.run("sheet.command.toggleR1C1", { r1c1: true });
      await m.run("sheet.command.exportCsv", {});
      await m.run("sheet.command.addSheet", { name: "Größen" });
      await m.run("sheet.command.addSheet", { name: "Größen" });
      await m.list("sheet/sheet");
      await m.run("sheet.command.duplicateSheet", { sheet });
      await m.run("sheet.command.duplicateSheet", { sheet: "Größe" });
      await m.run("sheet.command.moveSheet", { sheet: "Größen", to: 0 });
      await m.run("sheet.command.moveSheet", { sheet: "Größen", to: 99 });
      await m.list("sheet/sheet");
      await m.run("sheet.command.setPrintArea", {
        sheet,
        ranges: ["A1:B3", "C1:C3"],
      });
      await m.run("sheet.command.setPrintArea", { sheet, ranges: [] });
      await m.run("sheet.command.clearPrintArea", { sheet });
      await m.run("sheet.command.setPageSetup", {
        sheet,
        setup: {
          paper: { name: "A5" },
          orientation: "landscape",
          fit: { wide: 1, tall: 0 },
          titles: { rows: "1:1" },
          footer: { center: "&P/&N" },
          firstPage: 7,
        },
      });
      await m.run("sheet.command.setPageSetup", {
        sheet,
        setup: { fit: null },
      });
      await m.run("sheet.command.setPageSetup", {
        sheet,
        setup: { scale: 1000 },
      });
      await m.run("sheet.command.pageSetup", { sheet });
      await m.run("sheet.command.pageSetup", { sheet: "nowhere" });
      await m.run("sheet.command.printPages", {});
      await m.run("sheet.command.printPages", { sheet, ranges: ["A1:B3"] });
    },
  },
  "sheet: what lies on a sheet, and its pages as a PDF": {
    on: `${BOOKS}/09-chart.xlsx`,
    files: { red: "modules/data/conformance/indesign-merge/images/red.png" },
    run: async (m) => {
      const [first] = await m.list("sheet/sheet");
      const sheet = decodeURIComponent(first!.split("/").pop()!);
      const chart = {
        sheet,
        values: "B2:B4",
        categories: "A2:A4",
        names: "B1",
        kind: "line",
        title: "Größer",
      };
      const line = await m.run("sheet.command.addChart", {
        ...chart,
        box: { x: 30, y: 300, width: 240, height: 150 },
      });
      await m.run("sheet.command.addChart", chart);
      await m.run("sheet.command.addChart", { ...chart, kind: "cone" });
      const red = await m.run("sheet.command.addPicture", {
        sheet,
        bytes: m.file("red"),
        name: "Red",
        cell: "D20",
        width: 40,
      });
      await m.run("sheet.command.addPicture", {
        sheet,
        bytes: "AAAA",
        cell: "A1",
      });
      await m.run("sheet.command.setObjectBox", {
        sheet,
        object: red,
        x: 50,
        y: 310,
        width: 60,
        height: 60,
      });
      await m.run("sheet.command.orderObject", {
        sheet,
        object: line,
        to: "front",
      });
      await m.run("sheet.command.listObjects", { sheet });
      await m.run("sheet.command.exportPdf", {});
      await m.run("sheet.command.exportPdf", {
        sheet,
        ranges: ["A1:B3"],
        title: "Two rows",
      });
      await m.run("sheet.command.exportPdf", { sheet: "nowhere" });
      await m.run("sheet.command.exportPdf", { ranges: ["A1:B3"] });
      await m.run("sheet.command.lowerChartToFrame", { chart: 0 });
      await m.run("sheet.command.deleteObject", { sheet, object: "chart:0" });
      await m.run("sheet.command.deleteObject", { sheet, object: "chart:0" });
      await m.run("sheet.command.listObjects", { sheet });
    },
  },
  "sheet: ranges and charts on the page": {
    on: `${BOOKS}/16-structure.xlsx`,
    files: { formulas: `${BOOKS}/02-formulas.xlsx` },
    run: async (m) => {
      await m.run("sheet.command.lowerToFrame", { range: "A1:B3" });
      await m.run("sheet.command.place", {
        ref: "A1:C4",
        sizing: "fixed",
        box: { width: 200, height: 60 },
        view: { topLeft: "A2", lock: true },
        print: { headings: true, gridlines: true },
      });
      await m.run("sheet.command.place", { ref: "none!A1" });
      await m.run("sheet.command.lowerChartToFrame", { chart: 0 });
      await m.run("sheet.command.deleteChart", { chart: 0 });
      await m.run("sheet.command.deleteChart", { chart: 7 });
      await m.run("sheet.command.importXlsx", {
        bytes: m.file("formulas"),
        name: "formulas.xlsx",
      });
      await m.run("sheet.command.place", { ref: "A1:B2" });
    },
  },
  "sheet: a workbook made here": {
    files: {
      ods: [
        {
          name: "mimetype",
          data: "application/vnd.oasis.opendocument.spreadsheet",
        },
        { name: "content.xml", data: ODS },
      ],
    },
    run: async (m) => {
      await m.run("sheet.command.addSheet", {});
      await m.run("sheet.command.newWorkbook");
      await m.run("sheet.command.importCsv", {
        text: "Name;Menge\nÄpfel;1,5\nBirnen;2,5\n",
        name: "liste.csv",
      });
      await m.run("sheet.command.place", { ref: "liste!A1:B3" });
      await m.write(["sheet/cell/liste!B2", "value", "7"]);
      await m.write({
        op: "create",
        kind: "plugin:media.paged.sheet/namedRange",
        props: { name: "Mengen", refersTo: "liste!$B$2:$B$3" },
      });
      await m.write(["sheet/cell/none!A1", "value", "x"]);
      await m.write(["sheet/cell/liste!B3", "noSuch", "x"]);
      await m.list("sheet/namedRange");
      await m.run("sheet.command.importOds", { name: "none.ods" });
      await m.run("sheet.command.importOds", {
        bytes: m.file("ods"),
        name: "summe.ods",
      });
      await m.run("sheet.command.place", { ref: "T!A1:B1" });
    },
  },
  "sheet: another workbook in its place": {
    run: async (m) => {
      const rows = (text: string, name = "q.csv") =>
        m.run("sheet.command.importCsv", { text, name });
      await rows("a,1\nb,2\n");
      const table = await m.run("sheet.command.place", { ref: "q!A1:B2" });
      await rows("a,10\nb,20\n");
      await m.write(["sheet/cell/q!B1", "value", "99"]);
      const rectangle = table.frame.replace("textFrame", "rectangle");
      for (const item of ["textFrame:none", "none", rectangle])
        await m.run("sheet.command.relink", { items: [item] });
      await m.run("sheet.command.relink", { items: [table.frame] });
      await m.write(["sheet/cell/q!B2", "value", "98"]);
      await rows("x,y\n", "other.csv");
      await m.run("sheet.command.relink", {});
      await m.run("sheet.command.place", { ref: "other!A1:B1" });
    },
  },
  "sheet: linked frames and a chart of an earlier workbook": {
    on: `${BOOKS}/09-chart.xlsx`,
    files: { book: `${BOOKS}/09-chart.xlsx` },
    run: async (m) => {
      const [page] = await m.query("page");
      const pageId = page!.replace("page:", "");
      const frame = async (bounds: number[]) =>
        (await m.op("insertTextFrame", { pageId, bounds })).created[0];
      const chain: string = await frame([36, 36, 80, 296]);
      const to: string = await frame([36, 316, 200, 576]);
      const id = (address: string) => address.replace("textFrame:", "");
      await m.op("linkFrames", { from: id(chain), to: id(to) });
      await m.run("sheet.command.importCsv", {
        text: "a,1\nb,2\nc,3\nd,4\n",
        name: "q.csv",
      });
      await m.run("sheet.command.place", { ref: "q!A1:B4", chain });
      // A chart is found by its number: only its own workbook may delete it.
      await m.run("sheet.command.deleteChart", { chart: 0 });
      await m.run("sheet.command.importCsv", {
        text: "e,5\nf,6\ng,7\nh,8\n",
        name: "q.csv",
      });
      await m.run("sheet.command.relink", { items: [chain] });
      await m.write(["sheet/cell/q!B4", "value", "88"]);
      await m.run("sheet.command.importXlsx", {
        bytes: m.file("book"),
        name: "book.xlsx",
      });
      await m.run("sheet.command.lowerChartToFrame", { chart: 0 });
      await m.run("sheet.command.relink");
      await m.run("sheet.command.deleteChart", { chart: 0 });
    },
  },
  "data: records, bindings and data sets": {
    files: {
      parts: "modules/data/conformance/publication/lighting/rows-v1.csv",
    },
    run: async (m) => {
      const [page] = await m.query("page");
      const frame = async (bounds: number[]) =>
        (await m.op("insertTextFrame", { pageId: page, bounds })).created[0];
      const box = await frame([36, 36, 136, 236]);
      await m.run("data.importSource", {
        bytes: m.file("parts"),
        fileName: "parts.csv",
      });
      await m.run("data.defineSource", {
        name: "colours",
        csv: "name,ink\nRot,1.5\nGrün,2\n",
      });
      await m.write({
        op: "create",
        kind: "plugin:media.paged.data/query",
        handle: "q",
        props: { sql: "SELECT * FROM colours" },
      });
      await m.run("data.refresh");
      await m.run("data.refreshDiff");
      await m.run("data.previewQuery", {
        sql: "SELECT * FROM parts",
        limit: 2,
      });
      await m.run("data.checkExpression", { query: "q", expr: "ink * 2" });
      await m.run("data.checkExpression", { query: "q", expr: "noField" });
      await m.run("data.defineProperty", {
        id: "weight",
        selector: box,
        path: "frameStrokeWeight",
        query: "q",
        expr: "MM(ink)",
      });
      await m.run("data.defineBinding", {
        id: "name",
        kind: "variable",
        query: "q",
        target: "name",
        expr: "name",
      });
      await m.run("data.useRecords", { query: "q" });
      await m.run("data.apply", { record: 1 });
      await m.run("data.propertyBindings", { address: box });
      await m.run("data.captureDataSet", { name: "Grün", record: 1 });
      await m.run("data.captureEveryRecord", { query: "q", prefix: "all-" });
      await m.run("data.applyDataSet", { name: "Grün" });
      await m.run("data.applyDataSet", { name: "none" });
      await m.run("data.previewRecordFlow", { binding: "name" });
      const library = await m.run("data.exportVariableLibrary");
      await m.run("data.importVariableLibrary", {
        xml: library.xml ?? library,
      });
      await m.run("data.planBatch", { query: "q", mode: "perRecord" });
      for (const kind of ["source", "query", "binding", "dataSet"])
        await m.list(`data/${kind}`);
    },
  },
  // A record flow is defined in the Bindings panel, so the document brings one.
  "data: a record flow": {
    parts: {
      "paged/media.paged.data/session.json": {
        v: 1,
        engine: {
          sources: [
            {
              id: "goods",
              kind: { kind: "inlineSeed", table: "goods" },
              capability: "inline",
            },
          ],
          queries: [
            {
              id: "q",
              sql: "SELECT * FROM goods",
              params: [],
              shape: { shape: "recordStream" },
            },
          ],
          templates: [
            {
              id: "lines",
              fields: [
                { label: "", expr: "name" },
                { label: "€ ", expr: "price" },
              ],
              lineHeightPt: 14,
            },
          ],
          bindings: [
            {
              id: "flow",
              kind: "recordFlow",
              chain: "chain",
              query: "q",
              template: "lines",
              options: { repeatHeader: true, continuedMarker: true },
            },
          ],
        },
        data: [
          {
            source: "goods",
            format: "csv",
            text: "name,price\nLämpchen,10\nTisch,25.5\nStuhl,7\n",
          },
        ],
      },
    },
    run: async (m) => {
      await m.run("data.refresh");
      await m.run("data.previewRecordFlow", { binding: "flow" });
      await m.run("data.apply", { record: 0 });
      await m.list("data/binding");
      await m.write({
        op: "create",
        kind: "plugin:media.paged.data/binding",
        handle: "other",
        props: {
          definition: JSON.stringify({ kind: "recordFlow", query: "q" }),
        },
      });
    },
  },
  "data: merges, repeats and catalogues": {
    run: async (m) => {
      const [page] = await m.query("page");
      const frame = async (bounds: number[]) =>
        (await m.op("insertTextFrame", { pageId: page, bounds })).created[0];
      await m.run("data.defineSource", {
        name: "goods",
        csv: "name,price\nLampe,10\nTisch,25.5\nStuhl,7\n",
      });
      await m.write({
        op: "create",
        kind: "plugin:media.paged.data/query",
        handle: "goods",
        props: { sql: "SELECT * FROM goods ORDER BY price" },
      });
      const items = [
        await frame([40, 40, 60, 200]),
        await frame([62, 40, 82, 200]),
      ];
      const stories = await m.query("story");
      await m.op("insertText", {
        storyId: stories[0]!.replace("story:", ""),
        offset: 0,
        text: "<<name>>",
      });
      const group = (await m.op("createGroup", { memberIds: items }))
        .created[0];
      await m.run("data.repeat", { group, query: "goods", preview: true });
      await m.run("data.repeat", {
        group,
        query: "goods",
        columns: 2,
        columnGapPt: 12,
      });
      await m.run("data.command.repeatWithData", { group, query: "goods" });
      await m.run("data.templateFieldTargets");
      await m.run("data.bindTemplateField", {
        field: "name",
        query: "goods",
        expr: "name",
      });
      await m.run("data.runCatalogue", { query: "goods" });
      await m.run("data.merge", { query: "goods" });
      await m.run("data.exportDataMergeTemplate", { save: false });
      await m.list("data/binding");
    },
  },
  "web: frames, variables and flows": {
    run: async (m) => {
      const [page] = await m.query("page");
      const { webFrame } = await m.run("web.command.insertWebFrame", {
        page,
        bounds: [60, 60, 160, 260],
        html: "<p style='color:var(--ink)'>{{greeting}} aus {{doc.city}}</p>",
        css: ":root { --ink: #036 }",
      });
      const imported = await m.run("web.command.importHtml", {
        html: `<style>p { margin: 0 }</style><p>${"Größer ".repeat(9000)}</p>`,
        page,
        bounds: [200, 60, 300, 260],
      });
      const box = async (top: number) =>
        (
          await m.op("insertFrame", {
            pageId: page,
            bounds: [top, 60, top + 60, 260],
          })
        ).created[0];
      const [made, next, last] = [
        await box(320),
        await box(400),
        await box(480),
      ];
      await m.run("web.command.makeWebFrame", {
        frame: made,
        template: "card",
      });
      await m.run("web.command.makeWebFrame", { frame: made });
      await m.write(
        [webFrame, "vars", { greeting: "Grüße" }],
        [webFrame, "overflow", "shrink"],
        ["web/templateVar/doc.city", "value", "Wien"],
      );
      await m.write([webFrame, "overflow", "spill"]);
      await m.run("web.command.threadWebFlow", {
        frame: webFrame,
        targets: [next],
        flow: "main",
      });
      await m.run("web.command.threadWebFlowNamed", {
        frame: imported.webFrame,
        targets: [last],
      });
      await m.write([
        imported.webFrame,
        "css",
        "p { flow-into: main } i { flow-into: notes }",
      ]);
      await m.run("web.command.threadWebFlowNamed", {
        frame: imported.webFrame,
        targets: [last],
      });
      await m.run("web.command.unthreadWebFlow", {
        frame: webFrame,
        targets: [next],
      });
      for (const kind of ["webFrame", "templateVar", "cssVar"])
        await m.list(`web/${kind}`);
      await m.get(webFrame, "html");
      await m.get(webFrame, "vars");
    },
  },
  "image: layers, masks and adjustments": {
    on: "modules/image/glue/test/fixtures/native-layers.paged",
    files: { red: "modules/data/conformance/indesign-merge/images/red.png" },
    run: async (m) => {
      const [image] = await m.list("image/image");
      const made = await m.run("image.command.addLayer", {
        image,
        name: "Größer",
      });
      const layer = made.created[0];
      await m.run("image.command.replaceLayerPixels", {
        layer,
        source: m.file("red"),
      });
      const { created } = await m.run("image.command.addLayer", {
        image,
        name: "Hidden",
      });
      await m.run("image.command.addLayerMaskHideAll", { layer: created[0] });
      await m.run("image.command.addLayerMask", { layer });
      await m.run("image.command.addLayerMaskHideAll", { layer });
      await m.run("image.command.applyAdjustment", {
        image,
        name: "Night",
        params: { "exposure.ev": -1 },
      });
      await m.run("image.command.filterRegion", {
        layer,
        params: { "exposure.ev": 1 },
        region: [0, 0, 4, 4],
      });
      await m.run("image.command.rotateCw", { image });
      await m.run("image.command.rotateCcw", { image });
      await m.run("image.command.rotate180", { image });
      await m.run("image.command.flipHorizontal", { image });
      await m.run("image.command.flipVertical", { image });
      await m.run("image.command.cropImage", { image, bounds: [0, 0, 6, 6] });
      await m.run("image.command.canvasSize", {
        image,
        width: 12,
        height: 9,
        anchor: "topLeft",
      });
      await m.run("image.command.convertLayerToSmart", { layer });
      await m.run("image.command.rotateCw");
      for (const kind of ["layer", "mask", "adjustment"])
        for (const at of await m.list(`image/${kind}`))
          await m.get(at, kind === "adjustment" ? "exposure.ev" : "name");
    },
  },
  "pdf: artwork as page items": {
    files: {
      art: "engine/core/corpus/generated/placed-pdf-Links/placed-art.pdf",
    },
    run: async (m) => {
      const [page] = await m.query("page");
      await m.run("pdf.inspectPdf", { bytes: m.file("art") });
      await m.run("pdf.placeVectors", { bytes: m.file("art") });
      await m.run("pdf.placeVectors", {
        bytes: m.file("art"),
        scale: 50,
        x: 30,
        y: 40,
        text: "outlines",
        pageId: page,
      });
      const frame = await m.op("insertFrame", {
        pageId: page,
        bounds: [100, 100, 150, 300],
      });
      await m.run("pdf.convertPlacedToVectors", {
        elementId: frame.created[0],
      });
      await m.fill(frame.created[0], "art");
      await m.run("pdf.convertPlacedToVectors", {
        elementId: frame.created[0],
      });
    },
  },
  "publish: files and a check": {
    on: `${LETTERS}/structure.docx`,
    as: "document",
    run: async (m) => {
      await m.run("publish.preflight");
      await m.run("publish.preflight", { standard: "pdfx4" });
      await m.run("publish.exportPdf", { pages: "1", cropMarks: true });
      await m.run("publish.exportPdf", { pages: "9" });
      await m.run("publish.exportIdml");
      await m.run("publish.exportPaged");
    },
  },
  ...Object.fromEntries(
    [
      "paths",
      "gestures",
      "shapes",
      "graphic-styles",
      "symbols",
      "live-paint",
      "repeats",
      "blends",
      "text",
      "envelopes",
      "brushes",
      "objects",
      "object-refusals",
      "refusals",
    ].map((name) => [`draw: ${name}`, { script: `draw/${name}` }]),
  ),
};
