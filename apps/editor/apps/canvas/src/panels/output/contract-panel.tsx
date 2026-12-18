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

// The Publication contract panel (editor ADR 1236; the UX strategy's
// Concept I; the brief's 21.10, "Check → Rules"): what the publication
// promises — output and PDF standard, page size, bleed, output intent, no
// RGB pictures, fonts, resolution, complete data — and who approved it,
// with the readiness it is assessed to continuously. Proposing rules from
// the document drafts a contract whose groups are reviewed one by one,
// what the document is shown beside what each requires; Changes compares
// with the confirmed draft; a defect passes only by an explicit exception.
// Each change is one undo step; the approval moves only by its buttons.

import { useState } from "react";

import { fixCommandOf, useCockpitActions, usePaged } from "@paged-media/shell";
import { KitCheckbox } from "@paged-media/ui";
import { Tab, TabList } from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

import {
  contractFromDocument,
  setApprovalStatus,
  writeContract,
} from "../../contract/actions";
import type { ContractLevel } from "../../contract/assess";
import { approvePublication } from "../../contract/sign-off";
import {
  groupsToReview,
  RULE_GROUPS,
  type ApprovalStatus,
  type PublicationContract,
} from "../../contract/model";
import { useContractState } from "../../contract/source";
import { ContractExceptions } from "./contract/exceptions";
import {
  buttonStyle,
  inputStyle,
  linkStyle,
  mutedStyle,
  panelStyle,
  Row,
  Section,
  TextField,
} from "./contract/parts";
import { ContractChanges, RuleGroupCard } from "./contract/rule-groups";

const M = defineMessages("app.contractPanel", {
  intro:
    "A publication contract says what this publication must be when it goes out. Paged checks the document against it as you work; nothing is changed to meet it.",
  propose: "Propose rules from this document",
  proposeHint:
    "Paged proposes rules from what the document is, and from policy where the document cannot be the rule. Nothing is approved until each group is reviewed.",
  readiness: "Readiness",
  blocked: "Blocked",
  attention: "Needs attention",
  ready: "Ready",
  approved: "Approved",
  requirements: "Requirements",
  rules: "Rules",
  proposed: "Proposed rules",
  changes: "Changes",
  derivedFrom: "Derived from {name}. Review each group before approval.",
  derivedFromUntitled:
    "Derived from this document. Review each group before approval.",
  toReview:
    "{count, plural, one {# group to review} other {# groups to review}}",
  allConfirmed: "Every group is confirmed.",
  approval: "Approval",
  status: "Status: {status}",
  draft: "Draft",
  inReview: "In review",
  changesRequested: "Changes requested",
  reviewers: "Reviewers (comma-separated)",
  by: "Your name",
  secondPerson: "Two people sign off",
  requestReview: "Request review",
  approve: "Approve",
  requestChanges: "Request changes",
  backToDraft: "Back to draft",
  approvedAt: "{status} by {by}, {when}",
  remove: "Remove contract",
  fix: "Open {panel}",
});

const LEVEL_DOT: Record<ContractLevel, string> = {
  blocker: "var(--status-error)",
  warning: "var(--status-review)",
  info: "var(--status-info)",
  ok: "var(--status-approved)",
};

const list = (text: string) =>
  text
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

