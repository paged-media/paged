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

// Proof view's badge over the canvas says the page's trim and bleed in the
// editor's unit, with the locale's decimal mark, as the rulers and fields
// show lengths.

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";
import { useEffect, type ReactNode } from "react";

import type { CanvasClient, DocumentHandle } from "@paged-media/client";
import {
  BUILT_IN_LOCALES,
  createStrings,
  StringsProvider,
  type Strings,
  setActiveStrings,
} from "@paged-media/strings";
import {
  createDocumentUnitStore,
  DocumentUnitProvider,
  type LengthUnit,
} from "@paged-media/ui";

import { ProofBadge } from "../../src/cockpit/canvas-frame/ProofBadge";
import { CameraProvider, useCamera } from "../../src/state/camera-context";
import { CanvasClientProvider } from "../../src/state/canvas-client-context";
import {
  DocumentProvider,
  useDocument,
} from "../../src/state/document-context";
import {
  ScreenModeProvider,
  useScreenMode,
} from "../../src/state/screen-mode-context";

afterEach(() => {
  cleanup();
  setActiveStrings(createStrings());
});

// One A4 page with 3 mm of bleed.
const A4: [number, number] = [595.276, 841.89];
const HANDLE = {
  pageIds: ["p1"],
  pageSizesPt: [A4],
} as unknown as DocumentHandle;
const PAGES = [
  {
    selfId: "p1",
    sizePt: A4,
    bleedTopPt: 8.504,
    bleedLeftPt: 8.504,
    bleedBottomPt: 8.504,
    bleedRightPt: 8.504,
  },
];

function Setup({ children }: { children: ReactNode }) {
  const { setCamera, setViewportSize } = useCamera();
  const { setHandle } = useDocument();
  const { setScreenMode } = useScreenMode();
  useEffect(() => {
    setViewportSize([800, 1000]);
    setCamera({ scale: 1, tx: 100, ty: 50 });
    setHandle(HANDLE);
    setScreenMode("preview");
  }, [setCamera, setViewportSize, setHandle, setScreenMode]);
  return <>{children}</>;
}

async function badge(unit: LengthUnit, strings: Strings = createStrings()) {
  const client = {
    setCamera() {},
    subscribe: () => () => {},
    collection: async (c: string) => (c === "pages" ? PAGES : []),
  } as unknown as CanvasClient;
  const store = createDocumentUnitStore(null);
  store.set(unit);
  const view = render(
    <StringsProvider strings={strings}>
      <CanvasClientProvider client={client}>
        <DocumentUnitProvider store={store}>
          <CameraProvider>
            <DocumentProvider>
              <ScreenModeProvider>
                <Setup>
                  <ProofBadge />
                </Setup>
              </ScreenModeProvider>
            </DocumentProvider>
          </CameraProvider>
        </DocumentUnitProvider>
      </CanvasClientProvider>
    </StringsProvider>,
  );
  await act(async () => {});
  await act(async () => {});
  const text = (sel: string) => view.container.querySelector(sel)?.textContent;
  return {
    trim: text("[data-proof-trim-size]"),
    bleed: text("[data-proof-bleed]")?.split(" · ")[0],
  };
}

test("the trim and the bleed are shown in the editor's unit", async () => {
  expect(await badge("mm")).toEqual({
    trim: "Trim 210 × 297 mm",
    bleed: "Bleed 3 mm",
  });
  cleanup();
  expect(await badge("pt")).toEqual({
    trim: "Trim 595.28 × 841.89 pt",
    bleed: "Bleed 8.5 pt",
  });
});

test("they take the locale's decimal mark", async () => {
  expect(await badge("in", createStrings("de", BUILT_IN_LOCALES.de))).toEqual({
    trim: "Endformat 8,268 × 11,693 in",
    bleed: "Anschnitt 0,118 in",
  });
});
