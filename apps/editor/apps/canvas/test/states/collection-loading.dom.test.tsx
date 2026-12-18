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

// Loading and partial results of the Direct Layout brief's chapter 32
// ("Interaction state matrix"), over the real engine.
//
//   · Loading: a collection shows a quiet placeholder before its first
//     read; while a read runs it keeps the last verified rows with the
//     revision they were read at, and stays usable; an older read whose
//     answer comes late never replaces a newer one, so a row the person
//     could act on is never a stale one. Long work (a PDF export) can be
//     cancelled while it runs.
//   · Partial result: a check of fewer pages than the job names the pages
//     it checked and that the others were not; it never reads as the job
//     passing, and one press checks every page of the job.

import { act, cleanup, fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { CanvasClient, type Mutation } from "@paged-media/client";
import {
  notifyExportPdfDialog,
  readOutputJob,
  setOutputJob,
} from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import { LinksPanel } from "../../src/panels/structure/links-panel";
import { pickedLink } from "../../src/panels/structure/link-focus";
import { PreflightPanel } from "../../src/panels/output/preflight-panel";
import { apply } from "../panels/fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "../panels/harness";
import { action, pill } from "../panels/support/cockpit";
import {
  CHECKS,
  OVERSET,
  checksDocument,
  withInter,
} from "../panels/support/checks";
import { rows } from "../panels/support/structure";
import {
  countingHandle,
  disposeFileShell,
  mountFileShell,
} from "../shell/support/file-shell";

// The output job's form is stored: each test starts from the default job.
beforeEach(() => localStorage.clear());
afterEach(() => {
  unmountAll();
  disposeFileShell();
  cleanup();
});

type H = PanelHarness<unknown>;

/** A 1 × 1 PNG. */
const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);

async function placePicture(
  client: CanvasClient,
  pageId: string,
  uri: string,
  top: number,
): Promise<string> {
  const placed = (await apply(client, {
    op: "insertFrame",
    args: { pageId, bounds: [top, 72, top + 100, 172] },
  } as Mutation)) as unknown as { createdId: { id: string } };
  const id = placed.createdId.id;
  await apply(client, {
    op: "relinkImage",
    args: { elementId: id, uri, bytes: Array.from(PNG) },
  } as Mutation);
  return id;
}

const q = <T extends HTMLElement = HTMLElement>(h: H, selector: string) =>
  h.root.querySelector<T>(selector);
const keys = (h: H) => rows(h.root).map((r) => r.key);

describe("Loading", () => {
  test("DL-S-loading — Links: a quiet placeholder first; while a read runs the last rows stay, with their revision, and can be picked; a late older answer never replaces the newer one", async () => {
    covers("panel:paged.links");
    // Every read of the links is asked at once (the engine answers it as
    // the document is then) and its answer handed back when `hold` opens.
    const proto = CanvasClient.prototype as unknown as {
      collection(name: string): Promise<unknown[]>;
    };
    const real = proto.collection;
    let hold: Promise<void> | null = null;
    let openFirst!: () => void;
    hold = new Promise<void>((r) => (openFirst = r));
    proto.collection = async function (this: CanvasClient, name: string) {
      const answer = real.call(this, name);
      const gate = name === "links" ? hold : null;
      if (gate) await gate;
      return answer;
    };
    try {
      const h = await mountPanel(LinksPanel, {
        id: "paged.links",
        scene: async (ctx) => {
          const page = ctx.handle.pageIds[0]!;
          return {
            fold: await placePicture(
              ctx.client,
              page,
              "file:///a/fold.png",
              72,
            ),
            cover: await placePicture(
              ctx.client,
              page,
              "file:///a/cover.png",
              300,
            ),
          };
        },
      });
      const { fold, cover } = h.scene as unknown as {
        fold: string;
        cover: string;
      };
      // Before the first answer: a quiet placeholder, no empty state.
      const placeholder = q(h, '[data-links-panel="loading"]');
      expect(placeholder?.textContent).toBe("Loading links…");
      expect(q(h, "[data-empty-links]")).toBeNull();
      hold = null;
      openFirst();
      await h.settle();
      const list = () => q(h, "[data-link-list]")!;
      expect(keys(h).sort()).toEqual([fold, cover].sort());
      const first = Number(list().getAttribute("data-collection-revision"));
      expect(first).toBe(h.client.documentRevision!.revision);
      expect(list().hasAttribute("aria-busy")).toBe(false);

      // An edit; its read is asked and its answer waits (an older read).
      let openOlder!: () => void;
      hold = new Promise<void>((r) => (openOlder = r));
      await h.mutate({
        op: "setElementProperty",
        args: {
          elementId: { kind: "rectangle", id: cover },
          path: "itemName",
          value: { type: "text", value: "Cover" },
        },
      } as never);
      await h.settle();
      // The last verified rows stay, marked busy, with the revision they
      // were read at (the document is past it).
      expect(keys(h).sort()).toEqual([fold, cover].sort());
      expect(list().getAttribute("aria-busy")).toBe("true");
      expect(Number(list().getAttribute("data-collection-revision"))).toBe(
        first,
      );
      expect(h.client.documentRevision!.revision).toBeGreaterThan(first);
      // The list stays usable while it reads: a row is picked.
      await h.click(q(h, `[data-list-row="${fold}"]`)!);
      expect(pickedLink(h.scope)).toBe(fold);

      // A newer edit removes fold.png; its read answers at once.
      hold = null;
      await h.mutate({
        op: "deleteFrame",
        args: { frameId: fold },
      } as never);
      await h.settle();
      expect(keys(h)).toEqual([cover]);
      const newest = h.client.documentRevision!.revision;
      expect(Number(list().getAttribute("data-collection-revision"))).toBe(
        newest,
      );
      expect(list().hasAttribute("aria-busy")).toBe(false);

      // The older answer lands late, with fold.png still in it: dropped.
      openOlder();
      await h.settle();
      expect(keys(h)).toEqual([cover]);
      expect(q(h, `[data-list-row="${fold}"]`)).toBeNull();
      expect(Number(list().getAttribute("data-collection-revision"))).toBe(
        newest,
      );
      // Nothing acts on the removed picture: Locate and Relink wait for a
      // picture that is there.
      expect(
        q<HTMLButtonElement>(h, '[data-link-action="locate"]')?.disabled,
      ).toBe(true);
      expect(
        q<HTMLButtonElement>(h, '[data-link-action="relink-document"]')
          ?.disabled,
      ).toBe(true);
    } finally {
      proto.collection = real;
    }
  });

  test("DL-S-loading — a PDF export in progress can be cancelled from its dialog: the pages after it are not written, nothing is downloaded, and Export is offered again", async () => {
    const s = await mountFileShell();
    await s.client.newBlankDocument(612, 792, undefined, { pages: 8 });
    const bytes = await s.client.exportPaged();
    await s.open(countingHandle("Proof.paged", bytes));
    const client = s.client as CanvasClient & Record<string, unknown>;
    const writePage = client.exportPdfPage.bind(client);
    let written = 0;
    let cancelOffered = false;
    const dialog = () =>
      document.querySelector<HTMLElement>("[data-export-dialog]");
    client.exportPdfPage = async (session: number) => {
      written += 1;
      if (written === 3) {
        // While the export runs, Cancel is there to press.
        const cancel = document.querySelector<HTMLButtonElement>(
          "[data-export-cancel]",
        );
        cancelOffered =
          dialog()?.getAttribute("data-export-status") === "exporting" &&
          cancel !== null &&
          !cancel.disabled;
        fireEvent.click(cancel!);
      }
      return writePage(session);
    };
    const downloads: string[] = [];
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      downloads.push(this.download);
    };
    try {
      await act(async () => notifyExportPdfDialog(s.scope, "open"));
      for (
        let i = 0;
        i < 400 && !dialog()?.hasAttribute("data-export-ready");
        i++
      )
        await act(async () => {
          await new Promise((r) => setTimeout(r, 10));
        });
      await act(async () => {
        fireEvent.click(document.querySelector("[data-export-confirm]")!);
      });
      for (
        let i = 0;
        i < 400 &&
        !(
          dialog()?.getAttribute("data-export-status") !== "exporting" &&
          written >= 3
        );
        i++
      )
        await act(async () => {
          await new Promise((r) => setTimeout(r, 10));
        });
      expect(cancelOffered).toBe(true);
      expect(written).toBe(3);
      expect(downloads).toEqual([]);
      // Back where the person was: the dialog, ready to export again.
      expect(dialog()).not.toBeNull();
      expect(dialog()?.hasAttribute("data-export-ready")).toBe(true);
      expect(
        document.querySelector<HTMLButtonElement>("[data-export-confirm]")
          ?.disabled,
      ).toBe(false);
    } finally {
      HTMLAnchorElement.prototype.click = click;
    }
  });
});

