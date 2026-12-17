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

// The Export PDF dialog's form: the options, the live check and preview,
// and the export loop (`client.exportPdf` page by page with an
// AbortController). It mounts while the dialog is open (`ExportPdfDialog`).

import { useEffect, useRef, useState } from "react";
import type {
  FontSummary,
  LinkSummary,
  PageSummary,
} from "@paged-media/client";
import { useStrings } from "@paged-media/strings";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import { Button } from "../../components/ui/button";
import { useCanvasClient } from "../../state/canvas-client-context";
import { useDocument } from "../../state/document-context";
import { printOutputFacts } from "../../lib/print-output";
import {
  exportAllowed,
  pageSpan,
  pdfPreviewFacts,
  pdfReadiness,
  type ReadinessCheck,
} from "../../lib/export-readiness";
import {
  useCollection,
  useDocumentMeta,
  useDocumentStats,
} from "../../catalog/use-collection";
import { EXPORT_PDF } from "../messages";
import { useEditorScope } from "../../state/editor-scope";
import { operationFeedbackOf } from "../../state/operation-feedback";
import {
  nextPdfRun,
  notePdfExported,
  PDF_EXPORT_FEEDBACK_KEY,
} from "./dialog-events";
import { pdfDocumentFacts } from "./facts";
import {
  loadPdfForm,
  storePdfForm,
  type PdfFormState,
  type SetPdfField,
} from "./options";
import {
  loadPdfPresets,
  presetChoices,
  storePdfPresets,
  withPreset,
  withSavedPreset,
} from "./presets";
import {
  exportStatus,
  findingLines,
  looksLikePdf,
  pdfWireOptions,
  stageText as stageTextOf,
  type Phase,
} from "./run";
import { OutputSection } from "./OutputSection";
import { PresetRows } from "./PresetRows";
import { PreviewSection } from "./PreviewSection";
import { ReadinessSection } from "./ReadinessSection";
import { RunStatus } from "./RunStatus";

