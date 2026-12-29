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

// Setting `paged.exportPdf.options.v1` (chrome/export-pdf/options.ts): the
// Export PDF dialog's last-used options. Read when the dialog mounts
// (merged over the defaults), written on every field change, and what
// the Export button sends to `client.exportPdf`.

import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from "@testing-library/react";
import { useEffect, type PropsWithChildren } from "react";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import type { CanvasClient, DocumentHandle } from "@paged-media/client";
import { covers } from "@paged-media/test-kit";

import { ExportPdfDialog } from "../../src/chrome/export-pdf/ExportPdfDialog";
import {
  notifyExportPdfDialog,
  PDF_EXPORT_FEEDBACK_KEY,
} from "../../src/chrome/export-pdf/dialog-events";
import { detachedEditorScope } from "../../src/state/editor-scope";
import { applyReset, planReset } from "../../src/settings/reset";
import { operationFeedbackOf } from "../../src/state/operation-feedback";
import { CanvasClientProvider } from "../../src/state/canvas-client-context";
import {
  DocumentProvider,
  useDocument,
} from "../../src/state/document-context";

const KEY = "paged.exportPdf.options.v1";
const DEFAULTS = {
  standard: "pdfx4",
  outputIntentProfile: "",
  colorPolicy: "preserveNumbers",
  pageScope: "all",
  pageFrom: "1",
  pageTo: "1",
  useDocumentBleed: true,
  bleedPt: "0",
  cropMarks: false,
  registrationMarks: false,
  colorBars: false,
  pageInfo: false,
  downsample: "off",
  bookmarks: false,
  headingOutline: false,
  tagged: false,
  articlesReadingOrder: false,
  comments: false,
  more: {},
};

const HANDLE = {
  docId: "doc-1",
  pageIds: ["p1", "p2"],
  pageSizesPt: [
    [612, 792],
    [612, 792],
  ],
} as unknown as DocumentHandle;

