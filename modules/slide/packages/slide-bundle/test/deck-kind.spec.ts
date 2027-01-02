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

// The PowerPoint file as a document of its own (editor ADR 1266, slide ADR
// 730): what New, Open and Save ask of the bundle, over a small fake of it.
// The same over the real engine is in headless/deck-kind.spec.ts.

import { describe, expect, it } from "bun:test";

import type {
  BundleHost,
  DocumentFile,
  DocumentKindContribution,
  ElementId,
  LossEntry,
} from "@paged-media/plugin-api";
import { covers } from "@paged-media/test-kit";

import manifest from "../manifest.json" with { type: "json" };
import {
  contributeDeckKind,
  DECK_KIND_ID,
  deckFormats,
  EXPORT_ORIGINAL_COMMAND,
} from "../src/deck-kind";
import {
  editSelectedText,
  selectedTextFrame,
  titleFrame,
} from "../src/edit-text";
import type { ImportReport } from "../src/engine";

const bytes = (text: string) => new TextEncoder().encode(text);
const textOf = (b: Uint8Array) => new TextDecoder().decode(b);
const file = (name: string): DocumentFile => ({
  name,
  bytes: bytes(name),
  mimeType: "",
});
const gone = { dispose() {} };
const loss = (severity: string): LossEntry =>
  ({ code: "slide.x", severity, message: "a part" }) as unknown as LossEntry;

