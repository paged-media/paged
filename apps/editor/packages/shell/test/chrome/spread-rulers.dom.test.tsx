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

// The rulers over a facing document (editor ADR 263, amendment 2): zero at
// the spread in view, counting in the unit of Settings, which the corner
// names, and a guide dragged out of one lands where it says, on the page
// the pointer is over.

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { useEffect, type ReactNode } from "react";

import {
  docToViewport,
  type Camera,
  type CanvasClient,
  type DocumentHandle,
  type Mutation,
} from "@paged-media/client";
import { createDocumentUnitStore, DocumentUnitProvider } from "@paged-media/ui";

import { GuideDragController } from "../../src/cockpit/canvas-frame/GuideDragController";
import { HRuler, VRulerStrip } from "../../src/cockpit/canvas-frame/Rulers";
import { CameraProvider, useCamera } from "../../src/state/camera-context";
import { CanvasClientProvider } from "../../src/state/canvas-client-context";
import {
  DocumentProvider,
  useDocument,
} from "../../src/state/document-context";
import {
  GuideDragProvider,
  useGuideDrag,
  type OptimisticGuide,
} from "../../src/state/guide-drag-context";

afterEach(cleanup);

// Page 1 on the right, pages 2 and 3 facing: 720 × 360 pt each (10 × 5 in).
const HANDLE = {
  pageIds: ["p1", "p2", "p3"],
  pageSizesPt: [
    [720, 360],
    [720, 360],
    [720, 360],
  ],
  pageOriginsPt: [
    [720, 0],
    [0, 384],
    [720, 384],
  ],
} as unknown as DocumentHandle;

/** Pages 2–3 in view at 50 %: the spread's left edge at x 20, its top at y 30. */
const SPREAD_2: Camera = { scale: 0.5, tx: 20, ty: 30 - 384 / 2 };

const SPREADS = [
  { selfId: "s1", pageCount: 1, pageIds: ["p1"], guides: [] },
  {
    selfId: "s2",
    pageCount: 2,
    pageIds: ["p2", "p3"],
    guides: [
      { id: "Guide/s2/0", orientation: "vertical", position: 72, pageIndex: 0 },
    ],
  },
];

function Setup({ camera, children }: { camera: Camera; children: ReactNode }) {
  const { setCamera, setViewportSize } = useCamera();
  const { setHandle } = useDocument();
  useEffect(() => {
    setViewportSize([800, 300]);
    setCamera(camera);
    setHandle(HANDLE);
  }, [camera, setCamera, setViewportSize, setHandle]);
  return <>{children}</>;
}

function mount(children: ReactNode, camera = SPREAD_2) {
  const mutations: Mutation[] = [];
  const client = {
    setCamera() {},
    subscribe: () => () => {},
    collection: async (c: string) => (c === "spreads" ? SPREADS : []),
    mutate: async (m: Mutation) => {
      mutations.push(m);
      return { kind: "mutationApplied" };
    },
  } as unknown as CanvasClient;
  const unit = createDocumentUnitStore(null);
  const view = render(
    <CanvasClientProvider client={client}>
      <DocumentUnitProvider store={unit}>
        <CameraProvider>
          <DocumentProvider>
            <GuideDragProvider>
              <Setup camera={camera}>{children}</Setup>
            </GuideDragProvider>
          </DocumentProvider>
        </CameraProvider>
      </DocumentUnitProvider>
    </CanvasClientProvider>,
  );
  return { ...view, mutations, unit };
}

const marks = (container: HTMLElement, ruler: string, side: "left" | "top") =>
  [
    ...container.querySelectorAll<HTMLElement>(
      `[data-${ruler}-ruler] [data-ruler-mark]`,
    ),
  ].map(
    (el) =>
      [Number(el.dataset["rulerMark"]), parseFloat(el.style[side])] as const,
  );

describe("the rulers over a spread", () => {
  test("count from its top left in the display unit, at once when it changes", async () => {
    const { container, unit } = mount(
      <>
        <HRuler />
        <VRulerStrip />
      </>,
    );
    await act(async () => {});
    const corner = () =>
      container.querySelector("[data-ruler-corner]")!.textContent;
    expect(corner()).toBe("pt");
    const at = (list: ReturnType<typeof marks>, v: number) =>
      list.filter(([value]) => value === v).map(([, px]) => px);
    expect(at(marks(container, "h", "left"), 0)).toEqual([20]);
    expect(at(marks(container, "v", "top"), 0)).toEqual([30]);

    await act(async () => unit.set("in"));
    expect(corner()).toBe("in");
    const h = marks(container, "h", "left");
    // The spine is ten inches from the left page's edge, page 3's right
    // edge twenty.
    expect(at(h, 0)).toEqual([20]);
    expect(at(h, 10)).toEqual([380]);
    expect(at(h, 20)).toEqual([740]);
    expect(at(marks(container, "v", "top"), 2)).toEqual([30 + 72]);
  });

  test("the vertical one starts again at every spread in view", async () => {
    // Both spreads in view: page 1 from y 10, pages 2–3 from y 106.
    const { container } = mount(<VRulerStrip />, {
      scale: 0.25,
      tx: 0,
      ty: 10,
    });
    await act(async () => {});
    const zeros = marks(container, "v", "top").filter(([v]) => v === 0);
    expect(zeros.map(([, px]) => px)).toEqual([10, 106]);
  });
});

