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

// The Export center's active job (the brief's 21.03): the output job last
// used — its name, standard, pages, output intent, what the export's own
// check finds and the file — with its next action: Review issue while the
// check finds something, else Export…; Settings opens the job's settings.
// The other jobs follow, one line each.

import type { CSSProperties } from "react";

import {
  chooseOutputJob,
  CockpitBtn,
  fixCommandOf,
  notifyExportPdfDialog,
  outputJobChoices,
  outputJobName,
  formStandardLabel,
  isPdfX,
  presetStandardLabel,
  useOutputColour,
  useEditorScope,
  useOutputJob,
  usePdfJobForm,
  useRegistries,
} from "@paged-media/shell";
import { defineMessages, useStrings } from "@paged-media/strings";

import { setSelectedExportTarget } from "../export-targets";

const M = defineMessages("app.exportCenterJob", {
  lastUsed: "Last used",
  job: "{name} · {standard} · {pages}",
  intent: "Output intent · {profile}",
  noIntent: "Output intent · none",
  findings:
    "Check findings · {count, plural, =0 {no issues} one {# issue} other {# issues}}",
  file: "File · {file}",
  review: "Review issue",
  export: "Export…",
  settings: "Settings",
  otherJobs: "Other jobs",
  otherJob: "{name} · {standard}",
  use: "Use",
});

export function LastUsedJob({ loaded }: { loaded: boolean }) {
  const strings = useStrings();
  const scope = useEditorScope();
  const registries = useRegistries();
  const job = useOutputJob();
  const form = usePdfJobForm();
  const colour = useOutputColour();
  const pages = form.facts.find((f) => f.id === "pages")?.value ?? "";
  const issues = form.blockers + form.warnings;
  // The first finding: what Review issue opens (its own fix, else Health).
  const first = form.checks.find((c) => c.level !== "ok") ?? null;
  const profile =
    form.form.outputIntentProfile ||
    (isPdfX(form.form.standard) ? form.doc.print.outputIntent : null);
  const t = (key: string) => strings.t(key);
  const others = outputJobChoices(scope, t).filter((p) => p.id !== job.preset);
  const show = (panel: string) =>
    void registries.commands.invoke(`paged.panel.show.${panel}`);
  return (
    <section data-export-job style={cardStyle}>
      <div style={kicker}>{strings.t(M.lastUsed)}</div>
      <div data-export-job-name style={{ fontSize: 14, fontWeight: 600 }}>
        {strings.t(M.job, {
          name: outputJobName(job),
          standard: formStandardLabel(form.form),
          pages,
        })}
      </div>
      <div className="pg-ui-xs" style={lines}>
        <span data-export-job-intent>
          {profile ? strings.t(M.intent, { profile }) : strings.t(M.noIntent)}
        </span>
        <span data-export-job-findings={loaded ? issues : undefined}>
          {strings.t(M.findings, { count: loaded ? issues : 0 })}
        </span>
        {loaded && first && (
          <span data-export-job-issue={first.level}>{first.text}</span>
        )}
        <span data-export-job-file>
          {strings.t(M.file, {
            file: `${form.doc.documentName || "document"}.pdf`,
          })}
        </span>
      </div>
      <div
        data-export-job-actions
        style={{ display: "flex", gap: 8, flexWrap: "wrap" }}
      >
        {loaded && first ? (
          <CockpitBtn
            primary
            testId="export-job-review"
            onClick={() => {
              // A readiness fix opens a panel or runs a command (Publication
              // setup at its section); without one, Publication health.
              if (!first.fix) return show("paged.publication-health");
              const fix = fixCommandOf(first.fix);
              void registries.commands.invoke(fix.command, fix.args);
            }}
          >
            {strings.t(M.review)}
          </CockpitBtn>
        ) : (
          <CockpitBtn
            primary
            disabled={!loaded}
            testId="export-job-export"
            onClick={() => notifyExportPdfDialog(scope, "open")}
          >
            {strings.t(M.export)}
          </CockpitBtn>
        )}
        <CockpitBtn
          testId="export-job-settings"
          onClick={() => {
            setSelectedExportTarget(scope, "pdf-x4");
            show("paged.export-inspector");
          }}
        >
          {strings.t(M.settings)}
        </CockpitBtn>
      </div>
      {others.length > 0 && (
        <div data-export-other-jobs style={{ display: "grid", gap: 4 }}>
          <div style={kicker}>{strings.t(M.otherJobs)}</div>
          {others.map((p) => (
            <div
              key={p.id}
              data-export-other-job={p.id}
              className="pg-ui-xs"
              style={{ display: "flex", alignItems: "center", gap: 8 }}
            >
              <span style={{ flex: 1 }}>
                {strings.t(M.otherJob, {
                  name: p.name,
                  standard: presetStandardLabel(p),
                })}
              </span>
              <CockpitBtn
                sm
                testId={`export-use-job-${p.id}`}
                onClick={() => chooseOutputJob(scope, p.id, t, colour)}
              >
                {strings.t(M.use)}
              </CockpitBtn>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

const cardStyle: CSSProperties = {
  display: "grid",
  gap: 8,
  padding: "12px 14px",
  marginBottom: 16,
  borderRadius: "var(--radius-xl)",
  border: "1px solid var(--pg-border)",
  background: "var(--elevated)",
};

const kicker: CSSProperties = {
  fontSize: 10.5,
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  color: "var(--pg-muted-fg)",
};

const lines: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 2,
  color: "var(--pg-muted-fg)",
};
