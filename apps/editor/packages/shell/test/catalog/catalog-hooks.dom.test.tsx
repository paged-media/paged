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

// The catalog's resolving hooks, over a fake object model and binding
// registry: what each shows when its source goes away, and what a new
// target starts from (ADR 229: these are set while rendering, not from an
// effect).

import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  waitFor,
} from "@testing-library/react";
import type { PropsWithChildren } from "react";
import { afterEach, describe, expect, test } from "bun:test";

import type {
  CanvasClient,
  DocumentHandle,
  ElementId,
} from "@paged-media/client";

import {
  BindingProviderProvider,
  useActiveBindingProviders,
  useProviderProperty,
  type ShellActiveBindingProvider,
  type ShellBindingProviderHost,
} from "../../src/catalog/binding-providers";
import {
  ObjectModelProvider,
  useObjectProperty,
} from "../../src/catalog/object-model";
import type {
  ShellObjectModelHost,
  ShellObjectValue,
  ShellPropertySchema,
} from "../../src/catalog/object-model-types";
import { useFieldTargets } from "../../src/catalog/object-property-field";
import { PropertyField } from "../../src/catalog/property-field";
import { useBindings } from "../../src/catalog/binding-hook";
import { useDocumentStats } from "../../src/catalog/use-collection";
import { CanvasClientProvider } from "../../src/state/canvas-client-context";
import { ContentSelectionProvider } from "../../src/state/content-selection-context";
import {
  DocumentProvider,
  useDocument,
} from "../../src/state/document-context";
import {
  SelectionProvider,
  useSelection,
} from "../../src/state/selection-context";

afterEach(cleanup);

const client = {
  subscribe: () => () => {},
  setSelection: async () => {},
  caretGeometry: async () => null,
  selectionGeometry: async () => [],
} as unknown as CanvasClient;

/** A provider registry whose active stack and answers a test sets. */
function fakeProviders() {
  let active: ShellActiveBindingProvider[] = [];
  const listeners = new Set<() => void>();
  const host = {
    activeProviders: () => [...active],
    onDidChange(l: () => void) {
      listeners.add(l);
      return { dispose: () => listeners.delete(l) };
    },
    readProperty: async () => ({
      resolved: true,
      provider: "test.plugin",
      read: { kind: "value", value: { type: "text", value: "provided" } },
    }),
    writeProperty: async () => ({ handled: false }),
    readCollection: async () => ({ resolved: false }),
    applyMutation: async () => ({ handled: false }),
  } as unknown as ShellBindingProviderHost;
  return {
    host,
    activate(next: ShellActiveBindingProvider[]) {
      active = next;
      for (const l of [...listeners]) l();
    },
  };
}

/** An object model over a value table; `refuse` makes writes fail. */
function fakeModel(rows: ShellPropertySchema[]) {
  const values = new Map<string, unknown>();
  const listeners = new Set<
    (e: { addresses: readonly string[]; origin: string }) => void
  >();
  let refuse = false;
  const changed = (address: string) => {
    for (const l of [...listeners]) l({ addresses: [address], origin: "t" });
  };
  const model: ShellObjectModelHost = {
    addressOf: (id) => `frame:${(id as { id: string }).id}`,
    objects: {
      query: async () => [],
      get: async (address, path): Promise<ShellObjectValue> => {
        const v = values.get(`${address} ${path}`);
        return v === undefined
          ? { kind: "absent" }
          : { kind: "value", value: v };
      },
      set: async (address, path, value) => {
        if (refuse)
          return { applied: false, undoSteps: 0, code: "denied", reason: "no" };
        values.set(`${address} ${path}`, value);
        changed(address);
        return { applied: true, undoSteps: 1 };
      },
      batch: async () => ({ applied: true, undoSteps: 1 }),
      schema: async () => rows,
      commands: async () => [],
      invoke: async () => null,
      onDidChange(l) {
        listeners.add(l);
        return { dispose: () => listeners.delete(l) };
      },
    },
  };
  return {
    model,
    put(address: string, path: string, value: unknown) {
      values.set(`${address} ${path}`, value);
      changed(address);
    },
    refuse(on: boolean) {
      refuse = on;
    },
  };
}

function shell(
  model: ShellObjectModelHost | null,
  host: ShellBindingProviderHost | null = null,
) {
  return ({ children }: PropsWithChildren) => (
    <CanvasClientProvider client={client}>
      <ContentSelectionProvider>
        <SelectionProvider>
          <BindingProviderProvider host={host}>
            <ObjectModelProvider host={model}>{children}</ObjectModelProvider>
          </BindingProviderProvider>
        </SelectionProvider>
      </ContentSelectionProvider>
    </CanvasClientProvider>
  );
}

