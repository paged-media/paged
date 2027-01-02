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

// Slide ADR 730 on the real engine (headless): a deck as the document of an
// application. New, type into the title, save, open again; a template and a
// show; a damaged file and a save that fails, neither of which costs the
// deck on screen.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { afterAll, beforeEach, describe, expect, it } from "bun:test";

import type {
  BundleHost,
  CommandContribution,
  DocumentKindContribution,
  TextSelection,
} from "@paged-media/plugin-api";
import { createHeadlessHost, type HeadlessHost } from "@paged-media/plugin-sdk";
import { covers } from "@paged-media/test-kit";

import { CMD } from "../../src/commands";
import { EXPORT_ORIGINAL_COMMAND } from "../../src/deck-kind";
import { slideEngine } from "../../src/engine";
import slideBundle from "../../src/index";
import { NEW_SLIDE_COMMAND } from "../../src/object-model";
import { readSlides } from "../../src/slides-model";

const ENGINE_ANCHOR = fileURLToPath(new URL("..", import.meta.url));
const deck = (name: string) =>
  new Uint8Array(
    readFileSync(
      new URL(
        `../../../../slide-conformance/fixtures/${name}.pptx`,
        import.meta.url,
      ),
    ),
  );

const hosts: HeadlessHost[] = [];
afterAll(() => {
  for (const h of hosts) h.dispose();
});

