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

// What the Direct Layout shell's regions owe a person whatever the window
// (the matrix's defects, kept cheap; the browser's half is
// tests/e2e/direct-layout/matrix): Export ▾ holds the other exports, the
// shelf's and the search entry's controls keep their whole names when their
// words give way, a panel under another tab shows the selection as it is
// when its tab is chosen, and the status names every finding. Two shells on
// one page keep their docks, keys and status apart.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { memo, useEffect } from "react";

import { CanvasClient, type ElementId } from "@paged-media/client";
import {
  createEditorScope,
  memoryStorage,
  PagedShell,
  setEditorStorage,
  useRegistries,
  useSelection,
  type ShellRegistries,
} from "@paged-media/shell";
import { BUILT_IN_TOOLS } from "@paged-media/tools";

import { runLayoutCheck } from "../../src/issues/layout-check";
import { stressDocument } from "../../tests/e2e/direct-layout/matrix/stress-document";
import { EngineWorker, headlessEngine } from "../panels/engine-worker";
import { interBytes } from "../panels/support/checks";

afterEach(() => cleanup());

const settle = async () => {
  for (let i = 0; i < 5; i++)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
};

/** What the Stories panel (the second tab of the Layers group) last read,
 *  render by render. Memoized: it renders when its selection does. */
const read: string[] = [];
const Stories = memo(function Stories() {
  const { elementSelection } = useSelection();
  read.push(elementSelection.map((e) => String(e.id)).join(" "));
  return null;
});

async function mount() {
  read.length = 0;
  const { worker } = await headlessEngine();
  const engine = new EngineWorker(worker);
  const client = new CanvasClient({
    workerFactory: () => engine as unknown as Worker,
  });
  await client.registerFont("Inter", interBytes());
  await client.newBlankDocument(612, 792);
  const scope = createEditorScope();
  setEditorStorage(scope, memoryStorage());
  let registries!: ShellRegistries;
  let select!: (ids: ElementId[]) => void;
  function Capture() {
    const own = useRegistries();
    const { setElementSelection } = useSelection();
    useEffect(() => {
      registries = own;
      select = setElementSelection;
    });
    return null;
  }
  const panel = (id: string, title: string, component = () => <p>{id}</p>) => ({
    id,
    title,
    component,
  });
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(
      <PagedShell
        client={client}
        scope={scope}
        ownsPage={false}
        guardUnload={false}
        panels={[
          panel("paged.pages", "Pages"),
          panel("paged.layers", "Layers"),
          panel("paged.stories", "Stories", () => <Stories />),
          panel("paged.preflight", "Preflight"),
          panel("paged.links", "Links"),
        ]}
        tools={BUILT_IN_TOOLS}
        modes={[
          {
            id: "design",
            title: "Design",
            icon: "panel-canvas",
            order: 0,
            slots: { left: "paged.pages" },
          },
        ]}
        initialMode="design"
        canvasComponent={() => <div />}
        directLayout={{ preview: true, url: true }}
      >
        <Capture />
      </PagedShell>,
    );
  });
  await settle();
  const root = view.container;
  return {
    root,
    client,
    scope,
    registries: () => registries,
    select: (ids: ElementId[]) => act(async () => select(ids)),
    q: (selector: string) => root.querySelector<HTMLElement>(selector),
  };
}

