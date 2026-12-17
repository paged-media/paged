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

// The canvas app's own command set (app-commands.ts): each command routes
// to exactly the handler the app binds for it, through the registry, and
// the View toggles flip the module-scope store their overlays read.

import { afterEach, describe, expect, test } from "bun:test";

import { covers, stubGlobal, unstubAllGlobals } from "@paged-media/test-kit";
import {
  createCommandRegistry,
  getViewToggle,
  createEditorScope,
} from "@paged-media/shell";

import {
  buildAppCommands,
  type AppCommandHandlers,
} from "../../src/commands/app-commands";
import { isOpenRecentDialogOpen } from "../../src/panels/review/open-recent-dialog";

type HandlerName = keyof AppCommandHandlers;

function harness() {
  const calls: HandlerName[] = [];
  const handlers = Object.fromEntries(
    (
      [
        "undo",
        "redo",
        "openPdf",
        "saveAsIdml",
        "savePaged",
        "zoomIn",
        "zoomOut",
        "zoom100",
        "zoomFit",
      ] as const
    ).map((name) => [name, () => void calls.push(name)]),
  ) as unknown as AppCommandHandlers;
  const scope = createEditorScope();
  const registry = createCommandRegistry(() => ({ scope }) as never);
  for (const c of buildAppCommands(handlers)) registry.register(c);
  return { calls, registry, scope };
}

afterEach(() => {
  unstubAllGlobals();
});

describe("app commands route to their handler, once", () => {
  const routes: Array<[string, HandlerName]> = [
    ["paged.editor.undo", "undo"],
    ["paged.editor.redo", "redo"],
    ["paged.file.openPdf", "openPdf"],
    ["paged.file.saveAsIdml", "saveAsIdml"],
    ["paged.file.savePaged", "savePaged"],
    ["paged.view.zoomIn", "zoomIn"],
    ["paged.view.zoomOut", "zoomOut"],
    ["paged.view.zoom100", "zoom100"],
    ["paged.view.zoomFit", "zoomFit"],
  ];

  test("each id invokes its own handler and no other", async () => {
    covers(
      "command:paged.editor.undo",
      "command:paged.editor.redo",
      "command:paged.file.openPdf",
      "command:paged.file.saveAsIdml",
      "command:paged.file.savePaged",
      "command:paged.view.zoomIn",
      "command:paged.view.zoomOut",
      "command:paged.view.zoom100",
      "command:paged.view.zoomFit",
    );
    for (const [id, handler] of routes) {
      const { calls, registry } = harness();
      await registry.invoke(id);
      expect({ id, calls }).toEqual({ id, calls: [handler] });
    }
  });

  test("none of them is gated: they run with no document state at all", async () => {
    const { calls, registry } = harness();
    for (const [id] of routes) {
      expect(registry.get(id)?.when).toBeUndefined();
      await registry.invoke(id);
    }
    expect(calls).toHaveLength(routes.length);
  });
});

describe("View toggles flip the store their overlay reads", () => {
  test("text threads, snap to points, heading anchors: each id flips its own flag", async () => {
    covers(
      "command:paged.view.toggleTextThreads",
      "command:paged.view.toggleSnapToPoints",
      "command:paged.view.toggleHeadingAnchors",
    );
    const { registry, scope } = harness();
    const flags = () => ({
      textThreads: getViewToggle(scope, "textThreads"),
      snapToPoints: getViewToggle(scope, "snapToPoints"),
      headingAnchors: getViewToggle(scope, "headingAnchors"),
    });
    const defaults = {
      textThreads: false,
      snapToPoints: true,
      headingAnchors: false,
    };
    expect(flags()).toEqual(defaults);
    await registry.invoke("paged.view.toggleTextThreads");
    expect(flags()).toEqual({ ...defaults, textThreads: true });
    await registry.invoke("paged.view.toggleSnapToPoints");
    expect(flags()).toEqual({
      ...defaults,
      textThreads: true,
      snapToPoints: false,
    });
    await registry.invoke("paged.view.toggleHeadingAnchors");
    expect(flags()).toEqual({
      textThreads: true,
      snapToPoints: false,
      headingAnchors: true,
    });
    // A second press puts each back.
    await registry.invoke("paged.view.toggleTextThreads");
    await registry.invoke("paged.view.toggleSnapToPoints");
    await registry.invoke("paged.view.toggleHeadingAnchors");
    expect(flags()).toEqual(defaults);
  });
});

test("show data markers flips its own flag [editor-shell.data-panel]", async () => {
  covers("command:paged.view.toggleDataMarkers");
  const { registry, scope } = harness();
  expect(getViewToggle(scope, "dataMarkers")).toBe(false);
  await registry.invoke("paged.view.toggleDataMarkers");
  expect(getViewToggle(scope, "dataMarkers")).toBe(true);
  expect(getViewToggle(scope, "textThreads")).toBe(false);
  await registry.invoke("paged.view.toggleDataMarkers");
  expect(getViewToggle(scope, "dataMarkers")).toBe(false);
});

test("show issue markers flips its own flag (editor ADR 1223) [editor-shell.panels.publication-health]", async () => {
  covers("command:paged.view.toggleIssueMarkers");
  const { registry, scope } = harness();
  expect(getViewToggle(scope, "issueMarkers")).toBe(false);
  await registry.invoke("paged.view.toggleIssueMarkers");
  expect(getViewToggle(scope, "issueMarkers")).toBe(true);
  expect(getViewToggle(scope, "dataMarkers")).toBe(false);
  await registry.invoke("paged.view.toggleIssueMarkers");
  expect(getViewToggle(scope, "issueMarkers")).toBe(false);
});

