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

// The Completed state (Direct Layout §32) over the real engine, through
// the one toast channel (editor ADR 1219):
//
//   · a reversible change in a panel (Layers: delete a layer and its
//     objects) says what it did and to how many, puts the focus on the
//     panel's next control when the row it came from went, and offers
//     Undo: one step back, the focus returned to where it came from.
//     Once the document moved on, Undo is withdrawn (it would take back
//     the later edit).
//   · a delivery from a dialog (Export PDF) names the file, the pages and
//     the revision they were written from, offers no Undo (a delivered
//     file is not taken back), and the focus returns to the control that
//     opened the dialog.

import { waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import type { ElementId, Mutation } from "@paged-media/client";
import {
  ExportPdfDialog,
  FeedbackToasts,
  notifyExportPdfDialog,
  useEditorScope,
  useFeedbackWiring,
} from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import { editCommands } from "../../src/commands/app/edit";
import type { AppCommandHandlers } from "../../src/commands/app/handlers";
import { LayersPanel } from "../../src/panels/structure/layers-panel";
import { richScene, withoutLayers } from "../panels/fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "../panels/harness";
import { text } from "../panels/support/frames";

afterEach(unmountAll);

type AnyH = PanelHarness<unknown>;

function LayersWithFeedback() {
  useFeedbackWiring();
  return (
    <>
      <LayersPanel />
      <FeedbackToasts />
    </>
  );
}

/** The app's Edit ▸ Undo, over the mount's engine (the app registers it
 *  with its own handlers; the harness mounts no app). */
function registerUndo(h: AnyH) {
  const [undo] = editCommands({
    undo: () => h.client.undo().then(() => undefined),
    redo: () => h.client.redo().then(() => undefined),
  } as unknown as AppCommandHandlers);
  h.registries.commands.register(undo!);
}

const q = <T extends Element = HTMLElement>(selector: string) =>
  document.body.querySelector<T & Element>(selector) as T | null;

const layers = async (h: AnyH) =>
  (
    (await h.client.collection("layers")) as Array<{
      selfId: string;
      name: string;
    }>
  ).map((l) => l.name);

const putOn = (h: AnyH, el: ElementId, layerId: string) =>
  h.mutate({
    op: "setElementProperty",
    args: { elementId: el, path: "itemLayer", value: text(layerId) },
  } as Mutation);

async function until(h: AnyH, probe: () => boolean) {
  for (let i = 0; i < 100 && !probe(); i++) await h.settle();
}

/** A layer row's Delete, from the row's "…" menu. */
async function deleteItem(h: AnyH, id: string) {
  await h.click(
    h.root.querySelector(`[data-row-menu-button="layer:${CSS.escape(id)}"]`)!,
  );
  return [
    ...h.root.querySelectorAll<HTMLButtonElement>("[data-row-menu-item]"),
  ].find((b) => b.textContent?.startsWith("Delete"))!;
}

/** The row the focus is on, or null when the focus is not on the panel's
 *  tree: the tree is the panel's one tab stop and names its current row
 *  (`aria-activedescendant`). The row is null when the tree names one that
 *  is not there. */
function focusedRow(h: AnyH): string | null {
  const at = document.activeElement;
  if (!at || at !== h.root.querySelector("[data-layer-tree]")) return null;
  const row = document.getElementById(
    at.getAttribute("aria-activedescendant") ?? "",
  );
  return (
    row?.getAttribute("data-layer-tree-row") ??
    row
      ?.querySelector("[data-layer-tree-row]")
      ?.getAttribute("data-layer-tree-row") ??
    null
  );
}

describe("Completed", () => {
  test("DL-S-completed — deleting layer Artwork says what went and how many, keeps the focus in the panel and offers Undo; Undo restores it in one step and returns the focus; after a later edit Undo is withdrawn", async () => {
    covers("panel:paged.layers", "command:paged.layers.remove");
    const h = await mountPanel(LayersWithFeedback, {
      id: "paged.layers",
      scene: withoutLayers(richScene),
    });
    registerUndo(h);
    const id = h.scene.layer;
    await putOn(h, h.scene.rect, id);
    await putOn(h, h.scene.oval, id);
    await h.click(await deleteItem(h, id));
    await until(h, () => q("[data-confirm-action]") !== null);
    const undoBefore = (await h.client.undoLog()).undoLen;
    await h.click(q("[data-confirm-action]")!);
    await until(h, () => q("[data-feedback-toast]") !== null);

    // The result, its scope, said once, politely. Pointed at, the toast
    // holds (its time would otherwise run out on a slow machine before
    // the person reads it).
    const toast = q("[data-feedback-toast]")!;
    await h.user.hover(toast);
    expect(toast.querySelector("[data-feedback-headline]")!.textContent).toBe(
      "Deleted the layer “Artwork” and 2 objects on it",
    );
    expect(toast.querySelector("[data-feedback-change]")!.textContent).toBe(
      "The document changed.",
    );
    const polite = q("[data-feedback-announcer='polite']")!;
    expect(polite.querySelectorAll("p").length).toBe(1);
    // The focus stays on the panel's tree, on a row that is there.
    const landed = focusedRow(h);
    expect(landed).not.toBeNull();
    expect(landed).not.toBe(`layer:${id}`);
    expect(await layers(h)).toEqual([]);
    expect((await h.client.undoLog()).undoLen).toBe(undoBefore + 1);

    // Undo, from the toast: one step back; the toast closes and the focus
    // goes back to the tree, on the layer that returned.
    const undo = toast.querySelector<HTMLButtonElement>(
      "[data-feedback-undo]",
    )!;
    expect(undo.textContent).toBe("Undo");
    await h.user.click(undo);
    await until(h, () => q("[data-feedback-toast]") === null);
    await h.settle();
    expect(await layers(h)).toEqual(["Artwork"]);
    expect((await h.client.undoLog()).undoLen).toBe(undoBefore);
    expect(q("[data-feedback-toast]")).toBeNull();
    expect(focusedRow(h)).toBe(`layer:${id}`);

    // Again; then another edit: Undo would take that one back, so it
    // is withdrawn and the result stays.
    await h.click(await deleteItem(h, id));
    await until(h, () => q("[data-confirm-action]") !== null);
    await h.click(q("[data-confirm-action]")!);
    await until(h, () => q("[data-feedback-undo]") !== null);
    await h.user.hover(q("[data-feedback-toast]")!);
    expect(q("[data-feedback-undo]")).not.toBeNull();
    await h.mutate({
      op: "layerInsert",
      args: { position: 0, name: "Notes" },
    } as Mutation);
    await h.settle();
    expect(q("[data-feedback-toast]")).not.toBeNull();
    expect(q("[data-feedback-undo]")).toBeNull();
  }, 120_000);

  test("DL-S-completed — an export from its dialog names the file, the page and the revision it was written from, offers no Undo, and the focus returns to the control that opened it", async () => {
    covers("command:paged.file.exportPdf");
    function Opener() {
      const scope = useEditorScope();
      return (
        <button
          type="button"
          data-test-open-export
          onClick={() => notifyExportPdfDialog(scope, "open")}
        >
          Export
        </button>
      );
    }
    function ExportAndFeedback() {
      useFeedbackWiring();
      return (
        <>
          <Opener />
          <ExportPdfDialog />
          <FeedbackToasts />
        </>
      );
    }
    const h = await mountPanel(ExportAndFeedback, {
      id: "test.export-completed",
    });
    const revision = h.client.documentRevision!.revision;
    const opener = q<HTMLButtonElement>("[data-test-open-export]")!;
    await h.click(opener);
    await waitFor(() =>
      expect(q<HTMLButtonElement>("[data-export-confirm]")?.disabled).toBe(
        false,
      ),
    );
    await h.click(q("[data-export-confirm]")!);
    await waitFor(() => expect(q("[data-feedback-toast]")).not.toBeNull(), {
      timeout: 20000,
    });
    const toast = q("[data-feedback-toast]")!;
    // The delivery and its evidence: the file, its pages, its revision.
    expect(
      toast.querySelector("[data-feedback-headline]")!.textContent,
    ).toMatch(/^(Download started|File written): .+\.pdf · 1 page$/);
    expect(
      toast
        .querySelector("[data-feedback-revision]")!
        .getAttribute("data-feedback-revision"),
    ).toBe(String(revision));
    // A delivered file is not taken back: no Undo.
    expect(toast.querySelector("[data-feedback-undo]")).toBeNull();
    // The dialog closed and the focus is back on what opened it.
    expect(q("[data-export-confirm]")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });
});
