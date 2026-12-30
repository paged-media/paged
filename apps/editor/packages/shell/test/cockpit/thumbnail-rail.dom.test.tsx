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

// The page strip under the canvas (ThumbnailRail.tsx): a thumbnail has its
// page's shape and is named by its page number, the ring around the first
// one has room, and the arrows are there while the strip scrolls.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { useEffect, type ReactNode } from "react";
import { afterEach, expect, test } from "bun:test";

import type { CanvasClient, DocumentHandle } from "@paged-media/client";

import {
  ThumbnailRail,
  thumbnailSize,
} from "../../src/cockpit/canvas-frame/ThumbnailRail";
import { CameraProvider } from "../../src/state/camera-context";
import { CanvasClientProvider } from "../../src/state/canvas-client-context";
import {
  DocumentProvider,
  useDocument,
} from "../../src/state/document-context";
import {
  createEditorScope,
  EditorScopeProvider,
} from "../../src/state/editor-scope";
import { SelectionProvider } from "../../src/state/selection-context";

/** A business card, landscape, and a poster page, portrait. */
const HANDLE = {
  docId: "doc",
  pageCount: 2,
  pageIds: ["p1", "p2"],
  pageSizesPt: [
    [241, 156],
    [1191, 1684],
  ],
} as unknown as DocumentHandle;

const client = new Proxy(
  {
    subscribe: () => () => {},
    onGestureGeometry: () => () => {},
    collection: async () => [],
  },
  {
    get: (target, key) =>
      key === "then"
        ? undefined
        : (target[key as keyof typeof target] ?? (async () => null)),
  },
) as unknown as CanvasClient;

function Seed() {
  const { setHandle } = useDocument();
  useEffect(() => setHandle(HANDLE), [setHandle]);
  return null;
}

afterEach(cleanup);

async function mount(end?: ReactNode) {
  await act(async () => {
    render(
      <EditorScopeProvider scope={createEditorScope()}>
        <CanvasClientProvider client={client}>
          <DocumentProvider>
            <CameraProvider>
              <SelectionProvider>
                <Seed />
                <ThumbnailRail end={end} />
              </SelectionProvider>
            </CameraProvider>
          </DocumentProvider>
        </CanvasClientProvider>
      </EditorScopeProvider>,
    );
  });
  return document.querySelector<HTMLElement>("[data-thumbnail-rail]")!;
}

test("a thumbnail keeps its page's shape, inside one box", () => {
  const card = thumbnailSize([241, 156]);
  expect(card.width / card.height).toBeCloseTo(241 / 156, 1);
  expect(card).toEqual({ width: 72, height: 47 });
  expect(thumbnailSize([1191, 1684])).toEqual({ width: 34, height: 48 });
  // A banner is still something to press.
  expect(thumbnailSize([4000, 100])).toEqual({ width: 72, height: 4 });
});

test("pages are named by their numbers, the first one too", async () => {
  const rail = await mount();
  const pages = [...rail.querySelectorAll("[data-thumbnail-spread]")];
  expect(pages.map((p) => p.textContent)).toEqual(["1", "2"]);
  expect(pages.map((p) => p.getAttribute("aria-label"))).toEqual([
    "Page 1",
    "Page 2",
  ]);
});

test("the ring around the first page has room in the strip", async () => {
  const rail = await mount();
  const strip = rail.querySelector<HTMLElement>("[data-thumbnail-strip]")!;
  const ring = rail.querySelector<HTMLElement>("[data-thumbnail-selection]")!;
  const outside = -parseFloat(ring.style.inset);
  expect(outside).toBeGreaterThan(0);
  expect(parseFloat(strip.style.paddingLeft)).toBeGreaterThanOrEqual(outside);
});

test("the arrows are there while the strip scrolls, and each works while there is more that way", async () => {
  const rail = await mount(<i data-end />);
  const strip = rail.querySelector<HTMLElement>("[data-thumbnail-strip]")!;
  const arrows = () =>
    [...rail.querySelectorAll<HTMLButtonElement>("button")].filter((b) =>
      b.getAttribute("aria-label")?.startsWith("Scroll"),
    );
  expect(arrows()).toEqual([]);
  expect(rail.querySelector("[data-end]")).not.toBeNull();

  const size = (name: string, value: number) =>
    Object.defineProperty(strip, name, { configurable: true, value });
  size("scrollWidth", 900);
  size("clientWidth", 300);
  size("scrollLeft", 0);
  act(() => void fireEvent.scroll(strip));
  expect(arrows().map((b) => b.disabled)).toEqual([true, false]);
  size("scrollLeft", 600);
  act(() => void fireEvent.scroll(strip));
  expect(arrows().map((b) => b.disabled)).toEqual([false, true]);
});
