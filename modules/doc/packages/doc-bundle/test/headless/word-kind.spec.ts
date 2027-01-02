/**
 * paged.doc — the menu entries name real commands.
 *
 * `contribute.menu()` REFUSES an entry whose command the bundle has not
 * registered, and that refusal happens at activate time in a browser —
 * so a mistyped suffix would surface as one quietly missing menu item
 * and nowhere else. Comparing the table against the manifest catches it
 * in CI instead, and catches the reverse drift too: a command renamed
 * while the table still points at the old id.
 */

// Doc ADR 633 on the real engine (headless): a Word document as the
// document of an application. New, type, save, open again; a template, a
// file with macros, rich text and OpenDocument; a damaged file and a save
// that fails, neither of which costs the document on screen.

import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";

import type {
  BundleHost,
  CommandContribution,
  DocumentKindContribution,
} from "@paged-media/plugin-api";
import {
  createHeadlessHost,
  type HeadlessHost,
  silentConsole as silent,
} from "@paged-media/plugin-sdk";
import { covers } from "@paged-media/test-kit";

import { docBundle } from "../../src";
import { WORD_COMMAND, type WordCommandName } from "../../src/word/commands";
import { EXPORT_ORIGINAL_COMMAND } from "../../src/word-kind";
import {
  docxPresent,
  ENGINE_ANCHOR,
  fixture,
  requireDocx,
  storyTexts,
} from "../conformance/harness";

/** An open face for the document's own, which is not ours to ship. */
const STAND_IN = new URL(
  "../../../../../../engine/core/corpus/fonts/JetBrainsMono-VF.ttf",
  import.meta.url,
);

requireDocx("doc headless — the Word document kind");

