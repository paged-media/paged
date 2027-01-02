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

// The parts of an application of data templates (data ADR 574), UNIT: its
// commands, its kind of document and the query that says which column fills
// a field. Over the real engines: test/headless/application.headless.test.ts
// and application-commands.spec.ts beside it.

import { describe, expect, it } from "bun:test";

import type {
  BundleHost,
  CommandContribution,
  DocumentKindContribution,
} from "@paged-media/plugin-api";
import { covers } from "@paged-media/test-kit";

import manifest from "../manifest.json" with { type: "json" };
import { contributeDataCommands } from "../src/application";
import {
  columnOf,
  matchFields,
  readRecordsSql,
  recordsSql,
} from "../src/application/records";
import type { Studio } from "../src/application/studio";
import {
  contributeTemplateKind,
  keepsTemplates,
  TEMPLATE_KIND_ID,
  templateFormats,
} from "../src/application/template-kind";

/** A studio that only says what it was asked. */
function studioOf(open = true) {
  const asked: string[] = [];
  const say =
    (what: string) =>
    async (...args: unknown[]) =>
      void asked.push([what, ...args].join(" "));
  const studio = {
    get: () => ({ open }),
    chooseFile: say("choose a file"),
    go: say("go to"),
    generate: say("generate"),
    savePages: say("save the pages"),
    exportPdf: say("export the pages"),
    opened: say("opened"),
    named: say("named"),
    closed: say("closed"),
    settle: say("settle"),
    pagesName: () => "Shelf pages",
    pdf: async () => new Uint8Array([1]),
  } as unknown as Studio;
  return { studio, asked };
}

describe("the commands of a template", () => {
  function setUp(studio: Studio | null) {
    const commands = new Map<string, CommandContribution>();
    contributeDataCommands(
      {
        contribute: {
          command: (c: CommandContribution) => void commands.set(c.id, c),
        },
      } as unknown as BundleHost,
      studio,
    );
    const offered = (c: CommandContribution) => (c.when as () => boolean)();
    const run = async (verb: string) => {
      const command = commands.get(`media.paged.data.command.${verb}`)!;
      expect(offered(command)).toBe(true);
      await command.handler({} as never);
    };
    return { commands, offered, run };
  }

  it("each ask the studio for one thing", async () => {
    covers(
      "command:media.paged.data.command.replaceData",
      "command:media.paged.data.command.showTemplate",
      "command:media.paged.data.command.generatePages",
      "command:media.paged.data.command.savePages",
      "command:media.paged.data.command.exportPagesPdf",
    );
    const { studio, asked } = studioOf();
    const { run } = setUp(studio);
    for (const verb of [
      "replaceData",
      "showTemplate",
      "generatePages",
      "savePages",
      "exportPagesPdf",
    ])
      await run(verb);
    expect(asked).toEqual([
      "choose a file",
      "go to bindings",
      "generate",
      "save the pages",
      "export the pages",
    ]);
  });

  it("are registered in a publication and without a template, and offered in neither", async () => {
    const { studio, asked } = studioOf(false);
    for (const given of [null, studio]) {
      const { commands, offered } = setUp(given);
      expect(commands.size).toBe(5);
      for (const command of commands.values()) {
        expect(manifest.contributes.commands).toContain(command.id);
        expect(offered(command)).toBe(false);
      }
    }
    const { commands } = setUp(null);
    for (const command of commands.values()) await command.handler({} as never);
    expect(asked).toEqual([]);
  });
});