describe("the Direct Layout shell keeps what a person needs in reach", () => {
  test("Export ▾ offers the File menu's other exports and runs the one chosen", async () => {
    const shell = await mount();
    const ran: string[] = [];
    const add = (command: string, path: string, order: number) => {
      shell.registries().commands.register({
        id: command,
        title: command,
        handler: () => void ran.push(command),
      });
      shell.registries().menus.register({
        command,
        path,
        order,
        group: "produce",
      });
    };
    await act(async () => {
      add("test.exportIdml", "File/Export IDML copy…", 51);
      add("test.exportDeck", "File/Other formats/Deck…", 55.1);
    });
    const more = shell.q("[data-dl-export-more]");
    expect(more === null).toBe(false);
    await act(async () => {
      fireEvent.keyDown(more!, { key: "Enter" });
    });
    await settle();
    const items = [...document.querySelectorAll("[data-dl-export-item]")];
    expect(items.map((i) => i.textContent)).toEqual([
      "Export IDML copy…",
      "Deck…",
    ]);
    await act(async () => {
      fireEvent.click(items[1]!);
    });
    expect(ran).toEqual(["test.exportDeck"]);
  });

  test("the shelf's and the search entry's controls carry their whole names as names and as tooltips", async () => {
    const shell = await mount();
    for (const [selector, name] of [
      ['[data-dl-shelf-drawer="preflight"]', "Preflight"],
      ['[data-dl-shelf-drawer="links"]', "Links"],
      ["[data-dl-all-panels]", "All panels"],
      ["[data-dl-search]", "Search commands and panels"],
    ] as const) {
      const el = shell.q(selector);
      expect({ name, tooltip: el?.title }).toEqual({ name, tooltip: name });
      expect(el?.textContent).toContain(name);
    }
  });

  test("a selection made while a panel sat under another tab is the one it reads when its tab is chosen", async () => {
    const shell = await mount();
    const tab = (id: string) => shell.q(`[data-dl-tab="${id}"]`)!;
    expect(tab("paged.layers").getAttribute("aria-selected")).toBe("true");
    await shell.select([{ kind: "rectangle", id: "made-hidden" } as ElementId]);
    await settle();
    const before = read.length;
    await act(async () => {
      fireEvent.click(tab("paged.stories"));
    });
    expect(tab("paged.stories").getAttribute("aria-selected")).toBe("true");
    expect(read.length).toBeGreaterThan(before);
    expect(read.at(-1)).toBe("made-hidden");
  });

  test("the stress document: the status names the missing font and, beside it, the overset story", async () => {
    const shell = await mount();
    await act(async () => {
      await shell.client.loadDocument(
        stressDocument({ pageCount: 2, perPage: 4 }).bytes,
      );
    });
    await settle();
    const pages = (
      await shell.client.collection<{ selfId: string }>("pages")
    ).map((p) => p.selfId);
    await act(async () => {
      await runLayoutCheck(shell.scope, shell.client, pages);
    });
    await settle();
    const status = shell.q("[data-dl-preflight]")!;
    expect(status.dataset.dlPreflight).toBe("error");
    expect(status.textContent).toStartWith("1 error");
    expect(status.title).toContain("Layout checks · 1 error, 1 warning");
  });
});

describe("two Direct Layout shells on one page", () => {
  const key = (target: Element, init: KeyboardEventInit) =>
    act(async () => {
      target.dispatchEvent(
        new KeyboardEvent("keydown", {
          bubbles: true,
          cancelable: true,
          ...init,
        }),
      );
    });

  test("no id is used twice, and every reference stays inside its own shell", async () => {
    const shells = [await mount(), await mount()];
    const ids = [...document.querySelectorAll("[id]")].map((e) => e.id);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
    for (const { root } of shells) {
      const refs = [
        "aria-controls",
        "aria-labelledby",
        "aria-describedby",
      ].flatMap((name) =>
        [...root.querySelectorAll(`[${name}]`)].flatMap((e) =>
          e.getAttribute(name)!.split(/\s+/),
        ),
      );
      expect(refs.length).toBeGreaterThan(0);
      expect(
        refs.filter((id) => {
          const target = document.getElementById(id);
          return target !== null && !root.contains(target);
        }),
      ).toEqual([]);
    }
  });

  test("a drawer, a closed panel and a shortcut belong to the shell they were used in", async () => {
    const [a, b] = [await mount(), await mount()];
    const facts = (shell: typeof a) => ({
      drawer: shell
        .q('[data-dl-shelf-drawer="links"]')!
        .getAttribute("aria-expanded"),
      layers: shell.q('[data-dl-tab="paged.layers"]') !== null,
    });
    const before = facts(b);
    expect(facts(a)).toEqual(before);
    await act(async () => {
      fireEvent.click(a.q('[data-dl-shelf-drawer="links"]')!);
    });
    await act(async () => {
      await a.registries().commands.invoke("paged.panel.hide.paged.layers");
    });
    await settle();
    expect(facts(a)).toEqual({ ...before, drawer: "true", layers: false });
    expect(facts(b)).toEqual(before);

    const ran: string[] = [];
    for (const [name, shell] of [
      ["a", a],
      ["b", b],
    ] as const)
      await act(async () => {
        shell.registries().commands.register({
          id: "test.mark",
          title: "Mark",
          handler: () => void ran.push(name),
        });
        shell
          .registries()
          .keybindings.register({ key: "alt+shift+m", command: "test.mark" });
      });
    const entry = (shell: typeof a) =>
      shell.q("[data-dl-search]") as HTMLButtonElement;
    entry(b).focus();
    await key(entry(b), {
      key: "M",
      code: "KeyM",
      altKey: true,
      shiftKey: true,
    });
    expect(ran).toEqual(["b"]);
  });
});
