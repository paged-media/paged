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
// Editor ADR 1245 — the output check, at the top of the data workspace's
// Publish: the records the output reads (the output scope) and the
// publication contract as the engine checks it (`doc.preflight`, profile
// `contract`, engine ADR 1384; the check `paged preflight` and a data run
// make): whether there is a contract, its approval, and what blocks the
// output. Signing off asks the host (`host.publication`, extensions ADR
// 1114), which asks the person and makes the release; setting a contract up
// and reading what blocks it stay the contract panel's (editor ADR 1236).

import { useState, type CSSProperties, type ReactElement } from "react";
import type { BundleHost } from "@paged-media/plugin-api";
import { space, status as statusColor } from "@paged-media/panel-kit";
import { useStrings, type Strings } from "@paged-media/strings";

import { OUTPUT as M, RECORDS as R } from "../messages";
import type { DataSourceSession } from "../session";
import type { WorkflowStepId } from "../workflow";
import { useSessionSnapshot } from "./use-session";

/** The editor's publication contract panel (editor ADR 1236). */
export const CONTRACT_PANEL_ID = "paged.publication-contract";

interface Finding {
  rule: string;
  severity: "error" | "warning" | "info";
  message: string;
  detail?: { status?: string; reviewers?: string[] };
}

export type OutputVerdict =
  | { kind: "failed"; reason: string }
  | {
      kind: "checked";
      /** null: the document has no publication contract. */
      approval: null | "approved" | "in-review" | "changes-requested" | "draft";
      reviewers: string[];
      errors: Finding[];
      warnings: Finding[];
    };

/** Read the engine's contract-profile report into the check's verdict. */
export function verdictOf(report: unknown): OutputVerdict {
  const r = report as {
    findings?: Finding[];
    rules?: { rule: string; state: string }[];
  } | null;
  if (!r || !Array.isArray(r.findings))
    return {
      kind: "failed",
      reason: "the engine answered no preflight report",
    };
  const noContract = (r.rules ?? []).some(
    (s) => s.rule === "contract" && s.state === "unavailable",
  );
  const approval = r.findings.find((f) => f.rule === "contract.approval");
  const status = approval?.detail?.status;
  return {
    kind: "checked",
    approval: noContract
      ? null
      : !approval
        ? "approved"
        : status === "in-review" || status === "changes-requested"
          ? status
          : "draft",
    reviewers: approval?.detail?.reviewers ?? [],
    errors: r.findings.filter((f) => f.severity === "error"),
    warnings: r.findings.filter(
      (f) => f.severity === "warning" && f.rule !== "contract.approval",
    ),
  };
}

/** Run the engine's contract check on the open document. */
async function runCheck(
  host: BundleHost,
  noDocument: string,
): Promise<OutputVerdict> {
  try {
    const doc = await host.model?.activeDocument();
    if (!doc) return { kind: "failed", reason: noDocument };
    return verdictOf(await doc.preflight({ profile: "contract" }));
  } catch (e) {
    return {
      kind: "failed",
      reason: e instanceof Error ? e.message : String(e),
    };
  }
}

/** Ask the host for the sign-off and word its answer (null: the person
 *  declined, and there is nothing to say). */
async function askHost(
  host: BundleHost,
  session: DataSourceSession,
  t: Strings["t"],
): Promise<string | null> {
  try {
    // What the last data run left wrong: a contract that asks for complete
    // data is not signed over it.
    const issues = await session.dataDoor().service.issues?.();
    const r = await host.publication.signOff(
      issues ? { dataErrors: issues.length } : {},
    );
    if (r.signedOff)
      return r.status === "awaitingSecond"
        ? t(M.awaitingSecond, { by: r.by })
        : r.release
          ? t(M.released, { by: r.by, name: r.release.name })
          : t(M.signed, { by: r.by });
    if (r.reason === "blocked")
      return t(M.notSigned, { reason: r.reasons.join("; ") });
    return r.reason === "noContract" ? t(M.noContract) : null;
  } catch (e) {
    return t(M.notSigned, {
      reason: e instanceof Error ? e.message : String(e),
    });
  }
}

