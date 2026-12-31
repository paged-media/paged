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

// A template's fields that a module fills, as a program fills them: the same
// values go into the same fields in the editor and in `paged`
// (`surface-fields.test.ts`).

import type { Calls, Modules } from "./module-chains";

const LETTERS = "modules/doc/packages/doc-bundle/test/fixtures";

/** One field, and the values given to it one after the other. */
export interface FieldCase {
  /** The page item that carries the field, by its address. */
  on: string;
  /** The kind, without `media.paged.`. */
  kind: string;
  def?: object;
  /** What the template permits a filler (default: what the kind asks for). */
  grants?: string[];
  /** A picture is `{ file }`, one of the calls' files. */
  values: unknown[];
}

type Items = Record<string, string>;

export interface FieldCases extends Omit<Calls, "run"> {
  /** Makes what the fields are on, and answers the items' addresses. */
  make(m: Modules): Promise<Items>;
  fields(at: Items): FieldCase[];
}

export const FIELDS: Record<string, FieldCases> = {
  slide: {
    on: "modules/slide/slide-conformance/fixtures/placeholders.pptx",
    make: async (m) => {
      const held = "plugin:media.paged.slide/placeholder";
      const at = async (type: string) => {
        const [found] = await m.query(`${held}[type=${type}]`);
        return `textFrame:${found!.split("/").pop()}`;
      };
      const own = await m.query("textFrame");
      const plain = own.filter((at) => !at.includes(" > ")).at(-1);
      return {
        title: await at("title"),
        body: await at("body"),
        plain: plain!,
      };
    },
    fields: ({ title, body, plain }) => [
      {
        on: title!,
        kind: "slide.placeholderText",
        values: [
          "Größerer Titel",
          "Größerer Titel",
          "zwei\nZeilen",
          "",
          7,
          null,
        ],
      },
      {
        on: body!,
        kind: "slide.placeholderText",
        values: ["Eins\nZwei\nDrei", "Nur eins"],
      },
      {
        on: body!,
        kind: "slide.placeholderText",
        def: { slide: 2, placeholder: { type: "title" } },
        values: ["Auf Folie zwei"],
      },
      {
        on: plain!,
        kind: "slide.placeholderText",
        def: { slide: 99, placeholder: { type: "title" } },
        values: ["x"],
      },
      {
        on: plain!,
        kind: "slide.placeholderText",
        def: { slide: 1, placeholder: { type: "chart", idx: 9 } },
        values: ["x"],
      },
      {
        on: title!,
        kind: "slide.visibility",
        values: [false, false, true, "x"],
      },
      {
        on: title!,
        kind: "slide.visibility",
        def: { slide: 3 },
        values: [false],
      },
      {
        on: title!,
        kind: "slide.placeholderText",
        grants: [],
        values: ["Nicht erlaubt"],
      },
      {
        on: title!,
        kind: "slide.placeholderText",
        def: { slide: 2, placeholder: { type: "title" } },
        grants: [],
        values: ["Nicht erlaubt"],
      },
    ],
  },
  doc: {
    files: { letter: `${LETTERS}/template-letter.docx` },
    make: async (m) => {
      const { frame } = await m.run("doc.command.placeDoc", {
        bytes: m.file("letter"),
        fileName: "letter.docx",
      });
      const [pageId] = await m.query("page");
      const box = await m.op("insertFrame", {
        pageId,
        bounds: [300, 60, 320, 260],
      });
      return { letter: frame, box: box.created[0] };
    },
    fields: ({ letter, box }) => [
      {
        on: letter!,
        kind: "doc.blockText",
        def: { anchor: { bookmark: "intro" } },
        values: ["Ihr Paket ist größer.", "zwei\nZeilen", "", 7, null],
      },
      {
        on: letter!,
        kind: "doc.blockText",
        def: { anchor: { bookmark: "none" } },
        values: ["x"],
      },
      {
        on: letter!,
        kind: "doc.blockText",
        def: { anchor: { block: 99 } },
        values: ["x"],
      },
      {
        on: box!,
        kind: "doc.blockText",
        def: { anchor: { block: 1 } },
        values: ["x"],
      },
      { on: letter!, kind: "doc.blockText", values: ["x"] },
      {
        on: letter!,
        kind: "doc.mergeField",
        def: { name: "Name" },
        values: ["Ada Größer", "Bea", "", "a\nb"],
      },
      {
        on: letter!,
        kind: "doc.mergeField",
        def: { name: "Nobody" },
        values: ["x"],
      },
      {
        on: letter!,
        kind: "doc.listItems",
        def: { anchor: { block: 3 } },
        values: [
          [["Feigen"], ["Datteln"]],
          [["a"], ["b"], ["c"], ["d"], ["e"]],
          [["a", "b"]],
          ["a", "b"],
          [],
          "x",
        ],
      },
      {
        on: letter!,
        kind: "doc.blockText",
        def: { anchor: { bookmark: "intro" } },
        grants: [],
        values: ["Nicht erlaubt"],
      },
    ],
  },
  sheet: {
    make: async (m) => {
      await m.run("sheet.command.importCsv", {
        text: "Name;Menge;Preis\nÄpfel;1,5;2\nBirnen;2,5;3\n;;\n",
        name: "liste.csv",
      });
      await m.write({
        op: "create",
        kind: "plugin:media.paged.sheet/namedRange",
        props: { name: "Mengen", refersTo: "liste!$B$2:$B$3" },
      });
      await m.write(["sheet/cell/liste!D2", "formula", "=B2*C2"]);
      await m.run("sheet.command.place", { ref: "liste!A1:C4" });
      await m.run("sheet.command.place", { ref: "liste!C1:D2" });
      const [table, second] = await m.query("textFrame");
      const [pageId] = await m.query("page");
      const box = await m.op("insertFrame", {
        pageId,
        bounds: [500, 60, 520, 260],
      });
      return { table: table!, second: second!, box: box.created[0] };
    },
    fields: ({ table, box }) => {
      const cell = (ref: unknown, values: unknown[], more: object = {}) => ({
        on: table!,
        kind: "sheet.cell",
        def: { ref, ...more },
        values,
      });
      const range = (ref: unknown, values: unknown[], more: object = {}) => ({
        ...cell(ref, values, more),
        kind: "sheet.range",
      });
      return [
        cell("liste!A2", ["Kirschen", "Kirschen", "", "=A1", 7, null]),
        cell("liste!B2", [3, "4.5", -2, 11, "x", "", null], {
          type: "number",
          min: 0,
          max: 10,
        }),
        cell("Liste!$A$3", ["Rot", "Blau", null], { allowed: ["Rot", "Grün"] }),
        cell("liste!D2", ["5"]),
        cell("none!A1", ["x"]),
        cell("none", ["x"]),
        cell("liste!A1:B2", ["x"]),
        cell("liste!nothing", ["x"]),
        { on: table!, kind: "sheet.cell", values: ["x"] },
        // Also shown in a frame the template does not open.
        cell("liste!C2", ["9"]),
        range("liste!A2:B3", [
          [
            ["Rot", "1"],
            ["Grün", 2],
          ],
          [["Rot", "1"]],
          [["Rot"], ["Grün"]],
          [
            ["=1", "2"],
            ["a", "b"],
          ],
          "x",
          [1, 2],
          [],
        ]),
        range("Mengen", [[["4"], ["5"]]]),
        range(
          "liste!A2:B4",
          [
            [["Rot", "1"]],
            [],
            [
              ["a", "1"],
              ["b", "2"],
              ["c", "3"],
              ["d", "4"],
            ],
          ],
          { rows: { min: 1, max: 3 } },
        ),
        range("liste!C2:D2", [[["1", "2"]]]),
        {
          on: box!,
          kind: "sheet.cell",
          def: { ref: "liste!A2" },
          values: ["Nicht erlaubt"],
        },
        {
          on: table!,
          kind: "sheet.cell",
          def: { ref: "liste!A2" },
          grants: [],
          values: ["Nicht erlaubt"],
        },
      ];
    },
  },
  "sheet charts": {
    on: "modules/sheet/corpus/xlsx-corpus/16-structure.xlsx",
    make: async (m) => {
      const [table] = await m.query("textFrame");
      const [sheet] = await m.list("sheet/sheet");
      const drawn = await m.get("sheet/chart/0", "series");
      return {
        table: table!,
        sheet: decodeURIComponent(sheet!.split("/").pop()!),
        drawn: JSON.stringify(drawn),
      };
    },
    fields: ({ table, sheet, drawn }) => {
      const own = JSON.parse(drawn!) as object[];
      const other = [
        { values: `'${sheet}'!$B$2:$B$3`, categories: `'${sheet}'!$A$2:$A$3` },
      ];
      const allowed = [
        { name: "As drawn", series: own },
        { name: "Andere", series: other },
      ];
      const chart = (n: number, def: object, values: unknown[]) => ({
        on: table!,
        kind: "sheet.chartSource",
        def: { chart: n, ...def },
        values,
      });
      return [
        chart(0, { allowed }, ["Andere", "None", "As drawn", null]),
        chart(9, { allowed }, ["Andere"]),
        chart(0, {}, ["Andere"]),
      ];
    },
  },
  data: {
    make: async (m) => {
      const [pageId] = await m.query("page");
      const box = async (bounds: number[]) =>
        (await m.op("insertFrame", { pageId, bounds })).created[0];
      const [first, second] = [
        await box([36, 36, 136, 236]),
        await box([150, 36, 236, 236]),
      ];
      await m.run("data.defineSource", {
        name: "colours",
        csv: "name,ink,shown\nRot,1.5,1\nGrün,2,0\nBlau,4,1\n",
      });
      await m.write({
        op: "create",
        kind: "plugin:media.paged.data/query",
        handle: "q",
        props: { sql: "SELECT * FROM colours" },
      });
      await m.run("data.defineProperty", {
        id: "weight",
        selector: first,
        path: "frameStrokeWeight",
        query: "q",
        expr: "MM(ink)",
      });
      await m.run("data.defineBinding", {
        id: "seen",
        kind: "visibility",
        query: "q",
        target: second.split(":").pop(),
        expr: "shown = 1",
      });
      await m.run("data.defineBinding", {
        id: "label",
        kind: "variable",
        query: "q",
        target: "label",
        expr: "name",
      });
      await m.run("data.useRecords", { query: "q" });
      await m.run("data.apply", { record: 1 });
      for (const [name, record] of [
        ["Rot", 1],
        ["Grün", 2],
      ])
        await m.run("data.captureDataSet", { name, record });
      for (const name of await m.list("data/variable"))
        await m.get(name, "trait");
      return { first, second };
    },
    fields: ({ first, second }) => {
      const on = (kind: string, def: object, values: unknown[]) => ({
        on: first!,
        kind: `data.${kind}`,
        def,
        // What the bindings write here: a stroke's weight beside the text.
        grants: [
          "text.edit",
          "image.replace",
          "item.visibility",
          "appearance.stroke",
        ],
        values,
      });
      return [
        on("record", { query: "q" }, ["2", 3, "9", "0", "", null, "x"]),
        on("record", { query: "none" }, ["1"]),
        on("record", {}, ["1"]),
        on("bindingValue", { binding: "weight" }, [
          3,
          "4.5",
          "x",
          -1,
          "",
          null,
        ]),
        {
          ...on("bindingValue", { binding: "seen" }, [false, true, "x"]),
          on: second!,
        },
        on("bindingValue", { binding: "none" }, ["x"]),
        on("bindingValue", { binding: "label" }, ["x"]),
        on("bindingValue", {}, ["x"]),
        on("dataSet", {}, ["Grün", "Rot", "none", null]),
        on("dataSet", { allowed: ["Rot"] }, ["Grün", "Rot"]),
        on("variable", { name: "label" }, ["Neu"]),
        on("variable", { name: "weight" }, [2]),
        on("variable", { name: "none" }, ["x"]),
        on("variable", {}, ["x"]),
        { ...on("record", { query: "q" }, ["2"]), grants: undefined },
        { ...on("record", { query: "q" }, ["2"]), grants: [] },
        { ...on("bindingValue", { binding: "weight" }, [3]), grants: [] },
        { ...on("dataSet", {}, ["Grün"]), grants: [] },
      ];
    },
  },
  "data of one item": {
    make: async (m) => {
      const [pageId] = await m.query("page");
      const bounds = [36, 36, 136, 236];
      const made = await m.op("insertFrame", { pageId, bounds });
      const item = made.created[0];
      await m.run("data.defineSource", {
        name: "colours",
        csv: "name,ink,shown\nRot,1.5,1\nGrün,2,0\nBlau,4,1\n",
      });
      await m.write({
        op: "create",
        kind: "plugin:media.paged.data/query",
        handle: "q",
        props: { sql: "SELECT * FROM colours" },
      });
      await m.run("data.defineProperty", {
        id: "weight",
        selector: item,
        path: "frameStrokeWeight",
        query: "q",
        expr: "MM(ink)",
      });
      await m.run("data.defineBinding", {
        id: "seen",
        kind: "visibility",
        query: "q",
        target: item.split(":").pop(),
        expr: "shown = 1",
      });
      await m.run("data.useRecords", { query: "q" });
      await m.run("data.apply", { record: 0 });
      for (const [name, record] of [
        ["Rot", 1],
        ["Grün", 2],
      ])
        await m.run("data.captureDataSet", { name, record });
      return { item };
    },
    fields: ({ item }) => {
      const on = (kind: string, def: object, values: unknown[]) => ({
        on: item!,
        kind: `data.${kind}`,
        def,
        grants: ["item.visibility", "appearance.stroke"],
        values,
      });
      return [
        on("record", { query: "q" }, ["2", "2", 3, "9", "1"]),
        on("record", { query: "q" }, ["3"]),
        on("dataSet", {}, ["Grün", "Rot", "none", "Grün"]),
        on("dataSet", { allowed: ["Rot"] }, ["Grün", "Rot"]),
      ];
    },
  },
  draw: {
    make: async (m) => {
      const [pageId] = await m.query("page");
      const square = async (x: number) =>
        (
          await m.op("insertFrame", {
            pageId,
            bounds: [100, x, 160, x + 60],
          })
        ).created[0];
      const [a, b, c] = [
        await square(40),
        await square(140),
        await square(240),
      ];
      const run = (id: string, args: object) =>
        m.run(`draw.command.${id}`, args);
      await m.op("setElementProperty", {
        elementId: { kind: a.split(":")[0], id: a.split(":")[1] },
        path: "frameFillColor",
        value: { type: "colorRef", value: "Color/Black" },
      });
      await run("saveGraphicStyle", { targets: [a], name: "Dunkel" });
      await run("saveGraphicStyle", { targets: [b], name: "Hell" });
      await run("defineSymbol", { targets: [a], name: "Kasten" });
      await run("defineSymbol", { targets: [b], name: "Größer" });
      const [symbol] = await m.list("draw/symbol");
      await run("placeSymbolInstance", { symbol, x: 300, y: 400 });
      const [instance] = (await m.query("instance")).slice(-1);
      const words = (
        await m.op("insertTextFrame", {
          pageId,
          bounds: [300, 40, 340, 300],
        })
      ).created[0];
      const [story] = (await m.query("story")).slice(-1);
      const storyId = story!.replace("story:", "");
      await m.op("insertText", { storyId, offset: 0, text: "Entlang" });
      const corner = (x: number, y: number) => ({
        anchor: [x, y],
        left: [x, y],
        right: [x, y],
      });
      const way = (
        await m.op("insertPath", {
          pageId,
          anchors: [corner(100, 500), corner(300, 500)],
          open: true,
        })
      ).created[0];
      await run("attachTextToPath", { targets: [way], story: storyId });
      return { box: c, other: words, way, instance: instance! };
    },
    fields: ({ box, way, instance }) => {
      const on = (
        at: string,
        kind: string,
        def: object,
        values: unknown[],
      ) => ({
        on: at,
        kind: `draw.${kind}`,
        def,
        values,
      });
      return [
        on(box!, "paint", { channel: "fill" }, [
          "Black",
          "Color/Paper",
          "None",
          "Größer",
          "",
          null,
        ]),
        on(
          box!,
          "paint",
          { channel: "stroke", allowed: ["Black", "Color/Paper", "Nichts"] },
          ["Color/Black", "Paper", "None"],
        ),
        on(box!, "paint", { target: way!.split(":")[1] }, ["Black"]),
        on(box!, "paint", { target: "none" }, ["Black"]),
        on(box!, "graphicStyle", {}, ["Dunkel", "Hell", "Rot", ""]),
        on(
          box!,
          "graphicStyle",
          { allowed: ["Dunkel"], targets: [way!.split(":")[1]] },
          ["Hell", "Dunkel"],
        ),
        on(way!, "textOnPath", {}, ["Am Weg", "zwei\nZeilen", "", 7]),
        on(box!, "textOnPath", { path: way!.split(":")[1] }, ["Von außen"]),
        on(box!, "textOnPath", {}, ["x"]),
        on(instance!, "symbolChoice", {}, [
          "Größer",
          "Größer",
          "Kasten",
          "x",
          null,
        ]),
        on(instance!, "symbolChoice", { allowed: ["Kasten"] }, [
          "Größer",
          "Kasten",
        ]),
        on(box!, "symbolChoice", {}, ["Größer"]),
        { ...on(box!, "paint", { channel: "fill" }, ["Black"]), grants: [] },
        { ...on(box!, "graphicStyle", {}, ["Dunkel"]), grants: [] },
        { ...on(way!, "textOnPath", {}, ["x"]), grants: [] },
        { ...on(instance!, "symbolChoice", {}, ["Größer"]), grants: [] },
      ];
    },
  },
  image: {
    on: "modules/image/glue/test/fixtures/native-layers.paged",
    files: {
      red: "modules/data/conformance/indesign-merge/images/red.png",
      words: "LICENSE.md",
    },
    make: async (m) => {
      const [image] = await m.list("image/image");
      await m.run("image.command.addLayer", { image, name: "Größer" });
      const names: string[] = [];
      for (const layer of await m.list("image/layer"))
        names.push(await m.get(layer, "name"));
      const id = decodeURIComponent(image!.split("/").pop()!);
      const items = await m.query("frame");
      const [pageId] = await m.query("page");
      const bare = await m.op("insertFrame", {
        pageId,
        bounds: [300, 60, 320, 260],
      });
      return {
        frame: items.find((at) => at.endsWith(`:${id}`))!,
        bare: bare.created[0],
        names: JSON.stringify(names),
      };
    },
    fields: ({ frame, bare, names }) => {
      const [top] = JSON.parse(names!) as string[];
      const on = (
        kind: string,
        def: object | undefined,
        values: unknown[],
      ) => ({
        on: frame!,
        kind: `image.${kind}`,
        ...(def ? { def } : {}),
        values,
      });
      const presets = [
        { name: "Warm", rows: { "exposure.ev": 1 } },
        { name: "Ohne", rows: {} },
      ];
      return [
        on("picture", undefined, [
          { file: "red" },
          { file: "words" },
          null,
          "x",
        ]),
        on("picture", { layer: "Größer" }, [{ file: "red" }]),
        on("picture", { layer: "none" }, [{ file: "red" }]),
        { ...on("picture", undefined, [{ file: "red" }]), on: bare! },
        on("adjustmentPreset", { allowed: presets }, [
          "Warm",
          "Warm",
          "Ohne",
          "Kalt",
          "",
          null,
        ]),
        on("adjustmentPreset", { allowed: presets, layer: "Licht" }, ["Warm"]),
        on("adjustmentPreset", {}, ["Warm"]),
        on("adjustmentPreset", { allowed: ["Warm"] }, ["Warm"]),
        on(
          "adjustmentPreset",
          { allowed: [{ name: "Warm", rows: { noSuch: 1 } }] },
          ["Warm"],
        ),
        {
          ...on("adjustmentPreset", { allowed: presets }, ["Warm"]),
          on: bare!,
        },
        on("layerVisibility", { layer: top }, [false, false, true, "x"]),
        on("layerVisibility", { layer: "none" }, [false]),
        on("layerVisibility", {}, [false]),
        { ...on("picture", undefined, [{ file: "red" }]), grants: [] },
        { ...on("layerVisibility", { layer: top }, [false]), grants: [] },
      ];
    },
  },
  web: {
    make: async (m) => {
      const [page] = await m.query("page");
      const { webFrame } = await m.run("web.command.insertWebFrame", {
        page,
        bounds: [60, 60, 260, 460],
        html: "<p style='color:var(--ink)'>{{greeting}} aus {{doc.city}}</p>",
        css: ":root { --ink: #036; --far: 1 }",
      });
      await m.write(["web/templateVar/doc.city", "value", "Wien"]);
      const id = webFrame.split("/").pop();
      const bare = await m.op("insertFrame", {
        pageId: page,
        bounds: [300, 60, 320, 260],
      });
      return { web: `rectangle:${id}`, bare: bare.created[0] };
    },
    fields: ({ web, bare }) => {
      const on = (kind: string, def: object, values: unknown[]) => ({
        on: web!,
        kind: `web.${kind}`,
        def,
        values,
      });
      return [
        on("value", { name: "doc.city" }, [
          "Graz & <b>Größer</b>",
          "",
          7,
          null,
        ]),
        on("value", { name: "doc.other" }, ["x"]),
        on("value", { name: "doc.title" }, ["x"]),
        on("value", { name: "greeting" }, ["x"]),
        on("value", {}, ["x"]),
        on("value", { name: "doc.city", frame: "rectangle:zz" }, ["x"]),
        { ...on("value", { name: "doc.city" }, ["x"]), on: bare! },
        on("source", { lane: "html" }, [
          "<p onclick='x()'>Größer<script>x()</script></p>",
          7,
        ]),
        on("source", { lane: "css" }, ["p { color: red }", "</style>x"]),
        on("source", { lane: "js" }, ["x"]),
        on("cssVar", { name: "--ink" }, ["red", "a; b", "", 7]),
        on("cssVar", { name: "--ink", allowed: ["red", { value: "#fff" }] }, [
          "red",
          "#fff",
          "blue",
        ]),
        on("cssVar", { name: "--none" }, ["red"]),
        on("cssVar", { name: "ink" }, ["red"]),
      ];
    },
  },
  pdf: {
    files: { pages: "engine/core/corpus/generated/masters.pdf" },
    make: async (m) => {
      const [pageId] = await m.query("page");
      const box = async (top: number) =>
        (
          await m.op("insertFrame", {
            pageId,
            bounds: [top, 60, top + 100, 260],
          })
        ).created[0];
      const [art, bare] = [await box(60), await box(200)];
      await m.fill(art, "pages");
      const words = await m.op("insertTextFrame", {
        pageId,
        bounds: [400, 60, 440, 260],
      });
      return { art, bare, words: words.created[0] };
    },
    fields: ({ art, bare, words }) => {
      const on = (at: string, def: object | undefined, values: unknown[]) => ({
        on: at,
        kind: "pdf.page",
        ...(def ? { def } : {}),
        values,
      });
      return [
        on(art!, undefined, [2, "1", 99, 0, 1.5, "x", null]),
        on(art!, { allowed: [1, { value: 2, label: "Zwei" }] }, ["2", 1, 3]),
        on(art!, { frame: "rectangle:zz" }, [1]),
        on(bare!, undefined, [1]),
        on(words!, undefined, [1]),
        { ...on(art!, undefined, [2]), grants: [] },
      ];
    },
  },
};
