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

// History (paged.history, editor ADR 285): the engine's named undo
// timeline (engine ADR 1030) listed oldest first with the current step
// marked; a click goes back (one `undoTo`) or forward (one `redoTo`);
// snapshots restore as ONE new undo step; the depth preference reaches the
// engine; and an active edit context's own steps replace the list. The
// list is windowed: a long timeline costs a screenful of rows, the current
// step's among them.

import { afterEach, describe, expect, test } from "bun:test";
import { useEffect } from "react";
import { covers } from "@paged-media/test-kit";

import {
  editorStorage,
  SETTINGS_COMMAND,
  useEditContextStack,
  type EditContextStackValue,
} from "@paged-media/shell";

import type { UndoLog } from "@paged-media/client";

import {
  HISTORY_ROW_PX,
  HistoryPanel,
} from "../../src/panels/review/history-panel";
import { UndoHistorySettings } from "../../src/panels/review/undo-history-settings";
import { historyStoreOf } from "../../src/panels/review/history-store";
import { pageDoorsOf } from "../../src/plugins/plugin-pages";
import { withInter } from "./support/checks";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

const mount = (document: "none" | "blank" = "blank") =>
  mountPanel(HistoryPanel, { id: "paged.history", document });

/** The depth's control, as Settings ▸ History and storage shows it. */
const mountDepth = () =>
  mountPanel(UndoHistorySettings, { id: "paged.history", document: "blank" });

async function pageId(h: PanelHarness<unknown>): Promise<string> {
  return h.handle!.pageIds[0]!;
}

async function threeEdits(h: PanelHarness<unknown>) {
  const page = await pageId(h);
  for (const x of [20, 150, 300]) {
    await h.mutate({
      op: "insertTextFrame",
      args: { pageId: page, bounds: [x, 20, x + 80, 100] },
    } as never);
  }
  await h.settle();
}

const rows = (h: PanelHarness<unknown>) =>
  [...h.root.querySelectorAll<HTMLButtonElement>("[data-history-step]")].map(
    (b) => ({
      text: b.querySelector("[data-history-text]")?.textContent ?? null,
      state: b.getAttribute("data-history-state"),
    }),
  );

/** Choose a row, then confirm the return (the brief's 22.07: a row is
 *  chosen first, the document moves on Return here). */
async function returnTo(h: PanelHarness<unknown>, row: Element) {
  await h.click(row);
  await h.click(
    h.root.querySelector('[data-cockpit-action="history-return"]')!,
  );
}

const stepButtons = (h: PanelHarness<unknown>) => [
  ...h.root.querySelectorAll<HTMLButtonElement>("[data-history-step]"),
];

const undoLen = async (h: PanelHarness<unknown>) =>
  (await h.client.undoLog()).undoLen;

// The History panel with the editor's context stack in reach, so a test
// can enter a context the way a double-click does.
// Handed out from an effect: a render must not write outside itself.
const stacks: EditContextStackValue[] = [];
function HistoryWithStack(props: Parameters<typeof HistoryPanel>[0]) {
  const s = useEditContextStack();
  useEffect(() => {
    stacks.push(s);
  }, [s]);
  return <HistoryPanel {...props} />;
}

