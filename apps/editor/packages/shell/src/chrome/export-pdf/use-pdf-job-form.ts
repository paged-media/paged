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
// The output job's PDF form (the brief's 21.04: "the dialog and the wide
// workspace edit one job"): the options, the presets, the profiles the
// engine holds, and what the export's own check and preview say of them.
// The Export PDF dialog and the Export settings panel both read it, so a
// change in either is the job's (state/output-job.ts) and the other shows
// it.

import { useEffect, useState } from "react";
import type {
  FontSummary,
  LinkSummary,
  PageSummary,
} from "@paged-media/client";
import { useStrings } from "@paged-media/strings";
import { useCanvasClient } from "../../state/canvas-client-context";
import { useDocument } from "../../state/document-context";
import { printOutputFacts } from "../../lib/print-output";
import {
  pdfPreviewFacts,
  pdfReadiness,
  type PdfDocumentFacts,
  type PreviewFact,
  type ReadinessCheck,
} from "../../lib/export-readiness";
import {
  useCollection,
  useDocumentMeta,
  useDocumentStats,
} from "../../catalog/use-collection";
import { useEditorScope } from "../../state/editor-scope";
import {
  readOutputJob,
  setOutputJob,
  useOutputJob,
} from "../../state/output-job";
import { pdfDocumentFacts } from "./facts";
import { loadPdfForm, type PdfFormState, type SetPdfField } from "./options";
import {
  loadPdfPresets,
  presetChoices,
  storePdfPresets,
  withPreset,
  withSavedPreset,
  type Preset,
} from "./presets";

export interface PdfJobForm {
  form: PdfFormState;
  set: SetPdfField;
  /** The built-in and the user's presets. */
  presets: Preset[];
  /** The job's preset while the options are still its own; "" when not. */
  presetId: string;
  /** The name typed for a new preset; null while none is being named. */
  naming: string | null;
  setNaming: (name: string | null) => void;
  applyPreset: (id: string) => void;
  savePreset: (name: string) => void;
  /** The registered profile names: the X-4 output-intent choices. */
  profiles: string[];
  doc: PdfDocumentFacts;
  /** The export's own check of the options, and the file's facts. */
  checks: ReadinessCheck[];
  facts: PreviewFact[];
  blockers: number;
  warnings: number;
}

export function usePdfJobForm(): PdfJobForm {
  const strings = useStrings();
  const scope = useEditorScope();
  const client = useCanvasClient();
  const { handle, sourceName } = useDocument();
  const meta = useDocumentMeta();
  const stats = useDocumentStats();
  const fonts = useCollection<FontSummary>("fonts");
  const links = useCollection<LinkSummary>("links");
  const pages = useCollection<PageSummary>("pages");
  // The form is the output job's (state/output-job.ts): Prepress, the
  // Export bar and Preflight check the job the dialog exports. Every change
  // of the job stores its form, so the stored options are the job's.
  const [form, setForm] = useState<PdfFormState>(() => loadPdfForm(scope));
  const [presets, setPresets] = useState(() => loadPdfPresets(scope));
  // The job's preset, while the stored options are still its form.
  const [presetId, setPresetId] = useState(() => {
    const job = readOutputJob(scope);
    return job.preset !== "custom" &&
      JSON.stringify(job.form) === JSON.stringify(loadPdfForm(scope))
      ? job.preset
      : "";
  });
  // The job changed elsewhere (the other surface, Output readiness): this
  // form follows it (React's "adjust state when a prop changes").
  const job = useOutputJob();
  const [seen, setSeen] = useState(job);
  if (job !== seen) {
    setSeen(job);
    if (JSON.stringify(job.form) !== JSON.stringify(form)) setForm(job.form);
    setPresetId(job.preset === "custom" ? "" : job.preset);
  }
  const [naming, setNaming] = useState<string | null>(null);
  // The profiles the engine holds already (a host's, or one loaded in
  // Color settings before the form opened), and those registered while
  // it is open.
  const [profiles, setProfiles] = useState<string[]>(() => [
    ...client.colorProfileNames(),
  ]);
  const [standardSeeded, setStandardSeeded] = useState(false);

  // The print-output facts (ADR 266): the Export Center's pill and this
  // form's default standard come from the one derivation.
  const doc = pdfDocumentFacts({
    handle,
    meta,
    pages,
    fonts,
    links,
    stats,
    sourceName,
  });
  const { print } = doc;

  // Finding PN-305 (UX audit F-11): the form opens on the strictest
  // standard the document can meet — PDF/X-4 when its working space has
  // an output intent (or a profile was picked), PDF 1.7 otherwise — so the
  // default always exports. X-4 stays an informed choice. Not persisted:
  // the next document decides again.
  // Seeded in render, the moment the meta arrives, so the standard and
  // the working space's label change together (React's "adjust state
  // when a prop changes"). A job chosen by name keeps its standard: a
  // Press job without a profile is blocked with its reason, never moved to
  // PDF 1.7 behind the user's back (the brief's 21.07).
  if (!standardSeeded && meta) {
    setStandardSeeded(true);
    const canMeetX4 = printOutputFacts(meta).standard === "pdfx4";
    const named = presetId !== "";
    setForm((f) => ({
      ...f,
      pageTo: f.pageScope === "range" ? f.pageTo : String(meta.pageCount),
      standard:
        named || canMeetX4 || f.outputIntentProfile !== ""
          ? f.standard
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

  // A change is the job's at once: the other surface shows it.
  const set: SetPdfField = (key, value) => {
    const next = { ...form, [key]: value };
    setPresetId("");
    setForm(next);
    setOutputJob(scope, { preset: "custom", name: null, form: next });
  };

  const allPresets = presetChoices((k) => strings.t(k), presets);
  const applyPreset = (id: string) => {
    const preset = allPresets.find((p) => p.id === id);
    setPresetId(id);
    if (!preset) return;
    const next = withPreset(form, preset.fields, print, profiles);
    setForm(next);
    setOutputJob(scope, { preset: id, name: preset.name, form: next });
  };
  const savePreset = (name: string) => {
    const clean = name.trim();
    if (!clean) return;
    const next = withSavedPreset(presets, clean, form);
    setPresets(next);
    storePdfPresets(scope, next);
    setPresetId(`user:${clean}`);
    setNaming(null);
    // The saved preset is the output job now, under its name.
    setOutputJob(scope, { preset: `user:${clean}`, name: clean, form });
  };

  const checks = pdfReadiness(form, doc);
  return {
    form,
    set,
    presets: allPresets,
    presetId,
    naming,
    setNaming,
    applyPreset,
    savePreset,
    profiles,
    doc,
    checks,
    facts: pdfPreviewFacts(form, doc),
    blockers: checks.filter((c) => c.level === "blocker").length,
    warnings: checks.filter((c) => c.level === "warning").length,
  };
}
