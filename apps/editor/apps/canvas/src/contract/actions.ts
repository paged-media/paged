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

// Writing the publication contract (editor ADR 1236): every change is one
// document change (one undo step) through the document label; a new
// contract starts from what the document is; an approval status changes
// only by an explicit action. Approving is a sign-off (`sign-off.ts`).

import type { PageSummary } from "@paged-media/client";
import {
  operationFeedbackOf,
  printOutputFacts,
  type PagedEditor,
} from "@paged-media/shell";
import { defineMessages, t } from "@paged-media/strings";

import {
  contractMutation,
  contractOfMeta,
  groupRules,
  upgradedExceptions,
  type ApprovalStatus,
  type ContractException,
  type PublicationContract,
  type RuleGroup,
} from "./model";

const M = defineMessages("app.contractActions", {
  write: "change the publication contract",
});

/** Write `contract` (null: remove it). One undo step; false when refused. */
export async function writeContract(
  paged: Pick<PagedEditor, "client" | "scope">,
  contract: PublicationContract | null,
): Promise<boolean> {
  const reply = await paged.client.mutate(contractMutation(contract));
  const ok = reply.kind === "mutationApplied";
  if (!ok)
    operationFeedbackOf(paged.scope).report({
      action: t(M.write),
      outcome: "blocked",
      document: "unchanged",
      source: "paged.contract",
    });
  return ok;
}

/** A contract proposed from the document (the brief's 21.10): its
 *  standard, the first page's size, its bleed, its output intent, and the
 *  policy where the document cannot be the rule — every font available, 300
 *  ppi, complete data — so a defect is never made a requirement. A draft,
 *  every group still to review. */
export async function contractFromDocument(
  paged: Pick<PagedEditor, "client">,
  derivedFrom = "",
): Promise<PublicationContract> {
  const meta = await paged.client.documentMeta();
  const pages = await paged.client.collection<PageSummary>("pages");
  const print = printOutputFacts(meta);
  const first = pages[0];
  const bleed = first
    ? Math.min(
        first.bleedTopPt ?? 0,
        first.bleedLeftPt ?? 0,
        first.bleedBottomPt ?? 0,
        first.bleedRightPt ?? 0,
      )
    : 0;
  return {
    standard: print.standard,
    ...(first
      ? { page: { widthPt: first.sizePt[0], heightPt: first.sizePt[1] } }
      : {}),
    ...(bleed > 0 ? { bleedPt: bleed } : {}),
    ...(print.intentActive
      ? {
          outputIntent: {
            required: true,
            ...(print.outputIntent ? { profile: print.outputIntent } : {}),
          },
        }
      : {}),
    fonts: { available: true },
    minImagePpi: 300,
    dataComplete: true,
    approval: { status: "draft", reviewers: [] },
    review: {
      derivedFrom: derivedFrom || meta.documentName || "",
      at: Date.now(),
      confirmed: {},
    },
  };
}

/** Confirm `group` as it stands: its rules are kept as confirmed (the
 *  draft Compare reads). One undo step. */
export async function confirmGroup(
  paged: Pick<PagedEditor, "client" | "scope">,
  group: RuleGroup,
): Promise<boolean> {
  const current = contractOfMeta(await paged.client.documentMeta());
  if (!current?.review) return false;
  return writeContract(paged, {
    ...current,
    review: {
      ...current.review,
      confirmed: {
        ...current.review.confirmed,
        [group]: groupRules(current, group),
      },
    },
  });
}

/** Let the finding `check` says now pass, explicitly: who, why. An
 *  approval is no longer for this state. One undo step. */
export async function recordException(
  paged: Pick<PagedEditor, "client" | "scope">,
  exception: Omit<ContractException, "at">,
  checks: Parameters<typeof upgradedExceptions>[1] = [],
): Promise<boolean> {
  const stored = contractOfMeta(await paged.client.documentMeta());
  if (!stored || !exception.reason.trim() || !exception.by.trim()) return false;
  const current = upgradedExceptions(stored, checks);
  const rest = (current.exceptions ?? []).filter(
    (e) => e.check !== exception.check,
  );
  return writeContract(paged, {
    ...current,
    exceptions: [...rest, { ...exception, at: Date.now() }],
  });
}

/** Withdraw the exception for `check`. One undo step. */
export async function removeException(
  paged: Pick<PagedEditor, "client" | "scope">,
  check: string,
): Promise<boolean> {
  const current = contractOfMeta(await paged.client.documentMeta());
  if (!current?.exceptions) return false;
  const next = { ...current };
  const rest = current.exceptions.filter((e) => e.check !== check);
  if (rest.length) next.exceptions = rest;
  else delete next.exceptions;
  return writeContract(paged, next);
}

/** Change the approval status to one that is no approval: an explicit
 *  action, one undo step, and what was signed no longer counts. An approval
 *  is a sign-off (`sign-off.ts`). */
export async function setApprovalStatus(
  paged: Pick<PagedEditor, "client" | "scope">,
  status: Exclude<ApprovalStatus, "approved">,
  by: string,
): Promise<boolean> {
  const current = contractOfMeta(await paged.client.documentMeta());
  if (!current) return false;
  const approval = { ...current.approval, status, at: Date.now() };
  delete approval.signatures;
  if (by.trim()) approval.by = by.trim();
  else delete approval.by;
  return writeContract(paged, { ...current, approval });
}