describe("History panel", () => {
  test("no document: says so", async () => {
    covers("panel:paged.history");
    const h = await mount("none");
    expect(h.root.textContent).toContain("No document loaded.");
  });

  test("an untouched document: the empty line", async () => {
    covers("panel:paged.history");
    const h = await mount();
    await h.settle();
    expect(h.root.querySelector("[data-history-empty]")).not.toBeNull();
  });

  test("[editor-shell.panels.history] steps by name, oldest first, the current one marked", async () => {
    covers("panel:paged.history");
    const h = await mount();
    await threeEdits(h);
    expect(rows(h)).toEqual([
      { text: "Insert text frame", state: "done" },
      { text: "Insert text frame", state: "done" },
      { text: "Insert text frame", state: "current" },
    ]);
    expect(
      h.root.querySelector("[data-history-origin] [data-history-text]")
        ?.textContent,
    ).toBe("Opened document");
  });

  test("[editor-shell.panels.history] a chosen row goes back in ONE round trip on Return here; an undone one redoes", async () => {
    covers("panel:paged.history");
    const h = await mount();
    await threeEdits(h);
    const mark = h.mark();
    // Choosing a row moves nothing yet.
    await h.click(stepButtons(h)[0]!);
    expect(h.sent("undoTo", mark)).toHaveLength(0);
    await h.click(
      h.root.querySelector('[data-cockpit-action="history-return"]')!,
    );
    // One message, not two undos.
    expect(h.sent("undoTo", mark)).toHaveLength(1);
    expect(h.sent("undo", mark)).toHaveLength(0);
    expect(rows(h).map((r) => r.state)).toEqual([
      "current",
      "undone",
      "undone",
    ]);
    expect(await undoLen(h)).toBe(1);

    await returnTo(h, stepButtons(h)[2]!);
    expect(h.sent("redoTo", mark)).toHaveLength(1);
    expect(rows(h).map((r) => r.state)).toEqual(["done", "done", "current"]);

    // Back to the opened document.
    await returnTo(h, h.root.querySelector("[data-history-origin]")!);
    expect(rows(h).map((r) => r.state)).toEqual(["undone", "undone", "undone"]);
    expect(await undoLen(h)).toBe(0);
  });

  test("[editor-shell.panels.history] a snapshot restores as one new, undoable step", async () => {
    covers("panel:paged.history");
    const h = await mount();
    const page = await pageId(h);
    await h.mutate({
      op: "insertTextFrame",
      args: { pageId: page, bounds: [20, 20, 100, 100] },
    } as never);
    await h.settle();
    await h.click(
      h.root.querySelector('[data-toolbar-btn="history-new-snapshot"]')!,
    );
    await h.click(h.root.querySelector('[data-history-tab="snapshots"]')!);
    // Where a snapshot is kept: this session (no local library here).
    expect(
      h.root.querySelector("[data-history-storage-value]")?.textContent,
    ).toBe("This session");
    const snap = h.root.querySelector("[data-history-snapshot]");
    expect(snap?.textContent).toContain("Snapshot 1");
    const restore = snap!.querySelector<HTMLButtonElement>(
      "[data-history-snapshot-restore]",
    )!;
    expect(restore.disabled).toBe(true); // the document IS the snapshot
    await h.mutate({
      op: "insertTextFrame",
      args: { pageId: page, bounds: [200, 20, 280, 100] },
    } as never);
    await h.settle();
    expect(restore.disabled).toBe(false);
    const mark = h.mark();
    await h.click(restore);
    expect(h.sent("restoreTo", mark)).toHaveLength(1);
    await h.click(h.root.querySelector('[data-history-tab="document"]')!);
    expect(rows(h).at(-1)).toEqual({
      text: "Restore Snapshot 1",
      state: "current",
    });
    expect(rows(h)).toHaveLength(3);
    // The restore is one step: one undo takes it back.
    await h.act(() => h.client.undo());
    expect(rows(h).at(-1)?.state).toBe("undone");
    expect(await undoLen(h)).toBe(2);
  });

  test("the timeline shows the depth and sets it in Settings, not in place", async () => {
    covers("panel:paged.history", "setting:paged.history.depth");
    const opened: unknown[] = [];
    const h = await mountPanel(HistoryPanel, {
      id: "paged.history",
      document: "blank",
      registries: (r) => {
        r.commands.register({
          id: SETTINGS_COMMAND,
          title: "Settings…",
          handler: (_p: unknown, target?: unknown) => {
            opened.push(target);
          },
        });
      },
    });
    expect(h.root.querySelector("[data-history-depth]")).toBeNull();
    expect(
      h.root.querySelector("[data-history-depth-value]")?.textContent,
    ).toMatch(/^History depth: 10[,.\u202f]?000 steps$/);
    await h.click(
      h.root.querySelector<HTMLElement>("[data-history-depth-settings]")!,
    );
    expect(opened).toEqual([{ page: "history", focus: "paged.history.depth" }]);
  });

  test("the depth preference reaches the engine", async () => {
    covers("panel:paged.history", "setting:paged.history.depth");
    const h = await mountDepth();
    await threeEdits(h);
    const depth = h.root.querySelector<HTMLSelectElement>(
      "[data-history-depth]",
    )!;
    await h.choose(depth, "50");
    expect((await h.client.undoLog()).depth).toBe(50);
    // Kept in the editor's storage, under the inventory's key.
    expect(editorStorage(h.scope).getItem("paged.history.depth")).toBe("50");
  });

  test("a depth the engine does not take is not stored, the field stays, and Settings says why", async () => {
    covers("panel:paged.history", "setting:paged.history.depth");
    const h = await mountDepth();
    const depth = h.root.querySelector<HTMLSelectElement>(
      "[data-history-depth]",
    )!;
    await h.choose(depth, "100");
    expect(editorStorage(h.scope).getItem("paged.history.depth")).toBe("100");
    // The engine refuses the next change (the worker gone, say).
    const client = h.client as unknown as {
      setHistoryDepth(depth: number): Promise<number>;
    };
    const real = client.setHistoryDepth;
    client.setHistoryDepth = () =>
      Promise.reject(new Error("the engine is not answering"));
    await h.choose(depth, "50");
    expect(editorStorage(h.scope).getItem("paged.history.depth")).toBe("100");
    expect(depth.value).toBe("100");
    expect((await h.client.undoLog()).depth).toBe(100);
    expect(
      h.root.querySelector("[data-history-depth-error]")?.textContent,
    ).toBe(
      "The history depth was not changed: the engine did not take it (the engine is not answering).",
    );
    // The next accepted change clears the message.
    client.setHistoryDepth = real;
    await h.choose(depth, "500");
    expect(editorStorage(h.scope).getItem("paged.history.depth")).toBe("500");
    expect(h.root.querySelector("[data-history-depth-error]")).toBeNull();
  });

  test("[editor-shell.panels.history] an active edit context's own steps replace the document's", async () => {
    covers("panel:paged.history");
    const h = await mountPanel(HistoryWithStack, { id: "paged.history" });
    await threeEdits(h);
    const listeners = new Set<() => void>();
    let undo = ["Brush stroke", "Fill"];
    let redo: string[] = [];
    const moves: number[] = [];
    const contribution = {
      type: "testPixels",
      historySteps: () => ({
        undo,
        redo,
        step: (delta: number) => {
          moves.push(delta);
          if (delta < 0) {
            redo = [...undo.slice(undo.length + delta), ...redo];
            undo = undo.slice(0, undo.length + delta);
          }
          for (const l of listeners) l();
        },
      }),
      onDidChangeHistory: (l: () => void) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
    };
    await h.act(() => {
      stacks
        .at(-1)!
        .enter(contribution as never, { kind: "rectangle", id: "u1" } as never);
    });
    expect(
      h.root
        .querySelector("[data-history-panel]")
        ?.getAttribute("data-history-source"),
    ).toBe("context");
    expect(rows(h).map((r) => r.text)).toEqual(["Brush stroke", "Fill"]);
    // The view says which history an undo concerns.
    expect(
      h.root
        .querySelector('[data-history-tab="image"]')
        ?.getAttribute("aria-selected"),
    ).toBe("true");
    await returnTo(h, stepButtons(h)[0]!);
    expect(moves).toEqual([-1]);
    expect(rows(h).map((r) => r.state)).toEqual(["current", "undone"]);
  });

  // A timeline of `undo` done steps (seq 1..undo) and `redo` undone ones,
  // answered in place of the engine's (the panel only reads it).
  const longLog = (undo: number, redo: number): UndoLog =>
    ({
      undo: Array.from({ length: undo }, (_, i) => ({
        appliedSeq: i + 1,
        label: `Step ${i + 1}`,
        key: null,
      })),
      redo: Array.from({ length: redo }, (_, i) => ({
        appliedSeq: undo + i + 1,
        label: `Step ${undo + i + 1}`,
        key: null,
      })),
      undoLen: undo,
      redoLen: redo,
      evicted: 0,
      depth: 10000,
    }) as unknown as UndoLog;

  async function withLog(h: PanelHarness<unknown>, log: UndoLog) {
    (h.client as { undoLog: unknown }).undoLog = async () => log;
    await h.act(() => historyStoreOf(h.client).refresh());
  }

  const listItems = (h: PanelHarness<unknown>) => [
    ...h.root.querySelectorAll<HTMLElement>('[role="listitem"]'),
  ];

  test("[editor-shell.panels.history] windowed: 5,000 steps draw a screenful of rows, the current one among them, each saying its place", async () => {
    covers("panel:paged.history");
    const h = await mount();
    await h.settle();
    // 4,000 done, 1,000 undone: the current step is row 4,001 of 5,001
    // (the opened document is row 1).
    await withLog(h, longLog(4000, 1000));
    const list = h.root.querySelector<HTMLElement>("[data-history-list]")!;
    expect(list.getAttribute("role")).toBe("list");
    expect(list.getAttribute("aria-label")).toBe("History steps");
    expect(list.getAttribute("data-history-count")).toBe("5001");
    // A bounded number of rows, not five thousand.
    expect(listItems(h).length).toBeLessThan(80);
    expect(stepButtons(h).length).toBeLessThan(80);
    // The spacer still has the whole timeline's height (the scrollbar).
    expect((list.firstElementChild as HTMLElement).style.height).toBe(
      `${5001 * HISTORY_ROW_PX}px`,
    );
    // The current step is drawn, marked, and in the scrolled-to window.
    const current = h.root.querySelector<HTMLButtonElement>(
      '[data-history-step][data-history-state="current"]',
    )!;
    expect(current.textContent).toBe("Step 4000");
    expect(current.getAttribute("aria-current")).toBe("step");
    expect(current.disabled).toBe(false);
    const item = current.closest<HTMLElement>('[role="listitem"]')!;
    expect(item.getAttribute("aria-posinset")).toBe("4001");
    expect(item.getAttribute("aria-setsize")).toBe("5001");
    expect(item.style.top).toBe(`${4000 * HISTORY_ROW_PX}px`);
    const top = list.scrollTop;
    expect(top).toBeGreaterThan(0);
    expect(4000 * HISTORY_ROW_PX).toBeGreaterThanOrEqual(top);
    // Its neighbours on both sides are there; the far ends are not.
    const texts = stepButtons(h).map((b) => b.textContent);
    expect(texts).toContain("Step 3999");
    expect(texts).toContain("Step 4001");
    expect(texts).not.toContain("Step 1");
    expect(texts).not.toContain("Step 5000");
    expect(h.root.querySelector("[data-history-origin]")).toBeNull();
  });

  test("[editor-shell.panels.history] windowed: a drawn row, chosen and confirmed, sends the same jump; the list follows the current step", async () => {
    covers("panel:paged.history");
    const h = await mount();
    await h.settle();
    await withLog(h, longLog(4000, 1000));
    const byText = (text: string) =>
      stepButtons(h).find((b) => b.textContent === text)!;

    // Back to the state after step 3,990: ONE undoTo, of the step after it.
    let mark = h.mark();
    await returnTo(h, byText("Step 3990"));
    expect(h.sent("undoTo", mark)).toHaveLength(1);
    expect(h.sent("undoTo", mark)[0]).toMatchObject({
      payload: { appliedSeq: 3991 },
    });
    expect(h.sent("undo", mark)).toHaveLength(0);

    // Forward: ONE redoTo, of the clicked step.
    mark = h.mark();
    await returnTo(h, byText("Step 4005"));
    expect(h.sent("redoTo", mark)).toHaveLength(1);
    expect(h.sent("redoTo", mark)[0]).toMatchObject({
      payload: { appliedSeq: 4005 },
    });

    // The current step moves far away (an undo to step 10): the list
    // scrolls to it and draws it, still a screenful.
    await withLog(h, longLog(10, 4990));
    const current = h.root.querySelector<HTMLButtonElement>(
      '[data-history-step][data-history-state="current"]',
    )!;
    expect(current.textContent).toBe("Step 10");
    const list = h.root.querySelector<HTMLElement>("[data-history-list]")!;
    expect(list.scrollTop).toBeLessThanOrEqual(10 * HISTORY_ROW_PX);
    expect(listItems(h).length).toBeLessThan(80);
    const texts = stepButtons(h).map((x) => x.textContent);
    expect(texts).toContain("Step 9");
    expect(texts).toContain("Step 11");
    expect(texts).not.toContain("Step 4000");
  });

  test("windowed: Down, Up, Home and End move focus along the rows, drawing the row they reach", async () => {
    covers("panel:paged.history");
    const h = await mount();
    await h.settle();
    await withLog(h, longLog(4000, 1000));
    const current = h.root.querySelector<HTMLButtonElement>(
      '[data-history-state="current"]',
    )!;
    await h.act(() => current.focus());
    const focused = () => document.activeElement?.textContent;
    await h.user.keyboard("{ArrowDown}");
    await h.settle();
    expect(focused()).toBe("Step 4001");
    await h.user.keyboard("{ArrowUp}{ArrowUp}");
    await h.settle();
    expect(focused()).toBe("Step 3999");
    await h.user.keyboard("{End}");
    await h.settle();
    expect(focused()).toBe("Step 5000");
    expect(listItems(h).length).toBeLessThan(80);
    await h.user.keyboard("{Home}");
    await h.settle();
    expect(focused()).toBe("Opened document");
    expect(listItems(h).length).toBeLessThan(80);
  });
});

