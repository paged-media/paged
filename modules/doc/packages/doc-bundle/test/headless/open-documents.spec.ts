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

// Two documents open at the same time (extensions ADR 1117), on the real
// engine and the real docx wasm. The second is a copy of the first, so every
// id is the same in both: work begun in the one left must not land in, or be
// read from, the one shown since.

import { afterEach, expect, it, describe } from "bun:test";

import type {
  BundleHost,
  CommandContribution,
  ExporterContribution,
  MutationInput,
} from "@paged-media/plugin-api";
import {
  createHeadlessHost,
  type HeadlessHost,
  silentConsole as silent,
} from "@paged-media/plugin-sdk";
import { waitFor } from "@paged-media/test-kit";

import { docBundle } from "../../src";
import { DocEngine } from "../../src/engine";
import { WORD_COMMAND, WORD_CONTEXT } from "../../src/word/commands";
import {
  docxPresent,
  ENGINE_ANCHOR,
  fixture,
  requireDocx,
  storyTexts,
} from "../conformance/harness";

requireDocx("doc headless — two open documents");

const STORY = "docx_s0";
const LETTER = "template-letter.docx";
const OTHER = "merge-letter.docx";

const hosts: HeadlessHost[] = [];
afterEach(() => {
  for (const h of hosts.splice(0)) h.dispose();
});

/** The bundle on a host with nothing open yet. */
async function start() {
  const h = await createHeadlessHost({
    resolveFrom: ENGINE_ANCHOR,
    console: silent,
  });
  hosts.push(h);
  let host!: BundleHost;
  h.loadBundle({
    manifest: docBundle.manifest,
    activate(x) {
      host = x;
      return docBundle.activate(x);
    },
  });
  await h.newBlank(300, 300);
  const blank = (await h.exportDocument("paged")).bytes;
  return { h, host, blank };
}

/** File ▸ Open of a fixture, in place of the document on screen. */
const open = (h: HeadlessHost, name: string) =>
  h
    .importersContributed()
    .find((c) => c.id === "media.paged.doc.importer.docx")!
    .import({
      name,
      bytes: fixture(name),
      mimeType: "",
      newDocument: true,
    });

/** The letter and, beside it, a copy of it; the letter is on screen. */
async function twoLetters() {
  const { h, host, blank } = await start();
  await open(h, LETTER);
  const a = host.document.activeId()!;
  const { bytes } = await h.exportDocument("paged");
  const b = await h.documents.openBeside(bytes);
  await h.documents.show(a);
  return { h, host, a, b, blank };
}

const texts = (host: BundleHost, id: string) =>
  storyTexts(host.forDocument(id)!, STORY);

const write = (host: BundleHost, text: string) =>
  host.document.mutate({
    op: "insertText",
    args: { storyId: STORY, offset: 0, text },
  } as MutationInput as never);

const exportWord = (h: HeadlessHost) =>
  (
    h.contributions.find(
      (c) => c.kind === "exporter" && c.id === "media.paged.doc.exporter.docx",
    )!.value as ExporterContribution
  ).export() as Promise<{ bytes: Uint8Array; fileName: string }>;

/** The first paragraph of a .docx. */
async function firstParagraph(bytes: Uint8Array): Promise<string> {
  const engine = await DocEngine.boot();
  try {
    engine.loadDocx(bytes);
    const block = engine.lowered().story.blocks[0]!;
    return block.kind === "paragraph"
      ? block.runs.map((r) => r.text).join("")
      : "";
  } finally {
    engine.dispose();
  }
}

describe.skipIf(!docxPresent)("two open documents", () => {
  it("each exports its own Word file, also when it is left meanwhile", async () => {
    const { h, host } = await start();
    await open(h, OTHER);
    const other = (await h.exportDocument("paged")).bytes;
    await open(h, LETTER);
    const a = host.document.activeId()!;
    await write(host, "First. ");
    const b = await h.documents.openBeside(other);
    await h.documents.show(b);
    expect((await exportWord(h)).fileName).toBe(OTHER);
    await h.documents.show(a);
    const left = exportWord(h);
    await h.documents.show(b);
    const { fileName, bytes } = await left;
    expect(fileName).toBe(LETTER);
    expect(await firstParagraph(bytes)).toBe("First. Quarterly letter");
  }, 60_000);

  it("a Word document goes into the document it was inserted in", async () => {
    const { h, host, a, b } = await twoLetters();
    const frames = async (id: string) =>
      (await host.forDocument(id)!.document.collection("stories")).length;
    const before = await frames(a);
    expect(await frames(b)).toBe(before);
    const placing = h.objects.invoke("media.paged.doc.command.placeDoc", {
      bytes: fixture(OTHER),
      fileName: OTHER,
    });
    await h.documents.show(b);
    await placing;
    expect(await frames(a)).toBeGreaterThan(before);
    expect(await frames(b)).toBe(before);
  }, 60_000);

  it("a command at the caret writes nothing in the document shown since", async () => {
    const { h, host, a, b } = await twoLetters();
    h.setTextSelection({ storyId: STORY, start: 0, end: 9 });
    const before = [await texts(host, a), await texts(host, b)];
    const pasting = h.objects
      .invoke("media.paged.doc.command.pasteRtf", {
        rtf: "{\\rtf1 Pasted\\par}",
      })
      .catch(() => null);
    const breaking = (
      h.contributions.find(
        (c) => c.kind === "command" && c.id === WORD_COMMAND.pageBreak,
      )!.value as CommandContribution
    ).handler(null);
    await h.documents.show(b);
    await Promise.all([pasting, breaking]);
    expect(await texts(host, b)).toEqual(before[1]!);
  }, 60_000);

  it("the document context is the one on screen's, and none for a document not from Word", async () => {
    const { h, a, blank } = await twoLetters();
    const word = { pluginId: "media.paged.doc", type: WORD_CONTEXT };
    await waitFor(() => expect(h.documentContext()).toEqual(word));
    await h.documents.openBeside(blank);
    await waitFor(() => expect(h.documentContext()).toBeNull());
    await h.documents.show(a);
    await waitFor(() => expect(h.documentContext()).toEqual(word));
  }, 60_000);
});
