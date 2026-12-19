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

// The Open recent dialog's body (Direct Layout 13.02; editor ADR 1224),
// loaded the first time the dialog opens (`open-recent-dialog.tsx` keeps
// the command and the open state). Each row names where the document
// lives: the browser's library, or a file on this computer, and a file the
// browser no longer lets the editor read says so. Search and the source
// filter narrow the list. The primary action follows the selected row:
// Open library copy, Open file, or Locate file… for a file whose access
// expired. A cancelled picker changes nothing, the open document, its zoom
// and its selection stay, and focus returns to the row.

import { useEffect, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent } from "react";

import {
  ModalDialog,
  ModalDialogTitle,
  operationFeedbackOf,
  PAGED_FILE_OPEN_IDML,
  pickDocumentFile,
  useEditorScope,
  useEscapeHandler,
  usePaged,
  useRegistries,
} from "@paged-media/shell";
import { color, radius } from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

import { useOptionalEditorInstance } from "../../app/instance";
import {
  locateRecent,
  openRecent,
  recentDocuments,
  type RecentDocument,
} from "../../document/session-continuity";

const M = defineMessages("app.openRecentDialog", {
  title: "Open recent",
  library: "Library",
  file: "File",
  empty: "No recent documents yet. Documents you open or save appear here.",
  loading: "Reading the library…",
  cancel: "Cancel",
  open: "open {name}",
  search: "Find a document or filename",
  sources: "Where",
  recent: "Recent",
  files: "Files",
  today: "Today",
  earlier: "Earlier",
  savedAt: "Saved at {time}",
  openedAt: "Opened at {time}",
  expired: "Select it again to grant access",
  noMatch: "No recent document matches “{query}”.",
  browse: "Browse…",
  openLibrary: "Open library copy",
  openFile: "Open file",
  locate: "Locate file…",
  openNow: "Open now",
  show: "Show",
  locateCancelled: "{name} was not located. The open document has not changed.",
});

type Source = "recent" | "library" | "files";

/** Where a row lives and when, as its second line says it. */
function detailOf(
  row: RecentDocument,
  strings: ReturnType<typeof useStrings>,
  today: boolean,
): string {
  if (row.tab !== null)
    return `${strings.t(row.kind === "library" ? M.library : M.file)} · ${strings.t(M.openNow)}`;
  const time =
    row.at > 0
      ? new Date(row.at).toLocaleString(
          strings.locale,
          today
            ? { timeStyle: "short" }
            : { dateStyle: "medium", timeStyle: "short" },
        )
      : "";
  if (row.kind === "library")
    return time
      ? `${strings.t(M.library)} · ${strings.t(M.savedAt, { time })}`
      : strings.t(M.library);
  if (row.access === "expired")
    return `${strings.t(M.file)} · ${strings.t(M.expired)}`;
  return time
    ? `${strings.t(M.file)} · ${strings.t(M.openedAt, { time })}`
    : strings.t(M.file);
}

/** A file that is not open and that the browser lets the editor read only
 *  once it is selected again. */
const needsLocating = (
  row: RecentDocument,
): row is RecentDocument & { kind: "file" } =>
  row.tab === null && row.kind === "file" && row.access === "expired";

