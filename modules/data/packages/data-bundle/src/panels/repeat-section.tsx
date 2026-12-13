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

// The Bindings panel's "Repeat with data" section (data ADR 571): the group
// selected on the page repeated once per record of the picked query, the
// columns and the gaps set here. The composition is the engine's (engine ADR
// 1385, `session.repeatWithData`): each copy filled from its record, as tall
// as its text, set in columns onto as many pages as it takes; a second run
// replaces the copies of the first.

import { useState, useSyncExternalStore, type ReactElement } from "react";

import type { BundleHost } from "@paged-media/plugin-api";
import { color, space } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import { REPEAT as M } from "../messages";
import { selectedGroup } from "../repeat";
import type { DataSourceSession } from "../session";

const row = {
  display: "flex",
  gap: space[2],
  flexWrap: "wrap",
  alignItems: "center",
} as const;

const note = { color: color.mutedFg, fontSize: "11px", lineHeight: 1.5 };

export function RepeatSection(props: {
  host: BundleHost;
  session: DataSourceSession;
  /** The query the panel's "Records from" names (defining it if needed). */
  pickQuery: () => string | null;
}): ReactElement {
  const { host, session, pickQuery } = props;
  const { t } = useStrings();
  const group = useSyncExternalStore(
    (onChange) => {
      const d = host.selection.onDidChange(onChange);
      return () => d.dispose();
    },
    () => selectedGroup(host.selection.get()),
  );
  const [columns, setColumns] = useState(1);
  const [columnGap, setColumnGap] = useState(0);
  const [rowGap, setRowGap] = useState(0);
  const [message, setMessage] = useState<string | null>(null);

  async function run(): Promise<void> {
    const query = pickQuery();
    if (!group || !query) return;
    const r = await session.repeatWithData({
      group,
      query,
      columns,
      columnGapPt: columnGap,
      rowGapPt: rowGap,
    });
    setMessage(
      r.ok
        ? t(M.done, { copies: r.copies, pages: r.pages.length })
        : t(M.failed, { reason: r.error ?? "" }),
    );
  }

  return (
    <div data-data-repeat title={t(M.sectionTitle)}>
      <div style={row}>
        <strong>{t(M.section)}</strong>
        {group ? (
          <span data-data-repeat-group>{t(M.group, { group })}</span>
        ) : (
          <span style={note}>{t(M.selectGroup)}</span>
        )}
      </div>
      <div style={row}>
        <label data-data-repeat-columns>
          {t(M.columns)}{" "}
          <host.widgets.NumericField
            value={columns}
            min={1}
            step={1}
            precision={0}
            ariaLabel={t(M.columns)}
            onCommit={(v) => setColumns(Math.max(1, Math.round(v)))}
          />
        </label>
        <label data-data-repeat-column-gap>
          {t(M.columnGap)}{" "}
          <host.widgets.NumericField
            value={columnGap}
            length
            min={0}
            ariaLabel={t(M.columnGap)}
            onCommit={(v) => setColumnGap(v)}
          />
        </label>
        <label data-data-repeat-row-gap>
          {t(M.rowGap)}{" "}
          <host.widgets.NumericField
            value={rowGap}
            length
            min={0}
            ariaLabel={t(M.rowGap)}
            onCommit={(v) => setRowGap(v)}
          />
        </label>
        <button
          type="button"
          data-data-repeat-run
          disabled={!group}
          title={t(M.runTitle)}
          onClick={() => {
            void run();
          }}
        >
          {t(M.run)}
        </button>
      </div>
      {message && (
        <p style={note} data-data-repeat-msg>
          {message}
        </p>
      )}
    </div>
  );
}
