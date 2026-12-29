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

// A check's findings by severity, each opening its object or page: the PDF
// check's and the print check's in Preflight.

import { locatorWords, type CheckFinding } from "@paged-media/shell";
import { defineMessages, useStrings } from "@paged-media/strings";

const M = defineMessages("app.cockpitPreflightPanel", {
  openFinding: "Open {where}",
});

export function GroupKicker({
  groupKey,
  label,
  count,
  tone,
}: {
  groupKey: string;
  label: string;
  count: number;
  tone: string;
}) {
  return (
    <div
      className="pg-panel-heading"
      data-preflight-group={groupKey}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 6,
        color: tone,
        marginTop: 2,
      }}
    >
      <span
        style={{
          width: 7,
          height: 7,
          borderRadius: "50%",
          background: tone,
        }}
      />
      {label} · {count}
    </div>
  );
}

/** A severity group: its kicker and its findings, each opening its object
 *  or page. */
export function FindingGroup({
  groupKey,
  label,
  tone,
  findings,
  all,
  names,
  cursor,
  onOpen,
  source,
}: {
  groupKey: string;
  label: string;
  tone: string;
  findings: readonly CheckFinding[];
  all: readonly CheckFinding[];
  names: ReadonlyMap<string, string>;
  cursor: number;
  onOpen: (index: number) => void;
  /** What found them. */
  source: string;
}) {
  const strings = useStrings();
  return (
    <>
      <GroupKicker
        groupKey={groupKey}
        label={label}
        count={findings.length}
        tone={tone}
      />
      {findings.map((f) => {
        const index = all.indexOf(f);
        const where = locatorWords(strings, f, names);
        const opens = f.item !== null || f.pageIndex !== null;
        return (
          <button
            key={index}
            type="button"
            data-preflight-finding
            data-finding-code={f.code}
            data-finding-page={f.pageIndex ?? undefined}
            data-finding-item={f.item ? "" : undefined}
            aria-current={index === cursor ? "true" : undefined}
            disabled={!opens}
            title={
              where
                ? `${strings.t(M.openFinding, { where })} · ${f.code}`
                : f.code
            }
            onClick={opens ? () => onOpen(index) : undefined}
            className="pg-ui-xs"
            style={{
              display: "block",
              width: "100%",
              textAlign: "left",
              border: "1px solid var(--pg-border)",
              borderLeft: `3px solid ${tone}`,
              borderRadius: "var(--radius-sm)",
              padding: "6px 8px",
              lineHeight: 1.35,
              background:
                index === cursor
                  ? "var(--pg-selected-ref, transparent)"
                  : "transparent",
              color: "var(--pg-fg)",
              cursor: opens ? "pointer" : "default",
              font: "inherit",
            }}
          >
            <span style={{ display: "block" }}>{f.message}</span>
            <span
              data-finding-where=""
              style={{ display: "flex", gap: 6, marginTop: 2 }}
            >
              {where && <span>{where}</span>}
              <span style={{ color: "var(--pg-text-secondary)" }}>
                {source}
              </span>
            </span>
          </button>
        );
      })}
    </>
  );
}