// Direct Layout 22.07 (Document ▸ History): each step says the story it
// edited, its text and its page (engine ADR 1394's undo entries); typing
// in one story is one burst row that opens into its steps; a row is
// chosen first, which marks the edits a return undoes and brings its page
// into view, and the document moves only on Return here.
describe("History: grouped steps, chosen before they are returned to", () => {
  interface Timeline {
    pages: string[];
    headline: string;
    feature: string;
  }

  const lastStory = async (h: PanelHarness<unknown>) => {
    const stories = (await h.client.collection("stories")) as Array<{
      selfId: string;
    }>;
    return stories.at(-1)!.selfId;
  };

  /** A headline and a feature story over two pages, then six steps: the
   *  feature threaded on to page 2, the headline set at 106 pt leading,
   *  and four typing steps into the headline. */
  async function timeline(h: PanelHarness<unknown>): Promise<Timeline> {
    // A face to set the text in, so it is laid out on its pages.
    await withInter(h);
    await h.mutate({
      op: "insertPage",
      args: { afterPageId: null, masterId: null },
    } as never);
    const all = (await h.client.collection("pages")) as Array<{
      selfId: string;
    }>;
    const [p1, p2] = all.map((p) => p.selfId) as [string, string];
    await h.mutate({
      op: "insertTextFrame",
      args: { pageId: p1, bounds: [40, 40, 240, 560] },
    } as never);
    const headline = await lastStory(h);
    await h.mutate({
      op: "insertText",
      args: { storyId: headline, offset: 0, text: "The shape of paper" },
    } as never);
    await h.mutate({
      op: "insertTextFrame",
      args: { pageId: p1, bounds: [280, 40, 700, 560] },
    } as never);
    const feature = await lastStory(h);
    await h.mutate({
      op: "insertTextFrame",
      args: { pageId: p2, bounds: [40, 40, 700, 560] },
    } as never);
    const second = await lastStory(h);
    await h.mutate({
      op: "insertText",
      args: {
        storyId: feature,
        offset: 0,
        text: "A sheet folded once holds its crease.",
      },
    } as never);
    // Both stories in Inter, the face registered (the harness's client
    // has no default face), so their lines are laid out on the pages.
    for (const [story, length] of [
      [headline, 18],
      [feature, 37],
    ] as const)
      await h.mutate({
        op: "set",
        args: {
          address: `storyRange:${story}@0..${length}`,
          path: "characterFontFamily",
          value: { type: "text", value: "Inter" },
        },
      } as never);
    const [from] = await h.client.frameChain(feature);
    const [to] = await h.client.frameChain(second);
    // The page-2 frame moved a little: a step on the second page, the
    // last before threading.
    await h.mutate({
      op: "moveFrame",
      args: { frameId: to!.frameId, transform: [1, 0, 0, 1, 0, 12] },
    } as never);
    // The six steps after the state the test returns to.
    await h.mutate({
      op: "linkFrames",
      args: { from: from!.frameId, to: to!.frameId },
    } as never);
    await h.mutate({
      op: "set",
      args: {
        address: `storyRange:${headline}@0..18`,
        path: "characterLeading",
        value: { type: "length", value: 106 },
      },
    } as never);
    let at = 18;
    for (const word of [" folded", " once,", " then", " again"]) {
      await h.mutate({
        op: "insertText",
        args: { storyId: headline, offset: at, text: word },
      } as never);
      at += word.length;
    }
    await h.settle();
    return { pages: [p1, p2], headline, feature };
  }

  const stepRow = (h: PanelHarness<unknown>, text: string) =>
    stepButtons(h).find(
      (b) => b.querySelector("[data-history-text]")?.textContent === text,
    );
  const detailOf = (b: Element | undefined) =>
    b?.querySelector("[data-history-detail]")?.textContent ?? "";
  const leadingOf = async (h: PanelHarness<unknown>, headline: string) =>
    (
      (await h.get(`storyRange:${headline}@0..18`, "characterLeading")) as {
        value: number | null;
      }
    ).value;

  test("DL-22.07 — Return to the state before threading and redo all six steps: the story reconnects and the headline returns at 106 pt leading", async () => {
    covers("panel:paged.history");
    const h = await mount();
    const visited: string[] = [];
    pageDoorsOf(h.scope).setPageGoTo((pageId) => {
      visited.push(pageId);
      return true;
    });
    const t = await timeline(h);
    expect((await h.client.frameChain(t.feature)).length).toBe(2);
    expect(await leadingOf(h, t.headline)).toBe(106);

    // The steps are named with their story, text and page; the typing is
    // one burst under today's heading.
    expect(
      [...h.root.querySelectorAll("[data-history-day]")].map(
        (d) => d.textContent,
      ),
    ).toEqual(["Today"]);
    const thread = stepRow(h, "Thread text frames")!;
    expect(thread).toBeDefined();
    expect(detailOf(thread)).toMatch(/p\. 1$/);
    const burst = stepRow(h, "Type “folded once, then again”")!;
    expect(burst.getAttribute("data-history-state")).toBe("current");
    expect(detailOf(burst)).toBe("4 edits · The shape of paper folde… · p. 1");
    // The state before threading: the page-2 frame just moved.
    const before = stepButtons(h)[stepButtons(h).indexOf(thread) - 1]!;
    expect(before.querySelector("[data-history-text]")?.textContent).toBe(
      "Move",
    );
    expect(detailOf(before)).toBe("A sheet folded once hold… · p. 2");

    // Choosing the state before threading moves nothing: it marks the six
    // edits a return undoes, says so and shows the page.
    const mark = h.mark();
    await h.click(before);
    expect(h.sent("undoTo", mark)).toHaveLength(0);
    expect((await h.client.frameChain(t.feature)).length).toBe(2);
    expect(h.root.querySelector("[data-history-note]")?.textContent).toBe(
      "Returning here will undo 6 later edits. You can redo them until the next change.",
    );
    expect(
      [...h.root.querySelectorAll("[data-history-later]")].map(
        (b) => b.querySelector("[data-history-text]")?.textContent,
      ),
    ).toEqual([
      "Thread text frames",
      "Adjust leading",
      "Type “folded once, then again”",
    ]);
    expect(visited).toEqual([t.pages[1]!]);

    // Return here: ONE round trip back; the story is unthreaded and the
    // headline's leading is its own again.
    await h.click(
      h.root.querySelector('[data-cockpit-action="history-return"]')!,
    );
    expect(h.sent("undoTo", mark)).toHaveLength(1);
    expect(h.sent("undo", mark)).toHaveLength(0);
    expect((await h.client.frameChain(t.feature)).length).toBe(1);
    expect(await leadingOf(h, t.headline)).not.toBe(106);
    expect(h.root.querySelector("[data-history-confirm]")).toBeNull();

    // Redo all six: the burst, chosen and confirmed, is ONE redo.
    const last = stepRow(h, "Type “folded once, then again”")!;
    expect(last.getAttribute("data-history-state")).toBe("undone");
    await h.click(last);
    expect(h.root.querySelector("[data-history-note]")?.textContent).toBe(
      "Returning here will redo 6 edits.",
    );
    const redo = h.mark();
    await h.click(
      h.root.querySelector('[data-cockpit-action="history-return"]')!,
    );
    expect(h.sent("redoTo", redo)).toHaveLength(1);
    expect((await h.client.frameChain(t.feature)).length).toBe(2);
    expect(await leadingOf(h, t.headline)).toBe(106);
    expect(
      stepRow(h, "Type “folded once, then again”")?.getAttribute(
        "data-history-state",
      ),
    ).toBe("current");
  });

  test("a burst opens into its single steps, each a state to return to; Cancel leaves the document where it was", async () => {
    covers("panel:paged.history");
    const h = await mount();
    const t = await timeline(h);
    const burst = stepRow(h, "Type “folded once, then again”")!;
    const toggle = h.root.querySelector<HTMLButtonElement>(
      `[data-history-burst-toggle="${burst.getAttribute("data-history-burst")}"]`,
    )!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await h.click(toggle);
    const inside = [
      ...h.root.querySelectorAll<HTMLButtonElement>("[data-history-in-burst]"),
    ];
    expect(inside.map((b) => detailOf(b).split(" · ")[0])).toEqual([
      "“folded”",
      "“once,”",
      "“then”",
      "“again”",
    ]);
    await h.click(inside[1]!);
    expect(h.root.querySelector("[data-history-note]")?.textContent).toBe(
      "Returning here will undo 2 later edits. You can redo them until the next change.",
    );
    const mark = h.mark();
    await h.click(
      h.root.querySelector('[data-cockpit-action="history-cancel"]')!,
    );
    expect(h.root.querySelector("[data-history-confirm]")).toBeNull();
    expect(h.root.querySelector("[data-history-later]")).toBeNull();
    expect(h.mutations(mark)).toEqual([]);
    expect(h.sent("undoTo", mark)).toHaveLength(0);
    expect(await h.client.undoLog().then((l) => l.undoLen)).toBe(
      (await h.client.undoLog()).undo.length,
    );
    expect(await leadingOf(h, t.headline)).toBe(106);
  });

  test("Find an edit or page narrows the steps by their words and their page", async () => {
    covers("panel:paged.history");
    const h = await mount();
    await timeline(h);
    const find = h.root.querySelector<HTMLInputElement>("[data-history-find]")!;
    expect(find.placeholder).toBe("Find an edit or page");
    await h.user.type(find, "thread");
    expect(rows(h).map((r) => r.text)).toEqual(["Thread text frames"]);
    await h.user.clear(find);
    await h.user.type(find, "p. 2");
    expect(rows(h).map((r) => r.text)).toEqual(["Move"]);
    await h.user.clear(find);
    await h.user.type(find, "sheet folded");
    expect(rows(h).map((r) => r.text)).toEqual([
      "Typing",
      "Change character font family",
      "Move",
      "Thread text frames",
    ]);
    await h.user.clear(find);
    await h.user.type(find, "pigment");
    expect(
      h.root.querySelector("[data-history-no-match] [data-no-results-message]")
        ?.textContent,
    ).toBe("No edit or page matches “pigment”.");
  });
});
