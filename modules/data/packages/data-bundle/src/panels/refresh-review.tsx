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

// Data ADR 570: Review refresh. What a refresh would change, binding by
// binding (what the field shows, what the data now says), and for each the
// user's choice: use the new value, keep mine (remembered against that
// value, asked again when the source changes) or decide later. Nothing is
// written until Apply.

import { useState, type CSSProperties } from "react";
import { FieldSelect } from "@paged-media/panel-kit";

import { useStrings } from "@paged-media/strings";

import { REVIEW } from "../messages";
import type {
  RefreshDecision,
  RefreshProposal,
  RefreshReviewMethods,
} from "../refresh-review";

const row: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  flexWrap: "wrap",
};
const muted: CSSProperties = {
  color: "var(--pg-muted-fg, #5b5b57)",
  fontSize: 12,
};
const cell: CSSProperties = { padding: "2px 6px", verticalAlign: "top" };
const mono: CSSProperties = { fontFamily: "var(--pg-font-mono, monospace)" };

/** What a row starts as: the new value, unless the user kept their text
 *  against it before or edited or pinned the field. */
export function defaultDecision(p: RefreshProposal): RefreshDecision {
  return p.kept ||
    p.changedSinceKept ||
    p.status === "overridden" ||
    p.status === "pinned"
    ? "keep"
    : "accept";
}

export function RefreshReview({
  session,
  onDone,
}: {
  session: Pick<RefreshReviewMethods, "reviewRefresh" | "commitRefresh">;
  onDone(): void;
}) {
  const { t } = useStrings();
  const [rows, setRows] = useState<RefreshProposal[] | null>(null);
  const [choice, setChoice] = useState<Record<string, RefreshDecision>>({});
  const [busy, setBusy] = useState(false);
  const open = async () => {
    setBusy(true);
    // A promise's `finally`: the compiler does not compile try/finally.
    await session
      .reviewRefresh()
      .then((proposals) => {
        const found = proposals ?? [];
        setRows(found);
        setChoice(
          Object.fromEntries(found.map((p) => [p.binding, defaultDecision(p)])),
        );
      })
      .finally(() => setBusy(false));
  };
  const apply = async () => {
    setBusy(true);
    await session
      .commitRefresh(choice)
      .then(() => {
        setRows(null);
        onDone();
      })
      .finally(() => setBusy(false));
  };
  const why = (p: RefreshProposal) =>
    p.kept
      ? t(REVIEW.keptBefore)
      : p.changedSinceKept
        ? t(REVIEW.changedSinceKept)
        : p.status === "overridden"
          ? t(REVIEW.edited)
          : p.status === "pinned"
            ? t(REVIEW.pinned)
            : "";
  if (rows === null)
    return (
      <button
        type="button"
        data-data-refresh-review=""
        title={t(REVIEW.reviewTitle)}
        disabled={busy}
        onClick={() => void open()}
      >
        {t(REVIEW.review)}
      </button>
    );
  return (
    <div data-data-refresh-rows={rows.length} style={{ width: "100%" }}>
      {rows.length === 0 ? (
        <span role="status" style={muted}>
          {t(REVIEW.nothing)}
        </span>
      ) : (
        <table style={{ borderCollapse: "collapse", fontSize: 12 }}>
          <thead>
            <tr>
              <th style={cell}>{t(REVIEW.field)}</th>
              <th style={cell}>{t(REVIEW.current)}</th>
              <th style={cell}>{t(REVIEW.incoming)}</th>
              <th style={cell}>{t(REVIEW.decision)}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.binding} data-data-refresh-row={p.binding}>
                <td style={{ ...cell, ...mono }}>{p.binding}</td>
                <td style={cell}>{p.current ?? ""}</td>
                <td style={cell}>
                  {p.incoming ?? ""}
                  {why(p) ? <div style={muted}>{why(p)}</div> : null}
                </td>
                <td style={cell}>
                  <FieldSelect
                    aria-label={t(REVIEW.decisionFor, { field: p.binding })}
                    value={choice[p.binding] ?? "defer"}
                    onChange={(e) =>
                      setChoice({
                        ...choice,
                        [p.binding]: e.target.value as RefreshDecision,
                      })
                    }
                  >
                    <option value="accept">{t(REVIEW.accept)}</option>
                    <option value="keep">{t(REVIEW.keep)}</option>
                    <option value="defer">{t(REVIEW.defer)}</option>
                  </FieldSelect>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div style={row}>
        {rows.length > 0 ? (
          <button
            type="button"
            data-data-refresh-apply=""
            disabled={busy}
            onClick={() => void apply()}
          >
            {t(REVIEW.apply)}
          </button>
        ) : null}
        <button type="button" disabled={busy} onClick={() => setRows(null)}>
          {t(REVIEW.close)}
        </button>
      </div>
    </div>
  );
}