function fakeClient(
  profile: {
    cmykProfileName: string | null;
    cmykProfileActive: boolean;
    outputIntentProfileName?: string;
    outputIntentActive?: boolean;
  } = {
    cmykProfileName: null,
    cmykProfileActive: false,
  },
  profiles: string[] = [],
) {
  const exports: Record<string, unknown>[] = [];
  const client = {
    subscribe: () => () => {},
    onSaved: () => () => {},
    // The colour profiles the engine holds.
    colorProfileNames: () => profiles,
    collection: async () => [],
    documentStats: async () => null,
    documentMeta: async () => ({
      documentName: "brochure",
      ...profile,
      pageCount: 2,
    }),
    exportPdf: async (options: Record<string, unknown>) => {
      exports.push(options);
      // "%PDF-1.7": the export only reports bytes that are a PDF.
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

function mount(client: CanvasClient) {
  const view = render(
    <CanvasClientProvider client={client}>
      <DocumentProvider>
        <WithDocument>
          <ExportPdfDialog />
        </WithDocument>
      </DocumentProvider>
    </CanvasClientProvider>,
  );
  act(() => notifyExportPdfDialog(detachedEditorScope(), "open"));
  return view;
}

const field = <T extends Element>(selector: string) => {
  const el = document.body.querySelector<T & Element>(selector);
  if (!el) throw new Error(`no ${selector} in the dialog`);
  return el as T;
};
const stored = () => JSON.parse(localStorage.getItem(KEY) ?? "null");
/** The dialog is up AND seeded from the document's meta (page range, the
 *  standard it can meet): the form starts from the saved options and the
 *  meta lands a tick later, so reading the form before it races. */
const seeded = async () => {
  await waitFor(() => field("[data-export-dialog]"));
  // The page count comes from the meta: "All (2)" once it landed.
  await waitFor(() =>
    expect(field("[data-export-dialog]").textContent).toContain("All (2)"),
  );
};

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("setting paged.exportPdf.options.v1", () => {
  test("default: the form opens at the defaults and nothing is written", async () => {
    covers("setting:paged.exportPdf.options.v1");
    mount(fakeClient().client);
    await seeded();
    // No output intent: the standard the document can meet (PN-305,
    // ADR 238). It is chosen when the document's meta arrives, after the
    // dialog shows.
    await waitFor(() =>
      expect(
        field<HTMLSelectElement>("select[data-export-standard]").value,
      ).toBe("pdf17"),
    );
    expect(field<HTMLSelectElement>("select[data-export-policy]").value).toBe(
      "preserveNumbers",
    );
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  test("a change is written at once and the next dialog opens with it", async () => {
    covers("setting:paged.exportPdf.options.v1");
    const first = mount(fakeClient().client);
    await seeded();
    fireEvent.change(field("select[data-export-standard]"), {
      target: { value: "pdf17" },
    });
    // The page range was seeded from the document's page count on open.
    expect(stored()).toEqual({ ...DEFAULTS, standard: "pdf17", pageTo: "2" });
    first.unmount();
    mount(fakeClient().client);
    await waitFor(() => field("[data-export-dialog]"));
    expect(field<HTMLSelectElement>("select[data-export-standard]").value).toBe(
      "pdf17",
    );
  });

  test("DL-C-paged.exportPdf.options.v1 — the kept choices are named in the job summary, a first export names none, and after the stored-choices reset the dialog opens at the defaults again", async () => {
    covers("setting:paged.exportPdf.options.v1");
    const first = mount(fakeClient().client);
    await seeded();
    expect(document.body.querySelector("[data-export-retained]")).toBeNull();
    fireEvent.change(field("select[data-export-standard]"), {
      target: { value: "pdf17" },
    });
    first.unmount();
    const second = mount(fakeClient().client);
    await waitFor(() => field("[data-export-dialog]"));
    expect(field("[data-export-retained]").textContent).toBe(
      "Your last choices: PDF 1.7 · All pages",
    );
    second.unmount();
    // Settings ▸ Stored choices: Reset PDF export choices.
    const scope = detachedEditorScope();
    const plan = planReset(scope, "stored", ["paged.exportPdf.options.v1"]);
    expect(plan.keys).toEqual([KEY]);
    expect(plan.scopes).toEqual(["app"]);
    applyReset(scope, plan);
    expect(localStorage.getItem(KEY)).toBeNull();
    mount(fakeClient().client);
    await seeded();
    expect(document.body.querySelector("[data-export-retained]")).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  test("the stored options are what Export sends", async () => {
    covers("setting:paged.exportPdf.options.v1");
    localStorage.setItem(
      KEY,
      JSON.stringify({
        ...DEFAULTS,
        standard: "pdf17",
        cropMarks: true,
        downsample: "150",
        tagged: true,
        headingOutline: true,
        comments: true,
        useDocumentBleed: false,
        bleedPt: "9",
      }),
    );
    const { client, exports } = fakeClient();
    mount(client);
    await seeded();
    const confirm = await waitFor(() => {
      const b = field<HTMLButtonElement>("[data-export-confirm]");
      if (b.disabled) throw new Error("export not ready");
      return b;
    });
    fireEvent.click(confirm);
    await waitFor(() => expect(exports).toHaveLength(1));
    expect(exports[0]).toMatchObject({
      standard: "pdf17",
      cropMarks: true,
      downsamplePpi: 150,
      tagged: true,
      headingOutline: true,
      comments: true,
      bleedOverridePt: [9, 9, 9, 9],
      pageFrom: null,
      pageTo: null,
      title: "brochure",
    });
  });

  test("an older, partial value is merged over the defaults", async () => {
    covers("setting:paged.exportPdf.options.v1");
    localStorage.setItem(
      KEY,
      JSON.stringify({ colorPolicy: "convertToDestination" }),
    );
    mount(fakeClient().client);
    await seeded();
    expect(field<HTMLSelectElement>("select[data-export-policy]").value).toBe(
      "convertToDestination",
    );
    expect(field<HTMLSelectElement>("select[data-export-standard]").value).toBe(
      "pdf17",
    );
  });

  test("an unreadable value falls back to the defaults", async () => {
    covers("setting:paged.exportPdf.options.v1");
    localStorage.setItem(KEY, "{broken");
    mount(fakeClient().client);
    await seeded();
    expect(field<HTMLSelectElement>("select[data-export-standard]").value).toBe(
      "pdf17",
    );
  });

  test("PN-305: with an output intent the dialog opens on PDF/X-4, without one on PDF 1.7", async () => {
    covers("setting:paged.exportPdf.options.v1");
    const withIntent = fakeClient().client as unknown as {
      documentMeta: () => Promise<Record<string, unknown>>;
    };
    const meta = withIntent.documentMeta;
    withIntent.documentMeta = async () => ({
      ...(await meta()),
      cmykProfileName: "FOGRA39",
      cmykProfileActive: true,
    });
    const first = mount(withIntent as unknown as CanvasClient);
    await waitFor(() =>
      expect(
        field<HTMLSelectElement>("select[data-export-standard]").value,
      ).toBe("pdfx4"),
    );
    first.unmount();
    mount(fakeClient().client);
    await waitFor(() =>
      expect(
        field<HTMLSelectElement>("select[data-export-standard]").value,
      ).toBe("pdf17"),
    );
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  // Finding SH-103 (fixed, ADR 247): the stored form is spread over the defaults without a
  // check, so a value the dialog never offers survives a load and is
  // exported: `standard: "bogus"` reaches `client.exportPdf` as the PDF
  // standard (the comment above OPTIONS_KEY promises "schema drift falls
  // back to defaults").
  test("SH-103: a stored standard the dialog does not offer falls back to the default", async () => {
    covers("setting:paged.exportPdf.options.v1");
    localStorage.setItem(
      KEY,
      JSON.stringify({
        ...DEFAULTS,
        standard: "bogus",
        outputIntentProfile: "x",
      }),
    );
    const { client, exports } = fakeClient(undefined, ["x"]);
    mount(client);
    const confirm = await waitFor(() => {
      const b = field<HTMLButtonElement>("[data-export-confirm]");
      if (b.disabled) throw new Error("export not ready");
      return b;
    });
    fireEvent.click(confirm);
    await waitFor(() => expect(exports).toHaveLength(1));
    expect(exports[0].standard).toBe("pdfx4");
  });
});

// The print-output facts (ADR 266): the dialog's default standard and its
// "Document working space" choice read the same derivation as the Export
// Center's pill and the Prepress bar.
describe("Export PDF dialog: the print-output facts", () => {
  const intentLabel = () =>
    field<HTMLSelectElement>("select[data-export-profile]").options[0]
      ?.textContent;

  test("a declared profile with no bytes: PDF 1.7, and the working space says not loaded", async () => {
    covers("setting:paged.exportPdf.options.v1");
    mount(
      fakeClient({ cmykProfileName: "Coated Test", cmykProfileActive: false })
        .client,
    );
    await waitFor(() =>
      expect(intentLabel()).toBe(
        "Document working space (Coated Test · not loaded)",
      ),
    );
    expect(field<HTMLSelectElement>("select[data-export-standard]").value).toBe(
      "pdf17",
    );
  });

  // Direct Layout 19.04: the document's own output intent comes before its
  // working space, loaded or not.
  test("the document names its own output intent: the default writes it; its profile missing, the working space does not stand in", async () => {
    covers("setting:paged.exportPdf.options.v1");
    const meta = {
      cmykProfileName: "Coated Test",
      cmykProfileActive: true,
      outputIntentProfileName: "Newsprint Test",
    };
    const { client, exports } = fakeClient({
      ...meta,
      outputIntentActive: true,
    });
    mount(client);
    await waitFor(() =>
      expect(intentLabel()).toBe("Document output intent (Newsprint Test)"),
    );
    const confirm = await waitFor(() => {
      const b = field<HTMLButtonElement>("[data-export-confirm]");
      if (b.disabled) throw new Error("export not ready");
      return b;
    });
    fireEvent.click(confirm);
    await waitFor(() => expect(exports).toHaveLength(1));
    expect(exports[0]).toMatchObject({
      standard: "pdfx4",
      outputCondition: "Newsprint Test",
    });
    cleanup();

    mount(fakeClient({ ...meta, outputIntentActive: false }).client);
    await waitFor(() =>
      expect(intentLabel()).toBe(
        "Document output intent (Newsprint Test · not loaded)",
      ),
    );
    expect(field<HTMLSelectElement>("select[data-export-standard]").value).toBe(
      "pdf17",
    );
  });

  test("an active working space: PDF/X-4 with it as the output condition", async () => {
    covers("setting:paged.exportPdf.options.v1");
    const { client, exports } = fakeClient({
      cmykProfileName: "Coated Test",
      cmykProfileActive: true,
    });
    mount(client);
    await waitFor(() =>
      expect(intentLabel()).toBe("Document working space (Coated Test)"),
    );
    expect(field<HTMLSelectElement>("select[data-export-standard]").value).toBe(
      "pdfx4",
    );
    const confirm = await waitFor(() => {
      const b = field<HTMLButtonElement>("[data-export-confirm]");
      if (b.disabled) throw new Error("export not ready");
      return b;
    });
    fireEvent.click(confirm);
    await waitFor(() => expect(exports).toHaveLength(1));
    expect(exports[0]).toMatchObject({
      standard: "pdfx4",
      outputCondition: "Coated Test",
    });
  });
});

// ADR 272 — a finished export closes the dialog and says what it wrote; a
// failed one keeps the dialog open with the error.
describe("Export PDF dialog: after the export", () => {
  const ready = () =>
    waitFor(() => {
      const b = field<HTMLButtonElement>("[data-export-confirm]");
      if (b.disabled) throw new Error("export not ready");
      return b;
    });

  // Editor ADR 1221: the result goes to the editor's one feedback
  // channel (a prominent success, UXI-FBK-003), naming the file, its pages
  // and where it went (UXI-FIL-005).
  const result = () =>
    operationFeedbackOf(detachedEditorScope())
      .snapshot()
      .toasts.find((x) => x.key === PDF_EXPORT_FEEDBACK_KEY);

  test("a finished export closes the dialog and the toast names the file, its pages and where it went", async () => {
    covers("command:paged.file.exportPdf");
    const { client, exports } = fakeClient();
    mount(client);
    fireEvent.click(await ready());
    await waitFor(() => expect(exports).toHaveLength(1));
    await waitFor(() =>
      expect(document.body.querySelector("[data-export-dialog]")).toBeNull(),
    );
    const toast = result();
    expect(toast?.report.outcome).toBe("success");
    expect(toast?.text.headline).toBe(
      "Download started: brochure.pdf · 2 pages",
    );
  });

  test("findings travel with the result, behind Details and to Preflight", async () => {
    covers("command:paged.file.exportPdf");
    const { client } = fakeClient();
    (client as unknown as { exportPdf: () => Promise<unknown> }).exportPdf =
      async () => ({
        bytes: new TextEncoder().encode("%PDF-1.7\n"),
        diagnostics: ["a font was substituted"],
        findings: [],
      });
    mount(client);
    fireEvent.click(await ready());
    await waitFor(() => expect(result()?.text.headline).toContain("1 finding"));
    expect(result()?.report.detail).toBe("a font was substituted");
    expect(result()?.report.actions?.[0]?.command).toBe(
      "paged.panel.show.paged.preflight",
    );
  });

  test("bytes that are no PDF are a failure, never a result (UXI-FIL-005)", async () => {
    covers("command:paged.file.exportPdf");
    const { client } = fakeClient();
    (client as unknown as { exportPdf: () => Promise<unknown> }).exportPdf =
      async () => ({ bytes: new Uint8Array(), diagnostics: [], findings: [] });
    mount(client);
    fireEvent.click(await ready());
    const error = await waitFor(() =>
      field<HTMLElement>("[data-export-error]"),
    );
    expect(error.textContent).toBe(
      "Could not export brochure.pdf: the result is not a PDF. Nothing changed.",
    );
  });

  test("a failed export keeps the dialog open with the error, and no notice", async () => {
    covers("command:paged.file.exportPdf");
    const { client } = fakeClient();
    (client as unknown as { exportPdf: () => Promise<unknown> }).exportPdf =
      async () => {
        throw new Error("the worker went away");
      };
    mount(client);
    fireEvent.click(await ready());
    const error = await waitFor(() =>
      field<HTMLElement>("[data-export-error]"),
    );
    expect(error.textContent).toBe(
      "Could not export brochure.pdf: the worker went away. Nothing changed.",
    );
    expect(
      field<HTMLElement>("[data-export-dialog]").getAttribute(
        "data-export-status",
      ),
    ).toBe("error");
  });
});