describe.skipIf(!docxPresent)(
  "doc headless — the Word document kind @feat:plugin-doc.save-back",
  () => {
    let h: HeadlessHost;
    let kind: DocumentKindContribution;
    const hosts: HeadlessHost[] = [];

    beforeEach(async () => {
      h = await createHeadlessHost({
        resolveFrom: ENGINE_ANCHOR,
        console: silent,
      });
      hosts.push(h);
      h.loadBundle({ manifest: docBundle.manifest, activate });
      await h.newBlank(300, 300);
      kind = h.documentKindsContributed()[0]!;
    });

    /** The files the bundle gave to the person. */
    const given: Array<{ suggestedName: string; bytes: Uint8Array }> = [];
    /** The bundle in an editor that can take a file. */
    function activate(host: BundleHost) {
      const editor = Object.create(host, {
        supports: {
          value: (f: string) => f === "shell.saveFile@1" || host.supports(f),
        },
        shell: {
          value: Object.create(host.shell, {
            saveFile: {
              async value(file: { suggestedName: string; bytes: Uint8Array }) {
                given.push(file);
                return true;
              },
            },
          }),
        },
      });
      return docBundle.activate(editor);
    }
    afterAll(() => {
      for (const host of hosts) host.dispose();
    });

    const open = (name: string, bytes: Uint8Array) =>
      kind.open({ name, bytes, mimeType: "" });
    const story = async () => (await kind.startAt!())!.storyId;
    const texts = async () => storyTexts(h.host, await story());
    async function type(offset: number, text: string) {
      const args = { storyId: await story(), offset, text };
      const out = await h.host.document.mutate({
        op: "insertText",
        args,
      } as never);
      expect(out.applied).toBe(true);
    }
    async function word(name: WordCommandName, start: number, end: number) {
      h.setTextSelection({ storyId: await story(), start, end });
      const command = h.contributions.find(
        (c) => c.kind === "command" && c.id === WORD_COMMAND[name],
      );
      await (
        command!.value as { handler(x: unknown): Promise<unknown> }
      ).handler(null);
    }

    it("a new document takes text and styles, saves as .docx and opens again", async () => {
      await kind.newDocument();
      expect(await texts()).toEqual([""]);
      await type(0, "Minutes\nEveryone was there.");
      await word("heading1", 0, 7);
      await word("bold", 9, 17);
      const saved = await kind.serialize("docx");
      expect(saved.losses).toEqual([]);

      await open("Minutes.docx", saved.bytes);
      expect(await texts()).toEqual(["Minutes", "Everyone was there."]);
      const content = await h.host.document.storyContent(await story());
      expect(content!.paragraphs[0]!.paragraphStyle).toContain("Heading1");
      const bold = content!.paragraphs[1]!.runs.find((r) =>
        r.fontStyle?.includes("Bold"),
      );
      expect(bold?.text).toContain("Everyone".slice(1));
      // Nothing changed since: the file as it was saved.
      const again = await kind.serialize("docx");
      expect(again.losses).toEqual([]);
      expect(again.bytes).toEqual(saved.bytes);
    });

    it("undo and redo are the engine's, and a new document has nothing to undo", async () => {
      await kind.newDocument();
      await type(0, "Hello");
      await h.host.document.undo();
      expect(await texts()).toEqual([""]);
      await h.host.document.redo();
      expect(await texts()).toEqual(["Hello"]);
    });

    it("text enough for a second page makes one", async () => {
      await kind.newDocument();
      const line = "A paragraph that is long enough to take its own line.\n";
      await type(0, line.repeat(80));
      // A page is made when the one before it is asked for, as it scrolls
      // into view; and lines need a face to be set in.
      const { client } = (
        h.host as unknown as {
          editor: { client: { send(m: unknown): Promise<unknown> } };
        }
      ).editor;
      await client.send({
        kind: "registerFont",
        payload: {
          family: "Calibri",
          style: null,
          bytes: Array.from(readFileSync(STAND_IN)),
        },
      });
      const pages = () =>
        h.host.document.collection<{ selfId: string }>("pages");
      const [first] = await pages();
      await client.send({
        kind: "requestPage",
        payload: { pageId: first!.selfId, lod: "live" },
      });
      expect((await pages()).length).toBeGreaterThan(1);
      expect((await texts()).length).toBe(81);
    });

    it("the file a document came from is given as it was, edits or not", async () => {
      covers("command:media.paged.doc.command.exportOriginal");
      const file = fixture("template-letter.docx");
      await open("Given.docx", file);
      await type(0, "Edited ");
      const command = h.contributions.find(
        (c) => c.kind === "command" && c.id === EXPORT_ORIGINAL_COMMAND,
      )!.value as CommandContribution;
      given.length = 0;
      await command.handler(null);
      expect(given).toEqual([{ suggestedName: "Given.docx", bytes: file }]);
      const typed = () =>
        h.host.objects.invoke(EXPORT_ORIGINAL_COMMAND, {}) as Promise<unknown>;
      expect(await typed()).toEqual({ bytes: file, fileName: "Given.docx" });
      await kind.newDocument();
      await expect(typed()).rejects.toThrow("not opened from a file");
    });

    it("a damaged file leaves the document on screen", async () => {
      await kind.newDocument();
      await type(0, "Kept");
      const at = await story();
      for (const name of ["Broken.docx", "Broken.rtf", "Broken.odt"])
        await expect(
          open(name, new TextEncoder().encode("nonsense")),
        ).rejects.toThrow();
      expect(await storyTexts(h.host, at)).toEqual(["Kept"]);
      expect(await texts()).toEqual(["Kept"]);
    });

    it("a template makes a new document; its file is none of its own", async () => {
      await kind.newDocument({
        name: "template-letter.dotx",
        bytes: fixture("template-letter.dotx"),
        mimeType: "",
      });
      expect((await texts())[0]).toBe("Quarterly letter");
      await type(0, "My ");
      const { bytes, losses } = await kind.serialize("docx");
      expect(losses).toEqual([]);
      await open("Mine.docx", bytes);
      expect((await texts())[0]).toBe("My Quarterly letter");
    });

    it("a document with macros saves as .docm and no other way", async () => {
      await open("macro-letter.docm", fixture("macro-letter.docm"));
      expect(kind.savesAs!("docx")).toBe(false);
      await type(0, "x");
      await expect(kind.serialize("docx")).rejects.toThrow(".docm");
      const { bytes } = await kind.serialize("docm");
      await open("macro-letter.docm", bytes);
      expect((await texts())[0]!.startsWith("x")).toBe(true);
      expect(kind.savesAs!("docm")).toBe(true);
    });

    it("rich text and OpenDocument are saved as Word documents", async () => {
      for (const name of ["memo.rtf", "minutes.odt"]) {
        await open(name, fixture(name));
        const was = await texts();
        await type(0, "New: ");
        const { bytes } = await kind.serialize("docx");
        await open("Saved.docx", bytes);
        expect(await texts()).toEqual([`New: ${was[0]}`, ...was.slice(1)]);
      }
    });

    it("a save that fails rejects: it never answers the unedited file", async () => {
      await open("template-letter.docx", fixture("template-letter.docx"));
      await type(0, "Edited ");
      const real = h.host.documents.exportPaged;
      h.host.documents.exportPaged = () =>
        Promise.reject(new Error("no room left"));
      try {
        await expect(kind.serialize("docx")).rejects.toThrow("no room left");
      } finally {
        h.host.documents.exportPaged = real;
      }
      expect((await texts())[0]).toBe("Edited Quarterly letter");
      const { bytes } = await kind.serialize("docx");
      await open("Saved.docx", bytes);
      expect((await texts())[0]).toBe("Edited Quarterly letter");
    });
  },
);
