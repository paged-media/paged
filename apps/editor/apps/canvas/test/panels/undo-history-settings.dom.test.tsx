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

// Settings ▸ History and storage ▸ Undo history (Direct Layout ST, the
// brief's 12.27 and 12.28, and the configuration inventory's
// `paged.history.depth`), over the real headless engine: the depth is
// compared with the steps the document keeps; a shallower one is kept for
// the next documents unless the user shortens this one too, after a
// confirmation that reads the history again before it removes a step; the
// preference moves only to what the engine applied; and a settings reset
// never shortens a history.

import { afterEach, describe, expect, test } from "bun:test";

import {
  applyReset,
  directoryEntry,
  editorStorage,
  planReset,
  settingBinding,
} from "@paged-media/shell";

import {
  applyHistoryDepthPreference,
  HISTORY_DEPTH_SETTING,
} from "../../src/panels/review/history-depth";
import { UndoHistorySettings } from "../../src/panels/review/undo-history-settings";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

const KEY = "paged.history.depth";

async function mount() {
  // The page's storage outlives a mount (the harness's editors keep their
  // choices where the page does): each test starts with nothing stored.
  localStorage.removeItem(KEY);
  const h = await mountPanel(UndoHistorySettings, {
    id: "paged.history",
    document: "blank",
  });
  // The engine keeps its depth across loads: each test starts deepest.
  expect(editorStorage(h.scope).getItem(KEY)).toBeNull();
  await h.client.setHistoryDepth(10000);
  // The app's wiring (use-journal-wiring): the preference reaches the
  // worker, and a depth kept for the next documents goes there on a load.
  const off = applyHistoryDepthPreference(h.scope, h.client);
  return { h, off };
}

/** `n` undo steps, one frame each. */
async function edits(h: PanelHarness<unknown>, n: number) {
  const page = h.handle!.pageIds[0]!;
  for (let i = 0; i < n; i++) {
    const x = (i % 20) * 25;
    const y = Math.floor(i / 20) * 25;
    await h.mutate({
      op: "insertTextFrame",
      args: { pageId: page, bounds: [x, y, x + 20, y + 20] },
    } as never);
  }
  await h.settle();
}

const q = (h: PanelHarness<unknown>, sel: string) =>
  h.root.querySelector<HTMLElement>(sel);
const depthSelect = (h: PanelHarness<unknown>) =>
  q(h, "[data-history-depth]") as HTMLSelectElement;
const text = (h: PanelHarness<unknown>, sel: string) =>
  q(h, sel)?.textContent?.replace(/[\u202f\u00a0]/g, ",") ?? null;

