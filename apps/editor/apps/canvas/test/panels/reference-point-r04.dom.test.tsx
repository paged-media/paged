/*
 * This file is part of paged (https://paged.media).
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

// Stop-release test R04 (Direct Layout brief, chapter 06), over the real
// engine: resize a 6.8 in frame to 4.8 in about the reference point, once
// through the control bar's W and once through the inspector's (the
// Properties panel's Object section), and both land the same frame. With
// the centre origin and the left edge at 3.555 in, the left edge lands at
// 4.555 in. Then all nine origins, turned, mirrored and with linked
// proportions: the chosen point stays where it was on the page, the width
// is 4.8 in in the frame's own axes, and the bar and the inspector agree
// to the point. One reference point serves both (editor ADR 1254).

import { afterEach, describe, expect, test } from "bun:test";
import { activeStrings } from "@paged-media/strings";
import {
  CatalogRegistryProvider,
  CompositionRenderer,
  leafReadout,
  REFERENCE_ORIGINS,
  referencePointOf,
  setLinkedProportions,
  setReferenceOrigin,
  type ReferenceOrigin,
} from "@paged-media/shell";

import {
  GeometryField,
  LinkControl,
  OriginControl,
} from "../../src/control-bar/geometry";
import { appCatalogRegistry } from "../../src/panels/catalog-registry";
import { objectTransformComposition } from "../../src/panels/geometry/object-transform.composition";
import { richScene, type RichScene } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

type H = PanelHarness<RichScene>;

const IN = 72;
const LEFT = 3.555 * IN;
const TOP = 400;

/** The bar's geometry fields beside the inspector's Object section. */
function BarAndInspector() {
  return (
    <>
      <div data-test-bar="">
        <OriginControl />
        <GeometryField axis="x" />
        <GeometryField axis="y" />
        <GeometryField axis="w" />
        <GeometryField axis="h" />
        <LinkControl />
      </div>
      <CatalogRegistryProvider registry={appCatalogRegistry()}>
        <div data-test-inspector="">
          <CompositionRenderer
            composition={objectTransformComposition(activeStrings())}
          />
        </div>
      </CatalogRegistryProvider>
    </>
  );
}

const barWidth = (h: H) =>
  h.root.querySelector<HTMLInputElement>(
    '[data-test-bar] [data-control-field="w"] input',
  )!;
const inspectorWidth = (h: H) =>
  h.root.querySelector<HTMLInputElement>(
    '[data-test-inspector] input[aria-label="width"]',
  )!;

interface Pose {
  deg: number;
  flipH: boolean;
}

/** The R04 frame: 6.8 × 2 in, its left edge at 3.555 in, in a pose. */
async function setUp(h: H, pose: Pose): Promise<void> {
  const id = h.scene.rect;
  await h.mutate({
    op: "setElementProperty",
    args: {
      elementId: id,
      path: "frameBounds",
      value: {
        type: "bounds",
        value: [TOP, LEFT, TOP + 2 * IN, LEFT + 6.8 * IN],
      },
    },
  } as never);
  if (pose.deg !== 0) {
    await h.mutate({
      op: "setElementProperty",
      args: {
        elementId: id,
        path: "frameRotationAngle",
        value: { type: "length", value: pose.deg },
      },
    } as never);
  }
  if (pose.flipH) {
    await h.mutate({
      op: "setElementProperty",
      args: {
        elementId: id,
        path: "frameFlipH",
        value: { type: "bool", value: true },
      },
    } as never);
  }
  await h.select([id]);
}

interface Placed {
  bounds: [number, number, number, number];
  transform: number[] | null;
}

async function placed(h: H): Promise<Placed> {
  const [g] = await h.client.elementGeometry([h.scene.rect]);
  return {
    bounds: [...g!.bounds] as Placed["bounds"],
    transform: g!.itemTransform ? [...g!.itemTransform] : null,
  };
}

const readout = (p: Placed, origin: ReferenceOrigin) =>
  leafReadout(origin, { bounds: p.bounds, transform: p.transform });

async function undoAll(h: H, steps: number): Promise<void> {
  for (let i = 0; i < steps; i += 1) await h.act(() => h.client.undo());
  await h.settle();
}

/** Resize through one surface and read what landed; then undo it. */
async function resizeThrough(
  h: H,
  field: (h: H) => HTMLInputElement,
  text: string,
): Promise<Placed> {
  await h.typeInto(field(h), text);
  const out = await placed(h);
  await undoAll(h, 1);
  return out;
}