export function OutputCheck({
  host,
  session,
  go,
}: {
  host: BundleHost;
  session: DataSourceSession;
  go(step: WorkflowStepId): void;
}): ReactElement {
  const [snapshot] = useSessionSnapshot(session);
  const { t } = useStrings();
  const [verdict, setVerdict] = useState<OutputVerdict | null>(null);
  const [checking, setChecking] = useState(false);
  const [signed, setSigned] = useState<string | null>(null);
  const query =
    snapshot.output ?? session.outputQuery?.() ?? snapshot.queries[0] ?? null;

  // Data ADR 572: the check is of the records in use; once they changed,
  // it is refused until they are chosen again.
  const used = snapshot.used ?? null;
  async function check() {
    setChecking(true);
    const now =
      used && session.refStatus ? await session.refStatus(used) : null;
    setVerdict(
      used && now && now.status !== "current"
        ? {
            kind: "failed",
            reason:
              now.status === "stale"
                ? t(R.changed, {
                    query: used.query,
                    was: used.revision,
                    now: now.revision,
                  })
                : t(R.gone, { query: used.query }),
          }
        : await runCheck(host, t(M.noDocument)),
    );
    setChecking(false);
  }

  async function signOff() {
    setSigned(null);
    setSigned(await askHost(host, session, t));
    await check();
  }

  const canSign =
    host.supports("publication.signOff@1") &&
    verdict?.kind === "checked" &&
    verdict.approval !== null &&
    verdict.approval !== "approved" &&
    verdict.errors.length === 0;
  const canOpen = host.supports("shell.openPanel@1");
  const openContract = () => host.shell.openPanel(CONTRACT_PANEL_ID);
  const ready =
    verdict?.kind === "checked" &&
    verdict.errors.length === 0 &&
    (verdict.approval === null || verdict.approval === "approved");
  return (
    <section style={wrap} data-data-output aria-label={t(M.title)}>
      <strong title={t(M.titleHint)}>{t(M.title)}</strong>
      <div style={row}>
        <span
          data-data-output-records
          data-data-records-in-use={used?.revision}
        >
          {used
            ? t(R.inUse, {
                count: used.keys.length,
                query: used.query,
                revision: used.revision,
              })
            : query === null
              ? t(M.noRecords)
              : t(M.records, { query })}
        </span>
        <button type="button" onClick={() => go("records")}>
          {t(M.change)}
        </button>
      </div>
      <div style={row}>
        <button
          type="button"
          data-data-output-check
          disabled={checking}
          onClick={() => void check()}
        >
          {checking ? t(M.checking) : t(M.check)}
        </button>
      </div>
      {verdict?.kind === "failed" && (
        <p
          style={{ ...note, color: statusColor.error }}
          data-data-output-failed
        >
          {t(M.failed, { reason: verdict.reason })}
        </p>
      )}
      {verdict?.kind === "checked" && (
        <>
          <p
            style={note}
            data-data-output-approval={verdict.approval ?? "none"}
          >
            {verdict.approval === null
              ? t(M.noContract)
              : verdict.approval === "approved"
                ? t(M.approved)
                : verdict.approval === "in-review"
                  ? verdict.reviewers.length > 0
                    ? t(M.inReviewBy, {
                        reviewers: verdict.reviewers.join(", "),
                      })
                    : t(M.inReview)
                  : verdict.approval === "changes-requested"
                    ? t(M.changesRequested)
                    : t(M.notApproved)}
          </p>
          {verdict.errors.length + verdict.warnings.length > 0 && (
            <ul style={list} data-data-output-findings>
              {[...verdict.errors, ...verdict.warnings].map((f, i) => (
                <li
                  key={`${f.rule}-${i}`}
                  style={{
                    color:
                      f.severity === "error"
                        ? statusColor.error
                        : statusColor.warn,
                  }}
                >
                  {f.message}
                </li>
              ))}
            </ul>
          )}
          <p
            style={{
              ...note,
              color: ready ? statusColor.ok : statusColor.warn,
            }}
            data-data-output-ready={ready ? "yes" : "no"}
            aria-live="polite"
          >
            {ready
              ? t(M.ready)
              : verdict.errors.length > 0
                ? t(M.blocked, { count: verdict.errors.length })
                : t(M.awaitingApproval)}
          </p>
          {signed !== null && (
            <p style={note} data-data-output-signed role="status">
              {signed}
            </p>
          )}
          {canSign && (
            <div style={row}>
              <button
                type="button"
                data-data-output-sign
                onClick={() => void signOff()}
              >
                {t(M.signOff)}
              </button>
            </div>
          )}
          {canOpen && !canSign && verdict.approval !== "approved" && (
            <div style={row}>
              <button
                type="button"
                data-data-output-contract
                onClick={openContract}
              >
                {verdict.approval === null ? t(M.setUpContract) : t(M.approve)}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

const wrap: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: space[1],
};
const row: CSSProperties = {
  display: "flex",
  gap: space[2],
  alignItems: "center",
  flexWrap: "wrap",
};
const list: CSSProperties = {
  margin: 0,
  paddingLeft: 16,
  fontSize: 12,
};
const note: CSSProperties = {
  margin: 0,
  fontSize: 12,
  color: "var(--pg-muted-fg)",
};
