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

// The providers at the root of every editor, as the React Compiler compiles
// them (ADR 229): the registry set, the content selection's leading ref, and
// the selection classifiers the menus and the inspector read.

import {
  act,
  cleanup,
  render,
  renderHook,
  waitFor,
} from "@testing-library/react";
import type { PropsWithChildren } from "react";
import { afterEach, describe, expect, test } from "bun:test";

import type {
  CanvasClient,
  ContentSelection,
  ElementId,
} from "@paged-media/client";
import { encodeEnvelope } from "@paged-media/helpers";

import { CanvasClientProvider } from "../../src/state/canvas-client-context";
import {
  ContentSelectionProvider,
  useContentSelection,
} from "../../src/state/content-selection-context";
import {
  createShellRegistries,
  RegistriesProvider,
  useRegistries,
  type ShellRegistries,
} from "../../src/state/registries-context";
import {
  SelectionProvider,
  useSelection,
} from "../../src/state/selection-context";
import {
  useSelectionEditContext,
  useSelectionMetadataOwner,
  useSelectionObjectType,
} from "../../src/state/use-selection-object-type";

afterEach(cleanup);

const altK = () =>
  window.dispatchEvent(
    new KeyboardEvent("keydown", { key: "k", code: "KeyK", altKey: true }),
  );

describe("RegistriesProvider", () => {
  test("one registry set for the provider's life", () => {
    const seen: ShellRegistries[] = [];
    function Probe() {
      seen.push(useRegistries());
      return null;
    }
    const { rerender } = render(
      <RegistriesProvider getEditor={() => null}>
        <Probe />
      </RegistriesProvider>,
    );
    rerender(
      <RegistriesProvider getEditor={() => null}>
        <Probe />
      </RegistriesProvider>,
    );
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(new Set(seen).size).toBe(1);
  });

  test("its keybindings answer window keys while mounted, and stop at unmount", () => {
    let registries: ShellRegistries | null = null;
    function Grab() {
      registries = useRegistries();
      return null;
    }
    const { unmount } = render(
      <RegistriesProvider getEditor={() => null}>
        <Grab />
      </RegistriesProvider>,
    );
    let runs = 0;
    registries!.commands.register({
      id: "t.alt-k",
      title: "Alt K",
      handler: () => {
        runs++;
      },
    });
    registries!.keybindings.register({ key: "alt+k", command: "t.alt-k" });
    altK();
    expect(runs).toBe(1);
    unmount();
    altK();
    expect(runs).toBe(1);
  });

  test("a set built with listen: false answers no key until attached", () => {
    const r = createShellRegistries(() => null, { listen: false });
    let runs = 0;
    r.commands.register({
      id: "t.alt-k",
      title: "Alt K",
      handler: () => {
        runs++;
      },
    });
    r.keybindings.register({ key: "alt+k", command: "t.alt-k" });
    altK();
    expect(runs).toBe(0);
    r.keybindings.attach();
    altK();
    expect(runs).toBe(1);
    r.keybindings.detach();
  });
});

describe("ContentSelectionProvider", () => {
  const client = {
    setSelection: async () => {},
    caretGeometry: async () => null,
    selectionGeometry: async () => [],
  } as unknown as CanvasClient;
  const wrapper = ({ children }: PropsWithChildren) => (
    <CanvasClientProvider client={client}>
      <ContentSelectionProvider>{children}</ContentSelectionProvider>
    </CanvasClientProvider>
  );

  test("the ref leads the render: a listener and the next render read the new selection", () => {
    const sel: ContentSelection = { storyId: "s1", start: 2, end: 2 } as never;
    const heard: Array<ContentSelection | null> = [];
    const rendered: Array<ContentSelection | null> = [];
    const { result } = renderHook(
      () => {
        const ctx = useContentSelection();
        // What a panel reads off the caret reader handed to plugins while
        // it renders (`contentSelectionRef`) is the selection it renders.
        rendered.push(ctx.contentSelectionRef.current);
        return ctx;
      },
      { wrapper },
    );
    const ctx = result.current;
    ctx.subscribeSelection(() => heard.push(ctx.contentSelectionRef.current));
    act(() => ctx.setContentSelection(sel));
    expect(heard).toEqual([sel]);
    expect(result.current.contentSelection).toBe(sel);
    expect(rendered.at(-1)).toBe(sel);
    act(() => result.current.setContentSelection(null));
    expect(result.current.contentSelectionRef.current).toBeNull();
    expect(rendered.at(-1)).toBeNull();
  });
});