const close = (a: number, b: number, digits = 2) =>
  expect(a).toBeCloseTo(b, digits);

function samePlaced(a: Placed, b: Placed): void {
  a.bounds.forEach((v, i) => close(v, b.bounds[i]!));
  const ta = a.transform ?? [1, 0, 0, 1, 0, 0];
  const tb = b.transform ?? [1, 0, 0, 1, 0, 0];
  ta.forEach((v, i) => close(v, tb[i]!, 4));
}

const mount = () =>
  mountPanel(BarAndInspector, {
    id: "paged.test.r04",
    scene: richScene,
  });

describe("DL-R04 — one reference point: the bar and the inspector resize the same frame the same way", () => {
  test("the centre origin: a 6.8 in frame at 3.555 in resized to 4.8 in has its left edge at 4.555 in, either way", async () => {
    const h = await mount();
    await setUp(h, { deg: 0, flipH: false });
    setReferenceOrigin(referencePointOf(h.scope), 4);
    await h.settle();
    const viaBar = await resizeThrough(h, barWidth, "4.8 in");
    const viaInspector = await resizeThrough(h, inspectorWidth, "4.8 in");
    for (const p of [viaBar, viaInspector]) {
      close(p.bounds[1] / IN, 4.555, 4);
      close((p.bounds[3] - p.bounds[1]) / IN, 4.8, 4);
    }
    samePlaced(viaBar, viaInspector);
    // What one surface typed, the other reads: the committed value, and a
    // draft still being typed (one draft per property and target).
    await h.typeInto(barWidth(h), "4.8 in");
    expect(parseFloat(inspectorWidth(h).value)).toBe(
      parseFloat(barWidth(h).value),
    );
    await h.user.clear(barWidth(h));
    await h.user.type(barWidth(h), "5 in");
    await h.settle();
    expect(inspectorWidth(h).value).toBe("5 in");
  });

  const poses: Array<[string, Pose]> = [
    ["upright", { deg: 0, flipH: false }],
    ["turned 30°", { deg: 30, flipH: false }],
    ["mirrored", { deg: 0, flipH: true }],
    ["turned 120° and mirrored", { deg: 120, flipH: true }],
  ];

  for (const [name, pose] of poses) {
    test(`all nine origins, ${name}: the point stays, the width is 4.8 in, bar and inspector agree`, async () => {
      const h = await mount();
      await setUp(h, pose);
      const before = await placed(h);
      for (const origin of REFERENCE_ORIGINS) {
        setReferenceOrigin(referencePointOf(h.scope), origin);
        await h.settle();
        const want = readout(before, origin);
        const viaBar = await resizeThrough(h, barWidth, "4.8 in");
        const viaInspector = await resizeThrough(h, inspectorWidth, "4.8 in");
        for (const p of [viaBar, viaInspector]) {
          const got = readout(p, origin);
          close(got.x, want.x);
          close(got.y, want.y);
          close(got.width / IN, 4.8, 4);
          close(got.height / IN, 2, 4);
        }
        samePlaced(viaBar, viaInspector);
      }
    });
  }

  test("linked proportions: the height follows, about the chosen point, either way", async () => {
    const h = await mount();
    await setUp(h, { deg: 30, flipH: true });
    const before = await placed(h);
    setLinkedProportions(referencePointOf(h.scope), true);
    for (const origin of [0, 4, 8] as const) {
      setReferenceOrigin(referencePointOf(h.scope), origin);
      await h.settle();
      const want = readout(before, origin);
      const viaBar = await resizeThrough(h, barWidth, "4.8 in");
      const viaInspector = await resizeThrough(h, inspectorWidth, "4.8 in");
      for (const p of [viaBar, viaInspector]) {
        const got = readout(p, origin);
        close(got.x, want.x);
        close(got.y, want.y);
        close(got.width / IN, 4.8, 4);
        close(got.height / IN, (2 * 4.8) / 6.8, 4);
      }
      samePlaced(viaBar, viaInspector);
    }
  });

  test("the bar's grid and the inspector's grid are the same point", async () => {
    const h = await mount();
    await setUp(h, { deg: 0, flipH: false });
    const cells = (scope: string) => [
      ...h.root.querySelectorAll<HTMLButtonElement>(
        `${scope} [role="radiogroup"] [role="radio"]`,
      ),
    ];
    await h.click(cells("[data-test-bar]")[8]!);
    expect(
      cells("[data-test-inspector]")[8]!.getAttribute("aria-checked"),
    ).toBe("true");
    expect(referencePointOf(h.scope).get().origin).toBe(8);
  });
});
