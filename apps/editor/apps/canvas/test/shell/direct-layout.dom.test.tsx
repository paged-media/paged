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

// The Direct Layout workspace (editor ADR 1251; plan SH-1): the whole
// PagedShell in happy-dom over the real engine. Its regions and landmarks,
// its grouped docks (a panel that is not registered is absent, never
// faked), the group header's keyboard, the workspace's own undo, the region
// aliases, the editor's panel placement and the shelf's drawers; and an
// older profile that still names the flag it came with keeps working.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { useEffect } from "react";

import { CanvasClient } from "@paged-media/client";
import {
  cockpitActionsOf,
  createEditorScope,
  memoryStorage,
  resolveProfile,
  setEditorStorage,
  useRegistries,
  WORKSPACE_REDO_COMMAND,
  WORKSPACE_UNDO_COMMAND,
  type EditorProfile,
  type ModeContribution,
  type ShellRegistries,
  type StorageAdapter,
} from "@paged-media/shell";
import { BUILT_IN_TOOLS } from "@paged-media/tools";
import { covers } from "@paged-media/test-kit";

import { EngineWorker, headlessEngine } from "../panels/engine-worker";
import { TestShell } from "../support/test-shell";

const MODES: ModeContribution[] = [
  {
    id: "design",
    title: "Design",
    icon: "panel-canvas",
    order: 0,
    slots: { left: "paged.pages" },
  },
  {
    id: "prepress",
    title: "Prepress",
    icon: "ui-print",
    order: 1,
    slots: { left: "paged.pages" },
  },
];

/** The brief's group members this test registers; the others (Masters,
 *  Library, Text wrap, Data, Find results) are left out to show that a
 *  panel the editor does not have is absent. */
const REGISTERED = [
  "paged.pages",
  "paged.layers",
  "paged.stories",
  "paged.paragraph-styles",
  "paged.paragraph",
  "paged.swatches",
  "paged.color",
  "paged.stroke",
  "paged.preflight",
  "paged.links",
  "test.extra",
];

function Capture({ onRegistries }: { onRegistries(r: ShellRegistries): void }) {
  const registries = useRegistries();
  useEffect(() => {
    onRegistries(registries);
  }, [registries, onRegistries]);
  return null;
}

afterEach(() => cleanup());

const settle = async () => {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
};

async function mount(
  options: {
    features?: Record<string, boolean>;
    profile?: EditorProfile;
    storage?: StorageAdapter;
  } = {},
) {
  const { worker } = await headlessEngine();
  const engine = new EngineWorker(worker);
  const client = new CanvasClient({
    workerFactory: () => engine as unknown as Worker,
  });
  await client.newBlankDocument(612, 792);
  const scope = createEditorScope();
  const storage = options.storage ?? memoryStorage();
  setEditorStorage(scope, storage);
  const resolved = options.profile
    ? resolveProfile(options.profile, {}).profile
    : undefined;
  let registries: ShellRegistries | null = null;
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(
      <TestShell
        client={client}
        scope={scope}
        embedded
        panels={REGISTERED.map((id) => ({
          id,
          title: id === "test.extra" ? "Extra" : id.replace("paged.", ""),
          component: () => <p data-test-panel={id}>{id}</p>,
        }))}
        tools={BUILT_IN_TOOLS}
        modes={MODES}
        regions={resolved?.regions}
        features={options.features}
      >
        <Capture
          onRegistries={(r) => {
            registries = r;
          }}
        />
      </TestShell>,
    );
  });
  await settle();
  const root = view.container;
  return {
    root,
    scope,
    storage,
    registries: () => registries!,
    has: (selector: string) => root.querySelector(selector) !== null,
    q: (selector: string) => root.querySelector<HTMLElement>(selector),
  };
}

/** A tab's panel is on show: its tabpanel is not inside a hidden subtree. */
function shown(el: Element | null, root: Element): boolean {
  for (let n: Element | null = el; n && n !== root; n = n.parentElement) {
    if ((n as HTMLElement).style?.display === "none") return false;
  }
  return el !== null;
}

describe("the flag it came with (removed in 0.93)", () => {
  test("a host profile that still switches it, on or off, gets the workspace", async () => {
    for (const on of [true, false]) {
      const host = await mount({
        features: { "chrome:workspace.directLayout": on },
      });
      expect(host.has('[data-dl-region="document-row"]')).toBe(true);
      expect(host.has("[data-test-canvas]")).toBe(true);
      cleanup();
    }
  });
});

