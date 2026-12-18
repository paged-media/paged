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

// Settings ▸ Interface appearance (Direct Layout ST, the brief's 12.04):
// System follows the operating system while Settings is open, the page and
// the header's switch say what it is now, and the theme is the interface's
// only: a PDF export asks the engine for the same output in either.

import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { useEffect, type PropsWithChildren } from "react";
import { describe, expect, test } from "bun:test";

import type { CanvasClient, DocumentHandle } from "@paged-media/client";

import { ThemeToggle } from "../../src/chrome/Header";
import { ExportPdfDialog } from "../../src/chrome/export-pdf/ExportPdfDialog";
import { notifyExportPdfDialog } from "../../src/chrome/export-pdf/dialog-events";
import { CanvasClientProvider } from "../../src/state/canvas-client-context";
import {
  DocumentProvider,
  useDocument,
} from "../../src/state/document-context";
import { createEditorScope } from "../../src/state/editor-scope";
import { setEditorStorage } from "../../src/state/storage";
import {
  Editor,
  installSettingsHarness,
  isDark,
  need,
  open,
  q,
} from "./settings-harness";

installSettingsHarness();

/** A `prefers-color-scheme` the test can change, as the OS does. */
function systemAppearance(dark: boolean) {
  const listeners = new Set<() => void>();
  const state = { dark };
  window.matchMedia = ((query: string) => ({
    get matches() {
      return query === "(prefers-color-scheme: dark)" && state.dark;
    },
    media: query,
    addEventListener: (_: string, l: () => void) => listeners.add(l),
    removeEventListener: (_: string, l: () => void) => listeners.delete(l),
  })) as never;
  return {
    set(next: boolean) {
      state.dark = next;
      for (const l of [...listeners]) l();
    },
  };
}

const HANDLE = {
  docId: "doc-1",
  pageIds: ["p1", "p2"],
  pageSizesPt: [
    [612, 792],
    [612, 792],
  ],
} as unknown as DocumentHandle;

function fakeClient() {
  const exports: Record<string, unknown>[] = [];
  const client = {
    subscribe: () => () => {},
    onSaved: () => () => {},
    colorProfileNames: () => [],
    collection: async () => [],
    documentStats: async () => null,
    documentMeta: async () => ({
      documentName: "brochure",
      cmykProfileName: null,
      cmykProfileActive: false,
      pageCount: 2,
    }),
    exportPdf: async (options: Record<string, unknown>) => {
      exports.push(options);
      return {
        bytes: new TextEncoder().encode("%PDF-1.7\n"),
        diagnostics: [],
        findings: [],
      };
    },
  } as unknown as CanvasClient;
  return { client, exports };
}

function WithDocument({ children }: PropsWithChildren) {
  const { setHandle } = useDocument();
  useEffect(() => setHandle(HANDLE), [setHandle]);
  return <>{children}</>;
}

describe("Settings ▸ Interface appearance", () => {
  test("DL-12.04 — with System chosen, a change of the operating system's appearance shows at once in Settings and in the header, and a PDF export asks for the same output before and after", async () => {
    const system = systemAppearance(false);
    localStorage.setItem("paged.theme", "dark");
    const scope = createEditorScope();
    setEditorStorage(scope, localStorage);
    const { client, exports } = fakeClient();
    render(
      <Editor scope={scope}>
        <CanvasClientProvider client={client}>
          <DocumentProvider>
            <WithDocument>
              <ThemeToggle />
              <ExportPdfDialog />
            </WithDocument>
          </DocumentProvider>
        </CanvasClientProvider>
      </Editor>,
    );
    const exportOnce = async (n: number) => {
      act(() => notifyExportPdfDialog(scope, "open"));
      await waitFor(() =>
        expect(need("[data-export-dialog]").textContent).toContain("All (2)"),
      );
      const confirm = await waitFor(() => {
        const b = need<HTMLButtonElement>("[data-export-confirm]");
        if (b.disabled) throw new Error("export not ready");
        return b;
      });
      fireEvent.click(confirm);
      await waitFor(() => expect(exports).toHaveLength(n));
      await waitFor(() => expect(q("[data-export-dialog]")).toBeNull());
    };
    await exportOnce(1);
    expect(isDark()).toBe(true);

    // Settings: choose System; the light system shows at once.
    await open(scope, { page: "appearance" });
    act(() =>
      need('[data-setting-row="paged.theme"] [data-choice="system"]').click(),
    );
    const toggle = () => need("[data-theme-toggle]");
    expect(isDark()).toBe(false);
    expect(
      need("[data-effective-theme]:not([data-theme-toggle])").getAttribute(
        "data-effective-theme",
      ),
    ).toBe("light");
    expect(toggle().getAttribute("data-theme-toggle")).toBe("system");
    expect(toggle().getAttribute("aria-label")).toBe(
      "Theme: System, light now",
    );

    // The operating system turns dark while Settings is open.
    act(() => system.set(true));
    expect(isDark()).toBe(true);
    const page = need("[data-effective-theme]:not([data-theme-toggle])");
    expect(page.getAttribute("data-effective-theme")).toBe("dark");
    expect(page.textContent).toBe("System is Dark now");
    expect(toggle().getAttribute("data-effective-theme")).toBe("dark");
    expect(toggle().getAttribute("aria-label")).toBe("Theme: System, dark now");
    act(() => need("[data-settings-done]").click());
    expect(localStorage.getItem("paged.theme")).toBe("system");

    // The same export, asked for in the other theme.
    await exportOnce(2);
    expect(exports[1]).toEqual(exports[0]);
  });
});
