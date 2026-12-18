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

// Direct Layout 31.03 — a workbook snapshot of a published dataset, and the
// review a newer revision waits for. The card names the revision the
// workbook holds; when the provider announces a newer one it compares
// (`session.reviewSnapshotUpdate`) and lists the local edits the update
// would replace. Nothing changes until "Update snapshot": Cancel leaves the
// workbook, its local edits and its revision as they are. "Keep a copy
// before updating" saves the workbook first, and a copy that cannot be
// saved stops the update.

import {
  useEffect,
  useState,
  type CSSProperties,
  type ReactElement,
} from "react";
import { Checkbox, color, font, radius, space } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import type { BundleHost } from "@paged-media/plugin-api";

import { SNAPSHOT as S } from "../messages";
import type { SessionState, WorkbookSession } from "../session";
import type { SnapshotReview } from "../snapshot-review";

const GRID_PANEL_ID = "media.paged.sheet.panel.grid";

const card: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: space[2],
  padding: "8px 10px",
  border: "1px solid var(--pg-border)",
  borderRadius: radius.sm,
  background: "var(--pg-bg)",
  font: `12px/1.45 ${font.sans}`,
  color: "var(--pg-fg)",
};

const warn: CSSProperties = {
  margin: 0,
  padding: "6px 8px",
  borderRadius: radius.sm,
  background: "var(--pg-warning-bg, var(--pg-muted))",
  color: "var(--pg-warning-fg, var(--pg-fg))",
};

const button: CSSProperties = {
  font: `500 12px ${font.sans}`,
  color: "var(--pg-fg)",
  background: "var(--pg-bg)",
  border: "1px solid var(--pg-border)",
  borderRadius: radius.md,
  padding: "4px 10px",
  cursor: "pointer",
};

const primary: CSSProperties = {
  ...button,
  color: color.primaryFg,
  background: "var(--pg-primary)",
  border: "none",
};

const cellStyle: CSSProperties = {
  padding: "2px 6px",
  borderBottom: "1px solid var(--pg-border)",
  fontVariantNumeric: "tabular-nums",
  textAlign: "left",
};

export function SnapshotCard(props: {
  host: BundleHost;
  session: WorkbookSession;
  state: SessionState;
}): ReactElement | null {
  const { host, session, state } = props;
  const { t } = useStrings();
  const ds = state.dataSource;
  const stale = !!ds && ds.live === false && ds.stale;
  const revision = ds?.revision ?? "";
  // A review and an open confirmation belong to the revision they were
  // made for: a newer one (or an update) leaves both behind.
  const key = `${ds?.providerId ?? ""}@${revision}:${stale ? "stale" : ""}`;
  const [fetched, setFetched] = useState<{
    key: string;
    review: SnapshotReview | null;
  } | null>(null);
  const review = fetched?.key === key ? fetched.review : null;
  const [confirmingKey, setConfirmingKey] = useState<string | null>(null);
  const confirming = confirmingKey === key;
  const [keepCopy, setKeepCopy] = useState(true);
  const [message, setMessage] = useState<string | null>(null);

  // Compare again whenever the snapshot's revision or staleness changes.
  useEffect(() => {
    if (!stale) return;
    let live = true;
    void session.reviewSnapshotUpdate().then((r) => {
      if (live) setFetched({ key, review: r });
    });
    return () => {
      live = false;
    };
  }, [stale, key, session]);

  if (!ds || ds.kind === "table" || ds.live !== false) return null;

  const update = async () => {
    if (!review) return;
    if (keepCopy) {
      const copy = session.saveWorkbook();
      let saved = false;
      let reason = "";
      if (!copy) reason = "no workbook";
      else if (!host.supports("shell.saveFile@1")) reason = "no file save";
      else
        saved = await host.shell
          .saveFile({
            suggestedName: copy.fileName.replace(
              /(\.\w+)$/,
              ` (revision ${review.fromRevision})$1`,
            ),
            bytes: copy.bytes,
            mimeType:
              "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          })
          .catch((err: unknown) => {
            reason = String(err);
            return false;
          });
      if (!saved) {
        setMessage(t(S.copyFailed, { reason: reason || "cancelled" }));
        return;
      }
    }
    const r = await session.applySnapshotUpdate();
    setConfirmingKey(null);
    setMessage(
      r.ok
        ? t(S.updated, { revision: review.toRevision })
        : t(S.updateFailed, { reason: r.message }),
    );
  };

  return (
    <div
      data-sheet-snapshot={ds.providerId}
      data-snapshot-revision={ds.revision}
      style={card}
    >
      <div style={{ fontWeight: 600 }}>{state.fileName ?? ds.providerId}</div>
      {stale && review && (
        <>
          <p data-snapshot-available role="status" style={warn}>
            {t(S.available, { revision: review.toRevision })}{" "}
            {t(S.overlaps, { count: review.overlaps.length })}
          </p>
          {review.overlaps.length > 0 && (
            <table
              data-snapshot-overlaps
              style={{ borderCollapse: "collapse", width: "100%" }}
            >
              <thead>
                <tr>
                  {t(S.keyLocalIncoming, { key: review.keyField })
                    .split(" / ")
                    .map((h) => (
                      <th key={h} style={{ ...cellStyle, fontWeight: 600 }}>
                        {h}
                      </th>
                    ))}
                </tr>
              </thead>
              <tbody>
                {review.overlaps.map((o) => (
                  <tr
                    key={`${o.row}:${o.col}`}
                    data-snapshot-overlap={`${o.key}:${o.field}`}
                  >
                    <td style={cellStyle}>{o.key}</td>
                    <td style={cellStyle}>{o.local}</td>
                    <td style={cellStyle}>{o.incoming}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <Checkbox
            checked={keepCopy}
            onChange={setKeepCopy}
            label={t(S.keepCopy)}
            inputProps={{ "data-snapshot-keep-copy": "" } as never}
          />
          {confirming ? (
            <div
              data-snapshot-confirm
              style={{
                display: "flex",
                flexDirection: "column",
                gap: space[1],
              }}
            >
              <span>
                {t(S.confirmText, {
                  revision: review.toRevision,
                  count: review.overlaps.length,
                })}
              </span>
              <div style={{ display: "flex", gap: space[1] }}>
                <button
                  type="button"
                  data-snapshot-cancel
                  onClick={() => setConfirmingKey(null)}
                  style={button}
                >
                  {t(S.cancel)}
                </button>
                <button
                  type="button"
                  data-snapshot-update
                  onClick={() => void update()}
                  style={primary}
                >
                  {t(S.update)}
                </button>
              </div>
            </div>
          ) : (
            <div style={{ display: "flex", gap: space[1] }}>
              <button
                type="button"
                data-snapshot-review
                title={t(S.reviewTitle)}
                onClick={() => {
                  setMessage(null);
                  setConfirmingKey(key);
                }}
                style={primary}
              >
                {t(S.review)}
              </button>
              <button
                type="button"
                data-snapshot-open-grid
                onClick={() => host.shell.openPanel(GRID_PANEL_ID)}
                style={button}
              >
                {t(S.openGrid)}
              </button>
            </div>
          )}
        </>
      )}
      {message && (
        <p data-snapshot-message role="status" style={{ margin: 0 }}>
          {message}
        </p>
      )}
    </div>
  );
}