export function ExportPdfForm({ onClose }: { onClose: () => void }) {
  const strings = useStrings();
  const scope = useEditorScope();
  const client = useCanvasClient();
  const { handle } = useDocument();
  const meta = useDocumentMeta();
  const stats = useDocumentStats();
  const fonts = useCollection<FontSummary>("fonts");
  const links = useCollection<LinkSummary>("links");
  const pages = useCollection<PageSummary>("pages");
  const [form, setForm] = useState<PdfFormState>(() => loadPdfForm(scope));
  const [presets, setPresets] = useState(() => loadPdfPresets(scope));
  const [presetId, setPresetId] = useState("");
  const [naming, setNaming] = useState<string | null>(null);
  // The profiles the engine holds already (a host's, or one loaded in
  // Color settings before the dialog opened), and those registered while
  // it is open.
  const [profiles, setProfiles] = useState<string[]>(() => [
    ...client.colorProfileNames(),
  ]);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const abortRef = useRef<AbortController | null>(null);
  const [standardSeeded, setStandardSeeded] = useState(false);

  // The print-output facts (ADR 266): the Export Center's pill and this
  // dialog's default standard come from the one derivation.
  const docFacts = pdfDocumentFacts({
    handle,
    meta,
    pages,
    fonts,
    links,
    stats,
  });
  const { print, pageCount, currentPage, documentName: docName } = docFacts;

  // Finding PN-305 (UX audit F-11): the dialog opens on the strictest
  // standard the document can meet — PDF/X-4 when its working space has
  // an output intent (or a profile was picked), PDF 1.7 otherwise — so the
  // default always exports. X-4 stays an informed choice. Not persisted:
  // the next document decides again.
  // Seeded in render, the moment the meta arrives, so the standard and
  // the working space's label change together (React's "adjust state
  // when a prop changes").
  if (!standardSeeded && meta) {
    setStandardSeeded(true);
    const canMeetX4 = printOutputFacts(meta).standard === "pdfx4";
    setForm((f) => ({
      ...f,
      pageTo: f.pageScope === "range" ? f.pageTo : String(meta.pageCount),
      standard:
        canMeetX4 || f.outputIntentProfile !== ""
          ? loadPdfForm(scope).standard
          : "pdf17",
    }));
  }

  // Registered profile names — the X-4 output-intent choices.
  useEffect(() => {
    const off = client.subscribe((msg) => {
      if (msg.kind === "colorProfileRegistered") {
        const name = (msg.payload as { name: string }).name;
        setProfiles((prev) => (prev.includes(name) ? prev : [...prev, name]));
      }
    });
    return off;
  }, [client]);

  const set: SetPdfField = (key, value) => {
    setPresetId("");
    setForm((f) => {
      const next = { ...f, [key]: value };
      storePdfForm(scope, next);
      return next;
    });
  };

  const allPresets = presetChoices((k) => strings.t(k), presets);
  const applyPreset = (id: string) => {
    setPresetId(id);
    const preset = allPresets.find((p) => p.id === id);
    if (!preset) return;
    setForm((f) => {
      const next = withPreset(f, preset.fields, print, profiles);
      storePdfForm(scope, next);
      return next;
    });
  };
  const savePreset = (name: string) => {
    const clean = name.trim();
    if (!clean) return;
    const next = withSavedPreset(presets, clean, form);
    setPresets(next);
    storePdfPresets(scope, next);
    setPresetId(`user:${clean}`);
    setNaming(null);
  };

  const checks = pdfReadiness(form, docFacts);
  const facts = pdfPreviewFacts(form, docFacts);
  const exporting = phase.kind === "exporting";
  const canExport = exportAllowed(checks) && !exporting;
  const blockers = checks.filter((c) => c.level === "blocker").length;
  const warnings = checks.filter((c) => c.level === "warning").length;

  // A fix opens the panel that makes it: the dialog closes first, so the
  // panel is not under a modal.
  const openFix = (check: ReadinessCheck) => {
    if (!check.fix) return;
    onClose();
    operationFeedbackOf(scope).runAction({
      label: check.fix.label,
      command: `paged.panel.show.${check.fix.panel}`,
    });
  };

  const onExport = async () => {
    const span = pageSpan(form, pageCount, currentPage);
    if (!canExport || !span) return;
    const options = pdfWireOptions(form, span, pageCount, print, docName);
    const fileName = `${docName}.pdf`;
    const feedback = operationFeedbackOf(scope);
    const action = strings.t(EXPORT_PDF.action, { file: fileName });
    // What this export checks, stamped before it starts: a reply is told
    // from a later run's, and a page range or another standard from a check
    // of the whole document.
    const job = {
      run: nextPdfRun(scope),
      docId: client.openDocument,
      editMark: client.editMark,
      standard: form.standard,
      pageFrom: options.pageFrom ?? null,
      pageTo: options.pageTo ?? null,
    };
    const controller = new AbortController();
    abortRef.current = controller;
    setPhase({ kind: "exporting", stage: "preparing", done: 0, total: 0 });
    // A promise chain, not try/finally: the React Compiler does not compile
    // a component with a `finally` in it (ADR 229).
    await client
      .exportPdf(options, {
        signal: controller.signal,
        onProgress: (done, total) =>
          setPhase({
            kind: "exporting",
            stage: done >= total && total > 0 ? "finishing" : "pages",
            done,
            total,
          }),
      })
      .then(({ bytes, diagnostics: reported, findings: found0 }) => {
        const diagnostics = reported ?? [];
        const findings = found0 ?? [];
        // UXI-FIL-005: what the engine answered must BE a PDF before it is
        // delivered or called one.
        if (!looksLikePdf(bytes)) {
          const worded = feedback.report({
            action,
            outcome: "recoverable-failure",
            reason: strings.t(EXPORT_PDF.notAPdf),
            document: "unchanged",
            channel: "inline",
            source: "paged.export",
          });
          setPhase({ kind: "error", message: worded.sentence });
          return;
        }
        const blob = new Blob([bytes.slice()], { type: "application/pdf" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = fileName;
        a.click();
        URL.revokeObjectURL(url);
        notePdfExported(scope, {
          findings,
          diagnostics,
          job: {
            ...job,
            settled: { docId: client.openDocument, editMark: client.editMark },
          },
        });
        const count = span.to - span.from + 1;
        const found =
          findings.length > 0 ? findings.length : diagnostics.length;
        const list = findingLines(findings, diagnostics);
        // Done: the dialog closes and the one toast channel says what was
        // written, where, and what the export found (UXI-FBK-003).
        setPhase({ kind: "idle" });
        onClose();
        feedback.report({
          action,
          outcome: "success",
          prominent: true,
          title:
            found > 0
              ? strings.t(EXPORT_PDF.exportedFindings, {
                  file: fileName,
                  count,
                  findings: found,
                })
              : strings.t(EXPORT_PDF.exportedTo, { file: fileName, count }),
          ...(list.length > 0 ? { detail: list.join("\n") } : {}),
          ...(found > 0
            ? {
                actions: [
                  {
                    label: strings.t(EXPORT_PDF.showFindings),
                    command: "paged.panel.show.paged.preflight",
                  },
                ],
              }
            : {}),
          key: PDF_EXPORT_FEEDBACK_KEY,
          source: "paged.export",
        });
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === "AbortError") {
          const worded = feedback.report({
            action,
            outcome: "canceled",
            document: "unchanged",
            channel: "inline",
            source: "paged.export",
          });
          setPhase({ kind: "canceled", message: worded.sentence });
        } else {
          const worded = feedback.report({
            action,
            outcome: "recoverable-failure",
            reason: err instanceof Error ? err.message : String(err),
            document: "unchanged",
            channel: "inline",
            source: "paged.export",
          });
          setPhase({ kind: "error", message: worded.sentence });
        }
      })
      .finally(() => {
        abortRef.current = null;
      });
  };

  const onCancel = () => {
    if (abortRef.current) {
      abortRef.current.abort();
    } else {
      onClose();
    }
  };

  const statusAttr = exportStatus(phase);
  const stageText = stageTextOf(phase, strings);

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        // Block closing via overlay/Escape mid-export; Cancel aborts.
        if (!next && exporting) return;
        if (!next) onClose();
      }}
    >
      <DialogContent
        data-export-dialog
        data-export-status={statusAttr}
        data-export-ready={canExport ? "" : undefined}
        className="max-w-xl"
        style={{ maxHeight: "88vh", overflowY: "auto" }}
      >
        <DialogHeader>
          <DialogTitle>{strings.t(EXPORT_PDF.title)}</DialogTitle>
          <DialogDescription>
            {strings.t(EXPORT_PDF.description)}
          </DialogDescription>
        </DialogHeader>

        <OutputSection
          strings={strings}
          form={form}
          set={set}
          exporting={exporting}
          pageCount={pageCount}
          print={print}
          profiles={profiles}
          presetRows={
            <PresetRows
              strings={strings}
              presets={allPresets}
              presetId={presetId}
              naming={naming}
              exporting={exporting}
              onApply={applyPreset}
              onName={setNaming}
              onSave={savePreset}
            />
          }
        />
        <ReadinessSection
          strings={strings}
          checks={checks}
          blockers={blockers}
          warnings={warnings}
          onFix={openFix}
        />
        <PreviewSection strings={strings} facts={facts} />
        <RunStatus phase={phase} stageText={stageText} />

        <DialogFooter>
          <span
            data-export-summary
            className="pg-ui-xs"
            style={{ marginRight: "auto", alignSelf: "center" }}
          >
            {blockers > 0
              ? strings.t(EXPORT_PDF.summaryBlocked, { count: blockers })
              : warnings > 0
                ? strings.t(EXPORT_PDF.summaryWarnings, { count: warnings })
                : strings.t(EXPORT_PDF.summaryReady)}
          </span>
          <Button variant="outline" data-export-cancel onClick={onCancel}>
            {strings.t(EXPORT_PDF.cancel)}
          </Button>
          <Button
            data-export-confirm
            disabled={!canExport}
            onClick={() => void onExport()}
          >
            {strings.t(EXPORT_PDF.export)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
