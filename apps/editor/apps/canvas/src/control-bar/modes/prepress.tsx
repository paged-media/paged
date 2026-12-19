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

// The Check workspace's bar (Direct Layout 09.71, 09.72): the output job
// the check is about (its preset, standard and pages, the working profile
// and the bleed it writes), what the last check of it found, and the check
// itself. The count opens the first finding's object. A result holds for
// one revision and one job: an edit or a change of the job retires it
// ("Changed since check"), a failed run says so and offers Retry, and the
// earlier report stays named by its revision, job and pages. The Export bar
// states the same job and check (`useJobCheck`).

import {
  CHECK,
  findingCounts,
  formatWords,
  nextIssueIndex,
  pagesWords,
  printOutputFacts,
  printStandardReason,
  useDocumentMeta,
  workingProfileLabel,
} from "@paged-media/shell";
import { modeContext } from "@paged-media/shell/control-bar-ui";
import { t, useStrings } from "@paged-media/strings";
import { formatLength, useDocumentUnit } from "@paged-media/ui";

import {
  configuredBleed,
  useJobCheck,
  useJobFacts,
  useRevealFinding,
} from "../../panels/output/job-check";
import { BarButton, BarReadout } from "../contexts/kit";
import { barContribution, type BarContribution } from "../contexts/types";
import { OUTPUT_BAR as M } from "./output-messages";

const PREPRESS = modeContext("prepress");

function Dot({ color, testId }: { color: string; testId?: string }) {
  return (
    <span
      aria-hidden="true"
      data-status-dot={testId}
      style={{
        width: 7,
        height: 7,
        borderRadius: "50%",
        flexShrink: 0,
        background: color,
      }}
    />
  );
}

/** "Press edition · PDF/X-4 · All 96 pages", and whether it is blocked. */
function Job() {
  const strings = useStrings();
  const meta = useDocumentMeta();
  const { spec, blockers } = useJobFacts();
  if (!spec || !meta) return <BarReadout testId="check-job">—</BarReadout>;
  const blocked = blockers.length > 0;
  return (
    <span data-prepress-job="" data-job-blocked={blocked ? "" : undefined}>
      <BarReadout testId="check-job" title={blockers[0]?.text}>
        {spec.name ? `${spec.name} · ` : ""}
        {formatWords(spec.format)}
        {" · "}
        {pagesWords(strings, spec.range, meta.pageCount)}
        {blocked ? ` · ${strings.t(M.exportBlocked)}` : ""}
      </BarReadout>
    </span>
  );
}

/** The working space (ADR 266): a profile the document names but the
 *  editor has no bytes for reads "not loaded", never as its bare name. */
function Profile() {
  const strings = useStrings();
  const print = printOutputFacts(useDocumentMeta());
  const active = print.profileActive;
  return (
    <BarReadout
      testId="check-profile"
      title={
        active
          ? strings.t(M.workingProfile)
          : (printStandardReason(print) ?? strings.t(M.noWorkingProfile))
      }
    >
      {workingProfileLabel(print)}{" "}
      <Dot color={active ? "var(--status-approved)" : "var(--status-review)"} />
    </BarReadout>
  );
}

/** The bleed the job writes, told apart from the artwork reaching it. */
function Bleed() {
  const strings = useStrings();
  const unit = useDocumentUnit();
  const { job, facts } = useJobFacts();
  const bleed = configuredBleed(job.form, facts.pages?.[0] ?? null);
  return (
    <BarReadout testId="check-bleed" title={strings.t(M.bleedTitle)}>
      {bleed === null
        ? strings.t(M.noBleed)
        : bleed.map((pt) => formatLength(pt, unit)).join(" / ")}
    </BarReadout>
  );
}

/** What the last check of the job found; a click opens the first finding's
 *  object. */
