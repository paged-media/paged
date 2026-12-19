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

// The chrome regions of an editor profile (docs/composable-editor.md §5.2,
// plan task A2): the whole PagedShell mounted in happy-dom over the real
// engine. Without a profile every region is there, as it always was; a
// region the profile removes renders nothing and reserves no space; a
// profile that keeps only the canvas leaves the document alone on screen.

import {
  act,
  cleanup,
  fireEvent,
  queryAllByRole,
  render,
  type ByRoleMatcher,
} from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { useEffect } from "react";

import { CanvasClient } from "@paged-media/client";
import {
  createEditorScope,
  memoryStorage,
  resolveProfile,
  setEditorStorage,
  setPublicationReadiness,
  setReadinessOpener,
  useRegistries,
  type EditorProfile,
  type EditorScope,
  type ModeContribution,
} from "@paged-media/shell";
import { BUILT_IN_TOOLS } from "@paged-media/tools";

import { EngineWorker, headlessEngine } from "../panels/engine-worker";
import {
  SHELL_BODIES,
  settle,
  TestShell,
  type ShellBody,
} from "../support/test-shell";

const LEFT = "test.left";
const RIGHT = "test.right";
const MODES: ModeContribution[] = [
  {
    id: "design",
    title: "Design",
    icon: "mode-design",
    order: 0,
    slots: { left: LEFT, tabs: [RIGHT] },
  },
  {
    id: "content",
    title: "Content",
    icon: "mode-content",
    order: 1,
    slots: { left: LEFT },
  },
];

afterEach(() => cleanup());

/** The document's history commands, which the canvas app registers: a
 *  header that lists them has buttons to show. */
function HistoryCommands() {
  const { commands } = useRegistries();
  useEffect(() => {
    const off = [
      ["paged.editor.undo", "Undo"],
      ["paged.editor.redo", "Redo"],
    ].map(([id, title]) =>
      commands.register({ id: id!, title: title!, handler: () => {} }),
    );
    return () => {
      for (const registration of off) registration.dispose();
    };
  }, [commands]);
  return null;
}

async function mount(
  profile?: EditorProfile,
  { shell = "legacy", scope }: { shell?: ShellBody; scope?: EditorScope } = {},
) {
  const { worker } = await headlessEngine();
  const engine = new EngineWorker(worker);
  const client = new CanvasClient({
    workerFactory: () => engine as unknown as Worker,
  });
  await client.newBlankDocument(612, 792);
  const resolved = profile ? resolveProfile(profile, {}).profile : undefined;
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(
      <TestShell
        client={client}
        shell={shell}
        scope={scope}
        panels={[
          { id: LEFT, title: "Left", component: () => <p data-test-left /> },
          { id: RIGHT, title: "Right", component: () => <p data-test-right /> },
        ]}
        tools={BUILT_IN_TOOLS}
        modes={MODES}
        panelRail={[{ panelId: RIGHT, icon: "panel-layers", title: "Right" }]}
        regions={resolved?.regions}
        canvasFurniture={resolved?.canvas}
        compactLayout={resolved?.compact ?? null}
      >
        <HistoryCommands />
      </TestShell>,
    );
  });
  await settle();
  const root = view.container;
  return {
    root,
    /** Whether `part` is mounted: a selector, or a role and its name. */
    has: (part: Part) =>
      typeof part === "string"
        ? root.querySelector(part) !== null
        : queryAllByRole(root, part.role, { name: part.name, hidden: true })
            .length > 0,
  };
}

/** A chrome part: a selector, or a role and an accessible name. */
type Part = string | { role: ByRoleMatcher; name: string };

// The cockpit's regions, by role and name where they have one. The mode
// switcher and the panel rail are the cockpit's own (legacy cockpit only,
// CL-3 deletes them with it); the Direct Layout body's regions and their
// aliases are tested in direct-layout.dom.test.tsx.
const CHROME = {
  header: "header",
  menubar: '[role="menubar"]',
  trigger: "[data-command-trigger]",
  contextToolbar: { role: "group", name: "Control bar" },
  toolRail: "[data-tool-rail]",
  panelRail: { role: "toolbar", name: "Panels" },
  modeSwitcher: { role: "toolbar", name: "Workflow mode" },
  titleBar: "[data-doc-title-bar]",
  hRuler: "[data-h-ruler]",
  vRuler: "[data-v-ruler]",
  thumbnails: "[data-thumbnail-rail]",
  left: { role: "complementary", name: "Left panels" },
  right: { role: "complementary", name: "Panels" },
} satisfies Record<string, Part>;

