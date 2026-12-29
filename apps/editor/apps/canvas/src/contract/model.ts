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

// The living publication contract (editor ADR 1236; the UX strategy's
// Concept I): what a publication promises to be — its output and PDF
// standard, its page size and bleed, its colour, fonts and image
// resolution, that its data is complete, and who approved it — stored with
// the document as its own label `x-paged:contract` (PM-0018's carrier:
// undoable, kept by `.paged` and by an IDML export). PURE: the record, its
// shape check, its encoding.

import { decodeEnvelope, encodeEnvelope } from "@paged-media/helpers";

export const CONTRACT_LABEL = "x-paged:contract";
export const CONTRACT_VERSION = 1;

export type ApprovalStatus =
  "draft" | "in-review" | "approved" | "changes-requested";

/** One signature (engine ADR 1388): who, when, on which pages. */
export interface ContractSignature {
  by: string;
  at: number;
  /** The digest of the pages signed; one on other pages does not count. */
  digest: string;
  /** The name is typed, not proven. */
  verified: false;
  note?: string;
}

export interface ContractApproval {
  status: ApprovalStatus;
  /** Who reviews it, as the team names them. */
  reviewers: string[];
  /** Who last changed the status, and when (ms since the epoch). */
  by?: string;
  at?: number;
  note?: string;
  /** Two different names sign before it is approved. */
  secondPerson?: boolean;
  /** Who signed these pages; the engine writes them, a change of status
   *  clears them. */
  signatures?: ContractSignature[];
}

export interface PublicationContract {
  /** The PDF standard the output meets. */
  standard: "pdfx4" | "pdf17";
  /** The trim size every page has, pt; absent: not required. */
  page?: { widthPt: number; heightPt: number };
  /** The least bleed on every side, pt; absent: not required. */
  bleedPt?: number;
  /** The output intent must be loaded; when `profile` is given, it is
   *  that one (its name contains it). */
  outputIntent?: { required: boolean; profile?: string };
  /** No RGB picture in the publication. */
  noRgbImages?: boolean;
  /** Every font is available; `allowed`, when given, the only families. */
  fonts?: { available: boolean; allowed?: string[] };
  /** The least effective resolution of a placed picture, ppi. */
  minImagePpi?: number;
  /** Required template fields are filled and the data has no issue. */
  dataComplete?: boolean;
  approval: ContractApproval;
  /** A contract proposed from a document (the brief's 21.10): each rule
   *  group is reviewed before approval. Absent on a contract written by
   *  hand, whose rules were chosen one by one. */
  review?: ContractReview;
  /** Checks the reviewers decided to let pass, each explicitly, with who,
   *  when and why. None unless someone records one. */
  exceptions?: ContractException[];
}

/** The rule groups a proposed contract is reviewed by. */
export type RuleGroup = "print" | "images" | "fonts" | "data";
export const RULE_GROUPS: readonly RuleGroup[] = [
  "print",
  "images",
  "fonts",
  "data",
];

export interface ContractReview {
  /** The document the rules were proposed from, and when. */
  derivedFrom: string;
  at: number;
  /** Each confirmed group's rules as they were confirmed (the previous
   *  draft Compare reads), by group. */
  confirmed: Partial<Record<RuleGroup, GroupRules>>;
}

export interface ContractException {
  /** The check it lets pass (`ContractCheck.id`). */
  check: string;
  /** What the check said when the exception was made. */
  text: string;
  /** The engine's findings it lets pass, by key (engine ADR 1519); empty
   *  for a check only the editor makes. Missing in one recorded before
   *  findings had a key. */
  findings?: string[];
  reason: string;
  by: string;
  at: number;
}

/** The rules of one group, as data (what a confirmation keeps). */
export type GroupRules = Readonly<Record<string, unknown>>;

/** The fields of a contract each group holds. */
export const GROUP_FIELDS: Readonly<
  Record<RuleGroup, readonly (keyof PublicationContract)[]>
> = {
  print: ["standard", "page", "bleedPt", "outputIntent"],
  images: ["minImagePpi", "noRgbImages"],
  fonts: ["fonts"],
  data: ["dataComplete"],
};

