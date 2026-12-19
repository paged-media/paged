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
// A variable binding's display format (data ADR 553): the pattern (plain,
// number, currency, percent, date) and the binding's locale, applied
// through the session and previewed at the first record. One editor for
// the Bindings panel's list and the data workspace's binding inspector
// (editor ADR 1245).

import { useState, type CSSProperties, type ReactElement } from "react";
import type { BundleHost } from "@paged-media/plugin-api";
import { FieldSelect, font, space } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import { BINDINGS as M } from "../messages";
import type { BindingSync, FormatPattern, LocaleInfo } from "../review";
import type { DataSourceSession } from "../session";

/** The display patterns a variable field can take. */
const FORMAT_KINDS: { value: FormatPattern["kind"]; label: string }[] = [
  { value: "plain", label: M.formatPlain },
  { value: "number", label: M.formatNumber },
  { value: "currency", label: M.formatCurrency },
  { value: "percent", label: M.formatPercent },
  { value: "date", label: M.formatDate },
];

/** A pattern draft as the format editor edits it. */
interface FormatDraft {
  kind: FormatPattern["kind"];
  decimals: string;
  symbol: string;
  date: string;
  locale: string;
}

export function draftFrom(b: BindingSync): FormatDraft {
  const p = b.format?.pattern ?? { kind: "plain" };
  return {
    kind: p.kind,
    decimals: "decimals" in p ? String(p.decimals) : "2",
    symbol: p.kind === "currency" ? (p.symbol ?? "") : "",
    date: p.kind === "date" ? (p.pattern ?? "") : "",
    locale: b.locale ?? "",
  };
}

export function patternFrom(d: FormatDraft): FormatPattern {
  const decimals = Math.max(
    0,
    Math.min(10, Number.parseInt(d.decimals, 10) || 0),
  );
  switch (d.kind) {
    case "number":
    case "percent":
      return { kind: d.kind, decimals };
    case "currency":
      return d.symbol.trim()
        ? { kind: "currency", decimals, symbol: d.symbol.trim() }
        : { kind: "currency", decimals };
    case "date":
      return d.date.trim()
        ? { kind: "date", pattern: d.date.trim() }
        : { kind: "date" };
    default:
      return { kind: "plain" };
  }
}

export function FormatEditor({
  host,
  session,
  sync,
  locales,
  sessionLocale,
  onApplied,
}: {
  host: BundleHost;
  session: DataSourceSession;
  sync: BindingSync;
  locales: readonly LocaleInfo[];
  /** The session's locale, which an empty choice takes. */
  sessionLocale: string;
  onApplied?(): void;
}): ReactElement {
  const { t } = useStrings();
  const [draft, setDraft] = useState<FormatDraft>(() => draftFrom(sync));
  const [preview, setPreview] = useState<string | null>(null);

  /** Apply the drafted pattern and locale, then preview the field. */
  async function apply(): Promise<void> {
    await session.setBindingFormat(sync.id, patternFrom(draft));
    await session.setBindingLocale(
      sync.id,
      draft.locale === "" ? null : draft.locale,
    );
    setPreview((await session.previewBinding(sync.id, 0)) ?? null);
    onApplied?.();
  }

  return (
    <div data-data-format-editor style={{ ...row, marginTop: 4 }}>
      <FieldSelect
        data-data-format-kind
        value={draft.kind}
        onChange={(e) => {
          setDraft({
            ...draft,
            kind: e.target.value as FormatPattern["kind"],
          });
        }}
      >
        {FORMAT_KINDS.map((k) => (
          <option key={k.value} value={k.value}>
            {t(k.label)}
          </option>
        ))}
      </FieldSelect>
      {(draft.kind === "number" ||
        draft.kind === "currency" ||
        draft.kind === "percent") && (
        <label style={note}>
          {t(M.decimals)}{" "}
          <span data-data-format-decimals style={{ display: "inline-flex" }}>
            <host.widgets.NumericField
              value={draft.decimals === "" ? null : Number(draft.decimals)}
              min={0}
              max={10}
              step={1}
              precision={0}
              ariaLabel={t(M.decimals)}
              onCommit={(v) => {
                setDraft({
                  ...draft,
                  decimals: String(Math.round(v)),
                });
              }}
            />
          </span>
        </label>
      )}
      {draft.kind === "currency" && (
        <input
          data-data-format-symbol
          type="text"
          value={draft.symbol}
          placeholder={t(M.symbolPlaceholder)}
          style={{ width: 90 }}
          onChange={(e) => {
            setDraft({ ...draft, symbol: e.target.value });
          }}
        />
      )}
      {draft.kind === "date" && (
        <input
          data-data-format-date
          type="text"
          value={draft.date}
          placeholder={t(M.datePlaceholder)}
          style={{ width: 110 }}
          onChange={(e) => {
            setDraft({ ...draft, date: e.target.value });
          }}
        />
      )}
      <FieldSelect
        data-data-format-locale
        value={draft.locale}
        title={t(M.localeTitle)}
        onChange={(e) => {
          setDraft({ ...draft, locale: e.target.value });
        }}
      >
        <option value="">
          {t(M.sessionLocale, { locale: sessionLocale })}
        </option>
        {locales.map((l) => (
          <option key={l.tag} value={l.tag}>
            {l.tag} — {l.currency} · {l.date}
          </option>
        ))}
      </FieldSelect>
      <button
        type="button"
        data-data-format-apply
        onClick={() => {
          void apply();
        }}
      >
        {t(M.apply)}
      </button>
      {preview !== null && (
        <span data-data-format-preview style={mono}>
          → {preview}
        </span>
      )}
    </div>
  );
}

const row: CSSProperties = {
  display: "flex",
  gap: space[2],
  flexWrap: "wrap",
};
const note: CSSProperties = {
  color: "var(--pg-muted-fg)",
  fontSize: "11px",
  lineHeight: 1.5,
};
const mono: CSSProperties = { fontFamily: font.mono };
