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

// Text for one record (engine ADR 1387), in the data workspace's Bind
// fields: what the selected copy, catalogue page, table or record flow shows
// of one record, field by field, each with the text kept there. Keep puts the
// user's text in the data's place for that record from then on; Use the
// data's drops it. Both make the output again. A text whose data changed
// since says so until it is kept again or dropped.

import {
  useEffect,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactElement,
} from "react";
import type { BundleHost } from "@paged-media/plugin-api";
import { space, status as statusColor } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import type { ShownRecord } from "../engine";
import type { ShownSelection } from "../kept-texts";
import { KEPT as M } from "../messages";
import type { DataSourceSession } from "../session";
import { selectionStore } from "./binding-inspector";
import { useSessionSnapshot } from "./use-session";

type Field = ShownRecord["fields"][number];

/** The text kept in a field, when one stands there. */
const keptText = (f: Field): string | null =>
  f.kept && f.kept.state !== "followed" ? f.kept.value : null;

function FieldRow({
  field,
  onWrite,
}: {
  field: Field;
  onWrite(value: string | null): void;
}): ReactElement {
  const { t } = useStrings();
  const kept = keptText(field);
  const [text, setText] = useState(kept ?? field.data ?? "");
  const conflict = field.kept?.state === "conflict" ? field.kept : null;
  return (
    <div style={wrap} data-data-kept-field={field.field}>
      <div style={row}>
        <code>{field.field}</code>
        <input
          aria-label={t(M.textOf, { field: field.field })}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button
          type="button"
          data-data-kept-keep
          title={t(M.keepTitle)}
          // Keeping the same text again answers a change of the data.
          disabled={text === (kept ?? field.data ?? "") && !conflict}
          onClick={() => onWrite(text)}
        >
          {t(M.keep)}
        </button>
        {kept !== null && (
          <button
            type="button"
            data-data-kept-drop
            title={t(M.dropTitle)}
            onClick={() => onWrite(null)}
          >
            {t(M.drop)}
          </button>
        )}
      </div>
      {conflict ? (
        <span
          style={{ ...note, color: statusColor.error }}
          data-data-kept-changed
        >
          {t(M.changedNow, {
            was: conflict.source ?? "",
            now: conflict.now ?? "",
          })}
        </span>
      ) : kept !== null ? (
        <span style={note} data-data-kept-data>
          {t(M.data, { text: field.data ?? "" })}
        </span>
      ) : null}
    </div>
  );
}

export function KeptTextSection({
  host,
  session,
}: {
  host: BundleHost;
  session: DataSourceSession;
}): ReactElement {
  const [snapshot] = useSessionSnapshot(session);
  const { t } = useStrings();
  const [store] = useState(() => selectionStore(host));
  const selection = useSyncExternalStore(store.subscribe, store.read);
  const key = selection.map((e) => `${e.kind}:${String(e.id)}`).join(" ");
  // The record asked for, of the selection it was asked for.
  const [asked, setAsked] = useState<{ key: string; record: number } | null>(
    null,
  );
  const record = asked?.key === key ? asked.record : undefined;
  const [found, setFound] = useState<{
    key: string;
    shown: ShownSelection | null;
  } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [writes, setWrites] = useState(0);
  useEffect(() => {
    let live = true;
    void session
      .shownRecordAt(store.read(), record)
      .catch(() => null)
      .then((shown) => {
        if (live) setFound({ key, shown });
      });
    return () => {
      live = false;
    };
    // The snapshot changes when the data or a binding does.
  }, [session, store, key, record, writes, snapshot]);

  const shown = found?.key === key ? found.shown : null;
  async function write(field: string, value: string | null): Promise<void> {
    if (!shown) return;
    const r = await session.keepShownText({
      name: shown.name,
      record: shown.record,
      field,
      value,
    });
    setMessage(
      r.ok
        ? t(value === null ? M.dropped : M.kept)
        : t(M.failed, { reason: r.reason }),
    );
    setWrites((n) => n + 1);
  }
  return (
    <section style={wrap} data-data-kept aria-label={t(M.section)}>
      <strong>{t(M.section)}</strong>
      {!shown ? (
        <p style={note} data-data-kept-empty>
          {t(M.hint)}
        </p>
      ) : (
        <>
          <div style={row}>
            <code data-data-kept-name>{shown.name}</code>
            <label>
              {t(M.recordNumber)}{" "}
              <host.widgets.NumericField
                value={shown.record + 1}
                min={1}
                step={1}
                precision={0}
                ariaLabel={t(M.recordNumber)}
                onCommit={(n) =>
                  setAsked({ key, record: Math.max(0, Math.round(n) - 1) })
                }
              />
            </label>
            {shown.key && (
              <span style={note} data-data-kept-key>
                {shown.named}
              </span>
            )}
          </div>
          {shown.key ? (
            shown.fields.map((f) => (
              <FieldRow
                key={`${shown.name} ${shown.record} ${f.field} ${JSON.stringify([f.data, f.kept])}`}
                field={f}
                onWrite={(value) => void write(f.field, value)}
              />
            ))
          ) : (
            <p style={note} data-data-kept-no-key>
              {t(M.noKey, { query: shown.query })}
            </p>
          )}
        </>
      )}
      {message && (
        <p style={note} role="status" data-data-kept-msg>
          {message}
        </p>
      )}
    </section>
  );
}

const wrap: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: space[1],
};
const row: CSSProperties = {
  display: "flex",
  gap: space[2],
  alignItems: "center",
  flexWrap: "wrap",
};
const note: CSSProperties = {
  margin: 0,
  fontSize: 12,
  color: "var(--pg-muted-fg)",
};
