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

// Doc ADRs 611 / 612, editor ADR 301 — the structure commands' writes
// (word/structure.ts) over a recording host: each is one engine mutation at
// the caret; the header and footer band a double-click lands in resolves to
// its master's story; the bar's toggles are the engine's (ADR 1581).

import { describe, expect, it } from "bun:test";

import type {
  BundleHost,
  HeaderMaster,
  LookupQuery,
  SectionHeaders,
  SubContextState,
} from "@paged-media/plugin-api";
import { covers } from "@paged-media/test-kit";

import {
  HEADER_BAR,
  runWordCommand,
  WORD_COMMAND,
  WORD_KEYS,
  type WordCommandName,
} from "../src/word/commands";
import {
  bandLabel,
  DATE_FIELD,
  insertBookmark,
  insertCrossReference,
  insertIndexEntry,
  resolveHeaderFooter,
  sectionOfPage,
} from "../src/word/structure";

type Op = { op: string; args: Record<string, unknown> };

const master = (
  masterId: string,
  name: string,
  footer = true,
): HeaderMaster => ({
  masterId,
  name,
  header: {
    storyId: `${masterId}_h`,
    frameId: `${masterId}_hf`,
    bounds: [21.6, 36, 54, 324],
  },
  footer: footer
    ? {
        storyId: `${masterId}_f`,
        frameId: `${masterId}_ff`,
        bounds: [234, 36, 266.4, 324],
      }
    : null,
});

/** What the engine's lookup `sectionHeaders` answers. */
const SECTIONS: readonly SectionHeaders[] = [
  {
    storyId: "docx_s0",
    pageId: "docx_p0",
    marginTop: 54,
    marginBottom: 54,
    pages: master("docx_m0", "Section 1"),
    firstPage: master("docx_m1", "Section 1 First Page", false),
    evenPages: null,
    linkedToPrevious: false,
  },
  {
    storyId: "docx_s1",
    pageId: "docx_p1",
    marginTop: 54,
    marginBottom: 54,
    pages: master("docx_m2", "Section 2"),
    firstPage: null,
    evenPages: null,
    linkedToPrevious: false,
  },
];

const PAGES = [
  { selfId: "docx_p0", sizePt: [360, 288], appliedMaster: "docx_m1" },
  { selfId: "g1", sizePt: [360, 288], appliedMaster: "docx_m0" },
  { selfId: "docx_p1", sizePt: [360, 288], appliedMaster: "docx_m2" },
];

function recordingHost(
  sub: SubContextState | null = null,
  sections = SECTIONS,
) {
  const mutations: Op[] = [];
  let fieldCodes = false;
  const host = {
    supports: () => true,
    text: {
      selection: () => ({ storyId: "docx_s0", start: 12, end: 12 }),
      async characterRange() {
        return { storyId: "docx_s0", start: 11, end: 11 };
      },
    },
    objects: {
      async get(_address: string, path: string) {
        if (path === "documentShowFieldCodes") return { value: fieldCodes };
        return null;
      },
    },
    shell: {
      subContext: () => sub,
      exitSubContext: () => true,
      enterSubContext: () => true,
    },
    viewport: { activePage: () => "g1" },
    document: {
      // The caret (content offset 12, character 11) at the start of the
      // second paragraph.
      async storyContent() {
        return {
          selfId: "docx_s0",
          paragraphs: [
            { runs: [{ text: "Hello world" }] },
            { runs: [{ text: "A closing remark." }] },
          ],
        };
      },
      async collection(name: string) {
        if (name === "pages") return PAGES;
        return [
          { selfId: "ParagraphStyle/docx-Heading1", name: "heading 1" },
          { selfId: "ParagraphStyle/docx-Heading2", name: "heading 2" },
          { selfId: "ParagraphStyle/docx-Normal", name: "Normal" },
        ];
      },
      async lookup({ kind }: LookupQuery) {
        return { kind, answer: sections };
      },
      async mutate(m: Op) {
        mutations.push(m);
        if (m.op === "set") fieldCodes = !fieldCodes;
        return {
          applied: true,
          createdId: { kind: "textFrame", id: "u77" },
        };
      },
    },
    log: { warn() {}, info() {} },
  } as unknown as BundleHost;
  return { host, mutations };
}