describe("chrome regions", () => {
  test("without a profile every region is there", async () => {
    const shell = await mount();
    for (const [name, selector] of Object.entries(CHROME)) {
      expect({ name, present: shell.has(selector) }).toEqual({
        name,
        present: true,
      });
    }
    expect(shell.has("[data-test-canvas]")).toBe(true);
  });

  test("the full profile is the same editor", async () => {
    const shell = await mount({});
    for (const [name, selector] of Object.entries(CHROME)) {
      expect({ name, present: shell.has(selector) }).toEqual({
        name,
        present: true,
      });
    }
  });

  test("a profile that keeps only the canvas shows the document alone", async () => {
    const shell = await mount({
      regions: {
        header: null,
        menubar: null,
        "context-toolbar": null,
        "tool-rail": null,
        left: null,
        right: null,
        "panel-rail": null,
        "mode-bar": null,
        palette: null,
      },
      canvas: { titleBar: false, rulers: false, thumbnails: false },
    });
    for (const [name, selector] of Object.entries(CHROME)) {
      expect({ name, present: shell.has(selector) }).toEqual({
        name,
        present: false,
      });
    }
    expect(shell.has("[data-test-canvas]")).toBe(true);
    expect(shell.has("[data-paged-viewport]")).toBe(true);
  });

  test("the header stays without its menu bar or search", async () => {
    const shell = await mount({ regions: { menubar: null, palette: null } });
    expect(shell.has(CHROME.header)).toBe(true);
    expect(shell.has(CHROME.menubar)).toBe(false);
    expect(shell.has(CHROME.trigger)).toBe(false);
    expect(shell.has(CHROME.toolRail)).toBe(true);
  });
});

describe("region contents (A3)", () => {
  const triggers = (root: Element) =>
    [...root.querySelectorAll("[data-menu-trigger]")].map((el) =>
      el.getAttribute("data-menu-trigger"),
    );
  const railTools = (root: Element) =>
    [...root.querySelectorAll("[data-tool-slot]")].map((el) =>
      el.getAttribute("data-tool"),
    );

  test("a menu bar list keeps the menus it names, in its order", async () => {
    const shell = await mount({
      regions: { menubar: { items: ["Help", "File"] } },
    });
    expect(triggers(shell.root)).toEqual(["Help", "File"]);
  });

  test("removing a menu from the whole bar keeps the others", async () => {
    const all = triggers((await mount()).root);
    cleanup();
    const shell = await mount({
      adjust: [{ region: "menubar", op: "remove", match: "Help" }],
    });
    expect(triggers(shell.root)).toEqual(all.filter((l) => l !== "Help"));
  });

  test("a tool rail list keeps only the tools it names", async () => {
    const shell = await mount({
      regions: {
        "tool-rail": { items: ["paged.tool.select", "paged.tool.hand"] },
      },
    });
    const shown = railTools(shell.root);
    expect(shown).toContain("paged.tool.select");
    expect(shown).toContain("paged.tool.hand");
    expect(
      shown.filter(
        (id) => id !== "paged.tool.select" && id !== "paged.tool.hand",
      ),
    ).toEqual([]);
  });

  test("a panel rail list drops what it does not name", async () => {
    const shell = await mount({
      regions: { "panel-rail": { items: ["nothing.here"] } },
    });
    expect(shell.has(CHROME.panelRail)).toBe(false);
  });

  test("a header list replaces the right-hand cluster with commands", async () => {
    const shell = await mount({
      regions: {
        header: { items: ["paged.file.exportPdf", "no.such.command"] },
      },
    });
    const buttons = [
      ...shell.root.querySelectorAll("header [data-region-command]"),
    ];
    expect(buttons.map((b) => b.getAttribute("data-region-command"))).toEqual([
      "paged.file.exportPdf",
    ]);
    expect(buttons[0]!.textContent).toBeTruthy();
  });

  test("the actions bar exists only when a profile gives it items", async () => {
    expect((await mount()).has("[data-actions-bar]")).toBe(false);
    cleanup();
    const shell = await mount({
      regions: {
        "actions-bar": {
          items: [
            { kind: "host", id: "price" },
            { kind: "spacer" },
            "paged.file.exportPdf",
          ],
        },
      },
    });
    expect(shell.has("[data-actions-bar]")).toBe(true);
    expect(shell.has('[data-actions-bar] [data-host-component="price"]')).toBe(
      true,
    );
    expect(
      shell.has(
        '[data-actions-bar] [data-region-command="paged.file.exportPdf"]',
      ),
    ).toBe(true);
  });
});

