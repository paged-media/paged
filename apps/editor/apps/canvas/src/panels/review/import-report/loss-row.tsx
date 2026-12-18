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

// One loss of a compatibility report (editor ADR 1222; the brief's 22.04):
// its title in the editor's words, where it stood (its pages and items, a
// click goes there and selects), and on demand the original diagnostic,
// the producer's own sentence and code.

import { useState, type CSSProperties } from "react";

import type { LossEntry } from "@paged-media/plugin-api";
import { font, radius, space } from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

import {
  areaOf,
  explainLoss,
  lossTitle,
  severityOfLoss,
} from "../compatibility-report";

const M = defineMessages("app.importReportPanel", {
  page: "Page {n}",
  showItems: "{count, plural, one {Show the item} other {Show the # items}}",
  original: "Original diagnostic · {format}",
  hideOriginal: "Hide diagnostic",
  times: "{count}×",
});

const TONE: Record<string, string> = {
  dropped: "var(--status-error)",
  approximated: "var(--status-review)",
  info: "var(--status-info)",
};

export function LossRow({
  entry,
  format,
  onPage,
  onItems,
}: {
  entry: LossEntry;
  /** The format the entry's producer read or wrote ("idml"). */
  format: string;
  onPage: (index: number) => void;
  onItems: (ids: readonly string[]) => void;
}) {
  const strings = useStrings();
  const [original, setOriginal] = useState(false);
  const t = (key: string, params?: Readonly<Record<string, string | number>>) =>
    strings.t(key, params);
  const severity = severityOfLoss(entry);
  return (
    <li
      data-loss
      data-loss-code={entry.code}
      data-loss-severity={severity}
      data-loss-area={areaOf(entry)}
      style={rowStyle}
    >
      <div style={{ display: "flex", alignItems: "baseline", gap: space[2] }}>
        <span aria-hidden style={{ ...dotStyle, background: TONE[severity] }} />
        <span data-loss-title style={{ fontWeight: 600 }}>
          {lossTitle(entry, t)}
        </span>
        {entry.count > 1 && (
          <span data-loss-count style={mutedStyle} className="pg-value">
            {strings.t(M.times, { count: entry.count })}
          </span>
        )}
      </div>
      <div style={actionsStyle}>
        {(entry.pages ?? []).map((p) => (
          <button
            key={p}
            type="button"
            data-loss-page={p}
            onClick={() => onPage(p)}
            style={linkButton}
          >
            {strings.t(M.page, { n: p + 1 })}
          </button>
        ))}
        {entry.items && entry.items.length > 0 && (
          <button
            type="button"
            data-loss-items
            onClick={() => onItems(entry.items!)}
            style={linkButton}
          >
            {strings.t(M.showItems, { count: entry.items.length })}
          </button>
        )}
        <button
          type="button"
          aria-expanded={original}
          data-loss-code-toggle
          onClick={() => setOriginal((o) => !o)}
          style={{ ...linkButton, color: "var(--pg-muted-fg)" }}
        >
          {original
            ? strings.t(M.hideOriginal)
            : strings.t(M.original, { format: format.toUpperCase() })}
        </button>
      </div>
      {original && (
        <div data-loss-original style={{ paddingLeft: 15 }}>
          <div data-loss-explanation>{explainLoss(entry, t)}</div>
          <code data-loss-code-text style={codeStyle}>
            {entry.code}
          </code>
        </div>
      )}
    </li>
  );
}

const rowStyle: CSSProperties = {
  padding: "6px 0",
  borderTop: "1px solid var(--chrome-border)",
  display: "flex",
  flexDirection: "column",
  gap: 3,
};

const dotStyle: CSSProperties = {
  width: 7,
  height: 7,
  borderRadius: radius.full,
  flex: "none",
  transform: "translateY(1px)",
};

const actionsStyle: CSSProperties = {
  paddingLeft: 15,
  display: "flex",
  flexWrap: "wrap",
  gap: space[2],
};

const codeStyle: CSSProperties = {
  display: "block",
  font: `11px ${font.mono}`,
  color: "var(--pg-muted-fg)",
};

export const mutedStyle: CSSProperties = { color: "var(--pg-muted-fg)" };

export const linkButton: CSSProperties = {
  border: "none",
  background: "transparent",
  padding: 0,
  font: `600 11px ${font.sans}`,
  color: "var(--pg-link, var(--pg-primary))",
  cursor: "pointer",
  alignSelf: "flex-start",
  textAlign: "start",
};

export const kicker: CSSProperties = {
  font: `700 10px ${font.sans}`,
  letterSpacing: font.trackingWide,
  textTransform: "uppercase",
  color: "var(--pg-muted-fg)",
  margin: 0,
};

export const card: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: space[2],
  padding: space[2],
  border: "1px solid var(--chrome-border)",
  borderRadius: radius.md,
};
