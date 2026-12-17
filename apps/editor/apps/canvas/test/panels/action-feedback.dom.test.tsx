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

// Action feedback (Direct Layout 11.32) over the real engine: the guided
// PDF export writes two pages, the one toast channel announces it once,
// and the result names the revision the pages were written from (the
// engine's reply stamps it, protocol 91). An edit after it moves the
// document on; the result keeps its own revision and says the document
// changed, never the later revision.

import { afterEach, describe, expect, test } from "bun:test";
import { waitFor } from "@testing-library/react";
import type { Mutation } from "@paged-media/client";
import {
  ExportPdfDialog,
  FeedbackToasts,
  notifyExportPdfDialog,
} from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import { apply, type SceneBuilder } from "./fixtures";
import { mountPanel, unmountAll } from "./harness";

afterEach(unmountAll);

/** The export dialog and the toast channel, where the shell mounts them. */
function ExportAndFeedback() {
  return (
    <>
      <ExportPdfDialog />
      <FeedbackToasts />
    </>
  );
}

/** Two pages, and edits up to revision 18. */
const scene: SceneBuilder<{ pageIds: string[] }> = async ({
  client,
  handle,
}) => {
  await apply(client, {
    op: "insertPage",
    args: { afterPageId: handle.pageIds[0], masterId: null },
  } as Mutation);
  const pageId = handle.pageIds[0]!;
  let guard = 0;
  while ((client.documentRevision?.revision ?? 0) < 18 && guard++ < 40)
    await apply(client, {
      op: "insertGuide",
      args: {
        spreadId: (
          (await client.collection("spreads")) as Array<{ selfId: string }>
        )[0]!.selfId,
        orientation: "vertical",
        position: 20 + guard,
      },
    } as Mutation);
  const pages = (await client.collection("pages")) as Array<{
    selfId: string;
  }>;
  return { pageIds: [pageId, ...pages.slice(1).map((p) => p.selfId)] };
};

const q = <T extends Element = HTMLElement>(selector: string) =>
  document.body.querySelector<T & Element>(selector) as T | null;

describe("Action feedback", () => {
  test("DL-11.32 — Export two pages from revision 18. One completion announcement; after an edit the result is still labelled revision 18 and never reports the later revision as exported", async () => {
    covers("command:paged.file.exportPdf");
    const h = await mountPanel(ExportAndFeedback, {
      id: "test.export-feedback",
      scene,
    });
    const at = h.client.documentRevision!;
    expect(at.revision).toBe(18);
    expect(h.scene.pageIds.length).toBe(2);

    await h.act(() => notifyExportPdfDialog(h.scope, "open"));
    await waitFor(() => expect(q("[data-export-confirm]")).not.toBeNull());
    await waitFor(() =>
      expect(q<HTMLButtonElement>("[data-export-confirm]")!.disabled).toBe(
        false,
      ),
    );
    await h.click(q("[data-export-confirm]")!);
    await waitFor(() => expect(q("[data-feedback-toast]")).not.toBeNull(), {
      timeout: 20000,
    });

    // One completion, announced once, politely.
    const polite = q("[data-feedback-announcer='polite']")!;
    expect(polite.querySelectorAll("p").length).toBe(1);
    expect(polite.textContent).toContain("2 pages");
    expect(
      q("[data-feedback-announcer='assertive']")!.querySelectorAll("p").length,
    ).toBe(0);
    const revision = () => q("[data-feedback-revision]")!;
    expect(revision().getAttribute("data-feedback-revision")).toBe("18");
    expect(revision().textContent).toBe("Revision 18");
    expect(revision().hasAttribute("data-stale")).toBe(false);

    // An edit of the page moves the document on.
    await h.mutate({
      op: "insertFrame",
      args: { pageId: h.scene.pageIds[0], bounds: [72, 72, 144, 144] },
    } as Mutation);
    await h.settle();
    const later = h.client.documentRevision!.revision;
    expect(later).toBeGreaterThan(18);

    // The result still describes revision 18, and says the document moved.
    expect(revision().getAttribute("data-feedback-revision")).toBe("18");
    expect(revision().hasAttribute("data-stale")).toBe(true);
    expect(q("[data-feedback-stale]")!.textContent).toBe(
      "The document changed after revision 18. This result stays as it was.",
    );
    const toast = q("[data-feedback-toast]")!.textContent!;
    expect(toast).not.toContain(`Revision ${later}`);
    expect(toast).not.toContain(`revision ${later}`);
    // No second announcement.
    expect(polite.querySelectorAll("p").length).toBe(1);
  });
});