/** `contract`'s rules of `group`: every field, absent ones as null. */
export function groupRules(
  contract: PublicationContract,
  group: RuleGroup,
): GroupRules {
  return Object.fromEntries(
    GROUP_FIELDS[group].map((f) => [f, contract[f] ?? null]),
  );
}

/** `v` as JSON with every object's keys in order: the engine writes the
 *  label back (a sign-off) with its keys sorted. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (isRecord(v))
    return `{${Object.keys(v)
      .filter((k) => v[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`)
      .join(",")}}`;
  return JSON.stringify(v ?? null);
}

const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);

/** Where a group of a proposed contract stands: confirmed as it is,
 *  changed since it was confirmed, or not reviewed yet. A contract written
 *  by hand has every group confirmed. */
export function groupState(
  contract: PublicationContract,
  group: RuleGroup,
): "confirmed" | "changed" | "to-review" {
  if (!contract.review) return "confirmed";
  const at = contract.review.confirmed[group];
  if (!at) return "to-review";
  return same(at, groupRules(contract, group)) ? "confirmed" : "changed";
}

/** The groups still to review before approval. */
export function groupsToReview(contract: PublicationContract): RuleGroup[] {
  return RULE_GROUPS.filter((g) => groupState(contract, g) !== "confirmed");
}

/** What changed in `group` since it was confirmed: each field's value
 *  then and now. Empty when it was not confirmed or nothing changed. */
export function groupChanges(
  contract: PublicationContract,
  group: RuleGroup,
): { field: string; before: unknown; after: unknown }[] {
  const at = contract.review?.confirmed[group];
  if (!at) return [];
  const now = groupRules(contract, group);
  return GROUP_FIELDS[group].flatMap((f) =>
    same(at[f] ?? null, now[f])
      ? []
      : [{ field: f, before: at[f] ?? null, after: now[f] }],
  );
}

const STATUSES: readonly ApprovalStatus[] = [
  "draft",
  "in-review",
  "approved",
  "changes-requested",
];

const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const positive = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v > 0;
const strings = (v: unknown, max = 32): string[] =>
  Array.isArray(v)
    ? v
        .filter((s): s is string => typeof s === "string" && s.trim() !== "")
        .map((s) => s.trim().slice(0, 120))
        .slice(0, max)
    : [];

function readSignatures(v: unknown): ContractSignature[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 16).flatMap((s: unknown) =>
    isRecord(s) &&
    typeof s.by === "string" &&
    typeof s.at === "number" &&
    typeof s.digest === "string"
      ? [
          {
            by: s.by.slice(0, 120),
            at: s.at,
            digest: s.digest,
            verified: false as const,
            ...(typeof s.note === "string"
              ? { note: s.note.slice(0, 500) }
              : {}),
          },
        ]
      : [],
  );
}

/** The contract of a label value, field by field (ADR 247): a field that
 *  cannot be read is left out, never guessed. Null when there is none. */
