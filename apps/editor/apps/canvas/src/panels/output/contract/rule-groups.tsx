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

// The rule groups of a publication contract (editor ADR 1236; the brief's
// 21.10): Print requirements, Images, Fonts and Data, each with its rules,
// what the document is beside what they require, the findings still open
// against them, and — on a contract proposed from the document — Confirm
// group. Changes lists what moved since a group was confirmed.

import type { ReactNode } from "react";

import { usePaged } from "@paged-media/shell";
import { KitCheckbox, KitSelect, NumericField } from "@paged-media/ui";
import { defineMessages, useStrings, type Strings } from "@paged-media/strings";

import { confirmGroup, writeContract } from "../../../contract/actions";
import {
  groupOfCheck,
  type ContractCheck,
  type DetectedValues,
} from "../../../contract/assess";
import {
  groupChanges,
  groupState,
  RULE_GROUPS,
  type PublicationContract,
  type RuleGroup,
} from "../../../contract/model";
import { mutedStyle, Row, TextField } from "./parts";

const M = defineMessages("app.contractPanel", {
  standard: "PDF standard",
  pdf17: "PDF 1.7",
  pdfx4: "PDF/X-4",
  pageSize: "Page size",
  requirePage: "Every page has one size",
  width: "W",
  height: "H",
  bleed: "Least bleed",
  intent: "Output intent",
  requireIntent: "Needs an output intent",
  profile: "Profile name contains",
  noRgb: "No RGB pictures",
  fonts: "Fonts",
  fontsAvailable: "Every font available",
  allowed: "Allowed families (comma-separated, empty: any)",
  ppi: "Least resolution",
  data: "Data",
  dataComplete: "Required fields filled and no data issue",
});

const G = defineMessages("app.contractGroups", {
  print: "Print requirements",
  images: "Images",
  fonts: "Fonts",
  data: "Data",
  confirmed: "Confirmed",
  changed: "Changed since confirmed",
  toReview: "To review",
  confirm: "Confirm group",
  found: "{label} · Found {value}",
  none: "none",
  pt: "{value} pt",
  size: "{w} × {h} pt",
  sizeOthers:
    "{w} × {h} pt, {count, plural, one {# page differs} other {# pages differ}}",
  ppiValue: "{value} ppi",
  notMeasured: "not measured",
  atFloor: "{value} ppi or more",
  missingLinks: "Missing links",
  missingFonts: "Missing fonts",
  rgbPictures: "RGB pictures",
  emptyFields: "Empty required fields",
  dataIssues: "Data issues",
  open: "Open",
  noChangesYet:
    "No group is confirmed yet, so there is no earlier draft to compare with.",
  noChanges: "No changes since the groups were confirmed.",
  change: "{field}: {before} → {after}",
  absent: "not required",
  on: "On",
  off: "Off",
});

const list = (text: string) =>
  text
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

const GROUP_TITLE: Record<RuleGroup, string> = {
  print: G.print,
  images: G.images,
  fonts: G.fonts,
  data: G.data,
};

/** A group's rules, the document beside them, its open findings, and
 *  Confirm group. */