describe("the structure commands write one mutation at the caret", () => {
  it("page and section breaks are the engine's, at the caret", async () => {
    covers("command:media.paged.doc.command.word.pageBreak");
    covers("command:media.paged.doc.command.word.sectionNextPage");
    covers("command:media.paged.doc.command.word.sectionOddPage");
    covers("command:media.paged.doc.command.word.sectionEvenPage");
    covers("command:media.paged.doc.command.word.sectionContinuous");
    for (const [name, kind] of [
      ["pageBreak", "page"],
      ["sectionNextPage", "page"],
      ["sectionOddPage", "oddPage"],
      ["sectionEvenPage", "evenPage"],
      ["sectionContinuous", "continuous"],
    ] as const) {
      const { host, mutations } = recordingHost();
      await runWordCommand(host, name, { copied: null });
      const args = { storyId: "docx_s0", offset: 12, kind };
      expect(mutations).toEqual([{ op: "insertBreak", args }]);
    }
  });

  it("Cmd+Alt+F and Cmd+Alt+D insert a footnote and an endnote", async () => {
    covers("command:media.paged.doc.command.word.footnote");
    covers("command:media.paged.doc.command.word.endnote");
    for (const name of ["footnote", "endnote"] as const) {
      const { host, mutations } = recordingHost();
      await runWordCommand(host, name, { copied: null });
      expect(mutations[0]).toEqual({
        op: name === "footnote" ? "insertFootnote" : "insertEndnote",
        args: { storyId: "docx_s0", offset: 11, text: "" },
      });
    }
  });

  it("on the editor the inserts are the host's commands (paged.insert.*), with the dialog's arguments", async () => {
    const { host, mutations } = recordingHost();
    const invoked: [string, unknown][] = [];
    (host.objects as unknown as Record<string, unknown>).invoke = async (
      id: string,
      args: unknown,
    ) => {
      invoked.push([id, args]);
      return { applied: true };
    };
    await runWordCommand(host, "footnote", { copied: null });
    await insertBookmark(host, "Intro");
    await insertCrossReference(host, { bookmark: "Intro" }, "pageNumber");
    await insertIndexEntry(host, ["Main", "Sub"]);
    expect(invoked).toEqual([
      ["paged.insert.footnote", { text: "" }],
      ["paged.insert.bookmark", { name: "Intro" }],
      [
        "paged.insert.crossReference",
        { bookmark: "Intro", referTo: "pageNumber" },
      ],
      ["paged.insert.indexEntry", { topic: ["Main", "Sub"] }],
    ]);
    // The host wrote them: nothing went to the document from here.
    expect(mutations).toEqual([]);
  });

  it("F9 updates the story's fields with the host's clock; Shift+F9 toggles codes", async () => {
    covers("command:media.paged.doc.command.word.updateFields");
    covers("command:media.paged.doc.command.word.toggleFieldCodes");
    const { host, mutations } = recordingHost();
    await runWordCommand(host, "updateFields", { copied: null });
    expect(mutations[0]!.op).toBe("updateFields");
    expect(mutations[0]!.args.storyId).toBe("docx_s0");
    expect(typeof mutations[0]!.args.now).toBe("string");
    await runWordCommand(host, "toggleFieldCodes", { copied: null });
    await runWordCommand(host, "toggleFieldCodes", { copied: null });
    expect(mutations.slice(1).map((m) => m.args.value)).toEqual([
      { type: "bool", value: true },
      { type: "bool", value: false },
    ]);
  });

  it("fields go in at the caret, a date with the clock", async () => {
    covers("command:media.paged.doc.command.word.insertPageNumber");
    covers("command:media.paged.doc.command.word.insertPageCount");
    covers("command:media.paged.doc.command.word.insertDate");
    for (const [name, code] of [
      ["insertPageNumber", "PAGE"],
      ["insertPageCount", "NUMPAGES"],
      ["insertDate", DATE_FIELD],
    ] as const) {
      const { host, mutations } = recordingHost();
      await runWordCommand(host, name, { copied: null });
      expect(mutations[0]).toEqual({
        op: "insertField",
        args: {
          storyId: "docx_s0",
          offset: 0,
          contentOffset: 12,
          field: { word: { code } },
        },
      });
      expect(mutations.length).toBe(name === "insertDate" ? 2 : 1);
    }
  });

  it("the table of contents lists the document's heading styles", async () => {
    covers("command:media.paged.doc.command.word.insertToc");
    covers("command:media.paged.doc.command.word.updateToc");
    const { host, mutations } = recordingHost();
    await runWordCommand(host, "insertToc", { copied: null });
    expect(mutations[0]!.op).toBe("insertTableOfContents");
    expect(mutations[0]!.args.levels).toEqual([
      { style: "ParagraphStyle/docx-Heading1", level: 1 },
      { style: "ParagraphStyle/docx-Heading2", level: 2 },
    ]);
    await runWordCommand(host, "updateToc", { copied: null });
    expect(mutations[1]).toEqual({
      op: "updateTableOfContents",
      args: { storyId: "docx_s0" },
    });
  });

  it("Word's dialogs open their section of the References panel", async () => {
    covers("command:media.paged.doc.command.word.crossReference");
    covers("command:media.paged.doc.command.word.field");
    covers("command:media.paged.doc.command.word.bookmark");
    covers("command:media.paged.doc.command.word.indexEntry");
    covers("command:media.paged.doc.command.word.pageSetup");
    for (const name of [
      "crossReference",
      "field",
      "bookmark",
      "indexEntry",
      "pageSetup",
    ] as const) {
      const opened: unknown[] = [];
      const { host } = recordingHost();
      (host.shell as unknown as { openPanel: unknown }).openPanel = (
        ...a: unknown[]
      ) => void opened.push(a);
      await runWordCommand(host, name, { copied: null });
      expect(opened).toEqual([
        ["media.paged.doc.panel.references", { target: name }],
      ]);
    }
  });

  it("the structure keys are Word's", () => {
    const key = (k: string) => WORD_KEYS.find((x) => x.key === k)?.command;
    expect(key("cmd+enter")).toBe(WORD_COMMAND.pageBreak);
    expect(key("cmd+alt+f")).toBe(WORD_COMMAND.footnote);
    expect(key("cmd+alt+d")).toBe(WORD_COMMAND.endnote);
    expect(key("f9")).toBe(WORD_COMMAND.updateFields);
    expect(key("shift+f9")).toBe(WORD_COMMAND.toggleFieldCodes);
    expect(key("alt+f9")).toBe(WORD_COMMAND.toggleFieldCodes);
  });
});