// The classifiers read an element's properties through the client; the
// fake answers from a table and counts the reads.
const PLUGIN = "x-paged:test.plugin";
const A = { kind: "rectangle", id: "a" } as ElementId;
const B = { kind: "rectangle", id: "b" } as ElementId;
const W = { kind: "rectangle", id: "w" } as ElementId;

function classifierHarness() {
  let reads = 0;
  const pending: Array<() => void> = [];
  let hold = false;
  const envelope = {
    value: {
      type: "pluginMetadata",
      value: { key: PLUGIN, value: encodeEnvelope({ web: true }) },
    },
  };
  const client = {
    subscribe: () => () => {},
    elementProperties: (el: ElementId) => {
      reads++;
      const answer = {
        entries: (el as { id: string }).id === "w" ? [envelope] : [],
      };
      if (!hold) return Promise.resolve(answer);
      return new Promise((resolve) => pending.push(() => resolve(answer)));
    },
  } as unknown as CanvasClient;
  let registries: ShellRegistries | null = null;
  function Grab({ children }: PropsWithChildren) {
    registries = useRegistries();
    return <>{children}</>;
  }
  const wrapper = ({ children }: PropsWithChildren) => (
    <CanvasClientProvider client={client}>
      <RegistriesProvider getEditor={() => null}>
        <SelectionProvider>
          <Grab>{children}</Grab>
        </SelectionProvider>
      </RegistriesProvider>
    </CanvasClientProvider>
  );
  return {
    wrapper,
    reads: () => reads,
    hold(on: boolean) {
      hold = on;
    },
    release() {
      for (const fn of pending.splice(0)) fn();
    },
    registries: () => registries!,
  };
}

function registerWebFrame(r: ShellRegistries) {
  r.editContexts.register({
    type: "webFrame",
    entry: "doubleClick",
    metadataKey: PLUGIN,
    panelIds: ["test.web"],
    matches: (c: { metadata: unknown }) => c.metadata !== null,
  } as never);
  r.objectTypes.register({
    type: "webFrame",
    editContextType: "webFrame",
    bakedFallback: "rectangle",
    metadataKey: PLUGIN,
    matches: (c: { metadata: unknown }) => c.metadata !== null,
  } as never);
}

describe("useSelectionObjectType", () => {
  test("a single selection the type claims resolves; any other selection drops it at once", async () => {
    const h = classifierHarness();
    const { result } = renderHook(
      () => ({ sel: useSelection(), type: useSelectionObjectType() }),
      { wrapper: h.wrapper },
    );
    registerWebFrame(h.registries());
    act(() => result.current.sel.setElementSelection([W]));
    await waitFor(() =>
      expect(result.current.type?.objectType.type).toBe("webFrame"),
    );
    expect(result.current.type?.editContext?.type).toBe("webFrame");
    // Two items have no type: none, without waiting for anything.
    act(() => result.current.sel.setElementSelection([W, A]));
    expect(result.current.type).toBeNull();
    // A single selection again starts from none, not from the last type.
    h.hold(true);
    act(() => result.current.sel.setElementSelection([W]));
    expect(result.current.type).toBeNull();
    await act(async () => h.release());
    await waitFor(() =>
      expect(result.current.type?.objectType.type).toBe("webFrame"),
    );
  });

  test("an element no type claims answers none; with no type registered nothing is read", async () => {
    const h = classifierHarness();
    const { result } = renderHook(
      () => ({ sel: useSelection(), type: useSelectionObjectType() }),
      { wrapper: h.wrapper },
    );
    act(() => result.current.sel.setElementSelection([A]));
    await act(async () => {});
    expect(result.current.type).toBeNull();
    expect(h.reads()).toBe(0);
    registerWebFrame(h.registries());
    act(() => result.current.sel.setElementSelection([B]));
    await waitFor(() => expect(h.reads()).toBe(1));
    await act(async () => {});
    expect(result.current.type).toBeNull();
  });

  test("a stale answer never replaces a newer selection's", async () => {
    const h = classifierHarness();
    const { result } = renderHook(
      () => ({ sel: useSelection(), type: useSelectionObjectType() }),
      { wrapper: h.wrapper },
    );
    registerWebFrame(h.registries());
    h.hold(true);
    act(() => result.current.sel.setElementSelection([W]));
    act(() => result.current.sel.setElementSelection([A]));
    await act(async () => h.release());
    await act(async () => {});
    expect(result.current.type).toBeNull();
  });
});