describe("a deck as the document of an application", () => {
  let h: HeadlessHost;
  let kind: DocumentKindContribution;

  beforeEach(async () => {
    let page: string | null = null;
    h = await createHeadlessHost({
      resolveFrom: ENGINE_ANCHOR,
      console: { debug() {}, info() {}, warn() {}, error() {} },
      pages: {
        goToPage(id) {
          page = id;
          return true;
        },
        activePage: () => page,
        onDidChangeActivePage: () => () => {},
      },
    });
    hosts.push(h);
    h.loadBundle({ manifest: slideBundle.manifest, activate });
    await h.newBlank(300, 300);
    kind = h.documentKindsContributed()[0]!;
  });

  /** The files the bundle gave to the person. */
  const given: Array<{ suggestedName: string; bytes: Uint8Array }> = [];

  /** The bundle in an editor that can show a text (the range becomes the
   *  selection, and the view stays) and take a file. */
  function activate(host: BundleHost) {
    const editor = Object.create(host, {
      supports: {
        value: (f: string) =>
          ["viewport.revealText@2", "shell.saveFile@1"].includes(f) ||
          host.supports(f),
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
      viewport: {
        value: Object.create(host.viewport, {
          revealText: {
            async value(range: TextSelection, how: object) {
              expect(how).toEqual({ move: false });
              h.setTextSelection(range);
              return true;
            },
          },
        }),
      },
    });
    return slideBundle.activate(editor);
  }
  const open = (name: string, bytes: Uint8Array) =>
    kind.open({ name, bytes, mimeType: "" });
  /** The text of every story of the deck's slides. */
  async function texts(): Promise<string[]> {
    // Not the layouts' and the master's prompts.
    const shown = new Set((await slides()).map((s) => s.pageId));
    const stories = await h.host.document.collection<{
      selfId: string;
      pages: string[];
    }>("stories");
    const out = [];
    for (const { selfId, pages } of stories) {
      if (!pages.some((page) => shown.has(page))) continue;
      const content = await h.host.document.storyContent(selfId);
      out.push(
        (content?.paragraphs ?? [])
          .map((p) => p.runs.map((r) => r.text).join(""))
          .join("\n"),
      );
    }
    return out.filter((text) => text !== "");
  }
  const slides = async () => (await readSlides(h.host)) ?? [];
  async function type(at: { storyId: string; start: number }, text: string) {
    const out = await h.host.document.mutate({
      op: "insertText",
      args: { storyId: at.storyId, offset: at.start, text },
    } as never);
    expect(out.applied).toBe(true);
  }

  it("a new deck begins in its title, saves as .pptx and opens again", async () => {
    await kind.newDocument();
    expect(await slides()).toHaveLength(1);
    expect(await texts()).toEqual([]);
    const at = (await kind.startAt!())!;
    expect(at).toMatchObject({ start: 0, end: 0 });
    await type(at, "Annual review");
    const saved = await kind.serialize("pptx");
    expect(saved.losses).toEqual([]);

    await open("Review.pptx", saved.bytes);
    expect(await texts()).toEqual(["Annual review"]);
    expect(await slides()).toHaveLength(1);
    // A file that was opened shows its first slide, with no caret in it.
    expect(await kind.startAt!()).toBeNull();
  });

  it("a slide added to a new deck has a title and content, and is in the saved file", async () => {
    /** Each slide's layout, in the order of the layouts. */
    const made = async () => {
      const { layouts } = (await h.objects.invoke(
        "media.paged.slide.layouts",
        {},
      )) as { layouts: { name: string; slides: number }[] };
      return layouts.flatMap((l) => Array<string>(l.slides).fill(l.name));
    };
    await kind.newDocument();
    await h.objects.invoke(NEW_SLIDE_COMMAND, {});
    await h.objects.invoke(NEW_SLIDE_COMMAND, {});
    const three = ["Title Slide", "Title and Content", "Title and Content"];
    expect(await made()).toEqual(three);
    const { bytes } = await kind.serialize("pptx");
    await open("Three.pptx", bytes);
    expect(await made()).toEqual(three);
  });

  it("the notes and the transition of a slide made here are in the saved file", async () => {
    await kind.newDocument();
    const { slide } = (await h.objects.invoke(NEW_SLIDE_COMMAND, {})) as {
      slide: string;
    };
    for (const [path, value] of [
      ["notes", "Pause here."],
      ["transitionKind", "push"],
      ["transitionDirection", "u"],
      ["transitionDuration", 1200],
      ["advanceAfter", 4000],
    ] as const)
      expect(await h.objects.set(slide, path, value)).toMatchObject({
        applied: true,
      });
    const { bytes, losses } = await kind.serialize("pptx");
    expect(losses).toEqual([]);
    await open("Notes.pptx", bytes);
    const [first, second] = await slides();
    expect(first!.state.notes).toBeUndefined();
    expect(first!.state.transition).toBeUndefined();
    expect(second!.state.notes).toBe("Pause here.");
    expect(second!.state.transition).toMatchObject({
      kind: "push",
      dir: "u",
      durationMs: 1200,
    });
  });

  it("Enter on a selected text frame goes into its text", async () => {
    covers("command:media.paged.slide.command.editText");
    await open("text.pptx", deck("text"));
    const command = h.contributions.find(
      (c) => c.kind === "command" && c.id === CMD.editText,
    )!.value as CommandContribution;
    const stories = await h.host.document.collection<{
      characterCount: number;
      frames: string[];
      pages: string[];
      selfId: string;
    }>("stories");
    const [{ pageId }] = await slides();
    const story = stories.find(
      (s) => s.characterCount > 0 && s.pages.includes(pageId),
    )!;
    await h.host.selection.set([{ kind: "textFrame", id: story.frames[0]! }]);
    await command.handler(null);
    const at = h.host.text.selection();
    expect(at?.storyId).toBe(story.selfId);
    expect(at!.end).toBeGreaterThan(at!.start);
  });

  it("the file a deck came from is given as it was, edits or not", async () => {
    covers("command:media.paged.slide.command.exportOriginal");
    const file = deck("text");
    await open("text.pptx", file);
    await h.objects.invoke(NEW_SLIDE_COMMAND, {});
    const command = h.contributions.find(
      (c) => c.kind === "command" && c.id === EXPORT_ORIGINAL_COMMAND,
    )!.value as CommandContribution;
    given.length = 0;
    await command.handler(null);
    expect(given).toEqual([{ suggestedName: "text.pptx", bytes: file }]);
  });

  it("a damaged file leaves the deck on screen", async () => {
    await kind.newDocument();
    await type((await kind.startAt!())!, "Kept");
    await expect(
      open("Broken.pptx", new TextEncoder().encode("nonsense")),
    ).rejects.toThrow();
    expect(await texts()).toEqual(["Kept"]);
  });

  it("a template makes a new presentation, and a show opens as one", async () => {
    await open("text.pptx", deck("text"));
    const was = await texts();
    const template = await kind.serialize("potx");
    await kind.newDocument({
      name: "House.potx",
      bytes: template.bytes,
      mimeType: "",
    });
    expect(await texts()).toEqual(was);
    const { bytes } = await kind.serialize("pptx");
    await open("Talk.pptx", bytes);
    expect(await texts()).toEqual(was);

    const show = (await slideEngine()).exportPptx(
      await h.host.documents.exportPaged(),
      "ppsx",
    );
    await open("Show.ppsx", show.bytes);
    expect(await texts()).toEqual(was);
  });

  it("a save that fails rejects: it never answers the unedited deck", async () => {
    await kind.newDocument();
    await type((await kind.startAt!())!, "Edited");
    const real = h.host.documents.exportPaged;
    h.host.documents.exportPaged = () =>
      Promise.reject(new Error("no room left"));
    try {
      await expect(kind.serialize("pptx")).rejects.toThrow("no room left");
    } finally {
      h.host.documents.exportPaged = real;
    }
    const { bytes } = await kind.serialize("pptx");
    await open("Saved.pptx", bytes);
    expect(await texts()).toEqual(["Edited"]);
  });
});