function Findings() {
  const strings = useStrings();
  const { view } = useJobCheck();
  const reveal = useRevealFinding();
  const findings = view.result?.findings ?? [];
  const { errors, warnings } = findingCounts(view.result?.findings ?? null);
  const first = nextIssueIndex(findings, -1);
  const [label, color] =
    view.status === "failed"
      ? // A failed run never falls back to an earlier pass (09.72).
        [strings.t(CHECK.failedShort), "var(--status-error)"]
      : view.result === null
        ? [strings.t(M.preflight), "var(--status-draft)"]
        : view.status !== "current"
          ? [strings.t(M.changedSinceCheck), "var(--status-review)"]
          : errors > 0
            ? [strings.t(M.errors, { count: errors }), "var(--status-error)"]
            : warnings > 0
              ? [
                  strings.t(M.warnings, { count: warnings }),
                  "var(--status-review)",
                ]
              : [strings.t(M.noIssues), "var(--status-approved)"];
  return (
    <BarButton
      testId="check-findings"
      title={
        first !== null
          ? strings.t(M.openFirstFinding)
          : strings.t(view.result === null ? M.runCheck : M.lastPreflight)
      }
      disabled={first === null}
      onClick={() => {
        if (first !== null) reveal(findings[first]!);
      }}
    >
      <span data-prepress-check={view.status}>{label}</span>
      <Dot color={color} testId="check" />
    </BarButton>
  );
}

/** The report kept while it no longer holds: its revision, job, standard
 *  and pages, so it reads as the earlier result it is. */
function Basis() {
  const strings = useStrings();
  const meta = useDocumentMeta();
  const { view } = useJobCheck();
  if (!view.result || view.status === "current" || !meta) return null;
  const { job, revision } = view.result;
  return (
    <span data-check-basis="">
      <BarReadout testId="check-basis">
        {strings.t(M.lastResultBasis, {
          line: strings.t(CHECK.checkedLine, {
            revision,
            job: [
              ...(job.name ? [job.name] : []),
              formatWords(job.format),
            ].join(" · "),
            pages: pagesWords(strings, job.range, meta.pageCount),
          }),
        })}
      </BarReadout>
    </span>
  );
}

/** Check, Recheck or Retry: the job through the real PDF pipeline. */
function RunCheck() {
  const strings = useStrings();
  const meta = useDocumentMeta();
  const check = useJobCheck();
  const running = check.view.running !== null;
  const loaded = meta != null && meta.pageCount > 0;
  return (
    <BarButton
      testId="check-run"
      primary
      title={strings.t(M.checkTitle)}
      disabled={!loaded || running || !check.spec}
      onClick={() => void check.run()}
    >
      {running
        ? strings.t(M.checking)
        : check.view.status === "failed"
          ? strings.t(CHECK.retry)
          : strings.t(check.view.result ? CHECK.recheck : M.checkNow)}
    </BarButton>
  );
}

export function prepressModeContribution(): BarContribution {
  const { g, c } = barContribution();
  const at = [PREPRESS];
  return {
    groups: [
      g("check.job", t(M.job), at, 10, {
        priority: 80,
        detail: { panel: "paged.output-readiness" },
      }),
      g("check.output", t(M.output), at, 20, { priority: 50 }),
      g("check.result", t(M.check), at, 30, {
        priority: 90,
        detail: { panel: "paged.preflight" },
      }),
      g("check.run", t(M.action), at, 40, {
        priority: 100,
        collapse: "never",
      }),
    ],
    controls: [
      c("check.job", "check.job", t(M.job), at, {
        render: Job,
        minWidth: 200,
      }),
      c("check.profile", "check.output", t(M.profile), at, {
        render: Profile,
        minWidth: 120,
      }),
      c("check.bleed", "check.output", t(M.bleed), at, {
        render: Bleed,
        minWidth: 48,
      }),
      c("check.findings", "check.result", t(M.findings), at, {
        render: Findings,
        minWidth: 96,
      }),
      c("check.basis", "check.result", t(M.lastResult), at, {
        render: Basis,
      }),
      c("check.run", "check.run", t(M.action), at, {
        render: RunCheck,
        minWidth: 80,
      }),
    ],
  };
}