describe("a guide on a spread", () => {
  async function during(
    begin: (gd: ReturnType<typeof useGuideDrag>) => void,
    events: readonly Event[],
    camera?: Camera,
  ) {
    const ref: { gd: ReturnType<typeof useGuideDrag> | null } = { gd: null };
    function Probe() {
      const gd = useGuideDrag();
      useEffect(() => {
        ref.gd = gd;
      });
      return <div data-paged-viewport="" />;
    }
    const view = mount(
      <>
        <Probe />
        <GuideDragController />
      </>,
      camera,
    );
    await act(async () => {});
    await act(async () => view.unit.set("in"));
    await act(async () => begin(ref.gd!));
    for (const event of events)
      await act(async () => {
        window.dispatchEvent(event);
      });
    return { mutations: view.mutations, drag: () => ref.gd!.drag };
  }

  const pointer = (
    type: string,
    clientX: number,
    clientY: number,
    pointerId = 1,
  ) => new PointerEvent(type, { clientX, clientY, pointerId });

  const drag = async (
    begin: (gd: ReturnType<typeof useGuideDrag>) => void,
    x: number,
    y: number,
  ) =>
    (
      await during(begin, [
        pointer("pointermove", x, y),
        pointer("pointerup", x, y),
      ])
    ).mutations;

  test("dropped on the right page is that page's, at the ruler's place", async () => {
    // 12 in and a bit across the spread: 2 in into page 3.
    const x = 20 + (12 * 72 + 1) / 2;
    expect(await drag((gd) => gd.beginCreate("vertical"), x, 100)).toEqual([
      {
        op: "insertGuide",
        args: {
          spreadId: "s2",
          pageIndex: 1,
          orientation: "vertical",
          position: 144,
        },
      },
    ]);
  });

  const placed: OptimisticGuide = {
    id: "Guide/s2/0",
    spreadId: "s2",
    orientation: "vertical",
    pageId: "p2" as OptimisticGuide["pageId"],
    position: 72,
  };

  test("moved over the spine changes pages in one step", async () => {
    const x = 20 + (11 * 72 - 1) / 2;
    expect(await drag((gd) => gd.beginMove(placed), x, 100)).toEqual([
      {
        op: "batch",
        args: {
          label: "Move guide",
          ops: [
            {
              op: "insertGuide",
              args: {
                spreadId: "s2",
                pageIndex: 1,
                orientation: "vertical",
                position: 72,
              },
            },
            { op: "deleteGuide", args: { guideId: "Guide/s2/0" } },
          ],
        },
      },
    ]);
  });

  test("in a turned view it lands under the pointer", async () => {
    // The view a quarter turn round: the guide is drawn across the screen.
    const turned: Camera = {
      scale: 0.5,
      tx: 700,
      ty: 40,
      rotation: Math.PI / 2,
    };
    const [x, y] = docToViewport(turned, 720 + 145, 384 + 100);
    const { mutations } = await during(
      (gd) => gd.beginCreate("vertical"),
      [pointer("pointermove", x, y), pointer("pointerup", x, y)],
      turned,
    );
    expect(mutations).toEqual([
      {
        op: "insertGuide",
        args: {
          spreadId: "s2",
          pageIndex: 1,
          orientation: "vertical",
          position: 144,
        },
      },
    ]);
  });

  // Editor ADR 1260: the guide at 1 in is drawn at x 56.
  const PRESS = { pointerId: 1, client: [58, 100] as [number, number] };

  test("a click on a placed guide, or a press that trembles, leaves it alone", async () => {
    const { mutations, drag: held } = await during(
      (gd) => gd.beginMove(placed, "page", PRESS),
      [
        pointer("pointermove", 60, 101),
        pointer("pointermove", 61, 100),
        pointer("pointerup", 61, 100),
      ],
    );
    expect(mutations).toEqual([]);
    expect(held()).toBeNull();
  });

  test("a guide taken beside its line keeps that distance", async () => {
    // 72 pt to the right of the press; the press was 2 px off the line.
    const { mutations } = await during(
      (gd) => gd.beginMove(placed, "page", PRESS),
      [pointer("pointermove", 94, 100), pointer("pointerup", 94, 100)],
    );
    expect(mutations).toEqual([
      { op: "moveGuide", args: { guideId: "Guide/s2/0", position: 144 } },
    ]);
  });

  test("another pointer moves nothing and ends nothing; a cancelled one drops the drag", async () => {
    const { mutations, drag: held } = await during(
      (gd) => gd.beginMove(placed, "page", PRESS),
      [
        pointer("pointermove", 94, 100),
        pointer("pointermove", 300, 100, 2),
        pointer("pointerup", 300, 100, 2),
        pointer("pointercancel", 94, 100),
        pointer("pointerup", 94, 100),
      ],
    );
    expect(mutations).toEqual([]);
    expect(held()).toBeNull();
  });
});
