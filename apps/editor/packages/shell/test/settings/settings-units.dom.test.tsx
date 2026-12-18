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

// Settings ▸ Units and measurement (Direct Layout ST, the brief's 12.13):
// the unit is this browser's, for every publication; only the displayed
// measurements change. Two publications in one editor (an A4 and a
// Letter): switched from millimetres to inches, both read in inches, the
// A4 still measures 210 × 297 mm, type sizes stay in points, and nothing
// is sent to the document.

import { act, render } from "@testing-library/react";
import { useEffect, type ReactNode } from "react";
import { describe, expect, test } from "bun:test";

import type { CanvasClient, DocumentHandle } from "@paged-media/client";
import { formatLengthPair, useDocumentUnit } from "@paged-media/ui";

import { CanvasClientProvider } from "../../src/state/canvas-client-context";
import {
  DocumentProvider,
  useDocument,
} from "../../src/state/document-context";
import { EditorDocumentUnitProvider } from "../../src/state/document-unit";
import { createEditorScope } from "../../src/state/editor-scope";
import { setEditorStorage } from "../../src/state/storage";
import { Editor, installSettingsHarness, need, open } from "./settings-harness";

installSettingsHarness();

const A4 = {
  docId: "a4",
  pageIds: ["a1"],
  pageSizesPt: [[595.276, 841.89]],
} as unknown as DocumentHandle;
const LETTER = {
  docId: "letter",
  pageIds: ["l1"],
  pageSizesPt: [[612, 792]],
} as unknown as DocumentHandle;

let setHandle: ((h: DocumentHandle) => void) | null = null;

/** The open publication's page, as a geometry field shows it. */
function PageSize() {
  const doc = useDocument();
  const unit = useDocumentUnit();
  useEffect(() => {
    setHandle = doc.setHandle;
  });
  const size = doc.handle?.pageSizesPt[0];
  return (
    <output data-page-size={doc.handle?.docId ?? ""}>
      {size ? formatLengthPair(size[0], size[1], unit) : ""}
    </output>
  );
}

describe("Settings ▸ Units and measurement", () => {
  test("DL-12.13 — switched from millimetres to inches, another publication and the first both read in inches; A4 still measures 210 × 297 mm and a 112 pt type size stays 112 pt", async () => {
    const scope = createEditorScope();
    setEditorStorage(scope, localStorage);
    const sent: unknown[] = [];
    const client = {
      subscribe: () => () => {},
      onSaved: () => () => {},
      mutate: async (m: unknown) => {
        sent.push(m);
        return { kind: "ok" };
      },
    } as unknown as CanvasClient;
    render(
      <Editor
        scope={scope}
        around={(inner: ReactNode) => (
          <CanvasClientProvider client={client}>
            <DocumentProvider>
              <EditorDocumentUnitProvider>{inner}</EditorDocumentUnitProvider>
            </DocumentProvider>
          </CanvasClientProvider>
        )}
      >
        <PageSize />
      </Editor>,
    );
    const show = (handle: DocumentHandle) => act(() => setHandle!(handle));
    const page = () => need("[data-page-size]").textContent;
    show(A4);

    await open(scope, { page: "units" });
    act(() =>
      need('[data-setting-row="paged.units"] [data-choice="mm"]').click(),
    );
    expect(page()).toBe("210 × 297 mm");
    act(() =>
      need('[data-setting-row="paged.units"] [data-choice="in"]').click(),
    );
    expect(need("[data-units-points]").textContent).toBe(
      "Kept in points: type sizes and leading (112 pt), stroke weights (0.5 pt).",
    );
    expect(need("[data-units-conversion]").textContent).toBe(
      "25.4 mm · 1 in · 72 pt",
    );
    act(() => need("[data-settings-done]").click());
    expect(page()).toBe("8.27 × 11.69 in");

    // Another publication, then back to the first: both in inches.
    show(LETTER);
    expect(page()).toBe("8.5 × 11 in");
    show(A4);
    expect(page()).toBe("8.27 × 11.69 in");
    // The A4 itself never changed: 210 × 297 mm, as stored in points.
    expect(formatLengthPair(595.276, 841.89, "mm")).toBe("210 × 297 mm");
    expect(A4.pageSizesPt[0]).toEqual([595.276, 841.89]);
    // Nothing went to either document.
    expect(sent).toEqual([]);
    expect(localStorage.getItem("paged.units")).toBe("in");
  });
});
