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

// The opening bar (study 09.02; the cancel itself and its late steps are
// the loader's, packages/shell/test/stores/document-load-cancel.test.ts):
// the file, the stage, pages ready of all, the first spread as the preview
// once it is composed, the font alerts that open
// Fonts, and Cancel only while the composition runs.

import { afterEach, describe, expect, test } from "bun:test";
import {
  useDocument,
  useRegistries,
  type LoadingState,
} from "@paged-media/shell";
import { BAR_CONTEXT, ControlBar } from "@paged-media/shell/control-bar-ui";
import type { PageId } from "@paged-media/client";
import { useEffect } from "react";

import { registerHostControls } from "../../src/control-bar/contributions";
import { mountPanel, unmountAll } from "../panels/harness";

afterEach(unmountAll);

let setLoading: (l: LoadingState | null) => void = () => {};
let pageIds: readonly PageId[] = [];

function Bar() {
  const registries = useRegistries();
  useEffect(() => registerHostControls(registries), [registries]);
  const doc = useDocument();
  useEffect(() => {
    setLoading = doc.setLoading;
    pageIds = doc.handle?.pageIds ?? [];
  });
  return <ControlBar width={1680} />;
}

describe("the opening bar", () => {
  test("file, stage, pages, the first spread as preview, font alerts that open Fonts; Cancel while composing only", async () => {
    localStorage.clear();
    const h = await mountPanel(Bar, { id: "paged.test.openingBar" });
    const fonts = h.spyCommand("paged.panel.show.paged.fonts");
    const bar = () =>
      h.root.querySelector<HTMLElement>("[data-paged-control-bar]")!;
    const field = (id: string) =>
      bar().querySelector<HTMLElement>(`[data-control-field="${id}"]`);
    const emptyFields = () =>
      [...bar().querySelectorAll("[data-bar-field]")]
        .filter((el) => el.querySelector("[data-bar-control]:empty"))
        .map((el) => el.textContent);
    const loading: LoadingState = {
      name: "Annual.idml",
      bytes: 1024,
      stage: "geometry",
      pageCount: 96,
      pagesReady: 0,
      fontAlerts: 0,
    };
    await h.act(() => setLoading(loading));
    expect(bar().getAttribute("data-bar-context")).toBe(BAR_CONTEXT.opening);
    expect(field("opening-file")!.textContent).toBe("Annual.idml");
    expect(field("opening-pages")!.textContent).toBe("0 of 96");
    // Nothing composed to look at, no alerts, so neither is there; nothing
    // to cancel before the composition.
    expect(field("opening-preview")).toBeNull();
    // (globals.css hides a field whose control is empty, label and all.)
    expect(emptyFields()).toEqual(["Preview", "Details"]);
    expect(field("opening-font-alerts")).toBeNull();
    expect((field("cancel-open") as HTMLButtonElement).disabled).toBe(true);

    const composing = {
      ...loading,
      stage: "refining",
      provisional: true,
    } as const;
    await h.act(() => setLoading({ ...composing, composedPageIds: [] }));
    expect(field("opening-preview")).toBeNull();
    await h.act(() =>
      setLoading({
        ...composing,
        composedPageIds: [pageIds[0]!],
        pagesReady: 18,
        fontAlerts: 2,
        cancellable: true,
      }),
    );
    expect(field("opening")!.textContent).toBe("Composing 18 of 96");
    expect(field("opening-pages")!.textContent).toBe("18 of 96");
    expect(field("opening-preview")!.textContent).toBe("First spread");
    expect(emptyFields()).toEqual([]);
    expect(field("opening-font-alerts")!.textContent).toBe("2 font alerts");
    expect((field("cancel-open") as HTMLButtonElement).disabled).toBe(false);
    await h.click(field("opening-font-alerts")!);
    expect(fonts.length).toBe(1);
  });
});