describe("useSelectionEditContext", () => {
  test("answers when every selected item enters the same context; an empty selection drops it", async () => {
    const h = classifierHarness();
    const { result } = renderHook(
      () => ({ sel: useSelection(), ctx: useSelectionEditContext() }),
      { wrapper: h.wrapper },
    );
    registerWebFrame(h.registries());
    act(() => result.current.sel.setElementSelection([W]));
    await waitFor(() => expect(result.current.ctx?.type).toBe("webFrame"));
    act(() => result.current.sel.setElementSelection([]));
    expect(result.current.ctx).toBeNull();
    // Mixed: one item enters the context, the other does not.
    act(() => result.current.sel.setElementSelection([W, A]));
    await act(async () => {});
    await act(async () => {});
    expect(result.current.ctx).toBeNull();
  });

  test("with no context registered it answers none without reading", async () => {
    const h = classifierHarness();
    const { result } = renderHook(
      () => ({ sel: useSelection(), ctx: useSelectionEditContext() }),
      { wrapper: h.wrapper },
    );
    act(() => result.current.sel.setElementSelection([W]));
    await act(async () => {});
    expect(result.current.ctx).toBeNull();
    expect(h.reads()).toBe(0);
  });
});

describe("useSelectionMetadataOwner", () => {
  test("the context whose envelope the single selection carries; two items drop it at once", async () => {
    const h = classifierHarness();
    const { result } = renderHook(
      () => ({ sel: useSelection(), owner: useSelectionMetadataOwner() }),
      { wrapper: h.wrapper },
    );
    registerWebFrame(h.registries());
    act(() => result.current.sel.setElementSelection([W]));
    await waitFor(() => expect(result.current.owner?.type).toBe("webFrame"));
    act(() => result.current.sel.setElementSelection([W, A]));
    expect(result.current.owner).toBeNull();
    act(() => result.current.sel.setElementSelection([A]));
    await act(async () => {});
    expect(result.current.owner).toBeNull();
  });
});

describe("the selection's placed geometry", () => {
  test("a page origin read off one selection still places the next selection's pasteboard item", () => {
    const { result } = renderHook(() => useSelection(), {
      wrapper: SelectionProvider,
    });
    // A page-owned item says where its page sits in spread s1.
    act(() =>
      result.current.setElementGeometry([
        {
          id: A,
          pageId: "p1",
          spreadId: "s1",
          pageOrigin: [0, -396],
          bounds: [0, 0, 10, 10],
        },
      ] as never),
    );
    // The next selection is a pasteboard item of s1 (no page): it is
    // placed against p1 with the origin learned before, with no client to
    // ask.
    act(() =>
      result.current.setElementGeometry([
        { id: B, spreadId: "s1", bounds: [-396, -100, -386, -90] },
      ] as never),
    );
    const placed = result.current.placedGeometry[0]!;
    expect(placed.pageId).toBe("p1");
    expect(placed.itemTransform?.[4]).toBe(0);
    expect(placed.itemTransform?.[5]).toBe(396);
  });
});
