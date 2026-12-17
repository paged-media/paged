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

// Direct Layout 13.21 — Export IDML copy over the real engine: a copy with
// one converted item (an artboard placed on the canvas) and one left out
// (a comment thread on a page item) is reviewed before anything is handed
// to the browser; Cancel downloads nothing and leaves the working file
// and its save destination as they were.

import { afterEach, describe, expect, test } from "bun:test";
import { fireEvent } from "@testing-library/react";

import { saveTargetOf } from "@paged-media/shell";

import {
  exportIdmlCopy,
  IdmlCopyDialog,
  idmlCopyName,
  workingFileOf,
} from "../../src/app/idml-copy";
import { itemCommentMutation } from "../../src/panels/review/comments-model";
import { shapesScene } from "./fixtures";
import { mountPanel, unmountAll } from "./harness";

afterEach(unmountAll);

const q = (sel: string) => document.querySelector<HTMLElement>(sel);

describe("Export IDML copy", () => {
  test("DL-13.21 — a converted and a left-out item are reviewed before the download; Cancel hands nothing over", async () => {
    const h = await mountPanel(IdmlCopyDialog, { scene: shapesScene });
    // Converted: the page placed on the canvas, an artboard IDML has no
    // spelling for.
    await h.mutate({
      op: "placePage",
      args: { page: h.scene.pageId, originPt: [900, 40] },
    } as never);
    // Left out: a comment thread on a page item (IDML's note lives in text).
    await h.mutate(
      itemCommentMutation(
        String(h.scene.rect),
        "Check the fold",
        { name: "Reviewer" } as never,
        () => "2026-12-17T10:00:00Z",
      ) as never,
    );
    const before = saveTargetOf(h.scope);
    const downloads: string[] = [];
    let done: Promise<string> | null = null;
    await h.act(() => {
      done = exportIdmlCopy({
        scope: h.scope,
        client: h.client,
        documentName: "Fieldwork-04.paged",
        working: workingFileOf(before),
        download: (_bytes, name) => void downloads.push(name),
      });
    });
    for (let i = 0; i < 40 && !q("[data-idml-copy-dialog]"); i++)
      await h.settle();
    expect(q("[data-idml-copy-count]")?.textContent).toBe(
      "2 items need review before you share this interchange copy.",
    );
    const items = (group: string) =>
      [
        ...document.querySelectorAll<HTMLElement>(
          `[data-idml-copy-group="${group}"] [data-idml-copy-item]`,
        ),
      ].map((e) => e.getAttribute("data-idml-copy-item"));
    expect(items("approximated")).toEqual(["idml.page.canvasPlacement"]);
    expect(items("dropped")).toEqual(["idml.comment.unanchored"]);
    expect(q("[data-idml-copy-name]")?.textContent).toBe("Fieldwork-04.idml");
    expect(q("[data-idml-copy-working]")?.textContent).toBe(
      "No working file yet",
    );
    // Cancel is where the focus starts; it hands nothing over.
    expect(document.activeElement).toBe(q("[data-idml-copy-cancel]"));
    await h.click(q("[data-idml-copy-cancel]")!);
    expect(await done!).toBe("cancelled");
    expect(q("[data-idml-copy-dialog]")).toBeNull();
    expect(downloads).toEqual([]);
    expect(saveTargetOf(h.scope)).toEqual(before);
    expect((await h.client.documentMeta()).dirty).toBe(true);

    // Again, and Export copy: one download request under the copy's name.
    await h.act(() => {
      done = exportIdmlCopy({
        scope: h.scope,
        client: h.client,
        documentName: "Fieldwork-04.paged",
        working: workingFileOf(before),
        download: (_bytes, name) => void downloads.push(name),
      });
    });
    for (let i = 0; i < 40 && !q("[data-idml-copy-dialog]"); i++)
      await h.settle();
    await h.click(q("[data-idml-copy-export]")!);
    expect(await done!).toBe("downloaded");
    expect(downloads).toEqual(["Fieldwork-04.idml"]);
    expect(saveTargetOf(h.scope)).toEqual(before);
  });

  test("a copy with nothing to review is requested at once", async () => {
    const h = await mountPanel(IdmlCopyDialog);
    const downloads: string[] = [];
    const result = await exportIdmlCopy({
      scope: h.scope,
      client: h.client,
      documentName: "Plain",
      working: { kind: "none" },
      download: (_bytes, name) => void downloads.push(name),
    });
    expect(result).toBe("downloaded");
    expect(downloads).toEqual(["Plain.idml"]);
    expect(q("[data-idml-copy-dialog]")).toBeNull();
    expect(idmlCopyName("Issue 04.idml")).toBe("Issue 04.idml");
    expect(idmlCopyName("")).toBe("document.idml");
  });
});