describe("Partial result", () => {
  test("DL-S-partial-result — a check of page 1 only names its page and says the others were not checked, never that the job passes; Check every page of the job finds the overset on page 2", async () => {
    covers("panel:paged.preflight");
    const h = await mountPanel(PreflightPanel, {
      id: "paged.preflight",
      document: checksDocument(),
    });
    await withInter(h);
    // The overset is on page 2.
    await h.mutate(OVERSET);
    await h.settle();
    const setPages = async (
      fields: Partial<ReturnType<typeof readOutputJob>["form"]>,
    ) => {
      await h.act(() => {
        const job = readOutputJob(h.scope);
        setOutputJob(h.scope, { ...job, form: { ...job.form, ...fields } });
      });
    };
    // Page 1 alone is checked (an automation's narrower run, say) ...
    await setPages({ pageScope: "range", pageFrom: "1", pageTo: "1" });
    await h.click(action(h.root, "run-validation"));
    await h.settle();
    // ... and the job is every page again.
    await setPages({ pageScope: "all" });
    const partial = q(h, "[data-preflight-partial]")!;
    expect(partial.textContent).toMatch(
      /^Page 1 only: (no findings|\d+ findings?)\. The other pages were not checked\.$/,
    );
    // Nothing says the job passes.
    const header = q(h, "[data-check-header]")!;
    expect(header.getAttribute("data-check-status")).not.toBe("current");
    expect(pill(h.root, "validation-state")?.text).not.toBe("No findings");
    expect(q(h, "[data-preflight-clean]")).toBeNull();
    expect(h.root.textContent).not.toContain("The job's checks pass");

    // The continuation: every page of the job.
    const whole = action(h.root, "check-whole-job");
    expect(whole.textContent).toBe("Check every page of the job");
    await h.click(whole);
    await h.settle();
    expect(header.getAttribute("data-check-status")).toBe("current");
    expect(q(h, "[data-preflight-partial]")).toBeNull();
    const overset = h.root.querySelector<HTMLElement>(
      "[data-preflight-finding][data-finding-code^='overset']",
    );
    expect(overset?.getAttribute("data-finding-page")).toBe("1");
    expect(
      q(h, "[data-preflight-checked]")?.getAttribute("data-preflight-checked"),
    ).toBe(String(h.client.documentRevision!.revision));
    // The frame the check named is one press away.
    await h.click(action(h.root, "next-issue"));
    await h.settle();
    expect(h.paged.selection.elementSelection).toEqual([CHECKS.frame]);
  });
});
