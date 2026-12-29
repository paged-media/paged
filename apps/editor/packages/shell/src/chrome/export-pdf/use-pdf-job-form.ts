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

import { useState } from "react";
import type {
  FontSummary,
  LinkSummary,
  PageSummary,
} from "@paged-media/client";
import {
  readPdfProfile,
  writePdfProfile,
  type PdfProfileProblem,
} from "@paged-media/helpers";
import { useStrings, type Strings } from "@paged-media/strings";
import { useDocument } from "../../state/document-context";
import { downloadFile } from "../../lib/download-file";
import { chooseFiles } from "../../lib/file-chooser";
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
import { EXPORT_PDF } from "../messages";
import { pdfDocumentFacts } from "./facts";
import {
  loadPdfForm,
  withField,
  type PdfFormState,
  type SetPdfField,
} from "./options";
import {
  loadPdfPresets,
  presetChoices,
  storePdfPresets,
  withPreset,
  withSavedPreset,
  type Preset,
  type PresetOptions,
} from "./presets";
import { settingsOf } from "./run";
import { useOutputColour } from "./use-output-colour";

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
  /** Ask for a profile file: its settings are the job, saved as a preset
   *  under the file's name. */
  openProfile: () => Promise<void>;
  /** Hand the options out as a profile file, which `paged export --profile`
   *  reads. */
  saveProfile: () => void;
  /** Why the profile file last asked for was not opened. */
  profileProblem: string | null;
  /** The registered profile names: the X-4 output-intent choices. */
  profiles: readonly string[];
  doc: PdfDocumentFacts;
  /** The export's own check of the options, and the file's facts. */
  checks: ReadinessCheck[];
  facts: PreviewFact[];
  blockers: number;
  warnings: number;
}

/** Why `file` is no profile, in words. */
function problemWords(
  strings: Pick<Strings, "t">,
  file: string,
  problem: PdfProfileProblem,
): string {
  return problem.kind === "notAProfile"
    ? strings.t(EXPORT_PDF.profileNotOne, { file })
    : problem.kind === "unknownOption"
      ? strings.t(EXPORT_PDF.profileOption, { file, option: problem.option })
      : strings.t(EXPORT_PDF.profileBase, { file, profile: problem.profile });
}

export function usePdfJobForm(): PdfJobForm {
  const strings = useStrings();
  const scope = useEditorScope();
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
  const colour = useOutputColour();
  const { profiles } = colour;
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
    profiles,
  });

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

  // A change is the job's at once: the other surface shows it.
  const set: SetPdfField = (key, value) => {
    const next = withField(form, key, value);
    setPresetId("");
    setForm(next);
    setOutputJob(scope, { preset: "custom", name: null, form: next });
  };

  const allPresets = presetChoices((k) => strings.t(k), presets);
  const applyPreset = (id: string) => {
    const preset = allPresets.find((p) => p.id === id);
    setPresetId(id);
    if (!preset) return;
    const next = withPreset(form, preset.options, colour);
    setForm(next);
    setOutputJob(scope, { preset: id, name: preset.name, form: next });
  };
  // The saved preset is the output job now, under its name.
  const keepPreset = (
    name: string,
    options: PresetOptions,
    next: PdfFormState,
  ) => {
    const clean = name.trim();
    if (!clean) return;
    const kept = withSavedPreset(presets, clean, options);
    setPresets(kept);
    storePdfPresets(scope, kept);
    setPresetId(`user:${clean}`);
    setNaming(null);
    setForm(next);
    setOutputJob(scope, { preset: `user:${clean}`, name: clean, form: next });
  };
  const savePreset = (name: string) => keepPreset(name, settingsOf(form), form);
  const [profileProblem, setProfileProblem] = useState<string | null>(null);
  const openProfile = async () => {
    const [file] = await chooseFiles({ accept: [".json", "application/json"] });
    if (!file) return;
    const { options, problem } = readPdfProfile(await file.text());
    setProfileProblem(
      problem ? problemWords(strings, file.name, problem) : null,
    );
    if (options)
      keepPreset(
        file.name.replace(/\.json$/i, ""),
        options,
        withPreset(form, options, colour),
      );
  };
  const saveProfile = () => {
    const name = presetId.slice(presetId.indexOf(":") + 1) || "profile";
    downloadFile(
      writePdfProfile(settingsOf(form)),
      `${name}.json`,
      "application/json",
    );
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
    openProfile,
    saveProfile,
    profileProblem,
    profiles,
    doc,
    checks,
    facts: pdfPreviewFacts(form, doc),
    blockers: checks.filter((c) => c.level === "blocker").length,
    warnings: checks.filter((c) => c.level === "warning").length,
  };
}
