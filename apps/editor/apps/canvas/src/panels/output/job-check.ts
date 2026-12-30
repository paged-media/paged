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

// The output job's PDF check, for the surfaces that run or state it
// (Preflight, the Prepress and Export bars, Output readiness, Health): the
// active output job applied to the open document, what a check of it
// checks, its readiness (a blocker refuses the check with its reason), and
// the check's state in the check-result store. One derivation, so every
// surface names the same job, standard, profile and pages (the brief's
// 09.71: "Prepress and Export share the job and standard").

import { useEffect } from "react";

import {
  effectiveOutputJob,
  failCheckRun,
  beginCheckRun,
  outputCheckJob,
  outputCheckOptions,
  customBleedPt,
  pdfDocumentFacts,
  useColorProfileNames,
  pdfReadiness,
  runPdfCheck,
  setActiveCheckJob,
  useCanvasClient,
  useCheckView,
  useCollection,
  useDocument,
  useDocumentMeta,
  useDocumentStats,
  useEditorScope,
  useOutputJob,
  usePageNavigation,
  usePaged,
  type CheckFinding,
  type CheckJobSpec,
  type CheckView,
  type EditorScope,
  type OutputJob,
  type PdfDocumentFacts,
  type ReadinessCheck,
} from "@paged-media/shell";
import type {
  CanvasClient,
  FontSummary,
  LinkSummary,
  PageSummary,
} from "@paged-media/client";

import { revealItems } from "../../issues/reveal-targets";

/** The job applied to the open document. */
export interface JobFacts {
  /** The job as it applies here (`effectiveOutputJob`). */
  readonly job: OutputJob;
  readonly facts: PdfDocumentFacts;
  /** What a check of it checks; null when its pages name none. */
  readonly spec: CheckJobSpec | null;
  /** What refuses the check (and the export), with the reason. */
  readonly blockers: readonly ReadinessCheck[];
}

/** The active output job on the open document. */
export function useJobFacts(): JobFacts {
  const chosen = useOutputJob();
  const { handle, sourceName } = useDocument();
  const meta = useDocumentMeta();
  const stats = useDocumentStats();
  const fonts = useCollection<FontSummary>("fonts");
  const links = useCollection<LinkSummary>("links");
  const pages = useCollection<PageSummary>("pages");
  const facts = pdfDocumentFacts({
    handle,
    meta,
    pages,
    fonts,
    links,
    stats,
    sourceName,
    profiles: useColorProfileNames(),
  });
  const job = effectiveOutputJob(chosen, facts.print);
  return {
    job,
    facts,
    spec: outputCheckJob(job, facts),
    blockers: pdfReadiness(job.form, facts).filter(
      (c) => c.level === "blocker",
    ),
  };
}

/** The bleed the job writes, pt: one value when every side is the same,
 *  else top / left / bottom / right; null for none. */
export function configuredBleed(
  form: { useDocumentBleed: boolean; bleedPt: string },
  page: {
    bleedTopPt?: number;
    bleedLeftPt?: number;
    bleedBottomPt?: number;
    bleedRightPt?: number;
  } | null,
): number[] | null {
  const sides = form.useDocumentBleed
    ? [
        page?.bleedTopPt ?? 0,
        page?.bleedLeftPt ?? 0,
        page?.bleedBottomPt ?? 0,
        page?.bleedRightPt ?? 0,
      ]
    : (customBleedPt(form) ?? [0]);
  if (sides.every((v) => v === 0)) return null;
  return sides.every((v) => v === sides[0]) ? [sides[0]!] : sides;
}

/** Run the job's PDF check: refused with the blocker's reason when the job
 *  cannot be exported (the reason is the job's failure, shown everywhere
 *  the check is), else a real export of the job, bytes discarded. */
export function runJobCheck(
  scope: EditorScope,
  client: CanvasClient,
  { job, facts, spec, blockers }: JobFacts,
): Promise<boolean> {
  if (!spec) return Promise.resolve(false);
  const options = outputCheckOptions(job, facts);
  if (blockers.length > 0 || !options) {
    const run = beginCheckRun(scope, "pdf", spec);
    failCheckRun(scope, run, blockers[0]?.text ?? "");
    return Promise.resolve(false);
  }
  return runPdfCheck(scope, client, spec, options);
}

export interface JobCheck extends JobFacts {
  readonly view: CheckView;
  /** Check (again). Settles when the run did; never rejects (a failure is
   *  the view's). */
  run(): Promise<void>;
}

/** The job's check: its facts, its state, and Recheck. A surface that
 *  states the check keeps the store's job the one it states (the canvas
 *  app does too, for the surfaces that only read the view). */
export function useJobCheck(): JobCheck {
  const scope = useEditorScope();
  const client = useCanvasClient();
  const facts = useJobFacts();
  useActiveJobOf(scope, facts.spec);
  const view = useCheckView("pdf");
  return {
    ...facts,
    view,
    run: () =>
      runJobCheck(scope, client, facts).then(
        () => undefined,
        () => undefined,
      ),
  };
}

/** Keep the store's PDF job the active output job on the open document,
 *  so a result of another standard, profile or range reads "Changed since
 *  check" the moment the job changes. Mounted once (the canvas app). */
export function useActiveCheckJobSync(): void {
  useActiveJobOf(useEditorScope(), useJobFacts().spec);
}

function useActiveJobOf(scope: EditorScope, spec: CheckJobSpec | null): void {
  // The job as data: an equal job is not set again.
  const key = JSON.stringify(spec);
  useEffect(() => {
    setActiveCheckJob(scope, "pdf", JSON.parse(key) as CheckJobSpec | null);
  }, [scope, key]);
}

/** Open a finding where it is: its object selected and the view fitted to
 *  it, else its page. Every surface that lists the job's findings opens
 *  them this way (Preflight's Next issue, the Prepress bar's count). */
export function useRevealFinding(): (finding: CheckFinding) => void {
  const paged = usePaged();
  const navigateToPages = usePageNavigation();
  return (finding) => {
    const page = finding.pageIndex;
    const toPage = () => {
      if (page !== null) navigateToPages([page]);
    };
    if (!finding.item) {
      toPage();
      return;
    }
    void revealItems(
      paged,
      {
        invoke: (id, payload) => paged.registries.commands.invoke(id, payload),
      },
      [finding.item],
    ).then((found) => {
      if (found === 0) toPage();
    }, toPage);
  };
}
