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

// Start section on page N, from the page's own row (Direct Layout 18.15),
// over the real engine: the folio preview on both sides of the break, the
// section written in one step, and the new folio resolving to the same
// physical page in the module's search, the jump and a PDF page range.

import { afterEach, describe, expect, test } from "bun:test";
import { fireEvent } from "@testing-library/react";
import { covers } from "@paged-media/test-kit";
import { pageSpan } from "@paged-media/shell";

import { PagesSectionsPanel } from "../../src/panels/pages/module/panels";
import { fitCamera, layoutPages } from "../../src/ui/layout";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { choosePanelMenu } from "./support/panel-menu";
import { pagesOf, pagesScene, settleCamera } from "./support/pages-module";
import { routeShellEvents, withViewport } from "./support/structure";

afterEach(unmountAll);

type H = PanelHarness<{ pageIds: string[] }>;

const need = <T extends Element = HTMLElement>(h: H, sel: string): T => {
  const el = h.root.querySelector<T>(sel);
  if (!el) throw new Error(`no ${sel}`);
  return el;
};

describe("Pages → List: sections (18.15)", () => {
  test("DL-18.15 — restart at 1 on page 6 after Roman front matter: F–1 searched, jumped to and exported is physical page 6", async () => {
    covers("panel:paged.section-options", "panel:paged.pages");
    const h = (await mountPanel(PagesSectionsPanel, {
      id: "paged.section-options",
      scene: pagesScene(10, async (pages, mutate) => {
        await mutate({
          op: "insertSection",
          args: {
            atPage: pages[0]!.selfId,
            numberingStyle: "LowerRoman",
            startAt: 1,
          },
        });
      }),
    })) as H;
    routeShellEvents(h);
    await withViewport(h, [800, 600]);
    const before = await pagesOf(h);
    expect(before.slice(0, 7).map((p) => p.name)).toEqual([
      "i",
      "ii",
      "iii",
      "iv",
      "v",
      "vi",
      "vii",
    ]);
    const six = before[5]!.selfId;

    // The section starts from page 6's own row.
    const start = need<HTMLButtonElement>(h, `[data-start-section="${six}"]`);
    expect(start.getAttribute("aria-label")).toBe("Start section on page vi");
    await h.click(start);
    const form = need(h, `[data-section-form="${six}"]`);
    await h.act(() => {
      fireEvent.change(need(h, "[data-section-prefix]"), {
        target: { value: "F–" },
      });
    });
    // Both sides of the break, each with its physical page.
    const preview = () =>
      [...form.querySelectorAll("[data-preview-row]")].map((r) => [
        r.getAttribute("data-preview-row"),
        r.querySelector("[data-preview-folio]")!.textContent,
      ]);
    expect(preview()).toEqual([
      ["5", "v"],
      ["6", "F–1"],
      ["7", "F–2"],
    ]);
    expect(form.querySelector("[data-preview-gated]")).toBeNull();
    // Letters are the engine's numbering: no engine read answers them for
    // a section not yet made, so the preview says so instead of guessing.
    await h.act(() => {
      fireEvent.change(need(h, "[data-section-style]"), {
        target: { value: "lowerAlpha" },
      });
    });
    expect(preview()).toEqual([
      ["5", "v"],
      ["6", "—"],
      ["7", "—"],
    ]);
    expect(form.querySelector("[data-preview-gated]")).not.toBeNull();
    await h.act(() => {
      fireEvent.change(need(h, "[data-section-style]"), {
        target: { value: "arabic" },
      });
    });
    expect(preview()).toEqual([
      ["5", "v"],
      ["6", "F–1"],
      ["7", "F–2"],
    ]);
    const from = h.mark();
    const undo = (await h.client.undoLog()).undoLen;
    await h.click(need(h, "[data-section-apply]"));
    await h.settle();
    expect(h.mutations(from)).toEqual([
      {
        op: "insertSection",
        args: {
          atPage: six,
          prefix: "F–",
          numberingStyle: "Arabic",
          startAt: 1,
        },
      },
    ] as never);
    expect((await h.client.undoLog()).undoLen).toBe(undo + 1);
    const after = await pagesOf(h);
    expect(after.map((p) => p.name)).toEqual([
      "i",
      "ii",
      "iii",
      "iv",
      "v",
      "F–1",
      "F–2",
      "F–3",
      "F–4",
      "F–5",
    ]);
    expect(h.root.querySelector(`[data-section-form]`)).toBeNull();

    // Search: F–1 is page 6.
    await choosePanelMenu(h, "[data-pages-search-toggle]");
    await h.act(() => {
      fireEvent.change(need(h, "[data-pages-search]"), {
        target: { value: "F–1" },
      });
    });
    const hit = need<HTMLButtonElement>(h, `[data-pages-hit="page:${six}"]`);
    expect(hit.textContent).toBe("Page F–1");
    // The jump lands on page 6, every edge of it.
    await h.click(hit);
    await settleCamera(h);
    const rects = layoutPages(
      h.paged.document.handle!.pageSizesPt,
      h.paged.document.handle!.pageOriginsPt,
    );
    const target = fitCamera(800, 600, rects[5]!);
    expect(h.paged.camera.camera.scale).toBeCloseTo(target.scale, 6);
    expect(h.paged.camera.camera.tx).toBeCloseTo(target.tx, 6);
    expect(h.paged.camera.camera.ty).toBeCloseTo(target.ty, 6);
    // Exporting F–1: the PDF range names physical page 6.
    const labels = after.map((p) => ({ label: p.name ?? null }));
    expect(
      pageSpan(
        { pageScope: "range", pageFrom: "F–1", pageTo: "F–1" },
        10,
        0,
        labels,
      ),
    ).toEqual({ from: 5, to: 5 });
    expect(
      pageSpan(
        { pageScope: "range", pageFrom: "iv", pageTo: "F–2" },
        10,
        0,
        labels,
      ),
    ).toEqual({ from: 3, to: 6 });
    // "+6" is the sixth page whatever it is labelled; 6 alone is no label here.
    expect(
      pageSpan(
        { pageScope: "range", pageFrom: "+6", pageTo: "6" },
        10,
        0,
        labels,
      ),
    ).toEqual({ from: 5, to: 5 });
  });

  test("DL-18.15 — a section that already starts on the page is edited or removed there", async () => {
    covers("panel:paged.section-options", "command:paged.core.deleteSection");
    const h = (await mountPanel(PagesSectionsPanel, {
      id: "paged.section-options",
      scene: pagesScene(4, async (pages, mutate) => {
        await mutate({
          op: "insertSection",
          args: {
            atPage: pages[2]!.selfId,
            prefix: "B-",
            numberingStyle: "Arabic",
            startAt: 1,
          },
        });
      }),
    })) as H;
    const three = (await pagesOf(h))[2]!.selfId;
    const edit = need<HTMLButtonElement>(h, `[data-start-section="${three}"]`);
    expect(edit.getAttribute("aria-label")).toBe(
      "Edit section starting on page B-1",
    );
    await h.click(edit);
    expect(need<HTMLInputElement>(h, "[data-section-prefix]").value).toBe("B-");
    expect(need(h, "[data-section-apply]").textContent).toBe("Update section");
    const from = h.mark();
    await h.click(need(h, "[data-section-delete]"));
    await h.settle();
    expect(
      (h.mutations(from) as Array<{ op: string }>).map((m) => m.op),
    ).toEqual(["deleteSection"]);
    expect(await h.client.collection("sections")).toEqual([]);
    expect((await pagesOf(h)).map((p) => p.name)).toEqual(["1", "2", "3", "4"]);
  });
});