describe("a fill shape on a phone (editor ADR 294)", () => {
  const FILL: EditorProfile = {
    regions: {
      header: { items: ["paged.editor.undo", "paged.editor.redo"] },
      menubar: null,
      "context-toolbar": null,
      "tool-rail": { items: ["paged.tool.select", "paged.tool.hand"] },
      right: null,
      "panel-rail": null,
      "mode-bar": null,
      palette: null,
      form: { items: [RIGHT] },
    },
    canvas: { titleBar: false, rulers: false, thumbnails: false },
    compact: "field-sheet",
  };
  const realWidth = window.innerWidth;
  const setWidth = (px: number) =>
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: px,
    });
  afterEach(() => setWidth(realWidth));

  for (const shell of SHELL_BODIES) {
    test(`${shell}: below 720 px the tool rail gives way and the form is a sheet`, async () => {
      setWidth(390);
      const view = await mount(FILL, { shell });
      expect(view.has(CHROME.toolRail)).toBe(false);
      expect(view.has("[data-header-compact]")).toBe(true);
      expect(view.has('[data-compact-layout="field-sheet"]')).toBe(true);
      expect(view.has("[data-field-sheet] [data-test-right]")).toBe(true);
      expect(view.has("[data-touch-zoom]")).toBe(true);
      const buttons = view.root.querySelectorAll<HTMLElement>(
        "[data-region-command]",
      );
      expect(buttons.length).toBe(2);
      for (const button of buttons)
        expect(parseFloat(button.style.minHeight)).toBeGreaterThanOrEqual(44);
    });

    test(`${shell}: at 720 px and wider it is the desktop fill layout`, async () => {
      setWidth(1024);
      const view = await mount(FILL, { shell });
      expect(view.has(CHROME.toolRail)).toBe(true);
      expect(view.has("[data-header-compact]")).toBe(false);
      expect(view.has("[data-field-sheet]")).toBe(false);
      expect(view.has("[data-form-column] [data-test-right]")).toBe(true);
      expect(view.has("[data-touch-zoom]")).toBe(false);
    });

    test(`${shell}: a form-first profile puts the form before the canvas, and first on a phone with the preview folded away`, async () => {
      const form: EditorProfile = {
        ...FILL,
        regions: { ...FILL.regions, header: null, "tool-rail": null },
        compact: "form-first",
      };
      const order = (root: Element) =>
        [...root.querySelectorAll("[data-form-column], main")].map((el) =>
          el.matches("main") ? "canvas" : "form",
        );
      setWidth(1024);
      const wide = await mount(form, { shell });
      expect(order(wide.root)).toEqual(["form", "canvas"]);
      expect(wide.has("[data-preview-toggle]")).toBe(false);
      cleanup();

      setWidth(390);
      const phone = await mount(form, { shell });
      expect(order(phone.root)).toEqual(["canvas", "form"]);
      const pane = () =>
        phone.root.querySelector<HTMLElement>("[data-preview-pane]")!;
      const toggle = phone.root.querySelector<HTMLButtonElement>(
        "[data-preview-toggle]",
      )!;
      expect(toggle.textContent).toContain("Show preview");
      expect(parseFloat(toggle.style.minHeight)).toBeGreaterThanOrEqual(44);
      expect(pane().style.display).toBe("none");
      fireEvent.click(toggle);
      await settle();
      expect(toggle.getAttribute("aria-expanded")).toBe("true");
      expect(pane().style.display).not.toBe("none");
    });
  }

  test("direct: the canvas stays mounted while the editor crosses the breakpoint", async () => {
    setWidth(1024);
    const view = await mount(FILL, { shell: "direct" });
    const canvas = view.root.querySelector("[data-test-canvas]");
    expect(canvas !== null).toBe(true);
    await act(async () => {
      setWidth(390);
      window.dispatchEvent(new Event("resize"));
    });
    await settle();
    expect(view.has("[data-field-sheet]")).toBe(true);
    expect(view.root.querySelector("[data-test-canvas]") === canvas).toBe(true);
  });

  test("direct: the workspace keeps the width the form was given", async () => {
    setWidth(1600);
    const scope = createEditorScope();
    setEditorStorage(scope, memoryStorage());
    const divider = (root: Element) =>
      root.querySelector<HTMLElement>('[data-dock-splitter="form"]')!;
    const first = await mount(FILL, { shell: "direct", scope });
    expect(divider(first.root).getAttribute("aria-valuenow")).toBe("340");
    fireEvent.keyDown(divider(first.root), { key: "ArrowLeft" });
    await settle();
    expect(divider(first.root).getAttribute("aria-valuenow")).toBe("348");
    // The arrangement is written 300 ms after the last change.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 350));
    });
    cleanup();
    const again = await mount(FILL, { shell: "direct", scope });
    expect(divider(again.root).getAttribute("aria-valuenow")).toBe("348");
    expect(
      again.root.querySelector<HTMLElement>("[data-form-column]")!.style.width,
    ).toBe("348px");
  });
});