/** The start of the day `now` falls in. */
function startOfDay(now: number): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function OpenRecentList({ onClose }: { onClose: () => void }) {
  const strings = useStrings();
  const scope = useEditorScope();
  const paged = usePaged();
  const registries = useRegistries();
  const identity =
    useOptionalEditorInstance()?.services.documentIdentity ?? null;
  const [rows, setRows] = useState<RecentDocument[] | null>(null);
  const [query, setQuery] = useState("");
  const [source, setSource] = useState<Source>("recent");
  const [selected, setSelected] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Where today begins, read once as the dialog opens: the rows' groups.
  const [dayStart] = useState(() => startOfDay(Date.now()));
  const rowEls = useRef(new Map<string, HTMLElement>());
  useEscapeHandler({
    id: "paged.openRecentDialog",
    tier: "modal",
    isActive: () => true,
    resolve: () => onClose(),
  });
  useEffect(() => {
    let live = true;
    void recentDocuments(scope, identity).then((r) => {
      if (live) setRows(r);
    });
    return () => {
      live = false;
    };
  }, [scope, identity]);

  const needle = query.trim().toLocaleLowerCase(strings.locale);
  const shown = (rows ?? []).filter(
    (r) =>
      (source === "recent" ||
        (source === "library" ? r.kind === "library" : r.kind === "file")) &&
      (needle === "" ||
        r.name.toLocaleLowerCase(strings.locale).includes(needle)),
  );
  const todays = shown.filter((r) => r.at >= dayStart);
  const earlier = shown.filter((r) => r.at < dayStart);
  const current = shown.find((r) => r.id === selected) ?? shown[0] ?? null;

  const feedbackSinks = (row: RecentDocument) => {
    const feedback = operationFeedbackOf(scope);
    return {
      setStatus: () => {},
      pushWarning: (w: string) =>
        feedback.report({
          action: strings.t(M.open, { name: row.name }),
          outcome: "recoverable-failure",
          title: w,
          document: "unchanged",
          source: "paged.recent",
        }),
    };
  };

  const focusRow = (id: string) => rowEls.current.get(id)?.focus();

  const choose = (row: RecentDocument) => {
    if (busy) return;
    setNotice(null);
    if (needsLocating(row)) {
      // Locate file…: the browser's picker, in the file's folder. Nothing
      // changes until a file is chosen.
      setBusy(true);
      void locateRecent(
        paged,
        () =>
          pickDocumentFile(registries, { startIn: row.file.handle }).then(
            (file) => {
              if (file) onClose();
              return file;
            },
          ),
        feedbackSinks(row),
      ).then((outcome) => {
        if (outcome !== "cancelled") return;
        setBusy(false);
        setNotice(strings.t(M.locateCancelled, { name: row.name }));
        focusRow(row.id);
      });
      return;
    }
    onClose();
    void openRecent(paged, row, feedbackSinks(row));
  };

  const browse = () => {
    onClose();
    void registries.commands.invoke(PAGED_FILE_OPEN_IDML);
  };

  const onRowKey = (e: KeyboardEvent<HTMLElement>, row: RecentDocument) => {
    if (e.key === "Enter") {
      e.preventDefault();
      choose(row);
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const order = [...todays, ...earlier];
    const at = order.findIndex((r) => r.id === row.id);
    const next = order[at + (e.key === "ArrowDown" ? 1 : -1)];
    if (!next) return;
    setSelected(next.id);
    focusRow(next.id);
  };

  const primary =
    current === null
      ? strings.t(M.openFile)
      : current.tab !== null
        ? strings.t(M.show)
        : current.kind === "library"
          ? strings.t(M.openLibrary)
          : needsLocating(current)
            ? strings.t(M.locate)
            : strings.t(M.openFile);

  const group = (title: string, list: RecentDocument[], attr: string) =>
    list.length === 0 ? null : (
      <div role="group" aria-label={title} data-open-recent-group={attr}>
        <div style={groupStyle}>{title}</div>
        {list.map((row) => {
          const on = current?.id === row.id;
          return (
            <div
              key={row.id}
              role="option"
              aria-selected={on}
              tabIndex={on ? 0 : -1}
              ref={(el) => {
                if (el) rowEls.current.set(row.id, el);
                else rowEls.current.delete(row.id);
              }}
              data-open-recent-row={row.id}
              data-open-recent-kind={row.kind}
              data-open-recent-access={
                row.kind === "file" ? row.access : undefined
              }
              data-open-recent-tab={row.tab ?? undefined}
              data-selected={on ? "" : undefined}
              onClick={() => setSelected(row.id)}
              onDoubleClick={() => choose(row)}
              onKeyDown={(e) => onRowKey(e, row)}
              style={on ? { ...rowStyle, ...selectedStyle } : rowStyle}
            >
              <span style={nameStyle} title={row.name}>
                {row.name}
              </span>
              <span style={mutedStyle} data-open-recent-detail="">
                {detailOf(row, strings, row.at >= dayStart)}
              </span>
            </div>
          );
        })}
      </div>
    );

  return (
    <ModalDialog
      onClose={onClose}
      dismissOnOutside
      data-open-recent-dialog=""
      style={dialogStyle}
    >
      <ModalDialogTitle id="open-recent-title" style={titleStyle}>
        {strings.t(M.title)}
      </ModalDialogTitle>
      <input
        type="search"
        data-open-recent-search=""
        aria-label={strings.t(M.search)}
        placeholder={strings.t(M.search)}
        value={query}
        onChange={(e) => setQuery(e.currentTarget.value)}
        style={searchStyle}
      />
      <div
        role="radiogroup"
        aria-label={strings.t(M.sources)}
        style={{ display: "flex", gap: 4, margin: "8px 0" }}
      >
        {(["recent", "library", "files"] as const).map((s) => (
          <button
            key={s}
            type="button"
            role="radio"
            aria-checked={source === s}
            data-open-recent-source={s}
            onClick={() => setSource(s)}
            style={source === s ? { ...chipStyle, ...chipOnStyle } : chipStyle}
          >
            {strings.t(
              s === "recent" ? M.recent : s === "library" ? M.library : M.files,
            )}
          </button>
        ))}
      </div>
      {rows === null ? (
        <p style={mutedStyle}>{strings.t(M.loading)}</p>
      ) : rows.length === 0 ? (
        <p data-open-recent-empty="" style={mutedStyle}>
          {strings.t(M.empty)}
        </p>
      ) : shown.length === 0 ? (
        <p data-open-recent-no-match="" style={mutedStyle}>
          {strings.t(M.noMatch, { query })}
        </p>
      ) : (
        <div
          role="listbox"
          aria-label={strings.t(M.title)}
          data-open-recent-list=""
          style={listStyle}
        >
          {group(strings.t(M.today), todays, "today")}
          {group(strings.t(M.earlier), earlier, "earlier")}
        </div>
      )}
      <p
        role="status"
        data-open-recent-notice=""
        style={{ ...mutedStyle, minHeight: 14, margin: "0 0 8px" }}
      >
        {notice}
      </p>
      <div style={{ display: "flex", gap: 8 }}>
        <button
          type="button"
          data-open-recent-browse=""
          onClick={browse}
          style={buttonStyle}
        >
          {strings.t(M.browse)}
        </button>
        <span style={{ flex: 1 }} />
        <button
          type="button"
          data-open-recent-cancel=""
          onClick={onClose}
          style={buttonStyle}
        >
          {strings.t(M.cancel)}
        </button>
        <button
          type="button"
          data-open-recent-primary={
            current?.tab
              ? "show"
              : current && needsLocating(current)
                ? "locate"
                : (current?.kind ?? "")
          }
          disabled={current === null || busy}
          onClick={() => {
            if (current) choose(current);
          }}
          style={{ ...buttonStyle, ...primaryStyle }}
        >
          {primary}
        </button>
      </div>
    </ModalDialog>
  );
}

const dialogStyle: CSSProperties = {
  width: "min(480px, 92vw)",
  padding: 16,
  borderRadius: radius.lg,
  border: `1px solid ${color.border}`,
  background: color.elevated,
  color: color.fg,
  boxShadow: "0 16px 48px rgba(0,0,0,0.5)",
  fontSize: 12,
};

const titleStyle: CSSProperties = {
  margin: "0 0 12px",
  fontSize: 14,
  fontWeight: 600,
};

const mutedStyle: CSSProperties = { color: color.mutedFg, fontSize: 11 };

const searchStyle: CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  padding: "4px 8px",
  borderRadius: radius.sm,
  border: `1px solid ${color.border}`,
  background: color.bg,
  color: color.fg,
  font: "inherit",
};

const chipStyle: CSSProperties = {
  padding: "2px 10px",
  borderRadius: radius.sm,
  border: `1px solid ${color.border}`,
  background: "transparent",
  color: color.fg,
  fontSize: 11,
  cursor: "pointer",
};

const chipOnStyle: CSSProperties = { background: color.bg, fontWeight: 600 };

const listStyle: CSSProperties = {
  margin: "0 0 8px",
  maxHeight: 320,
  overflowY: "auto",
};

const groupStyle: CSSProperties = {
  ...mutedStyle,
  margin: "8px 0 2px",
  fontWeight: 600,
};

const rowStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 2,
  padding: "6px 8px",
  borderRadius: radius.sm,
  cursor: "pointer",
  outlineOffset: -2,
};

const selectedStyle: CSSProperties = { background: color.bg };

const nameStyle: CSSProperties = {
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

const buttonStyle: CSSProperties = {
  padding: "4px 12px",
  borderRadius: radius.sm,
  border: `1px solid ${color.border}`,
  background: color.bg,
  color: color.fg,
  fontSize: 12,
  cursor: "pointer",
};

const primaryStyle: CSSProperties = { fontWeight: 600 };