describe("the Direct Layout workspace (SH-1)", () => {
  test("its regions and landmarks", async () => {
    const shell = await mount();
    for (const region of [
      "header",
      "document-row",
      "tool-rail",
      "left-dock",
      "canvas",
      "right-dock",
      "shelf",
    ]) {
      expect({
        region,
        present: shell.has(`[data-dl-region="${region}"]`),
      }).toEqual({
        region,
        present: true,
      });
    }
    expect(shell.q('[data-dl-region="header"]')?.tagName).toBe("HEADER");
    expect(shell.q('[data-dl-region="canvas"]')?.tagName).toBe("MAIN");
    expect(shell.q('[data-dl-region="left-dock"]')?.tagName).toBe("ASIDE");
    expect(shell.q('[data-dl-region="right-dock"]')?.tagName).toBe("ASIDE");
    expect(shell.q('[data-dl-region="shelf"]')?.tagName).toBe("FOOTER");
    expect(
      shell.has('[data-dl-region="document-row"] nav [data-document-chip]'),
    ).toBe(true);
    // The header reuses the editor's one menu bar and opens the palette.
    expect(shell.has('[data-dl-region="header"] [role="menubar"]')).toBe(true);
    expect(shell.has("[data-dl-search]")).toBe(true);
    expect(shell.has("[data-dl-workspace]")).toBe(true);
  });

  test("the groups show the registered panels; a missing one is absent", async () => {
    const shell = await mount();
    const tabs = (group: string) =>
      [
        ...shell.root.querySelectorAll(
          `[data-dl-group="${group}"] [role="tab"]`,
        ),
      ].map((el) => el.getAttribute("data-dl-id"));
    expect(tabs("left.pages")).toEqual(["paged.pages"]);
    expect(tabs("left.layers")).toEqual(["paged.layers", "paged.stories"]);
    expect(tabs("right.styles")).toEqual(["paged.paragraph-styles"]);
    expect(tabs("right.paragraph")).toEqual(["paged.paragraph"]);
    expect(tabs("right.swatches")).toEqual([
      "paged.swatches",
      "paged.color",
      "paged.stroke",
    ]);
    expect(shell.has('[data-dl-id="paged.master-pages"]')).toBe(false);
    expect(shell.has('[data-dl-id="paged.library"]')).toBe(false);
    // A heading list names the panel each group shows (ADR 259), as the
    // group's own name does.
    const groups = [...shell.root.querySelectorAll("[data-dl-group]")];
    expect(
      groups.map((g) => g.querySelector(":scope > h2")?.textContent),
    ).toEqual(groups.map((g) => g.getAttribute("aria-label")!));
    // Contents render through the registry and carry the id.
    const content = shell.q('[data-dl-content][data-dl-id="paged.swatches"]');
    expect(
      content?.querySelector('[data-test-panel="paged.swatches"]'),
    ).not.toBeNull();
    expect(shown(content, shell.root)).toBe(true);
    expect(
      shown(shell.q('[data-dl-content][data-dl-id="paged.color"]'), shell.root),
    ).toBe(false);
  });

  test("the tab strip: arrows, Home and End show a tab; Delete closes; workspace undo restores", async () => {
    covers("command:paged.workspace.undo");
    covers("command:paged.workspace.redo");
    const shell = await mount();
    const tab = (id: string) => shell.q(`[role="tab"][data-dl-id="${id}"]`);
    const strip = tab("paged.swatches")!.parentElement!;
    const key = async (k: string) => {
      await act(async () => {
        fireEvent.keyDown(strip, { key: k });
      });
    };
    tab("paged.swatches")!.focus();
    await key("ArrowRight");
    expect(tab("paged.color")?.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tab("paged.color"));
    await key("End");
    expect(tab("paged.stroke")?.getAttribute("aria-selected")).toBe("true");
    await key("Home");
    expect(tab("paged.swatches")?.getAttribute("aria-selected")).toBe("true");
    await key("Delete");
    expect(tab("paged.swatches")).toBeNull();
    expect(tab("paged.color")?.getAttribute("aria-selected")).toBe("true");
    // The focus moves to the tab shown next, not to the page.
    expect(document.activeElement).toBe(tab("paged.color"));
    // The workspace's own history, not the document's.
    await act(async () => {
      await shell.registries().commands.invoke(WORKSPACE_UNDO_COMMAND);
    });
    expect(tab("paged.swatches")).not.toBeNull();
    await act(async () => {
      await shell.registries().commands.invoke(WORKSPACE_REDO_COMMAND);
    });
    expect(tab("paged.swatches")).toBeNull();
    // Stored after the debounce, as layout model v2.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 350));
    });
    const stored = JSON.parse(shell.storage.getItem("paged.layout.v2")!);
    expect(stored.schemaVersion).toBe(2);
    expect(stored.autoCollapsed).toEqual([]);
  });

  test("the editor's panel placement opens a panel in the groups", async () => {
    covers("setting:paged.layout.v2");
    const shell = await mount();
    await act(async () => {
      cockpitActionsOf(shell.scope).openPanel?.("test.extra");
    });
    const opened = shell.q('[role="tab"][data-dl-id="test.extra"]');
    expect(opened).not.toBeNull();
    expect(opened?.getAttribute("aria-selected")).toBe("true");
    expect(cockpitActionsOf(shell.scope).activeTab?.()).toBe("test.extra");
    // Opened behind the tab on show: the group keeps showing it.
    await act(async () => {
      cockpitActionsOf(shell.scope).openPanel?.("paged.links", {
        activate: false,
      });
    });
    expect(
      shell
        .q('[role="tab"][data-dl-id="paged.links"]')
        ?.getAttribute("aria-selected"),
    ).toBe("false");
    expect(opened?.getAttribute("aria-selected")).toBe("true");
    // One panel in another's place: its tab, no second one.
    const tabs = () =>
      [...document.querySelectorAll("[role='tab'][data-dl-id]")].map((t) =>
        t.getAttribute("data-dl-id"),
      );
    const before = tabs();
    await act(async () => {
      cockpitActionsOf(shell.scope).replaceTab?.(
        "paged.paragraph-styles",
        "test.extra",
      );
    });
    expect(tabs()).toEqual(
      before
        .filter((id) => id !== "test.extra")
        .map((id) => (id === "paged.paragraph-styles" ? "test.extra" : id)),
    );
    await act(async () => {
      cockpitActionsOf(shell.scope).closeTab?.("test.extra");
    });
    expect(shell.has('[role="tab"][data-dl-id="test.extra"]')).toBe(false);
  });

  test("aliases: panel-rail hides the tab strips, mode-bar the shelf", async () => {
    const shell = await mount({
      profile: { regions: { "panel-rail": null, "mode-bar": null } },
    });
    expect(shell.has('[data-dl-region="right-dock"] [role="tablist"]')).toBe(
      false,
    );
    expect(shell.has('[data-dl-content][data-dl-id="paged.swatches"]')).toBe(
      true,
    );
    expect(shell.has('[data-dl-region="shelf"]')).toBe(false);
    cleanup();
    const shelfless = await mount({
      profile: { regions: { shelf: null, "document-row": null } },
    });
    expect(shelfless.has('[data-dl-region="shelf"]')).toBe(false);
    expect(shelfless.has('[data-dl-region="document-row"]')).toBe(false);
    expect(
      shelfless.has('[data-dl-region="right-dock"] [role="tablist"]'),
    ).toBe(true);
  });

  test("the shelf's drawers open upward with their panel; a missing one has no button", async () => {
    const shell = await mount();
    const drawers = [
      ...shell.root.querySelectorAll("[data-dl-shelf-drawer]"),
    ].map((el) => el.getAttribute("data-dl-shelf-drawer"));
    expect(drawers).toEqual(["preflight", "links"]);
    // No layout check has run in this editor: it says so (07.11).
    expect(
      shell.q("[data-dl-preflight]")?.getAttribute("data-dl-preflight"),
    ).toBe("unchecked");
    await act(async () => {
      shell.q('[data-dl-shelf-drawer="links"]')!.click();
    });
    const drawer = shell.q('[data-dl-drawer="links"]');
    expect(
      drawer?.querySelector('[data-test-panel="paged.links"]'),
    ).not.toBeNull();
    await act(async () => {
      fireEvent.keyDown(drawer!, { key: "Escape" });
    });
    expect(shell.has("[data-dl-drawer]")).toBe(false);
  });
});