describe("the Direct Layout body under a cockpit profile", () => {
  test("a header list that has Undo and Redo is not repeated in the document row", async () => {
    const history = (root: Element) =>
      root.querySelectorAll("[data-dl-history]");
    const full = await mount({}, { shell: "direct" });
    expect(history(full.root).length).toBe(2);
    cleanup();
    const listed = await mount(
      {
        regions: {
          header: { items: ["paged.editor.undo", "paged.editor.redo"] },
        },
      },
      { shell: "direct" },
    );
    expect(history(listed.root).length).toBe(0);
    expect(listed.has('header [data-region-command="paged.editor.undo"]')).toBe(
      true,
    );
  });

  test("a profile without the header has no document row, and one without docks and shelf keeps the page strip", async () => {
    const viewer: EditorProfile = {
      regions: {
        header: null,
        menubar: null,
        "context-toolbar": null,
        left: null,
        right: null,
        "panel-rail": null,
        "mode-bar": null,
      },
      canvas: { titleBar: false, rulers: false, thumbnails: true },
    };
    const view = await mount(viewer, { shell: "direct" });
    expect(view.has('[data-dl-region="document-row"]')).toBe(false);
    expect(view.has(CHROME.thumbnails)).toBe(true);
    cleanup();
    // The full workspace shows the pages in the Pages group and the shelf.
    const full = await mount({}, { shell: "direct" });
    expect(full.has('[data-dl-region="document-row"]')).toBe(true);
    expect(full.has(CHROME.thumbnails)).toBe(false);
  });

  test("the document row shows the publication's readiness beside the save status, and a click opens the contract", async () => {
    const scope = createEditorScope();
    const view = await mount({}, { shell: "direct", scope });
    const badge = () =>
      view.root.querySelector<HTMLElement>(
        '[data-dl-region="document-row"] [data-publication-readiness]',
      );
    expect(badge() === null).toBe(true);
    let opened = 0;
    await act(async () => {
      setReadinessOpener(scope, () => (opened += 1));
      setPublicationReadiness(scope, {
        level: "blocked",
        open: 1,
        details: ["Text is overset"],
        checkedRevision: 3,
        stale: false,
      });
    });
    expect(badge()?.getAttribute("aria-label")).toMatch(/Blocked/);
    expect(badge()?.title).toContain("Text is overset");
    fireEvent.click(badge()!);
    expect(opened).toBe(1);
  });
});