describe("the template as a kind of document", () => {
  function setUp({ open = async () => {} } = {}) {
    let kind: DocumentKindContribution | undefined;
    const printed: string[] = [];
    const { studio, asked } = studioOf();
    const host = {
      contribute: {
        documentKind: (offered: DocumentKindContribution) => {
          kind = offered;
          return { active: true, dispose() {} };
        },
      },
      nativeDocument: { open },
      documents: { exportPaged: async () => new Uint8Array([7]) },
      shell: {
        printPdf: async (f: { suggestedName: string }) =>
          void printed.push(f.suggestedName),
      },
    } as unknown as BundleHost;
    const { active } = contributeTemplateKind(host, {
      studio,
      start: () => null,
    });
    return { kind: kind!, active, asked, printed };
  }
  const file = (name: string) => ({
    name,
    mimeType: "",
    bytes: new Uint8Array([1]),
  });

  it("is the one the manifest names", () => {
    expect(TEMPLATE_KIND_ID).toBe("media.paged.data.documentKind.template");
    expect(manifest.contributes.documentKinds).toEqual([TEMPLATE_KIND_ID]);
    expect(setUp()).toMatchObject({
      active: true,
      kind: { id: TEMPLATE_KIND_ID },
    });
  });

  it("needs every door of its host", () => {
    const doors = [
      "contribute.documentKind@1",
      "document.createNative@1",
      "documents.copy@1",
    ];
    const host = (has: string[]) =>
      ({ supports: (f: string) => has.includes(f) }) as unknown as BundleHost;
    expect(keepsTemplates(host(doors))).toBe(true);
    for (const door of doors)
      expect(keepsTemplates(host(doors.filter((d) => d !== door)))).toBe(false);
  });

  it("saves as a project and only opens IDML", () => {
    const [project, idml] = templateFormats();
    expect(project!.extensions).toEqual([".paged"]);
    expect(project!.save).toBeUndefined();
    expect(idml).toMatchObject({ save: false, template: false });
  });

  it("opens a file under its name, and settles before it is saved", async () => {
    const { kind, asked } = setUp();
    await kind.open(file("Shelf.cards.paged"));
    kind.savedAs!("Shelf 2.paged");
    await kind.finishEdit!();
    expect(asked).toEqual(["opened Shelf.cards", "named Shelf 2", "settle"]);
    expect(await kind.serialize("paged")).toEqual({
      bytes: new Uint8Array([7]),
      losses: [],
    });
  });

  it("says that a file is no template, and lets the person keep the open one", async () => {
    const refused = setUp({
      open: () => Promise.reject(new Error("bad zip at 0x12")),
    });
    await expect(refused.kind.open(file("a.paged"))).rejects.toThrow(
      "it is damaged, or it is no Paged project or IDML document",
    );
    const kept = setUp({
      open: () => Promise.reject(new DOMException("kept", "AbortError")),
    });
    await expect(kept.kind.open(file("a.paged"))).rejects.toThrow("kept");
    expect([...refused.asked, ...kept.asked]).toEqual([]);
  });

  it("prints the pages made, not the template", async () => {
    const { kind, printed } = setUp();
    await kind.print!();
    expect(printed).toEqual(["Shelf pages.pdf"]);
  });
});

describe("the query of the records", () => {
  it("says which column fills a field, and is read back", () => {
    const filled = { title: "name", 'a "b"': 'c "d"' };
    const sql = recordsSql("products", filled);
    expect(sql).toBe(
      'SELECT *, "name" AS "title", "c ""d""" AS "a ""b""" FROM products',
    );
    expect(readRecordsSql(sql)).toEqual({ source: "products", filled });
    expect(readRecordsSql(recordsSql("products"))).toEqual({
      source: "products",
      filled: {},
    });
  });

  it("leaves a query somebody wrote alone", () => {
    for (const sql of [
      "SELECT * FROM products WHERE price > 3",
      "SELECT name FROM products",
      'SELECT *, upper("name") AS "title" FROM products',
      "SELECT * FROM a JOIN b USING (sku)",
    ])
      expect(readRecordsSql(sql), sql).toBeNull();
  });

  it("finds a column of the same name written another way, if there is one", () => {
    const columns = ["SKU", "unit price", "Name"];
    expect(matchFields(["sku", "@name", "unitPrice"], columns)).toEqual({
      unitPrice: "unit price",
    });
    expect(matchFields(["unitPrice"], ["unit price", "unit_price"])).toEqual(
      {},
    );
  });

  it("keeps what was chosen while its column is there", () => {
    const chosen = { title: "name", code: "gone" };
    expect(matchFields(["title", "code"], ["name"], chosen)).toEqual({
      title: "name",
    });
    // A column of the field's own name wins over one chosen before.
    expect(matchFields(["title"], ["name", "Title"], chosen)).toEqual({});
  });

  it("names the column of a field", () => {
    expect(columnOf("@Photo", ["photo"], {})).toBe("photo");
    expect(columnOf("title", ["name"], { title: "name" })).toBe("name");
    expect(columnOf("title", ["name"], {})).toBeNull();
  });
});