test("X-Ray and the Typography debugger flip their own flags (editor ADRs 1237, 1238) [editor-shell.panels.inspector]", async () => {
  covers(
    "command:paged.view.toggleXray",
    "command:paged.view.toggleTypographyDebugger",
  );
  const { registry, scope } = harness();
  expect(getViewToggle(scope, "xray")).toBe(false);
  await registry.invoke("paged.view.toggleXray");
  expect(getViewToggle(scope, "xray")).toBe(true);
  expect(getViewToggle(scope, "typography")).toBe(false);
  await registry.invoke("paged.view.toggleTypographyDebugger");
  expect(getViewToggle(scope, "typography")).toBe(true);
  await registry.invoke("paged.view.toggleXray");
  expect(getViewToggle(scope, "xray")).toBe(false);
});

test("Open recent… opens its dialog; Close needs an open document (UX audit F-06) [editor-shell.file-intake]", async () => {
  covers("command:paged.file.openRecent", "command:paged.file.close");
  const { registry, scope } = harness();
  expect(isOpenRecentDialogOpen(scope)).toBe(false);
  await registry.invoke("paged.file.openRecent");
  expect(isOpenRecentDialogOpen(scope)).toBe(true);
  // With no document, Close does not apply (the registry refuses it).
  const close = registry.get("paged.file.close")!;
  expect(typeof close.when).toBe("function");
  expect(
    (close.when as (s: unknown) => boolean)({ document: { handle: null } }),
  ).toBe(false);
  expect(
    (close.when as (s: unknown) => boolean)({
      document: { handle: { pageCount: 2 } },
    }),
  ).toBe(true);
});

describe("Help opens the documentation in a new, unlinked tab", () => {
  const openedBy = async (id: string) => {
    const opened: unknown[][] = [];
    stubGlobal("window", {
      open: (...args: unknown[]) => void opened.push(args),
    });
    const { registry, calls } = harness();
    await registry.invoke(id);
    expect(calls).toEqual([]);
    return opened;
  };

  test("Documentation and IDML reference open their sites with noopener", async () => {
    covers("command:paged.help.docs", "command:paged.help.idmlReference");
    expect(await openedBy("paged.help.docs")).toEqual([
      ["https://docs.paged.media/", "_blank", "noopener,noreferrer"],
    ]);
    expect(await openedBy("paged.help.idmlReference")).toEqual([
      ["https://idml.paged.media/", "_blank", "noopener,noreferrer"],
    ]);
  });

  test("Report an issue opens a new-issue form in a new tab", async () => {
    covers("command:paged.help.reportIssue");
    const opened = await openedBy("paged.help.reportIssue");
    expect(opened).toHaveLength(1);
    expect(opened[0][0]).toMatch(
      /^https:\/\/github\.com\/paged-media\/.+\/issues\/new$/,
    );
    expect(opened[0].slice(1)).toEqual(["_blank", "noopener,noreferrer"]);
  });

  // ADR 1218: "Help: …" topics the palette finds by their words.
  test("the Help topics open their pages of the documentation", async () => {
    covers(
      "command:paged.help.topic.scripting",
      "command:paged.help.topic.templates",
      "command:paged.help.topic.plugins",
    );
    expect(await openedBy("paged.help.topic.scripting")).toEqual([
      ["https://docs.paged.media/scripting/", "_blank", "noopener,noreferrer"],
    ]);
    expect(await openedBy("paged.help.topic.templates")).toEqual([
      ["https://docs.paged.media/templates/", "_blank", "noopener,noreferrer"],
    ]);
    expect(await openedBy("paged.help.topic.plugins")).toEqual([
      ["https://docs.paged.media/plugins/", "_blank", "noopener,noreferrer"],
    ]);
  });

  // Finding SH-1 (fixed): the product's code moved into the
  // paged-media/paged monorepo; the pre-monorepo editor repository is
  // archived, so an issue filed there would reach nobody.
  test("SH-1: Report an issue files into the monorepo's tracker", async () => {
    covers("command:paged.help.reportIssue");
    expect(await openedBy("paged.help.reportIssue")).toEqual([
      [
        "https://github.com/paged-media/paged/issues/new",
        "_blank",
        "noopener,noreferrer",
      ],
    ]);
  });
});

describe("ADR 1218 — Help: Keyboard shortcuts and Go to page", () => {
  test("Help: Keyboard shortcuts shows the shortcuts panel", async () => {
    covers("command:paged.help.topic.shortcuts");
    const shown: string[] = [];
    const scope = createEditorScope();
    const registry = createCommandRegistry(() => ({ scope }) as never);
    for (const c of buildAppCommands({
      showPanel: (id: string) => void shown.push(id),
    } as unknown as AppCommandHandlers))
      registry.register(c);
    await registry.invoke("paged.help.topic.shortcuts");
    expect(shown).toEqual(["paged.keyboard-shortcuts"]);
  });

  test("Go to page resolves a page by id, name or position", async () => {
    covers("command:paged.view.goToPage");
    const went: string[] = [];
    const pages = [
      { selfId: "p1", index: 1, name: "i" },
      { selfId: "p2", index: 2, name: "B-1" },
    ];
    const registry = createCommandRegistry(
      () =>
        ({
          document: { handle: { pageCount: 2 } },
          client: { collection: async () => pages },
        }) as never,
    );
    for (const c of buildAppCommands({
      goToPageId: (id: string) => void went.push(id),
    } as unknown as AppCommandHandlers))
      registry.register(c);
    await registry.invoke("paged.view.goToPage", { page: "B-1" });
    await registry.invoke("paged.view.goToPage", { page: "1" });
    await registry.invoke("paged.view.goToPage", { page: "p2" });
    expect(went).toEqual(["p2", "p1", "p2"]);
    await expect(
      registry.invoke("paged.view.goToPage", { page: "9" }),
    ).rejects.toThrow(/notFound/);
  });
});
