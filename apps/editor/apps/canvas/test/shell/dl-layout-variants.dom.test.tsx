/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// Layout variants (Direct Layout 18.10; editor ADR 1235), over real engines
// and a real library: an unsaved publication saved to the Library and
// branched in one action, its destination seen first; the layouts with
// their page size, source version and scaled previews; and what main
// changed since, picked, reviewed value by value and applied, the
// variant's own crop kept.

import { act, cleanup, fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import {
  CanvasClient,
  type ElementId,
  type LinkSummary,
  type Mutation,
} from "@paged-media/client";
import { initSync, Repository } from "@paged-media/canvas-wasm/repo";
import { Library, memoryFs, type LibraryClient } from "@paged-media/repository";
import {
  currentLibraryDocument,
  currentLibraryRef,
  setLibrary,
} from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import { setSideEngineFactory } from "../../src/compare/side-engine";
import { VariantsPanel } from "../../src/panels/pages/variants-panel";
import { EngineWorker, headlessEngine } from "../panels/engine-worker";
import { greyPng } from "../panels/support/png";
import { disposeFileShell, mountFileShell, settle } from "./support/file-shell";

initSync({
  module: readFileSync(
    new URL(
      import.meta
        .resolve("@paged-media/canvas-wasm/repo/paged_repo_wasm_bg.wasm"),
    ),
  ),
});

afterEach(() => {
  disposeFileShell();
  cleanup();
});

const q = <T extends Element = HTMLElement>(sel: string) =>
  document.querySelector<T>(sel);
const action = (id: string) =>
  q<HTMLButtonElement>(`[data-cockpit-action="${id}"]`);

async function until(check: () => unknown, what: string) {
  for (let i = 0; i < 1500; i++) {
    if (await check()) return;
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
  }
  throw new Error(`never: ${what}\n${q("[data-variants-panel]")?.innerHTML}`);
}

async function click(el: Element | null) {
  if (!el) throw new Error("nothing to click");
  await act(async () => {
    fireEvent.click(el);
  });
  await settle();
}

async function type(sel: string, value: string) {
  await act(async () => {
    fireEvent.change(q<HTMLInputElement>(sel)!, { target: { value } });
  });
}

async function mount() {
  const s = await mountFileShell({ children: <VariantsPanel /> });
  let n = 0;
  const lib = new Library(memoryFs(), {
    createRepository: (owner) => new Repository(owner),
    newId: () => `doc-${++n}`,
  });
  // The second engines, made before one is asked for.
  const sides: EngineWorker[] = [];
  for (let i = 0; i < 40; i++)
    sides.push(new EngineWorker((await headlessEngine()).worker));
  setSideEngineFactory(
    s.scope,
    () =>
      new CanvasClient({
        workerFactory: () => sides.shift()! as unknown as Worker,
      }),
  );
  await act(async () => setLibrary(s.scope, lib as unknown as LibraryClient));
  return { s, lib };
}

const FRAME = [72, 72, 272, 372] as const;

describe("Layout variants", () => {
  test("DL-18.10 — Landscape is made from an unsaved publication, its crop adjusted; Feature title edited on main: review shows the style difference, and only that style applied keeps the local crop", async () => {
    covers("panel:paged.variants");
    const { s, lib } = await mount();
    const { client } = s;
    const mutate = async (m: unknown): Promise<ElementId | null> => {
      let reply!: Awaited<ReturnType<typeof client.mutate>>;
      await act(async () => {
        reply = await client.mutate(m as Mutation);
      });
      if (reply.kind !== "mutationApplied")
        throw new Error(JSON.stringify(reply));
      return (
        (reply.payload as { createdId?: ElementId | null }).createdId ?? null
      );
    };

    // Print: a placed picture and two styles.
    await act(async () => {
      await client.newBlankDocument(595.28, 841.89);
    });
    const [page] = await client.collection<{ selfId: string }>("pages");
    const frame = await mutate({
      op: "insertFrame",
      args: { pageId: page!.selfId, bounds: FRAME },
    });
    const pic = String(frame!.id);
    await mutate({
      op: "placeImage",
      args: { elementId: pic, uri: "file:///paper-fold.png" },
    });
    await mutate({
      op: "replaceImageBytes",
      args: { elementId: pic, bytes: Array.from(greyPng(40, 20)) },
    });
    const styleId = async (name: string) =>
      (
        await client.collection<{ selfId: string; name: string }>(
          "paragraphStyles",
        )
      ).find((x) => x.name === name)!.selfId;
    const sizeStyle = async (name: string, pt: number) =>
      mutate({
        op: "setStyleProperty",
        args: {
          collection: "paragraph",
          styleId: await styleId(name),
          path: "characterFontSize",
          value: { type: "length", value: pt },
        },
      });
    for (const name of ["Feature title", "Body copy"]) {
      await mutate({ op: "createParagraphStyle", args: { name } });
      await sizeStyle(name, 24);
    }

    // Not in a library yet: one action, its destination and names first.
    expect(q("[data-variants-unsaved]")).not.toBeNull();
    await click(action("variants-save-and-create"));
    expect(q("[data-variants-destination]")!.textContent).toContain(
      "Browser library",
    );
    expect(await lib.list()).toHaveLength(0);
    await type("[data-variants-publication]", "Fieldwork");
    await type("[data-variant-name]", "Landscape");
    await click(action("variants-save-go"));
    await until(() => q('[data-variant-row="landscape"]'), "Landscape listed");
    expect((await lib.list()).map((d) => d.name)).toEqual(["Fieldwork"]);
    expect(s.downloads).toEqual([]);

    // Both as scaled previews, with their size and source version.
    const facts = (slug: string) =>
      q(`[data-variant-row="${slug}"] [data-variant-facts]`)!.textContent;
    await until(
      () =>
        document.querySelectorAll('[data-variant-preview="ready"] img')
          .length === 2,
      "the previews",
    );
    expect(facts("main")).toMatch(/× .*Version 1$/);
    expect(facts("landscape")).toMatch(/× .*From version 1$/);
    expect(q('[data-variant-row="main"]')!.dataset.variantOpen).toBe("true");
    await until(
      () => q("[data-variant-shared-nothing]"),
      "nothing to take over yet",
    );
    expect(action("variant-review")!.disabled).toBe(true);

    // Landscape is opened, its crop adjusted and saved on it.
    await click(q('[data-variant-row="landscape"] [data-variant-choose]'));
    await click(action("variant-open"));
    await until(
      () => currentLibraryRef(s.scope) !== null,
      "Landscape is the open layout",
    );
    const doc = currentLibraryDocument(s.scope)!;
    const cropOf = async () =>
      (await client.collection<LinkSummary>("links"))[0]!.imageTransform;
    const crop = [12, 0, 0, 12, -80, -20];
    await mutate({
      op: "set",
      args: {
        address: `${frame!.kind}:${pic}`,
        path: "imageContentTransform",
        value: { type: "transform", value: crop },
      },
    });
    const cropped = await cropOf();
    await s.save();

    // Main again: Feature title and Body copy are edited and saved.
    await click(q('[data-variant-row="main"] [data-variant-choose]'));
    await click(action("variant-open"));
    await until(() => currentLibraryRef(s.scope) === null, "main is open");
    expect(await cropOf()).not.toEqual(cropped);
    await sizeStyle("Feature title", 30);
    await sizeStyle("Body copy", 11);
    await s.save();

    // What changed since, each to pick, and what Landscape keeps.
    const shared = (name: string) =>
      q<HTMLInputElement>(`[data-variant-shared-style="${name}"]`);
    await until(() => shared("Feature title"), "the shared changes");
    expect(shared("Feature title")!.checked).toBe(true);
    expect(q('[data-variant-local="crop"]')!.textContent).toContain(
      "paper-fold.png",
    );
    expect(q('[data-variant-local="crop"]')!.textContent).toContain("Keep");
    const before = (await lib.refs(doc.id)) as Record<string, string>;
    await click(shared("Body copy"));
    expect(shared("Body copy")!.checked).toBe(false);

    // The review: the style's values before and after, the crop staying.
    await click(action("variant-review"));
    const review = () => q("[data-variant-review]")!;
    const line = () =>
      q('[data-variant-review-property="characterFontSize"]')!.textContent;
    await until(() => /24 pt → 30 pt/.test(line() ?? ""), "the difference");
    expect(review().textContent).toContain("Feature title");
    expect(review().textContent).not.toContain("Body copy");
    expect(
      review().querySelector('[data-variant-local="crop"]'),
    ).not.toBeNull();
    // Nothing was written by looking.
    expect(await lib.refs(doc.id)).toEqual(before);

    const mark = client.editMark;
    await click(action("variant-apply"));
    await until(() => q("[data-variant-review]") === null, "applied");
    // Main, open here, is untouched; Landscape has a new version.
    expect(client.editMark).toBe(mark);
    const after = (await lib.refs(doc.id)) as Record<string, string>;
    expect(after.main).toBe(before.main!);
    const [variant] = await lib.variants(doc.id);
    expect(after[variant!.ref]).not.toBe(before[variant!.ref]!);
    // Feature title is gone from the list; Body copy is still there to take.
    await until(() => shared("Feature title") === null, "read again");
    expect(shared("Body copy")).not.toBeNull();

    // Landscape opened: the title's new size, the body's old one, its crop.
    await click(q('[data-variant-row="landscape"] [data-variant-choose]'));
    await click(action("variant-open"));
    await until(
      () => currentLibraryRef(s.scope) === variant!.ref,
      "Landscape is open again",
    );
    const size = async (name: string) => {
      const reply = await client.send({
        kind: "requestStyleProperties",
        payload: { collection: "paragraph", styleId: await styleId(name) },
      });
      if (reply.kind !== "styleProperties") throw new Error(reply.kind);
      return reply.payload.result!.entries.find(
        (e) => e.path === "characterFontSize",
      )?.value;
    };
    expect(await size("Feature title")).toEqual({ type: "length", value: 30 });
    expect(await size("Body copy")).toEqual({ type: "length", value: 24 });
    expect(await cropOf()).toEqual(cropped);

    // Open, the variant takes the rest as one step of its document.
    await until(() => shared("Body copy"), "the rest to take");
    await click(shared("Body copy"));
    await click(action("variant-review"));
    expect(q("[data-variant-review-goes]")!.dataset.variantReviewGoes).toBe(
      "open",
    );
    await click(action("variant-apply"));
    await until(() => q("[data-variant-review]") === null, "applied here");
    expect(await size("Body copy")).toEqual({ type: "length", value: 11 });
    await act(async () => {
      await client.undo();
    });
    expect(await size("Body copy")).toEqual({ type: "length", value: 24 });
    expect(await cropOf()).toEqual(cropped);
  }, 240_000);
});
