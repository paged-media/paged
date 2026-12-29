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

// One line that says where the workbook's cells come from and what an edit
// does there (Direct Layout 31.03): Workbook and Grid show it above their
// controls, so a write never lands somewhere the author did not expect.

import type { CSSProperties, ReactElement } from "react";
import { font, space } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import { SOURCE } from "../messages";
import type { SessionState } from "../session";
import { sourceRelationship } from "../source-relationship";

const line: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: space[1],
  margin: 0,
  font: `var(--dock-text-2, 13px)/1.5 ${font.sans}`,
  color: "var(--pg-muted-fg)",
};

export function SourceLine(props: {
  state: SessionState;
}): ReactElement | null {
  const { t } = useStrings();
  const rel = sourceRelationship(props.state);
  if (rel.kind === "none") return null;
  const text =
    rel.kind === "file"
      ? t(SOURCE.file, { name: rel.name })
      : rel.kind === "snapshot"
        ? t(SOURCE.snapshot, { name: rel.name, revision: rel.revision })
        : rel.kind === "live"
          ? t(SOURCE.live, { name: rel.name, revision: rel.revision })
          : rel.writable
            ? t(SOURCE.table, { name: rel.name })
            : t(SOURCE.query, { name: rel.name });
  return (
    <p data-sheet-source={rel.kind} style={line}>
      <span style={{ fontWeight: 600 }}>{t(SOURCE.label)}</span>
      <span data-sheet-source-text>{text}</span>
      {rel.kind === "snapshot" && rel.stale && (
        <span data-sheet-source-newer>{t(SOURCE.newer)}</span>
      )}
    </p>
  );
}
