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
// replaces the copies of the first. Preview measures the copies in a copy of
// the document and lists each one's page and height, writing nothing;
// Compare previews one to four copies to a row and lists the pages each
// layout takes, a row of the list choosing its columns.

import { useState, useSyncExternalStore, type ReactElement } from "react";

import type { BundleHost } from "@paged-media/plugin-api";
import { color, space } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import { REPEAT as M } from "../messages";
import { selectedGroup, type RepeatResult } from "../repeat";
import type { DataSourceSession } from "../session";
import { RepeatPictures } from "./repeat-pictures";

const row = {
  display: "flex",
  gap: space[2],
  flexWrap: "wrap",
  alignItems: "center",
} as const;

const note = { color: color.mutedFg, fontSize: "11px", lineHeight: 1.5 };
const list = { ...note, margin: 0, paddingLeft: space[4] } as const;

const pt = (v: number): number => Math.round(v * 10) / 10;

/** The copies to a row Compare previews. */
const COMPARED = [1, 2, 3, 4] as const;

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
  // The picture fields chosen here, for the group they are of; until one is,
  // a run keeps the ones its layout names.
  const [pictures, setPictures] = useState<{
    group: string;
    fields: Record<string, string>;
  } | null>(null);
  const chosen = pictures && pictures.group === group ? pictures.fields : null;
  const [message, setMessage] = useState<string | null>(null);
  // The last preview, of the group it measured; a change of a setting
  // drops it, as it no longer says what a run would do.
  const [preview, setPreview] = useState<{
    group: string;
    result: RepeatResult;
  } | null>(null);
  const shown = preview && preview.group === group ? preview.result : null;
  // The last comparison, of the group it measured: per copies to a row,
  // the pages the layout takes (or why it cannot be set).
  const [compared, setCompared] = useState<{
    group: string;
    rows: { columns: number; pages: number | null; error?: string }[];
  } | null>(null);
  const comparison =
    compared && compared.group === group ? compared.rows : null;

  async function compare(): Promise<void> {
    const query = pickQuery();
    if (!group || !query) return;
    const rows: { columns: number; pages: number | null; error?: string }[] =
      [];
    for (const n of COMPARED) {
      const r = await session.repeatWithData({
        group,
        query,
        columns: n,
        columnGapPt: columnGap,
        rowGapPt: rowGap,
        ...(chosen ? { imageFields: chosen } : {}),
        preview: true,
      });
      rows.push(
        r.ok
          ? { columns: n, pages: r.pages.length }
          : { columns: n, pages: null, error: r.error ?? "" },
      );
    }
    setCompared({ group, rows });
    setPreview(null);
    setMessage(null);
  }

  async function run(asPreview: boolean): Promise<void> {
    const query = pickQuery();
    if (!group || !query) return;
    const r = await session.repeatWithData({
      group,
      query,
      columns,
      columnGapPt: columnGap,
      rowGapPt: rowGap,
      ...(chosen ? { imageFields: chosen } : {}),
      ...(asPreview ? { preview: true } : {}),
    });
    setPreview(asPreview && r.ok ? { group, result: r } : null);
    if (!r.ok) setMessage(t(M.failed, { reason: r.error ?? "" }));
    else if (asPreview)
      setMessage(
        t(M.previewDone, {
          copies: r.copies,
          pages: r.pages.length,
          tallest: pt(Math.max(0, ...r.placements.map((p) => p.height))),
        }),
      );
    else setMessage(t(M.done, { copies: r.copies, pages: r.pages.length }));
  }

  function changed(set: () => void): void {
    set();
    setPreview(null);
  }

  // A gap or a picture makes the comparison stale; the columns are what it
  // compares, so choosing one keeps it.
  function layoutChanged(set: () => void): void {
    changed(set);
    setCompared(null);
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
            onCommit={(v) =>
              changed(() => setColumns(Math.max(1, Math.round(v))))
            }
          />
        </label>
        <label data-data-repeat-column-gap>
          {t(M.columnGap)}{" "}
          <host.widgets.NumericField
            value={columnGap}
            length
            min={0}
            ariaLabel={t(M.columnGap)}
            onCommit={(v) => layoutChanged(() => setColumnGap(v))}
          />
        </label>
        <label data-data-repeat-row-gap>
          {t(M.rowGap)}{" "}
          <host.widgets.NumericField
            value={rowGap}
            length
            min={0}
            ariaLabel={t(M.rowGap)}
            onCommit={(v) => layoutChanged(() => setRowGap(v))}
          />
        </label>
        <RepeatPictures
          session={session}
          group={group}
          pickQuery={pickQuery}
          chosen={chosen}
          onChange={(fields) => {
            if (group) layoutChanged(() => setPictures({ group, fields }));
          }}
        />
        <button
          type="button"
          data-data-repeat-preview
          disabled={!group}
          title={t(M.previewTitle)}
          onClick={() => {
            void run(true);
          }}
        >
          {t(M.preview)}
        </button>
        <button
          type="button"
          data-data-repeat-compare
          disabled={!group}
          title={t(M.compareTitle)}
          onClick={() => {
            void compare();
          }}
        >
          {t(M.compare)}
        </button>
        <button
          type="button"
          data-data-repeat-run
          disabled={!group}
          title={t(M.runTitle)}
          onClick={() => {
            void run(false);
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
      {comparison && (
        <ul style={list} data-data-repeat-layouts>
          {comparison.map((c) => (
            <li key={c.columns} data-data-repeat-layout={c.columns}>
              <button
                type="button"
                aria-pressed={c.columns === columns}
                disabled={c.pages === null}
                title={c.error || t(M.chooseLayout)}
                onClick={() => changed(() => setColumns(c.columns))}
              >
                {c.pages === null
                  ? t(M.layoutRefused, { columns: c.columns })
                  : t(M.layoutPages, { columns: c.columns, pages: c.pages })}
              </button>
            </li>
          ))}
        </ul>
      )}
      {shown && (
        <ol style={list} data-data-repeat-copies>
          {shown.placements.map((p) => (
            <li key={p.record} data-data-repeat-copy>
              {t(M.copy, {
                name: p.key
                  ? Object.values(p.key).join(" · ")
                  : t(M.record, { n: p.record + 1 }),
                page: p.pageIndex + 1,
                height: pt(p.height),
              })}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
