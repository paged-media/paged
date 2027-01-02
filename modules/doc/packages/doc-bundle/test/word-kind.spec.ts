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

// The Word file as a document of its own (editor ADR 1266, doc ADR 633):
// what New, Open and Save ask of the bundle, over a small fake of it. The
// same over the real engine is in headless/word-kind.spec.ts.

import { describe, expect, it } from "bun:test";

import type {
  BundleHost,
  DocumentFile,
  DocumentKindContribution,
} from "@paged-media/plugin-api";
import { covers } from "@paged-media/test-kit";

import manifest from "../manifest.json" with { type: "json" };
import type { FileReport, WordFile } from "../src/engine";
import {
  contributeWordKind,
  EXPORT_ORIGINAL_COMMAND,
  WORD_KIND_ID,
  wordFormats,
} from "../src/word-kind";

const bytes = (text: string) => new TextEncoder().encode(text);
const textOf = (b: Uint8Array) => new TextDecoder().decode(b);
const file = (name: string): DocumentFile => ({
  name,
  bytes: bytes(name),
  mimeType: "",
});

const ENGINE_HELD = ["contribute.documentKind@1", "document.openNative@1"];

/** As much of a host and a bundle as the kind asks. */
function setUp(features = [...ENGINE_HELD, "shell.saveFile@1"]) {
  const fake = {
    opened: [] as string[],
    saved: [] as Array<{ suggestedName: string; bytes: Uint8Array }>,
    notices: [] as string[],
    macros: false,
    refusal: null as string | null,
    written: {
      bytes: bytes("edited"),
      fileName: "a.docx",
      losses: [],
    } as WordFile,
    kept: null as WordFile | null,
  };
  const kinds: DocumentKindContribution[] = [];
  const commands = new Map<string, () => Promise<unknown>>();
  const offered = new Map<string, () => boolean>();
  const onOpen: Array<() => void> = [];
  const gone = { dispose() {} };
  const host = {
    supports: (f: string) => features.includes(f),
    document: {
      onDidOpen(listener: () => void) {
        onOpen.push(listener);
        return gone;
      },
    },
    contribute: {
      documentKind(kind: DocumentKindContribution) {
        kinds.push(kind);
        return { active: true, ...gone };
      },
      command(c: {
        id: string;
        handler: () => Promise<unknown>;
        when(): boolean;
      }) {
        commands.set(c.id, c.handler);
        offered.set(c.id, c.when);
        return gone;
      },
    },
    shell: {
      saveFile: async (f: { suggestedName: string; bytes: Uint8Array }) =>
        fake.saved.push(f) > 0,
    },
    notify: (n: { reason: string }) => void fake.notices.push(n.reason),
  } as unknown as BundleHost;
  const handle = contributeWordKind(host, {
    async open(name) {
      if (fake.refusal) throw new Error(fake.refusal);
      fake.opened.push(name);
      for (const tell of onOpen) tell();
      return { macros: fake.macros } as FileReport;
    },
    async write() {
      if (fake.refusal) throw new Error(fake.refusal);
      return fake.written;
    },
    firstStory: () => "docx_s0",
    original: async () => fake.kept,
    keepsOriginal: async () => fake.kept !== null,
  });
  /** Another document comes on screen. */
  const comesOn = () => onOpen.forEach((tell) => tell());
  return { fake, kind: kinds[0]!, commands, offered, comesOn, handle };
}