describe("Settings ▸ Undo history", () => {
  test("DL-12.27 — the depth is compared with the steps the document keeps; a shallower one waits for when to apply, is kept for the next documents without touching these steps, and a shortening the engine refuses keeps all 427 steps and the 10,000 limit, shown and stored", async () => {
    const { h, off } = await mount();
    await edits(h, 427);
    expect(q(h, "[data-history-limit]")!.dataset["historyLimit"]).toBe("10000");
    expect(text(h, "[data-history-limit]")).toBe("Current limit10,000 steps");
    expect(text(h, "[data-history-kept]")).toBe(
      "Kept in Untitled document427 steps",
    );

    // A shallower depth applies nothing yet: it asks when.
    await h.choose(depthSelect(h), "100");
    expect(q(h, "[data-history-when]")).not.toBeNull();
    expect(text(h, '[data-choice="future"]')).toBe(
      "Future documents: these 427 steps stay",
    );
    expect(text(h, '[data-choice="shorten"]')).toBe(
      "Also shorten Untitled document: the oldest 327 steps go",
    );
    expect(text(h, "[data-history-discarded]")).toBe(
      "Removed steps cannot be brought back with Revert changes.",
    );
    expect(q(h, '[data-choice="future"]')!.getAttribute("aria-checked")).toBe(
      "true",
    );
    let log = await h.client.undoLog(1);
    expect([log.undoLen, log.depth]).toEqual([427, 10000]);
    expect(editorStorage(h.scope).getItem(KEY)).toBeNull();

    // Also shorten, confirmed, and the engine refuses.
    const client = h.client as unknown as {
      setHistoryDepth(depth: number): Promise<number>;
    };
    const real = client.setHistoryDepth.bind(client);
    client.setHistoryDepth = () =>
      Promise.reject(new Error("the engine is not answering"));
    await h.click(q(h, '[data-choice="shorten"]')!);
    await h.click(q(h, '[data-history-when-apply="shorten"]')!);
    await h.click(q(h, "[data-history-confirm-apply]")!);
    await h.settle();
    log = await h.client.undoLog(1);
    expect([log.undoLen, log.depth]).toEqual([427, 10000]);
    expect(editorStorage(h.scope).getItem(KEY)).toBeNull();
    expect(HISTORY_DEPTH_SETTING.read(h.scope)).toBe(10000);
    expect(depthSelect(h).value).toBe("10000");
    expect(text(h, "[data-history-limit]")).toBe("Current limit10,000 steps");
    expect(q(h, "[data-history-confirm]")).toBeNull();
    expect(q(h, "[data-history-depth-error]")!.textContent).toBe(
      "The history depth was not changed: the engine did not take it (the engine is not answering).",
    );
    client.setHistoryDepth = real;

    // Future documents only: this history stays, the next document gets
    // the new depth.
    await h.choose(depthSelect(h), "100");
    await h.click(q(h, '[data-history-when-apply="future"]')!);
    log = await h.client.undoLog(1);
    expect([log.undoLen, log.depth]).toEqual([427, 10000]);
    expect(editorStorage(h.scope).getItem(KEY)).toBe("100");
    expect(depthSelect(h).value).toBe("100");
    expect(text(h, "[data-history-next]")).toBe(
      "100 steps apply from the next document opened; Untitled document keeps a limit of 10,000 steps.",
    );
    await h.act(() => h.client.newBlankDocument(612, 792));
    await h.settle();
    log = await h.client.undoLog(1);
    expect([log.undoLen, log.depth]).toEqual([0, 100]);
    off();
  }, 120_000);

  test("DL-12.28 — Shorten history now asks with Cancel first; an edit made while it is open updates the removal to 328 steps, and the confirmation shown before it does not remove a step but asks again", async () => {
    const { h, off } = await mount();
    await edits(h, 427);
    await h.choose(depthSelect(h), "100");
    await h.click(q(h, '[data-choice="shorten"]')!);
    await h.click(q(h, '[data-history-when-apply="shorten"]')!);
    const dialog = q(h, "[data-history-confirm]")!;
    expect(dialog.getAttribute("role")).toBe("alertdialog");
    expect(document.activeElement).toBe(q(h, "[data-history-confirm-cancel]"));
    expect(dialog.dataset["historyRemoved"]).toBe("327");
    expect(text(h, "#undo-history-confirm-title")).toBe(
      "Keep the newest 100 steps?",
    );
    expect(text(h, '[data-history-row="kept"]')).toBe("Kept427100");
    expect(text(h, '[data-history-row="removed"]')).toBe("Removed0327");
    expect(text(h, "[data-history-confirm-warn]")).toBe(
      "The oldest 327 undo steps will be removed from Untitled document for good.",
    );

    // Cancel keeps the history and the preference.
    await h.click(q(h, "[data-history-confirm-cancel]")!);
    expect(q(h, "[data-history-confirm]")).toBeNull();
    let log = await h.client.undoLog(1);
    expect([log.undoLen, log.depth]).toEqual([427, 10000]);
    expect(editorStorage(h.scope).getItem(KEY)).toBeNull();

    // Asked again, then one more edit while it is open.
    await h.choose(depthSelect(h), "100");
    await h.click(q(h, '[data-choice="shorten"]')!);
    await h.click(q(h, '[data-history-when-apply="shorten"]')!);
    expect(q(h, "[data-history-confirm]")!.dataset["historyRemoved"]).toBe(
      "327",
    );
    await edits(h, 1);
    expect(q(h, "[data-history-confirm]")!.dataset["historyRemoved"]).toBe(
      "328",
    );
    expect(text(h, '[data-history-row="kept"]')).toBe("Kept428100");
    expect(q(h, "[data-history-moved]")!.textContent).toBe(
      "The history changed while this was open. Check the numbers and confirm again.",
    );
    // The confirmation given for 427 steps does not go through.
    await h.click(q(h, "[data-history-confirm-apply]")!);
    await h.settle();
    log = await h.client.undoLog(1);
    expect([log.undoLen, log.depth]).toEqual([428, 10000]);
    expect(q(h, "[data-history-confirm]")).not.toBeNull();
    expect(q(h, "[data-history-moved]")).not.toBeNull();
    expect(editorStorage(h.scope).getItem(KEY)).toBeNull();
    // Confirmed for the 428 steps shown now: the oldest 328 go.
    await h.click(q(h, "[data-history-confirm-apply]")!);
    await h.settle();
    log = await h.client.undoLog(1);
    expect([log.undoLen, log.depth]).toEqual([100, 100]);
    expect(editorStorage(h.scope).getItem(KEY)).toBe("100");
    expect(q(h, "[data-history-confirm]")).toBeNull();
    off();
  }, 120_000);

  test("DL-C-paged.history.depth — the depth is kept under its key in the editor's storage once the engine applied it, a stored value outside 1–10,000 is refused, and the history reset forgets it and gives the worker the deepest history without removing a step", async () => {
    const e = directoryEntry(KEY)!;
    expect({
      storage: e.storage,
      key: e.key,
      scope: e.scope,
      section: e.section,
      resetGroup: e.resetGroup,
      protected: e.protected,
    }).toEqual({
      storage: "localStorage",
      key: KEY,
      scope: "app",
      section: "history",
      resetGroup: "history",
      protected: false,
    });
    const { h, off } = await mount();
    for (const bad of ["0", "10001", "50.5", "many"]) {
      editorStorage(h.scope).setItem(KEY, bad);
      expect(HISTORY_DEPTH_SETTING.stored(h.scope)).toBe(false);
      expect(HISTORY_DEPTH_SETTING.read(h.scope)).toBe(10000);
    }
    editorStorage(h.scope).removeItem(KEY);
    await edits(h, 60);
    // Deeper than the 60 steps: it applies at once, then it is stored.
    await h.choose(depthSelect(h), "100");
    expect(q(h, "[data-history-when]")).toBeNull();
    let log = await h.client.undoLog(1);
    expect([log.undoLen, log.depth]).toEqual([60, 100]);
    expect(editorStorage(h.scope).getItem(KEY)).toBe("100");
    expect(settingBinding(KEY)!.get(h.scope)).toBe(100);
    // Only the history group's reset names it; it shortens nothing.
    for (const group of ["appearance", "workspace", "keyboard", "units"])
      expect(
        planReset(h.scope, group).rows.map((r) => r.entry.id),
      ).not.toContain(KEY);
    const plan = planReset(h.scope, "history");
    expect(plan.rows.map((r) => r.entry.id)).toContain(KEY);
    await h.act(() => applyReset(h.scope, plan));
    await h.settle();
    expect(editorStorage(h.scope).getItem(KEY)).toBeNull();
    log = await h.client.undoLog(1);
    expect([log.undoLen, log.depth]).toEqual([60, 10000]);
    off();
  }, 120_000);
});