describe("useActiveBindingProviders", () => {
  test("is the registry's active stack at every render, and follows its changes", () => {
    const p = fakeProviders();
    const entry: ShellActiveBindingProvider = {
      plugin: "test.plugin",
      contextType: "sheet",
      elementId: null,
      provides: { paths: ["frameFillColor"] },
    };
    p.activate([entry]);
    const { result } = renderHook(() => useActiveBindingProviders(), {
      wrapper: shell(null, p.host),
    });
    // The first render already has it: there is no empty first pass.
    expect(result.current).toEqual([entry]);
    act(() => p.activate([]));
    expect(result.current).toEqual([]);
  });

  test("no registry: none", () => {
    const { result } = renderHook(() => useActiveBindingProviders(), {
      wrapper: shell(null, null),
    });
    expect(result.current).toEqual([]);
  });
});

describe("useProviderProperty", () => {
  test("a target the provider answers, then no target: core at once", async () => {
    const p = fakeProviders();
    const { result, rerender } = renderHook(
      ({ target }: { target: { kind: "selection" } | null }) =>
        useProviderProperty("frameFillColor", target as never),
      {
        wrapper: shell(null, p.host),
        initialProps: { target: { kind: "selection" } },
      },
    );
    await waitFor(() => expect(result.current.source).toBe("provider"));
    rerender({ target: null });
    expect(result.current.source).toBe("core");
  });
});

const NOTE: ShellPropertySchema = { path: "note", type: { kind: "text" } };

describe("useObjectProperty", () => {
  test("a refused write's error is the targets' and path's: other targets start without it", async () => {
    const m = fakeModel([NOTE]);
    m.put("frame:a", "note", "a");
    m.put("frame:b", "note", "b");
    m.refuse(true);
    const { result, rerender } = renderHook(
      ({ targets }: { targets: string[] }) =>
        useObjectProperty({ path: "note", targets }),
      { wrapper: shell(m.model), initialProps: { targets: ["frame:a"] } },
    );
    await waitFor(() =>
      expect(result.current.state).toEqual({ state: "value", value: "a" }),
    );
    await act(async () => {
      await result.current.commit!("x");
    });
    expect(result.current.error).toBe("denied: no");
    rerender({ targets: ["frame:b"] });
    expect(result.current.error).toBeNull();
  });

  test("no target: none, and nothing bound", async () => {
    const m = fakeModel([NOTE]);
    m.put("frame:a", "note", "hello");
    const { result, rerender } = renderHook(
      ({ targets }: { targets: string[] }) =>
        useObjectProperty({ path: "note", targets }),
      { wrapper: shell(m.model), initialProps: { targets: ["frame:a"] } },
    );
    await waitFor(() =>
      expect(result.current.state).toEqual({ state: "value", value: "hello" }),
    );
    expect(result.current.targets.length).toBe(1);
    rerender({ targets: [] });
    expect(result.current.state).toEqual({ state: "none" });
    expect(result.current.targets).toEqual([]);
    expect(result.current.bound).toBe(false);
  });

  test("no model: no schema row", async () => {
    const m = fakeModel([NOTE]);
    let model: ShellObjectModelHost | null = m.model;
    function Wrapper({ children }: PropsWithChildren) {
      return shell(model)({ children });
    }
    const { result, rerender } = renderHook(
      () => useObjectProperty({ path: "note", targets: ["frame:a"] }),
      { wrapper: Wrapper },
    );
    await waitFor(() => expect(result.current.row).toEqual(NOTE));
    model = null;
    rerender();
    expect(result.current.row).toBeNull();
    expect(result.current.state).toEqual({ state: "none" });
  });
});

describe("useFieldTargets", () => {
  test("a published binding's addresses, then a fixed address: the binding's go", async () => {
    const m = fakeModel([NOTE]);
    const bindings = {
      get: (name: string) =>
        name === "picked" ? ["layer:1", "layer:2"] : null,
      onDidChange: () => ({ dispose() {} }),
    };
    const { result, rerender } = renderHook(
      ({ address }: { address: unknown }) =>
        useFieldTargets(address as never, undefined, bindings as never),
      {
        wrapper: shell(m.model),
        initialProps: { address: { bind: "picked" } as unknown },
      },
    );
    expect(result.current.targets).toEqual(["layer:1", "layer:2"]);
    rerender({ address: { addresses: ["doc"] } });
    expect(result.current.targets).toEqual(["doc"]);
    // Back to a published binding that names nothing: no address, not the
    // ones it had before.
    rerender({ address: { bind: "other" } });
    expect(result.current.targets).toEqual([]);
  });
});