describe("the Word document kind", () => {
  it("opens Word's files, rich text and OpenDocument, and saves Word's two", () => {
    const formats = wordFormats();
    const ids = (pick: (f: (typeof formats)[number]) => unknown) =>
      formats.filter(pick).map((f) => f.id);
    expect(ids(() => true)).toEqual([
      "docx",
      "docm",
      "dotx",
      "dotm",
      "rtf",
      "odt",
      "ott",
    ]);
    expect(ids((f) => f.save !== false)).toEqual(["docx", "docm"]);
    expect(ids((f) => f.template)).toEqual(["dotx", "dotm", "ott"]);
  });

  it("is the kind the manifest declares", () => {
    expect(setUp().kind.id).toBe(WORD_KIND_ID);
    expect(manifest.contributes.documentKinds).toEqual([WORD_KIND_ID]);
  });

  it("is no kind for a host that holds no documents of a kind", () => {
    const { handle, kind, commands } = setUp(["shell.saveFile@1"]);
    expect(handle.active).toBe(false);
    expect(kind).toBeUndefined();
    expect([...commands.keys()]).toEqual([EXPORT_ORIGINAL_COMMAND]);
  });

  it("makes an untitled document from a template", async () => {
    const { fake, kind } = setUp();
    await kind.newDocument(file("Letter.dotx"));
    expect(fake.opened).toEqual(["Letter.dotx"]);
  });

  it("starts at the beginning of the text", async () => {
    const { kind } = setUp();
    expect(await kind.startAt!()).toEqual({
      storyId: "docx_s0",
      start: 0,
      end: 0,
    });
  });

  it("saves as .docx, and as .docm the file that has macros", async () => {
    const { fake, kind } = setUp();
    // Before a file is open here (a recovery copy), either may be it.
    expect(["docx", "docm"].map((f) => kind.savesAs!(f))).toEqual([true, true]);
    await kind.open(file("a.docx"));
    expect(["docx", "docm"].map((f) => kind.savesAs!(f))).toEqual([
      true,
      false,
    ]);
    fake.macros = true;
    await kind.open(file("a.docm"));
    expect(["docx", "docm"].map((f) => kind.savesAs!(f))).toEqual([
      false,
      true,
    ]);
    // Never macros under a name that says there are none, nor the reverse.
    await expect(kind.serialize("docm")).rejects.toThrow("no macros");
    fake.written = { ...fake.written, fileName: "a.docm" };
    await expect(kind.serialize("docx")).rejects.toThrow("has macros");
    expect(textOf((await kind.serialize("docm")).bytes)).toBe("edited");
  });

  it("counts what the writer left out, and passes its failure on", async () => {
    const { fake, kind } = setUp();
    expect((await kind.serialize("docx")).losses).toEqual([]);
    fake.written = {
      ...fake.written,
      losses: ["warning", "info", "warning"].map((severity, k) => ({
        code: "docx.save",
        severity: severity === "info" ? "info" : "dropped",
        message: `block ${k}`,
      })) as unknown as WordFile["losses"],
    };
    const { losses } = await kind.serialize("docx");
    expect(losses).toHaveLength(1);
    expect(losses[0]).toStartWith("2 changes that could not be written");
    fake.refusal = "the Word file this document came from is missing in it";
    await expect(kind.serialize("docx")).rejects.toThrow("is missing in it");
  });

  it("exports the file as it was opened, which a new document has not", async () => {
    covers("command:media.paged.doc.command.exportOriginal");
    const { fake, kind, commands } = setUp();
    const run = commands.get(EXPORT_ORIGINAL_COMMAND)!;
    await kind.open(file("Report.docx"));
    fake.kept = {
      bytes: bytes("as it came"),
      fileName: "Report.docx",
      losses: [],
    };
    expect(await run()).toBe(true);
    expect(fake.saved.map((f) => [f.suggestedName, textOf(f.bytes)])).toEqual([
      ["Report.docx", "as it came"],
    ]);
    fake.kept = null;
    expect(await run()).toBe(false);
    expect(fake.notices).toEqual([
      "This document was not opened from a Word file.",
    ]);
  });

  it("offers that export only where a Word file is kept", async () => {
    const { fake, kind, offered, comesOn, handle } = setUp();
    const isOffered = async () => {
      await new Promise((r) => setTimeout(r));
      return offered.get(EXPORT_ORIGINAL_COMMAND)!();
    };
    // A publication, and one a Word file is placed in.
    expect(await isOffered()).toBe(false);
    handle.placed();
    expect(await isOffered()).toBe(true);
    comesOn();
    expect(await isOffered()).toBe(false);
    // A document that was opened from one, and a new one.
    fake.kept = fake.written;
    await kind.open(file("Report.docx"));
    expect(await isOffered()).toBe(true);
    await kind.newDocument();
    expect(await isOffered()).toBe(false);
  });
});