export function ContractPanel() {
  const strings = useStrings();
  const paged = usePaged();
  const actions = useCockpitActions();
  const { contract, assessment, detected } = useContractState();
  const [by, setBy] = useState("");
  const [view, setView] = useState<"rules" | "changes">("rules");
  if (!contract)
    return (
      <div data-contract-panel="" style={panelStyle}>
        <p style={mutedStyle}>{strings.t(M.intro)}</p>
        <p style={mutedStyle}>{strings.t(M.proposeHint)}</p>
        <button
          type="button"
          data-contract-create=""
          disabled={!paged.document.handle}
          onClick={() =>
            void contractFromDocument(paged).then((c) =>
              writeContract(paged, c),
            )
          }
          style={buttonStyle}
        >
          {strings.t(M.propose)}
        </button>
      </div>
    );
  const write = (next: PublicationContract) => void writeContract(paged, next);
  const statusWord = (s: ApprovalStatus) =>
    strings.t(
      s === "approved"
        ? M.approved
        : s === "in-review"
          ? M.inReview
          : s === "changes-requested"
            ? M.changesRequested
            : M.draft,
    );
  const level = assessment?.readiness ?? "ready";
  const a = contract.approval;
  const toReview = contract.review ? groupsToReview(contract).length : 0;
  const setStatus = (status: Exclude<ApprovalStatus, "approved">) =>
    void setApprovalStatus(paged, status, by);
  const checks = assessment?.checks ?? [];
  return (
    <div
      data-contract-panel=""
      data-contract-readiness={level}
      style={panelStyle}
    >
      <Section title={strings.t(M.readiness)}>
        <strong data-contract-level={level}>
          {strings.t(
            level === "blocked"
              ? M.blocked
              : level === "attention"
                ? M.attention
                : level === "approved"
                  ? M.approved
                  : M.ready,
          )}
        </strong>
        <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {(assessment?.checks ?? []).map((c) => (
            <li
              key={c.id}
              data-contract-check={c.id}
              data-level={c.level}
              style={{
                display: "flex",
                gap: 6,
                alignItems: "baseline",
                padding: "2px 0",
              }}
            >
              <span
                aria-hidden
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: "50%",
                  background: LEVEL_DOT[c.level],
                  flex: "none",
                }}
              />
              <span style={{ flex: 1 }}>{c.text}</span>
              {c.fix &&
                c.level !== "ok" &&
                fixCommandOf(c.fix).id !== "paged.publication-contract" && (
                  <button
                    type="button"
                    data-contract-fix={fixCommandOf(c.fix).id}
                    onClick={() => {
                      const fix = c.fix!;
                      if ("panel" in fix) actions.openPanel?.(fix.panel);
                      else
                        void paged?.registries.commands.invoke(
                          fix.command,
                          fix.args,
                        );
                    }}
                    style={linkStyle}
                  >
                    {strings.t(M.fix, { panel: c.fix.label })}
                  </button>
                )}
            </li>
          ))}
        </ul>
      </Section>

      <Section title={strings.t(contract.review ? M.rules : M.requirements)}>
        {contract.review && (
          <>
            <TabList
              label={strings.t(M.rules)}
              style={{ display: "flex", gap: 4 }}
            >
              <Tab
                selected={view === "rules"}
                data-contract-view="rules"
                onClick={() => setView("rules")}
                style={tabStyle(view === "rules")}
              >
                {strings.t(M.proposed)}
              </Tab>
              <Tab
                selected={view === "changes"}
                data-contract-view="changes"
                onClick={() => setView("changes")}
                style={tabStyle(view === "changes")}
              >
                {strings.t(M.changes)}
              </Tab>
            </TabList>
            <p data-contract-derived style={{ margin: 0 }}>
              {contract.review.derivedFrom
                ? strings.t(M.derivedFrom, {
                    name: contract.review.derivedFrom,
                  })
                : strings.t(M.derivedFromUntitled)}
            </p>
            <p data-contract-to-review={toReview} style={mutedStyle}>
              {toReview
                ? strings.t(M.toReview, { count: toReview })
                : strings.t(M.allConfirmed)}
            </p>
          </>
        )}
        {view === "changes" && contract.review ? (
          <ContractChanges contract={contract} />
        ) : (
          RULE_GROUPS.map((g) => (
            <RuleGroupCard
              key={g}
              group={g}
              contract={contract}
              checks={checks}
              detected={detected ?? null}
            />
          ))
        )}
        <ContractExceptions contract={contract} checks={checks} by={by} />
      </Section>

      <Section title={strings.t(M.approval)}>
        <span data-contract-approval={a.status}>
          {a.by && a.at
            ? strings.t(M.approvedAt, {
                status: statusWord(a.status),
                by: a.by,
                when: new Date(a.at).toLocaleString(strings.locale, {
                  dateStyle: "short",
                  timeStyle: "short",
                }),
              })
            : strings.t(M.status, { status: statusWord(a.status) })}
        </span>
        <Row label={strings.t(M.reviewers)}>
          <TextField
            data="data-contract-reviewers"
            value={a.reviewers.join(", ")}
            onCommit={(v) =>
              write({ ...contract, approval: { ...a, reviewers: list(v) } })
            }
          />
        </Row>
        <KitCheckbox
          data-contract-second-person=""
          checked={a.secondPerson === true}
          onChange={(e) => {
            // What was signed was signed under the other rule.
            const { signatures: _, secondPerson: __, ...rest } = a;
            write({
              ...contract,
              approval: e.target.checked
                ? { ...rest, secondPerson: true }
                : rest,
            });
          }}
        >
          {strings.t(M.secondPerson)}
        </KitCheckbox>
        <Row label={strings.t(M.by)}>
          <input
            data-contract-by=""
            value={by}
            maxLength={80}
            onChange={(e) => setBy(e.target.value)}
            style={inputStyle}
          />
        </Row>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button
            type="button"
            data-contract-request-review=""
            disabled={a.status === "in-review" || a.status === "approved"}
            onClick={() => setStatus("in-review")}
            style={buttonStyle}
          >
            {strings.t(M.requestReview)}
          </button>
          <button
            type="button"
            data-contract-approve=""
            disabled={
              a.status === "approved" || level === "blocked" || toReview > 0
            }
            onClick={() => void approvePublication(paged)}
            style={buttonStyle}
          >
            {strings.t(M.approve)}
          </button>
          <button
            type="button"
            data-contract-request-changes=""
            disabled={a.status === "changes-requested" || a.status === "draft"}
            onClick={() => setStatus("changes-requested")}
            style={buttonStyle}
          >
            {strings.t(M.requestChanges)}
          </button>
          <button
            type="button"
            data-contract-draft=""
            disabled={a.status === "draft"}
            onClick={() => setStatus("draft")}
            style={buttonStyle}
          >
            {strings.t(M.backToDraft)}
          </button>
        </div>
      </Section>

      <button
        type="button"
        data-contract-remove=""
        onClick={() => void writeContract(paged, null)}
        style={{ ...buttonStyle, marginTop: 12 }}
      >
        {strings.t(M.remove)}
      </button>
    </div>
  );
}

const tabStyle = (selected: boolean) =>
  ({
    height: 24,
    padding: "0 8px",
    borderRadius: "var(--radius-md)",
    border: "none",
    background: selected ? "var(--pg-selected-ref)" : "transparent",
    color: selected ? "var(--pg-selected-ref-fg)" : "var(--pg-fg)",
    fontSize: 12,
    fontWeight: selected ? 600 : 500,
    cursor: selected ? "default" : "pointer",
  }) as const;