describe("PropertyField's text draft", () => {
  test("a new value shown under an unsent draft keeps the draft until the person chooses (Direct Layout §32, Conflicting change)", async () => {
    const m = fakeModel([NOTE]);
    m.put("frame:a", "note", "first");
    const writes: unknown[] = [];
    const set = m.model.objects.set;
    m.model.objects.set = (address, path, value) => {
      writes.push(value);
      return set(address, path, value);
    };
    const { container } = render(
      <PropertyField path="note" targets={["frame:a"]} />,
      { wrapper: shell(m.model) },
    );
    const input = () =>
      container.querySelector("input") as HTMLInputElement | null;
    await waitFor(() => expect(input()?.value).toBe("first"));
    fireEvent.change(input()!, { target: { value: "typed, not sent" } });
    expect(input()!.value).toBe("typed, not sent");
    await act(async () => m.put("frame:a", "note", "second"));
    // The draft stays; the incoming value is offered beside it.
    const take = await waitFor(() => {
      const b = container.querySelector<HTMLButtonElement>(
        "[data-conflict-take-incoming]",
      );
      expect(b).not.toBeNull();
      return b!;
    });
    expect(input()!.value).toBe("typed, not sent");
    expect(take.textContent).toBe("Keep second");
    // Taking the incoming value drops the draft and writes nothing.
    fireEvent.click(take);
    await waitFor(() => expect(input()!.value).toBe("second"));
    expect(writes).toEqual([]);
  });
});

describe("useBindings", () => {
  test("nothing selected drops the values: the next selection starts from none", async () => {
    let hold = false;
    const pending: Array<() => void> = [];
    const fill = (id: ElementId) => ({
      entries: [
        {
          path: "frameFillColor",
          value: { type: "text", value: (id as { id: string }).id },
        },
      ],
    });
    const reading = {
      ...client,
      elementProperties: (id: ElementId) =>
        hold
          ? new Promise((resolve) => pending.push(() => resolve(fill(id))))
          : Promise.resolve(fill(id)),
    } as unknown as CanvasClient;
    const A = { kind: "rectangle", id: "a" } as ElementId;
    const BINDINGS = {
      value: {
        kind: "selectionProperty",
        path: "frameFillColor",
        scope: "element",
      },
    } as never;
    const { result } = renderHook(
      () => ({ sel: useSelection(), b: useBindings(BINDINGS) }),
      {
        wrapper: ({ children }: PropsWithChildren) => (
          <CanvasClientProvider client={reading}>
            <ContentSelectionProvider>
              <SelectionProvider>{children}</SelectionProvider>
            </ContentSelectionProvider>
          </CanvasClientProvider>
        ),
      },
    );
    act(() => result.current.sel.setElementSelection([A]));
    await waitFor(() =>
      expect(result.current.b.value!.value).toEqual({
        type: "text",
        value: "a",
      } as never),
    );
    act(() => result.current.sel.setElementSelection([]));
    expect(result.current.b.value!.state).toBe("none");
    hold = true;
    act(() => result.current.sel.setElementSelection([A]));
    // The same object again: no value until it is read again.
    expect(result.current.b.value!.value).toBeNull();
    await act(async () => {
      for (const fn of pending.splice(0)) fn();
    });
    await waitFor(() =>
      expect(result.current.b.value!.value).toEqual({
        type: "text",
        value: "a",
      } as never),
    );
  });
});

describe("useDocumentStats", () => {
  test("a new handle brings its load's counts", () => {
    const counting = {
      ...client,
      documentStats: async () => null,
    } as unknown as CanvasClient;
    const { result } = renderHook(
      () => ({ doc: useDocument(), stats: useDocumentStats() }),
      {
        wrapper: ({ children }: PropsWithChildren) => (
          <CanvasClientProvider client={counting}>
            <DocumentProvider>{children}</DocumentProvider>
          </CanvasClientProvider>
        ),
      },
    );
    expect(result.current.stats).toBeNull();
    const stats = { pages: 3 } as never;
    act(() =>
      result.current.doc.setHandle({
        docId: "d1",
        stats,
      } as unknown as DocumentHandle),
    );
    expect(result.current.stats).toBe(stats);
    const next = { pages: 5 } as never;
    act(() =>
      result.current.doc.setHandle({
        docId: "d2",
        stats: next,
      } as unknown as DocumentHandle),
    );
    expect(result.current.stats).toBe(next);
  });
});
