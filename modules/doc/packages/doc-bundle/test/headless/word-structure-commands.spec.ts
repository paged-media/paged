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

// Doc ADRs 611 / 612 and editor ADR 301 on the real engine: the Word
// structure commands, run as the shortcuts run them, on `structure.docx`
// opened through the importer — and a double-click in a page's header band
// entering its master's story (contract C6).

import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import type { CommandContribution } from "@paged-media/plugin-api";
import {
  createHeadlessHost,
  type HeadlessHost,
  silentConsole as silent,
} from "@paged-media/plugin-sdk";
import { covers } from "@paged-media/test-kit";

import { docBundle } from "../../src";
import { WORD_COMMAND } from "../../src/word/commands";
import { referencesActions } from "../../src/word/references";
import {
  docxPresent,
  ENGINE_ANCHOR,
  fixture,
  requireDocx,
} from "../conformance/harness";

requireDocx("doc headless — Word structure commands");

const STORY = "docx_s0";

type Outcome = { applied: boolean; error?: string };

describe.skipIf(!docxPresent)(
  "doc headless — Word structure commands @feat:doc-word-fields",
  () => {
    let h: HeadlessHost;
    const opened: unknown[][] = [];
    const command = (id: string) =>
      (
        h.contributions.find((c) => c.kind === "command" && c.id === id)!
          .value as CommandContribution
      ).handler(null);
    const at = async (text: string) => {
      const found = await h.host.text.find({ find: text, storyId: STORY });
      const hit = found.hits[0]!;
      return { storyId: STORY, start: hit.start, end: hit.start };
    };
    const run = async (
      name: keyof typeof WORD_COMMAND,
      sel: { storyId: string; start: number; end: number },
    ) => {
      h.setTextSelection(sel);
      return command(WORD_COMMAND[name]);
    };
    const codes = async (storyId = STORY) => {
      const c = (await h.host.document.storyContent(storyId)) as unknown as {
        paragraphs: Array<{ runs: Array<{ fieldCode?: string }> }>;
      };
      return c.paragraphs.flatMap((p) =>
        p.runs.flatMap((r) => (r.fieldCode ? [r.fieldCode] : [])),
      );
    };

    beforeAll(async () => {
      h = await createHeadlessHost({
        resolveFrom: ENGINE_ANCHOR,
        console: silent,
        shell: {
          openPanel: (...args: unknown[]) => void opened.push(args),
          closePanel: () => {},
          pickFile: async () => [],
        },
      });
      h.loadBundle(docBundle);
      const importer = h
        .importersContributed()
        .find((c) => c.id === "media.paged.doc.importer.docx")!;
      await h.newBlank(300, 300);
      await importer.import({
        name: "structure.docx",
        bytes: fixture("structure.docx"),
        mimeType: "",
        newDocument: true,
      });
    }, 60_000);
    afterAll(() => h?.dispose());

    it("a double-click in the header band enters the page's master header", async () => {
      expect(h.host.supports("shell.subContext@1")).toBe(true);
      await h.doubleClickPage("docx_p0", [100, 30]);
      const sub = h.subContext();
      expect(sub?.kind).toBe("header");
      expect(sub?.label).toBe("First Page Header -Section 1-");
      expect(sub?.commands).toContain(WORD_COMMAND.differentFirstPage);
      // Typing into the header edits the master story.
      const r = await h.host.document.mutate({
        op: "insertText",
        args: { storyId: sub!.storyId, offset: 0, text: "Draft ", cell: null },
      });
      expect(r.applied).toBe(true);
      const c = await h.host.document.storyContent(sub!.storyId);
      expect(c!.paragraphs[0]!.runs.map((x) => x.text).join("")).toBe(
        "Draft Title page header",
      );
      h.exitSubContext();
      expect(h.subContext()).toBeNull();
      // The body is not a band.
      await h.doubleClickPage("docx_p0", [100, 140]);
      expect(h.subContext()).toBeNull();
    });

    it("inserts a page number, a page count and a date at the caret", async () => {
      covers("command:media.paged.doc.command.word.insertPageNumber");
      covers("command:media.paged.doc.command.word.insertPageCount");
      covers("command:media.paged.doc.command.word.insertDate");
      const before = await codes();
      await run("insertPageNumber", await at("Body text"));
      await run("insertPageCount", await at("Body text"));
      await run("insertDate", await at("Body text"));
      const after = await codes();
      expect(after.length).toBe(before.length + 3);
      expect(after).toContain("PAGE");
      expect(after).toContain("NUMPAGES");
      expect(after.some((c) => c.startsWith("DATE"))).toBe(true);
    });

    it("Cmd+Alt+F opens References on Notes with the caret pinned", async () => {
      // Direct Layout 26.03: the note's text is typed in the panel, and
      // the marker goes where the caret was (references-pin.dom.test.tsx);
      // without a panel to open, the command inserts at once
      // (structure-commands.spec.ts).
      covers("command:media.paged.doc.command.word.footnote");
      const notes = () => h.host.document.collection("footnotes");
      const n = (await notes()).length;
      opened.length = 0;
      await run("footnote", await at("A closing"));
      expect(opened).toEqual([
        ["media.paged.doc.panel.references", { target: "footnote" }],
      ]);
      expect((await notes()).length).toBe(n);
    });

    it("F9 updates the fields and Shift+F9 shows their codes", async () => {
      // The fields already show the layout's values: F9 writes what
      // changed, and with nothing to change the engine refuses, as Word
      // does nothing.
      covers("command:media.paged.doc.command.word.updateFields");
      covers("command:media.paged.doc.command.word.toggleFieldCodes");
      const r = (await run(
        "updateFields",
        await at("Body text"),
      )) as unknown as Outcome;
      expect(r.applied || /already shows its result/.test(r.error ?? "")).toBe(
        true,
      );
      await run("toggleFieldCodes", await at("Body text"));
      expect(
        await h.objects.get("doc", "documentShowFieldCodes"),
      ).toMatchObject({ value: true });
      await run("toggleFieldCodes", await at("Body text"));
      expect(
        await h.objects.get("doc", "documentShowFieldCodes"),
      ).toMatchObject({ value: false });
    });

    it("a table of contents is built from the heading styles", async () => {
      covers("command:media.paged.doc.command.word.insertToc");
      const paras = async () =>
        (await h.host.document.storyContent(STORY))!.paragraphs.length;
      const n = await paras();
      await run("insertToc", await at("A closing"));
      expect(await paras()).toBeGreaterThan(n);
    });

    it("a page break starts the text after the caret on a new page", async () => {
      covers("command:media.paged.doc.command.word.pageBreak");
      const paras = async () =>
        (await h.host.document.storyContent(STORY))!.paragraphs.length;
      const n = await paras();
      await run("pageBreak", await at("on page"));
      expect(await paras()).toBe(n + 1);
    });

    it("the References panel's bookmark, cross-reference, index entry and page setup", async () => {
      const refs = referencesActions(h.host, async () => [STORY, "docx_s1"]);
      h.setTextSelection(await at("A closing"));
      expect(await refs.insertBookmark("Closing")).toBe(true);
      const targets = await refs.targets();
      expect(targets.map((x) => x.label)).toContain("Closing");
      expect(targets.map((x) => x.label)).toContain("Background");
      const heading = targets.find((x) => x.label === "Background")!;
      h.setTextSelection(await at("A closing"));
      expect(
        await refs.insertCrossReference(heading.target, "pageNumber"),
      ).toBe(true);
      expect((await codes()).some((c) => c.startsWith("PAGEREF"))).toBe(true);
      h.setTextSelection(await at("A closing"));
      expect(await refs.insertIndexEntry(["Remarks", "Closing"])).toBe(true);
      h.setTextSelection(await at("A closing"));
      const setup = (await refs.pageSetup())!;
      expect(Math.round(setup.widthPt)).toBe(360);
      expect(
        await refs.applyPageSetup({
          ...setup,
          widthPt: setup.heightPt,
          heightPt: setup.widthPt,
          marginLeftPt: 36,
        }),
      ).toBe(true);
      const after = (await refs.pageSetup())!;
      expect(Math.round(after.widthPt)).toBe(288);
      expect(after.marginLeftPt).toBe(36);
    });

    it("every structure command does what it says on the open document", async () => {
      const paras = async () =>
        (await h.host.document.storyContent(STORY))!.paragraphs.length;
      const ran = async (name: keyof typeof WORD_COMMAND, where = "remark") =>
        (await run(name, await at(where))) as unknown as Outcome;
      const startRule = async (where: string) => {
        h.setTextSelection(await at(where));
        const p = await h.host.text.properties([
          "paragraphStartParagraph" as never,
        ]);
        const r = p?.["paragraphStartParagraph" as never];
        return r === "mixed" ? "mixed" : (r?.value ?? null);
      };
      const rule = async () =>
        (
          await h.host.document.collection<{
            selfId: string;
            growRule?: { firstMaster?: string; evenMaster?: string } | null;
          }>("stories")
        ).find((s) => s.selfId === STORY)?.growRule;

      // Section breaks, one after another at the start of "A closing
      // remark.": each a paragraph break at the caret, the paragraph after
      // it starting over as the break says, as Word starts the section
      // after each break (section-breaks.spec.ts holds every paragraph to
      // Word's sections).
      covers("command:media.paged.doc.command.word.sectionNextPage");
      covers("command:media.paged.doc.command.word.sectionOddPage");
      covers("command:media.paged.doc.command.word.sectionEvenPage");
      covers("command:media.paged.doc.command.word.sectionContinuous");
      for (const [name, start] of [
        ["sectionNextPage", "NextPage"],
        ["sectionOddPage", "NextOddPage"],
        ["sectionEvenPage", "NextEvenPage"],
        ["sectionContinuous", ""],
      ] as const) {
        const n = await paras();
        expect(await ran(name, "A closing")).toEqual({ applied: true });
        expect(await paras()).toBe(n + 1);
        expect(await startRule("A closing")).toBe(start);
      }

      // A note opens References on Notes with the caret pinned (Direct
      // Layout 26.03); the panel inserts it there.
      covers("command:media.paged.doc.command.word.endnote");
      const endnotes = (await h.host.document.collection("endnotes")).length;
      opened.length = 0;
      expect(await ran("endnote")).toEqual({ applied: true });
      expect(opened).toEqual([
        ["media.paged.doc.panel.references", { target: "endnote" }],
      ]);
      expect((await h.host.document.collection("endnotes")).length).toBe(
        endnotes,
      );

      covers("command:media.paged.doc.command.word.updateToc");
      const toc = await ran("updateToc");
      expect(toc.applied || /already/.test(toc.error ?? "")).toBe(true);

      // The header and footer bands: entered, toggled, left.
      covers("command:media.paged.doc.command.word.editHeader");
      expect(await ran("editHeader")).toEqual({ applied: true });
      expect(h.subContext()?.kind).toBe("header");
      covers("command:media.paged.doc.command.word.differentFirstPage");
      const first = (await rule())?.firstMaster;
      expect(await ran("differentFirstPage")).toEqual({ applied: true });
      expect((await rule())?.firstMaster ?? null).not.toBe(first ?? null);
      covers("command:media.paged.doc.command.word.differentOddEven");
      expect(await ran("differentOddEven")).toEqual({ applied: true });
      // The header bar's toggle rewrote the first story's rule.
      expect((await rule())?.evenMaster).toBeTruthy();
      covers("command:media.paged.doc.command.word.linkToPrevious");
      // The header band is the first section's: it has no previous one.
      expect(await ran("linkToPrevious")).toEqual({
        applied: false,
        error: "The first section has none before it.",
      });
      covers("command:media.paged.doc.command.word.closeHeaderFooter");
      expect(await ran("closeHeaderFooter")).toEqual({ applied: true });
      expect(h.subContext()).toBeNull();
      covers("command:media.paged.doc.command.word.editFooter");
      expect(await ran("editFooter")).toEqual({ applied: true });
      expect(h.subContext()?.kind).toBe("footer");
      expect(await ran("closeHeaderFooter")).toEqual({ applied: true });
      expect(h.subContext()).toBeNull();

      // Word's dialogs: their section of the References panel.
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
        opened.length = 0;
        expect(await ran(name)).toEqual({ applied: true });
        expect(opened).toEqual([
          ["media.paged.doc.panel.references", { target: name }],
        ]);
      }
    });

    it("a Word document saved as .paged has its header editing in another session", async () => {
      const { bytes } = await h.exportDocument("paged");
      const other = await createHeadlessHost({
        resolveFrom: ENGINE_ANCHOR,
        console: silent,
      });
      try {
        other.loadBundle(docBundle);
        await other.load(bytes);
        // Recognised by its label, a moment after it is open.
        for (let i = 0; i < 400 && !other.documentContext(); i++)
          await new Promise((done) => setTimeout(done, 5));
        expect(other.documentContext()?.type).toBe("wordDocument");
        const firstPage = async () => {
          const { document } = other.host;
          const found = await document.lookup({ kind: "sectionHeaders" });
          return found.kind === "sectionHeaders" && found.answer[0]!.firstPage;
        };
        expect(other.subContext()).toBeNull();
        await other.doubleClickPage("docx_p0", [100, 30]);
        expect(other.subContext()?.kind).toBe("header");
        const before = await firstPage();
        const toggle = other.contributions.find(
          (c) =>
            c.kind === "command" && c.id === WORD_COMMAND.differentFirstPage,
        )!.value as CommandContribution;
        expect(await toggle.handler(null)).toEqual({ applied: true });
        expect((await firstPage()) === null).toBe(before !== null);
      } finally {
        other.dispose();
      }
    }, 60_000);
  },
);
