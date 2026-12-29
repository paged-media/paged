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

// Direct Layout 31.01 — what each paginated placement put on the page: the
// rows that fit across its linked frames, the header that repeats, and when
// the chain runs out of frames, the first row no frame holds with a way to
// the frame the next one would thread from.

import type { CSSProperties, ReactElement } from "react";
import { font, radius, space } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import type { BundleHost } from "@paged-media/plugin-api";

import { PLACE } from "../messages";
import type { ChainPlacementSummary } from "../placement-summary";

const line: CSSProperties = {
  margin: 0,
  font: `var(--dock-text, 14px)/1.45 ${font.sans}`,
  color: "var(--pg-fg)",
};

const warn: CSSProperties = {
  ...line,
  padding: "6px 8px",
  borderRadius: radius.sm,
  background: "var(--pg-warning-bg, var(--pg-muted))",
  color: "var(--pg-warning-fg, var(--pg-fg))",
};

const link: CSSProperties = {
  font: `500 var(--dock-text, 14px) ${font.sans}`,
  color: "var(--pg-link, var(--pg-primary))",
  background: "none",
  border: "none",
  padding: 0,
  cursor: "pointer",
  textDecoration: "underline",
};

export function PlacementLines(props: {
  host: BundleHost;
  chains: readonly ChainPlacementSummary[];
}): ReactElement | null {
  const { t } = useStrings();
  if (props.chains.length === 0) return null;
  return (
    <div
      data-sheet-placements
      style={{
        display: "flex",
        flexDirection: "column",
        gap: space[1],
        marginTop: space[1],
      }}
    >
      {props.chains.map((c) => (
        <div
          key={c.storyId}
          data-sheet-placement={c.storyId}
          data-placement-frames={c.framesUsed}
          data-placement-first-unplaced={c.firstUnplacedRow ?? undefined}
          style={{ display: "flex", flexDirection: "column", gap: 2 }}
        >
          <p data-placement-fit style={line}>
            {t(PLACE.fits, {
              rows: Math.max(0, c.rowsPlaced - c.headerRows),
              frames: c.framesUsed,
            })}
          </p>
          <p data-placement-header style={line}>
            {t(PLACE.repeatHeader, { count: c.headerRows })}
          </p>
          {c.firstUnplacedRow !== null && (
            <p data-placement-overflow role="status" style={warn}>
              {t(PLACE.overflow, { row: c.firstUnplacedRow })}{" "}
              {c.lastFrameId && (
                <button
                  type="button"
                  data-placement-last-frame={c.lastFrameId}
                  onClick={() =>
                    void props.host.selection.set([
                      { kind: "textFrame", id: c.lastFrameId! },
                    ])
                  }
                  style={link}
                >
                  {t(PLACE.lastFrame)}
                </button>
              )}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}