export function readContract(
  text: string | null | undefined,
): PublicationContract | null {
  const env = decodeEnvelope<unknown>(text);
  const d = env && isRecord(env.data) ? env.data : null;
  if (!d) return null;
  const out: PublicationContract = {
    standard: d.standard === "pdfx4" ? "pdfx4" : "pdf17",
    approval: { status: "draft", reviewers: [] },
  };
  if (isRecord(d.page) && positive(d.page.widthPt) && positive(d.page.heightPt))
    out.page = { widthPt: d.page.widthPt, heightPt: d.page.heightPt };
  if (
    typeof d.bleedPt === "number" &&
    Number.isFinite(d.bleedPt) &&
    d.bleedPt >= 0
  )
    out.bleedPt = d.bleedPt;
  if (
    isRecord(d.outputIntent) &&
    typeof d.outputIntent.required === "boolean"
  ) {
    out.outputIntent = { required: d.outputIntent.required };
    if (
      typeof d.outputIntent.profile === "string" &&
      d.outputIntent.profile.trim()
    )
      out.outputIntent.profile = d.outputIntent.profile.trim().slice(0, 200);
  }
  if (typeof d.noRgbImages === "boolean") out.noRgbImages = d.noRgbImages;
  if (isRecord(d.fonts) && typeof d.fonts.available === "boolean") {
    out.fonts = { available: d.fonts.available };
    const allowed = strings(d.fonts.allowed, 64);
    if (allowed.length) out.fonts.allowed = allowed;
  }
  if (positive(d.minImagePpi)) out.minImagePpi = Math.round(d.minImagePpi);
  if (typeof d.dataComplete === "boolean") out.dataComplete = d.dataComplete;
  if (isRecord(d.approval)) {
    const a = d.approval;
    out.approval = {
      status: STATUSES.includes(a.status as ApprovalStatus)
        ? (a.status as ApprovalStatus)
        : "draft",
      reviewers: strings(a.reviewers),
    };
    if (typeof a.by === "string" && a.by.trim())
      out.approval.by = a.by.trim().slice(0, 120);
    if (typeof a.at === "number" && Number.isFinite(a.at))
      out.approval.at = a.at;
    if (typeof a.note === "string" && a.note.trim())
      out.approval.note = a.note.trim().slice(0, 500);
    if (a.secondPerson === true) out.approval.secondPerson = true;
    const signatures = readSignatures(a.signatures);
    if (signatures.length) out.approval.signatures = signatures;
  }
  if (
    isRecord(d.review) &&
    typeof d.review.derivedFrom === "string" &&
    typeof d.review.at === "number" &&
    Number.isFinite(d.review.at)
  ) {
    const confirmed: Partial<Record<RuleGroup, GroupRules>> = {};
    const c = isRecord(d.review.confirmed) ? d.review.confirmed : {};
    for (const g of RULE_GROUPS) {
      const rules = c[g];
      if (isRecord(rules))
        confirmed[g] = Object.fromEntries(
          GROUP_FIELDS[g].map((f) => [f, rules[f] ?? null]),
        );
    }
    out.review = {
      derivedFrom: d.review.derivedFrom.slice(0, 260),
      at: d.review.at,
      confirmed,
    };
  }
  if (Array.isArray(d.exceptions)) {
    const exceptions = d.exceptions.slice(0, 64).flatMap((e: unknown) =>
      isRecord(e) &&
      typeof e.check === "string" &&
      typeof e.reason === "string" &&
      e.reason.trim() !== "" &&
      typeof e.by === "string" &&
      e.by.trim() !== "" &&
      typeof e.at === "number"
        ? [
            {
              check: e.check.slice(0, 120),
              text: typeof e.text === "string" ? e.text.slice(0, 500) : "",
              ...(Array.isArray(e.findings)
                ? {
                    findings: e.findings
                      .filter((k): k is string => typeof k === "string")
                      .slice(0, 5000),
                  }
                : {}),
              reason: e.reason.trim().slice(0, 500),
              by: e.by.trim().slice(0, 120),
              at: e.at,
            },
          ]
        : [],
    );
    if (exceptions.length) out.exceptions = exceptions;
  }
  return out;
}

/** `contract` with each exception recorded before findings had a key naming
 *  the ones it lets pass, as `checks` show them now: every other surface
 *  reads them by key (engine ADR 1519). The same object when none is old. */
export function upgradedExceptions(
  contract: PublicationContract,
  checks: readonly { id: string; excepted?: boolean; findings?: string[] }[],
): PublicationContract {
  const old = (e: ContractException) => {
    const check = checks.find((c) => c.id === e.check && c.excepted);
    return e.findings === undefined && check ? check : null;
  };
  if (!contract.exceptions?.some(old)) return contract;
  return {
    ...contract,
    exceptions: contract.exceptions.map((e) => {
      const check = old(e);
      return check ? { ...e, findings: check.findings ?? [] } : e;
    }),
  };
}

/** The document's contract, from its meta's plugin metadata. */
export function contractOfMeta(
  meta: {
    pluginMetadata?: ReadonlyArray<{ key: string; value: string }>;
  } | null,
): PublicationContract | null {
  return readContract(
    meta?.pluginMetadata?.find((e) => e.key === CONTRACT_LABEL)?.value ?? null,
  );
}

/** The mutation that writes `contract` (null: removes it). One undo step. */
export function contractMutation(contract: PublicationContract | null): {
  op: "setDocumentMetadata";
  args: { key: string; value: string | null };
} {
  return {
    op: "setDocumentMetadata",
    args: {
      key: CONTRACT_LABEL,
      value: contract ? encodeEnvelope(contract, CONTRACT_VERSION) : null,
    },
  };
}