export function RuleGroupCard({
  group,
  contract,
  checks,
  detected,
}: {
  group: RuleGroup;
  contract: PublicationContract;
  checks: readonly ContractCheck[];
  detected: DetectedValues | null;
}) {
  const strings = useStrings();
  const paged = usePaged();
  const state = groupState(contract, group);
  const open = checks.filter(
    (c) =>
      groupOfCheck(c.id) === group &&
      (c.level === "blocker" || c.level === "warning"),
  );
  return (
    <section
      data-contract-group={group}
      data-contract-group-state={state}
      style={cardStyle}
    >
      <div style={{ display: "flex", alignItems: "baseline", gap: 6 }}>
        <strong style={{ flex: 1 }}>{strings.t(GROUP_TITLE[group])}</strong>
        {contract.review && (
          <span data-contract-group-badge style={badgeStyle(state)}>
            {strings.t(
              state === "confirmed"
                ? G.confirmed
                : state === "changed"
                  ? G.changed
                  : G.toReview,
            )}
          </span>
        )}
      </div>
      <GroupFields group={group} contract={contract} />
      {detected && (
        <ul data-contract-detected style={detectedList}>
          {detectedLines(strings, group, contract, detected).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {open.length > 0 && (
        <p data-contract-group-open style={{ margin: 0 }}>
          <strong>{strings.t(G.open)}:</strong>{" "}
          {open.map((c) => c.text).join(" ")}
        </p>
      )}
      {contract.review && state !== "confirmed" && (
        <button
          type="button"
          data-contract-confirm={group}
          onClick={() => void confirmGroup(paged, group)}
          className="pg-outline-button"
          style={{ alignSelf: "flex-start" }}
        >
          {strings.t(G.confirm)}
        </button>
      )}
    </section>
  );
}

/** What the document is, beside what `group` requires. */
function detectedLines(
  strings: Strings,
  group: RuleGroup,
  contract: PublicationContract,
  d: DetectedValues,
): string[] {
  const found = (label: string, value: string) =>
    strings.t(G.found, { label, value });
  const n = (v: number) => String(Math.round(v * 100) / 100);
  switch (group) {
    case "print":
      return [
        found(
          strings.t(M.standard),
          strings.t(d.standard === "pdfx4" ? M.pdfx4 : M.pdf17),
        ),
        found(
          strings.t(M.pageSize),
          d.page
            ? d.page.others
              ? strings.t(G.sizeOthers, {
                  w: n(d.page.widthPt),
                  h: n(d.page.heightPt),
                  count: d.page.others,
                })
              : strings.t(G.size, {
                  w: n(d.page.widthPt),
                  h: n(d.page.heightPt),
                })
            : strings.t(G.none),
        ),
        found(
          strings.t(M.bleed),
          d.bleedPt !== null
            ? strings.t(G.pt, { value: n(d.bleedPt) })
            : strings.t(G.none),
        ),
        found(strings.t(M.intent), d.outputIntent ?? strings.t(G.none)),
      ];
    case "images":
      return [
        found(
          contract.minImagePpi !== undefined
            ? `${strings.t(M.ppi)} ${contract.minImagePpi}`
            : strings.t(M.ppi),
          d.lowestPpi !== null
            ? strings.t(G.ppiValue, { value: d.lowestPpi })
            : d.ppiAtFloor && contract.minImagePpi !== undefined
              ? strings.t(G.atFloor, { value: contract.minImagePpi })
              : strings.t(G.notMeasured),
        ),
        found(strings.t(G.missingLinks), String(d.missingLinks)),
        found(strings.t(G.rgbPictures), String(d.rgbImages)),
      ];
    case "fonts":
      return [found(strings.t(G.missingFonts), String(d.missingFonts))];
    case "data":
      return [
        found(strings.t(G.emptyFields), String(d.emptyRequiredFields)),
        found(strings.t(G.dataIssues), String(d.dataIssues)),
      ];
  }
}

/** The fields of `group`; each change is one undo step. */
function GroupFields({
  group,
  contract,
}: {
  group: RuleGroup;
  contract: PublicationContract;
}): ReactNode {
  const strings = useStrings();
  const paged = usePaged();
  const write = (next: PublicationContract) => void writeContract(paged, next);
  switch (group) {
    case "print":
      return (
        <>
          <Row label={strings.t(M.standard)}>
            <KitSelect
              data-contract-standard=""
              value={contract.standard}
              onChange={(e) =>
                write({
                  ...contract,
                  standard: e.target.value === "pdfx4" ? "pdfx4" : "pdf17",
                })
              }
            >
              <option value="pdf17">{strings.t(M.pdf17)}</option>
              <option value="pdfx4">{strings.t(M.pdfx4)}</option>
            </KitSelect>
          </Row>
          <KitCheckbox
            data-contract-require-page=""
            checked={contract.page !== undefined}
            onChange={(e) => {
              const next = { ...contract };
              const first = paged.document.handle?.pageSizesPt?.[0];
              if (e.target.checked && first)
                next.page = { widthPt: first[0], heightPt: first[1] };
              else delete next.page;
              write(next);
            }}
          >
            {strings.t(M.requirePage)}
          </KitCheckbox>
          {contract.page && (
            <Row label={strings.t(M.pageSize)}>
              <div
                style={{ display: "flex", gap: 6 }}
                data-contract-page-size=""
              >
                <NumericField
                  length
                  label={strings.t(M.width)}
                  value={contract.page.widthPt}
                  min={1}
                  onCommit={(v) =>
                    write({
                      ...contract,
                      page: { ...contract.page!, widthPt: v },
                    })
                  }
                />
                <NumericField
                  length
                  label={strings.t(M.height)}
                  value={contract.page.heightPt}
                  min={1}
                  onCommit={(v) =>
                    write({
                      ...contract,
                      page: { ...contract.page!, heightPt: v },
                    })
                  }
                />
              </div>
            </Row>
          )}
          <Row label={strings.t(M.bleed)}>
            <div data-contract-bleed="">
              <NumericField
                length
                value={contract.bleedPt ?? 0}
                min={0}
                onCommit={(v) => {
                  const next = { ...contract };
                  if (v > 0) next.bleedPt = v;
                  else delete next.bleedPt;
                  write(next);
                }}
              />
            </div>
          </Row>
          <KitCheckbox
            data-contract-require-intent=""
            checked={contract.outputIntent?.required === true}
            onChange={(e) =>
              write({
                ...contract,
                outputIntent: {
                  ...contract.outputIntent,
                  required: e.target.checked,
                },
              })
            }
          >
            {strings.t(M.requireIntent)}
          </KitCheckbox>
          {contract.outputIntent?.required && (
            <Row label={strings.t(M.profile)}>
              <TextField
                data="data-contract-profile"
                value={contract.outputIntent.profile ?? ""}
                onCommit={(v) =>
                  write({
                    ...contract,
                    outputIntent: {
                      required: true,
                      ...(v.trim() ? { profile: v.trim() } : {}),
                    },
                  })
                }
              />
            </Row>
          )}
        </>
      );
    case "images":
      return (
        <>
          <Row label={strings.t(M.ppi)}>
            <div data-contract-ppi="">
              <NumericField
                value={contract.minImagePpi ?? 0}
                suffix="ppi"
                min={0}
                max={2400}
                precision={0}
                onCommit={(v) => {
                  const next = { ...contract };
                  if (v > 0) next.minImagePpi = Math.round(v);
                  else delete next.minImagePpi;
                  write(next);
                }}
              />
            </div>
          </Row>
          <KitCheckbox
            data-contract-no-rgb=""
            checked={contract.noRgbImages === true}
            onChange={(e) =>
              write({ ...contract, noRgbImages: e.target.checked })
            }
          >
            {strings.t(M.noRgb)}
          </KitCheckbox>
        </>
      );
    case "fonts":
      return (
        <>
          <KitCheckbox
            data-contract-fonts=""
            checked={contract.fonts?.available === true}
            onChange={(e) =>
              write({
                ...contract,
                fonts: { ...contract.fonts, available: e.target.checked },
              })
            }
          >
            {strings.t(M.fontsAvailable)}
          </KitCheckbox>
          <Row label={strings.t(M.allowed)}>
            <TextField
              data="data-contract-allowed"
              value={(contract.fonts?.allowed ?? []).join(", ")}
              onCommit={(v) => {
                const allowed = list(v);
                write({
                  ...contract,
                  fonts: {
                    available: contract.fonts?.available ?? false,
                    ...(allowed.length ? { allowed } : {}),
                  },
                });
              }}
            />
          </Row>
        </>
      );
    case "data":
      return (
        <>
          <KitCheckbox
            data-contract-data=""
            checked={contract.dataComplete === true}
            onChange={(e) =>
              write({ ...contract, dataComplete: e.target.checked })
            }
          >
            {strings.t(M.dataComplete)}
          </KitCheckbox>
        </>
      );
  }
}

/** What changed since each group was confirmed (the brief's Compare). */
export function ContractChanges({
  contract,
}: {
  contract: PublicationContract;
}) {
  const strings = useStrings();
  const confirmedAny = RULE_GROUPS.some((g) => contract.review?.confirmed[g]);
  const changes = RULE_GROUPS.flatMap((g) =>
    groupChanges(contract, g).map((c) => ({ group: g, ...c })),
  );
  if (!confirmedAny)
    return (
      <p data-contract-changes="none" style={mutedStyle}>
        {strings.t(G.noChangesYet)}
      </p>
    );
  if (changes.length === 0)
    return (
      <p data-contract-changes="none" style={mutedStyle}>
        {strings.t(G.noChanges)}
      </p>
    );
  return (
    <ul data-contract-changes={changes.length} style={detectedList}>
      {changes.map((c) => (
        <li key={`${c.group}|${c.field}`} data-contract-change={c.field}>
          {strings.t(GROUP_TITLE[c.group])} ·{" "}
          {strings.t(G.change, {
            field: fieldLabel(strings, c.field),
            before: valueText(strings, c.before),
            after: valueText(strings, c.after),
          })}
        </li>
      ))}
    </ul>
  );
}

function fieldLabel(strings: Strings, field: string): string {
  switch (field) {
    case "standard":
      return strings.t(M.standard);
    case "page":
      return strings.t(M.pageSize);
    case "bleedPt":
      return strings.t(M.bleed);
    case "outputIntent":
      return strings.t(M.intent);
    case "minImagePpi":
      return strings.t(M.ppi);
    case "noRgbImages":
      return strings.t(M.noRgb);
    case "fonts":
      return strings.t(M.fonts);
    default:
      return strings.t(M.data);
  }
}

function valueText(strings: Strings, v: unknown): string {
  if (v === null || v === undefined) return strings.t(G.absent);
  if (v === true) return strings.t(G.on);
  if (v === false) return strings.t(G.off);
  if (v === "pdfx4") return strings.t(M.pdfx4);
  if (v === "pdf17") return strings.t(M.pdf17);
  if (typeof v === "number") return String(Math.round(v * 100) / 100);
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (typeof o.widthPt === "number" && typeof o.heightPt === "number")
      return strings.t(G.size, {
        w: String(Math.round(o.widthPt * 100) / 100),
        h: String(Math.round(o.heightPt * 100) / 100),
      });
    if (typeof o.required === "boolean")
      return o.required
        ? typeof o.profile === "string"
          ? o.profile
          : strings.t(G.on)
        : strings.t(G.off);
    if (typeof o.available === "boolean")
      return [
        strings.t(o.available ? G.on : G.off),
        ...(Array.isArray(o.allowed) ? [o.allowed.join(", ")] : []),
      ].join(" · ");
  }
  return String(v);
}

const cardStyle = {
  display: "grid",
  gap: 6,
  padding: 8,
  border: "1px solid var(--chrome-border)",
  borderRadius: "var(--radius-md)",
} as const;

const detectedList = {
  listStyle: "none",
  margin: 0,
  padding: 0,
  display: "grid",
  gap: 2,
  color: "var(--pg-muted-fg)",
} as const;

const badgeStyle = (state: string) =>
  ({
    fontSize: "var(--dock-text-2)",
    fontWeight: 600,
    color:
      state === "confirmed"
        ? "var(--status-approved)"
        : state === "changed"
          ? "var(--status-review)"
          : "var(--pg-muted-fg)",
  }) as const;