describe("headers and footers are edited in place (editor ADR 301)", () => {
  it("a double-click in a page's header band enters its master's header story", async () => {
    const { host } = recordingHost();
    const spec = await resolveHeaderFooter(
      host,
      { editContext: "wordDocument", pageId: "docx_p0", pagePoint: [100, 30] },
      HEADER_BAR,
    );
    expect(spec).toEqual({
      kind: "header",
      pageId: "docx_p0",
      storyId: "docx_m1_h",
      frameId: "docx_m1_hf",
      masterId: "docx_m1",
      bounds: [21.6, 36, 54, 324],
      label: "First Page Header -Section 1-",
      commands: HEADER_BAR,
    });
  });

  it("the footer band of a later page names its section; the body is not a band", async () => {
    const { host } = recordingHost();
    const footer = await resolveHeaderFooter(
      host,
      { editContext: "wordDocument", pageId: "docx_p1", pagePoint: [100, 250] },
      HEADER_BAR,
    );
    expect(footer?.storyId).toBe("docx_m2_f");
    expect(footer?.label).toBe("Footer -Section 2-");
    const body = await resolveHeaderFooter(
      host,
      { editContext: "wordDocument", pageId: "g1", pagePoint: [100, 140] },
      HEADER_BAR,
    );
    expect(body).toBeNull();
    // The first page's master has no footer: nothing to enter.
    const none = await resolveHeaderFooter(
      host,
      { editContext: "wordDocument", pageId: "docx_p0", pagePoint: [100, 260] },
      HEADER_BAR,
    );
    expect(none).toBeNull();
    expect(
      await resolveHeaderFooter(
        recordingHost(null, []).host,
        { editContext: "wordDocument", pageId: "g1", pagePoint: [1, 1] },
        HEADER_BAR,
      ),
    ).toBeNull();
  });

  it("pages belong to the section whose story opens at or before them", () => {
    const ids = PAGES.map((p) => p.selfId);
    expect(ids.map((id) => sectionOfPage(SECTIONS, ids, id))).toEqual([
      0, 0, 1,
    ]);
    expect(bandLabel("footer", "even", 2)).toBe("Even Page Footer -Section 3-");
  });

  it("Word's three options switch the open section's headers and footers", async () => {
    covers("command:media.paged.doc.command.word.differentFirstPage");
    covers("command:media.paged.doc.command.word.linkToPrevious");
    covers("command:media.paged.doc.command.word.differentOddEven");
    const sub = {
      kind: "header",
      pageId: "docx_p1",
      storyId: "docx_m2_h",
      bounds: [0, 0, 1, 1],
      pluginId: "media.paged.doc",
    } as SubContextState;
    const on = async (page: string, name: WordCommandName) => {
      const { host, mutations } = recordingHost({ ...sub, pageId: page });
      await runWordCommand(host, name, { copied: null });
      return mutations;
    };
    const set = (args: object) => [{ op: "setSectionHeaders", args }];
    expect(await on("g1", "differentFirstPage")).toEqual(
      set({ storyId: "docx_s0", differentFirstPage: false }),
    );
    expect(await on("docx_p1", "differentFirstPage")).toEqual(
      set({ storyId: "docx_s1", differentFirstPage: true }),
    );
    expect(await on("docx_p1", "linkToPrevious")).toEqual(
      set({ storyId: "docx_s1", linkToPrevious: true }),
    );
    expect(await on("docx_p1", "differentOddEven")).toEqual(
      set({ storyId: "docx_s1", differentOddEven: true }),
    );
    const { host } = recordingHost(sub, []);
    expect(
      await runWordCommand(host, "linkToPrevious", { copied: null }),
    ).toEqual({ applied: false, error: "not a Word document" });
  });

  it("the bar's commands edit, insert into and close the header", async () => {
    covers("command:media.paged.doc.command.word.editHeader");
    covers("command:media.paged.doc.command.word.editFooter");
    covers("command:media.paged.doc.command.word.closeHeaderFooter");
    const { host } = recordingHost();
    const state = { copied: null };
    expect(await runWordCommand(host, "editHeader", state)).toEqual({
      applied: true,
    });
    expect(await runWordCommand(host, "editFooter", state)).toEqual({
      applied: true,
    });
    expect(await runWordCommand(host, "closeHeaderFooter", state)).toEqual({
      applied: true,
    });
  });
});
