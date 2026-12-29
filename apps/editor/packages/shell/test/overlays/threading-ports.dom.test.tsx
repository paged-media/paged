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

// The threading ports of a selected text frame (HT-07, TH-01; editor ADR
// 1260): beside the corner handles, never over them, and a port acts on a
// click, not on a press that slides away.

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { useEffect, type ComponentProps } from "react";

import type {
  CanvasClient,
  ElementGeometryItem,
  Mutation,
} from "@paged-media/client";

import { HANDLE_HIT_PX, handlesOf } from "../../src/overlays/handle-layout";
import { threadingPortsContribution } from "../../src/overlays/threading-ports";
import { CanvasClientProvider } from "../../src/state/canvas-client-context";
import { DocumentProvider } from "../../src/state/document-context";
import {
  SelectionProvider,
  useSelection,
} from "../../src/state/selection-context";
import {
  ThreadingProvider,
  useThreading,
} from "../../src/state/threading-context";

afterEach(cleanup);

const PAGE = { x: 0, y: 0, w: 612, h: 792 };
const QUARTER_TURN = [0, 1, -1, 0, 400, 100];

const frame = (itemTransform: number[] | null): ElementGeometryItem =>
  ({
    id: { kind: "textFrame", id: "t1" },
    pageId: "p1",
    bounds: [100, 100, 160, 220],
    itemTransform,
  }) as unknown as ElementGeometryItem;

const Ports = threadingPortsContribution.render;

async function mount(item: ElementGeometryItem, scale: number) {
  const mutations: Mutation[] = [];
  const client = {
    subscribe: () => () => {},
    onGestureGeometry: () => () => {},
    collection: async () => [],
    mutate: async (m: Mutation) => {
      mutations.push(m);
      return { kind: "mutationApplied" };
    },
  } as unknown as CanvasClient;
  const ref: { threading: ReturnType<typeof useThreading> | null } = {
    threading: null,
  };
  function Seed() {
    const { setElementSelection, setElementGeometry } = useSelection();
    const threading = useThreading();
    useEffect(() => {
      setElementSelection([item.id]);
      setElementGeometry([item]);
    }, [setElementSelection, setElementGeometry]);
    useEffect(() => {
      ref.threading = threading;
    });
    return null;
  }
  const props = {
    camera: { scale, tx: 0, ty: 0, rotation: 0 },
    pageRects: new Map([["p1", PAGE]]),
  } as unknown as ComponentProps<typeof Ports>;
  const view = render(
    <CanvasClientProvider client={client}>
      <DocumentProvider>
        <SelectionProvider>
          <ThreadingProvider>
            <Seed />
            <svg>
              <Ports {...props} />
            </svg>
          </ThreadingProvider>
        </SelectionProvider>
      </DocumentProvider>
    </CanvasClientProvider>,
  );
  await act(async () => {});
  const port = (kind: "in" | "out") =>
    view.container.querySelector<SVGGElement>(`[data-thread-port="${kind}"]`)!;
  return { mutations, threading: () => ref.threading!, port };
}

/** Where a port stands, page pt. */
const placeOf = (el: SVGGElement) =>
  /translate\(([^,]+), ([^)]+)\)/
    .exec(el.getAttribute("transform")!)!
    .slice(1)
    .map(Number);

async function press(
  el: SVGGElement,
  [dx, dy]: [number, number] = [0, 0],
  button = 0,
) {
  const init = { bubbles: true, cancelable: true, pointerId: 1, button };
  const at = (clientX: number, clientY: number) => ({
    ...init,
    clientX,
    clientY,
  });
  await act(async () => {
    el.dispatchEvent(new PointerEvent("pointerdown", at(50, 50)));
    el.dispatchEvent(new PointerEvent("pointerup", at(50 + dx, 50 + dy)));
  });
}

describe("the threading ports", () => {
  test("HT-07: at any zoom, and on a turned frame, no port lies over a handle", async () => {
    for (const transform of [null, QUARTER_TURN])
      for (const scale of [0.25, 1, 4]) {
        const item = frame(transform);
        const { port } = await mount(item, scale);
        const handles = handlesOf(item, scale);
        expect(handles.length).toBeGreaterThan(0);
        for (const kind of ["in", "out"] as const) {
          const box = port(kind).querySelector("rect")!;
          const half = Number(box.getAttribute("width")) / 2;
          const [x, y] = placeOf(port(kind));
          for (const { at } of handles) {
            const apart = Math.max(Math.abs(at[0] - x!), Math.abs(at[1] - y!));
            // Both are squares of screen pixels about their centres.
            expect(apart * scale).toBeGreaterThanOrEqual(
              half + HANDLE_HIT_PX / 2 - 1e-6,
            );
          }
        }
        cleanup();
      }
  });

  test("a click on the out-port loads the thread; a press that slides away or another button does not", async () => {
    const { port, threading, mutations } = await mount(frame(null), 1);
    await press(port("out"), [12, 0]);
    expect(threading().loaded).toBeNull();
    await press(port("out"), [0, 0], 2);
    expect(threading().loaded).toBeNull();
    await press(port("out"), [2, 1]);
    expect(threading().loaded?.sourceFrameId).toBe("t1");
    expect(mutations).toEqual([]);
  });

  test("the in-port breaks a thread on a click only, and is inert without one", async () => {
    const { port, threading, mutations } = await mount(frame(null), 1);
    await press(port("in"));
    expect(mutations).toEqual([]);
    await act(async () =>
      threading().setChainState({
        withPrev: new Set(["t1"]),
        withNext: new Set(),
      }),
    );
    await press(port("in"), [0, 20]);
    expect(mutations).toEqual([]);
    await press(port("in"));
    expect(mutations).toEqual([{ op: "unlinkFrames", args: { frame: "t1" } }]);
  });
});