function setUp(features: string[], active = true) {
  const fake = {
    opened: [] as string[],
    wrote: [] as string[],
    saved: [] as Array<{ suggestedName: string; bytes: Uint8Array }>,
    notices: [] as string[],
    refusal: null as string | null,
    losses: [] as LossEntry[],
    kept: null as { bytes: Uint8Array; fileName: string } | null,
  };
  const kinds: DocumentKindContribution[] = [];
  const commands = new Map<string, () => Promise<unknown>>();
  const offered = new Map<string, () => boolean>();
  const host = {
    supports: (f: string) => features.includes(f),
    document: { onDidOpen: () => gone },
    contribute: {
      documentKind(kind: DocumentKindContribution) {
        kinds.push(kind);
        return { active, ...gone };
      },
      command(c: {
        id: string;
        handler: () => Promise<unknown>;
        when: () => boolean;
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
  const handle = contributeDeckKind(host, {
    async open(name) {
      if (fake.refusal) throw new Error(fake.refusal);
      fake.opened.push(name);
      return { slides: [] } as unknown as ImportReport;
    },
    async write(format) {
      if (fake.refusal) throw new Error(fake.refusal);
      fake.wrote.push(format);
      return { bytes: bytes("edited"), losses: fake.losses };
    },
    original: async () => fake.kept,
  });
  return { fake, kind: kinds[0]!, commands, offered, handle };
}

const ALL = [
  "contribute.documentKind@1",
  "document.openNative@1",
  "shell.saveFile@1",
];

describe("the deck kind", () => {
  it("opens PowerPoint's decks and saves presentations and templates", () => {
    expect(
      deckFormats().map((f) => [f.id, f.save !== false, f.template === true]),
    ).toEqual([
      ["pptx", true, false],
      ["potx", true, true],
      ["ppsx", false, false],
    ]);
  });

  it("is the kind the manifest declares", () => {
    expect(setUp(ALL).kind.id).toBe(DECK_KIND_ID);
    expect(manifest.contributes.documentKinds).toEqual([DECK_KIND_ID]);
  });

  it("is no kind for a host that holds no documents of a kind", () => {
    const { handle, kind, commands } = setUp(["shell.saveFile@1"]);
    expect(handle.active).toBe(false);
    expect(kind).toBeUndefined();
    expect([...commands.keys()]).toEqual([EXPORT_ORIGINAL_COMMAND]);
  });

  it("opens a template as a new presentation", async () => {
    const { fake, kind } = setUp(ALL);
    await kind.newDocument(file("House.potx"));
    expect(fake.opened).toEqual(["House.potx"]);
    // Only a blank deck begins in its title.
    expect(await kind.startAt!()).toBeNull();
  });

  it("counts what the writer left out, and passes its failure on", async () => {
    const { fake, kind } = setUp(ALL);
    await kind.open(file("Talk.pptx"));
    const plain = await kind.serialize("pptx");
    expect([textOf(plain.bytes), plain.losses]).toEqual(["edited", []]);
    fake.losses = [loss("dropped"), loss("info"), loss("approximated")];
    const { losses } = await kind.serialize("potx");
    expect(fake.wrote).toEqual(["pptx", "potx"]);
    expect(losses).toHaveLength(1);
    expect(losses[0]).toStartWith("2 changes that could not be written");
    fake.refusal = "the PowerPoint file this deck came from is missing in it";
    await expect(kind.serialize("pptx")).rejects.toThrow("is missing in it");
  });

  it("exports the file as it was opened, under its own name", async () => {
    covers("command:media.paged.slide.command.exportOriginal");
    const { fake, kind, commands } = setUp(ALL);
    const run = commands.get(EXPORT_ORIGINAL_COMMAND)!;
    await kind.open(file("Talk.pptx"));
    fake.kept = { bytes: bytes("as it came"), fileName: "deck.pptx" };
    expect(await run()).toBe(true);
    expect(fake.saved.map((f) => [f.suggestedName, textOf(f.bytes)])).toEqual([
      ["Talk.pptx", "as it came"],
    ]);
    fake.kept = null;
    expect(await run()).toBe(false);
    expect(fake.notices).toHaveLength(1);
  });

  it("offers that file in the application of decks, not in the full editor", () => {
    const offers = (active: boolean) =>
      setUp(ALL, active).offered.get(EXPORT_ORIGINAL_COMMAND)!();
    expect([offers(true), offers(false)]).toEqual([true, false]);
  });
});

describe("into the text of the selected frame", () => {
  const FRAME: ElementId = { kind: "textFrame", id: "t1" };
  function slide(selected: ElementId[], words: string, typing = false) {
    const shown: unknown[] = [];
    const host = {
      supports: (f: string) =>
        ["text.selection@1", "text.contentRange@1"].includes(f),
      selection: { get: () => selected },
      text: {
        selection: () => (typing ? { storyId: "s", start: 0, end: 0 } : null),
        contentRange: async (range: unknown) => range,
      },
      document: {
        elementGeometry: async () => [{ storyId: "s" }],
        storyContent: async () => ({
          paragraphs: words
            .split("\n")
            .map((text) => ({ runs: text ? [{ text }] : [] })),
        }),
      },
      viewport: {
        revealText: async (at: unknown, how: unknown) => {
          shown.push(at, how);
          return true;
        },
      },
    } as unknown as BundleHost;
    return { host, shown };
  }

  it("selects all of it, where the slide stands", async () => {
    const { host, shown } = slide([FRAME], "Two\nlines");
    expect(await editSelectedText(host)).toBe(true);
    expect(shown).toEqual([
      { storyId: "s", start: 0, end: 9 },
      { move: false },
    ]);
  });

  it("puts the caret into an empty placeholder", async () => {
    const { host, shown } = slide([FRAME], "");
    expect(await editSelectedText(host)).toBe(true);
    expect(shown[0]).toEqual({ storyId: "s", start: 0, end: 0 });
  });

  it("is for one text frame, and not while the caret is in a text", () => {
    const picture: ElementId = { kind: "rectangle", id: "p1" };
    const of = (...args: Parameters<typeof slide>) =>
      selectedTextFrame(slide(...args).host);
    expect(of([FRAME], "")).toEqual(FRAME);
    expect(of([FRAME, FRAME], "")).toBeNull();
    expect(of([picture], "")).toBeNull();
    expect(of([FRAME], "", true)).toBeNull();
    expect(of([], "")).toBeNull();
  });

  it("finds the title of a deck's first slide", () => {
    const item = (id: string, type: string) => ({
      id,
      kind: "textFrame",
      placeholder: [type, null],
    });
    const report = (items: unknown[]) =>
      ({ slides: [{ items }] }) as unknown as ImportReport;
    expect(
      titleFrame(report([item("a", "subTitle"), item("b", "title")])),
    ).toBe("b");
    expect(titleFrame(report([item("a", "subTitle")]))).toBeNull();
    expect(titleFrame({ slides: [] } as unknown as ImportReport)).toBeNull();
  });
});
