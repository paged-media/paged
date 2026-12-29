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

// Segmented choices (Direct Layout 11.09), in the Export PDF dialog's page
// scope: a range typed and left for All pages is still there when Range
// comes back, and the segment that is on reads without its hue (a bar
// along its foot, the kit's pressed mark) and apart from the keyboard's
// focus. Its captions are the token pairs the theme holds to 7:1 in high
// contrast (theme-contrast.test.ts); in forced colours the shell gives the
// pressed segment the system's Highlight pair.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from "@testing-library/react";
import { useEffect, type PropsWithChildren } from "react";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { SEGMENT_PRESSED_MARK } from "@paged-media/panel-kit";
import type { CanvasClient, DocumentHandle } from "@paged-media/client";
import { covers } from "@paged-media/test-kit";

import { ExportPdfDialog } from "../../src/chrome/export-pdf/ExportPdfDialog";
import { notifyExportPdfDialog } from "../../src/chrome/export-pdf/dialog-events";
import { detachedEditorScope } from "../../src/state/editor-scope";
import { CanvasClientProvider } from "../../src/state/canvas-client-context";
import {
  DocumentProvider,
  useDocument,
} from "../../src/state/document-context";

const PAGES = 96;
const ids = Array.from({ length: PAGES }, (_, i) => `p${i + 1}`);
const HANDLE = {
  docId: "issue-04",
  pageIds: ids,
  pageSizesPt: ids.map(() => [612, 792]),
} as unknown as DocumentHandle;

function client(): { client: CanvasClient; exports: unknown[] } {
  const exports: unknown[] = [];
  const pages = ids.map((selfId, index) => ({
    selfId,
    index,
    sizePt: [612, 792],
  }));
  return {
    exports,
    client: {
      subscribe: () => () => {},
      onSaved: () => () => {},
      colorProfileNames: () => [],
      collection: async (name: string) => (name === "pages" ? pages : []),
      documentStats: async () => ({ overset_stories: 0 }),
      documentMeta: async () => ({
        documentName: "Issue 04",
        cmykProfileName: null,
        cmykProfileActive: false,
        pageCount: PAGES,
        activePage: "p7",
      }),
      exportPdf: async (options: unknown) => {
        exports.push(options);
        return new Promise(() => {});
      },
    } as unknown as CanvasClient,
  };
}

function WithDocument({ children }: PropsWithChildren) {
  const { setHandle } = useDocument();
  useEffect(() => setHandle(HANDLE), [setHandle]);
  return <>{children}</>;
}

const q = <T extends Element = HTMLElement>(selector: string) =>
  document.body.querySelector<T & Element>(selector) as T | null;
const segment = (value: string) =>
  q<HTMLButtonElement>(`[data-export-page-scope-option="${value}"]`)!;
const fact = () => q('[data-export-fact="pages"] dd')?.textContent ?? null;
const SCOPES = ["all", "current", "range"] as const;

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("Segmented choices (DL-11.09)", () => {
  test("DL-11.09 — a range typed, left for All pages and chosen again is kept with its three pages; the segment that is on reads in grayscale, apart from the focus, in captions held to high contrast", async () => {
    covers("command:paged.file.exportPdf");
    const fake = client();
    render(
      <CanvasClientProvider client={fake.client}>
        <DocumentProvider>
          <WithDocument>
            <ExportPdfDialog />
          </WithDocument>
        </DocumentProvider>
      </CanvasClientProvider>,
    );
    act(() => notifyExportPdfDialog(detachedEditorScope(), "open"));
    await waitFor(() => expect(fact()).toBe(`all ${PAGES} pages`));

    // Range: pages 6 to 8.
    fireEvent.click(segment("range"));
    fireEvent.change(q("[data-export-page-from]")!, { target: { value: "6" } });
    fireEvent.change(q("[data-export-page-to]")!, { target: { value: "8" } });
    expect(fact()).toBe("3 pages, 6 to 8");

    // All pages, and back.
    fireEvent.click(segment("all"));
    expect(fact()).toBe(`all ${PAGES} pages`);
    expect(q("[data-export-page-from]")).toBeNull();
    fireEvent.click(segment("range"));
    expect(q<HTMLInputElement>("[data-export-page-from]")!.value).toBe("6");
    expect(q<HTMLInputElement>("[data-export-page-to]")!.value).toBe("8");
    expect(fact()).toBe("3 pages, 6 to 8");
    expect(fake.exports).toEqual([]);

    // Exactly one segment is on, and it says so to assistive technology.
    const pressed = () =>
      SCOPES.filter((v) => segment(v).getAttribute("aria-pressed") === "true");
    expect(pressed()).toEqual(["range"]);

    // In grayscale: the pressed segment carries a shape the others lack,
    // the bar along its foot, beside its tint. The shell's sheet draws the
    // group (`.pg-segments`).
    const docks = readFileSync(
      join(import.meta.dir, "..", "..", "src", "styles", "docks.css"),
      "utf8",
    );
    const rule = (selector: string) => {
      const at = docks.indexOf(`${selector} {`);
      expect(at).toBeGreaterThan(-1);
      return docks.slice(at, docks.indexOf("}", at));
    };
    const on = rule('.pg-segments > button[aria-pressed="true"]');
    expect(segment("range").parentElement!.className).toBe("pg-segments");
    expect(on).toContain(`box-shadow: ${SEGMENT_PRESSED_MARK}`);
    expect(rule(".pg-segments > button")).not.toContain("box-shadow");

    // Keyboard focus on another segment is not the pressed state: the mark
    // stays where the choice is, and focusing chooses nothing.
    act(() => segment("all").focus());
    expect(document.activeElement).toBe(segment("all"));
    expect(pressed()).toEqual(["range"]);
    expect(fact()).toBe("3 pages, 6 to 8");

    // High contrast: the captions are the pairs the theme holds to 7:1 in
    // its high-contrast variants: the selected-reference pair for the one
    // that is on, primary text for the others.
    expect(on).toContain("background: var(--pg-selected-ref)");
    expect(on).toContain("color: var(--pg-selected-ref-fg)");
    expect(rule(".pg-segments > button")).toContain(
      "color: var(--pg-text-primary)",
    );
    // Forced colours draw no shadow: the shell paints the pressed segment
    // in the system's Highlight pair there.
    const globals = readFileSync(
      join(import.meta.dir, "..", "..", "src", "styles", "globals.css"),
      "utf8",
    );
    const forced = globals.slice(
      globals.indexOf("@media (forced-colors: active)"),
    );
    expect(forced).toContain('[data-kit-segment][aria-pressed="true"]');
    expect(forced).toContain("background: Highlight !important");
    expect(forced).toContain("color: HighlightText !important");
    expect(segment("range").hasAttribute("data-kit-segment")).toBe(true);
  });
});
