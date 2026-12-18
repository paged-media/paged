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

// Settings ▸ History and storage ▸ Undo history (editor ADR 285; Direct
// Layout PN-2 and ST, the brief's 22.07, 12.27 and 12.28), fetched when the
// page is first shown. The depth is compared with the steps the open
// document keeps. A depth that keeps them all applies at once; a shallower
// one asks when to apply: for the documents opened next (this history
// stays), or to this document too, which a confirmation with Cancel first
// asks. The confirmation reads the history again before it removes a step:
// a step made or another document opened since it was shown asks again.
// The preference moves only to a depth the engine applied, or to one kept
// for the next documents.

import { useState, useSyncExternalStore } from "react";

import {
  SettingsChoices,
  useCanvasClient,
  useDocument,
  useDocumentMeta,
  useEditorScope,
  useRegistries,
  type EditorScope,
} from "@paged-media/shell";
import { color, FieldSelect, status } from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

import {
  applyDepth,
  DEEPEST_HISTORY,
  HISTORY_DEPTH_SETTING,
  keepDepthForNextDocuments,
} from "./history-depth";
import {
  HISTORY_DEPTHS,
  historyStoreOf,
  type HistoryState,
  type HistoryStore,
} from "./history-store";

const M = defineMessages("app.historyPanel", {
  depth: "History depth",
  depthValue: "{count, plural, one {# step} other {# steps}}",
  depthRefused:
    "The history depth was not changed: the engine did not take it ({reason}).",
});

const H = defineMessages("app.settings.undoHistory", {
  currentLimit: "Current limit",
  kept: "Kept in {document}",
  untitled: "Untitled document",
  noDocument: "No document is open.",
  whenToApply: "When to apply",
  future:
    "Future documents: these {count, plural, one {# step stays} other {# steps stay}}",
  shorten:
    "Also shorten {document}: the oldest {count, plural, one {# step goes} other {# steps go}}",
  discarded: "Removed steps cannot be brought back with Revert changes.",
  futureOnly: "Future documents only",
  shortenNow: "Shorten history now…",
  cancel: "Cancel",
  nextDocuments:
    "{count, plural, one {# step applies} other {# steps apply}} from the next document opened; {document} keeps a limit of {current, plural, one {# step} other {# steps}}.",
  review: "Review document history",
  confirmTitle:
    "Keep the newest {count, plural, one {# step} other {# steps}}?",
  colHistory: "History",
  colNow: "Now",
  colAfter: "After",
  retained: "Kept",
  removed: "Removed",
  confirmWarn:
    "The oldest {count, plural, one {# undo step} other {# undo steps}} will be removed from {document} for good.",
  newLimit:
    "Future documents: a limit of {count, plural, one {# step} other {# steps}}",
  cancelKeeps:
    "Cancel keeps the history as it is and leaves the preference unchanged.",
  changed:
    "The history changed while this was open. Check the numbers and confirm again.",
  confirm: "Shorten history now",
  number: "{n, plural, other {#}}",
});

/** What the confirmation was shown for: the steps kept then, in which
 *  document. */
interface Asked {
  depth: number;
  kept: number;
  generation: number;
}

const keptOf = (state: HistoryState) => state.log?.undoLen ?? 0;

/** Did the history move since `asked` was shown? */
export function historyMoved(asked: Asked, now: HistoryState): boolean {
  return keptOf(now) !== asked.kept || now.generation !== asked.generation;
}

/** The confirmation's answer: read the history again, and shorten it only
 *  if it is the one the user was shown. `moved`: nothing was removed, and
 *  the question is to be asked again with `now`. */
export async function shortenIfUnchanged(
  scope: EditorScope,
  store: HistoryStore,
  asked: Asked,
): Promise<
  | { kind: "moved"; now: Asked }
  | { kind: "applied"; depth: number }
  | { kind: "refused"; reason: string }
> {
  await store.refresh();
  const now = store.getSnapshot();
  if (historyMoved(asked, now))
    return {
      kind: "moved",
      now: {
        depth: asked.depth,
        kept: keptOf(now),
        generation: now.generation,
      },
    };
  const outcome = await applyDepth(scope, store, asked.depth);
  return outcome.applied !== null
    ? { kind: "applied", depth: outcome.applied }
    : { kind: "refused", reason: outcome.reason };
}

const rowStyle = {
  display: "flex",
  justifyContent: "space-between",
  gap: 8,
  fontSize: 12,
  color: color.mutedFg,
} as const;

const buttonStyle = {
  fontSize: 12,
  padding: "3px 10px",
  borderRadius: 4,
  border: `1px solid ${color.border}`,
  background: "transparent",
  color: color.fg,
} as const;

/** The page's body. */
export function UndoHistorySettings() {
  const strings = useStrings();
  const scope = useEditorScope();
  const client = useCanvasClient();
  const registries = useRegistries();
  const meta = useDocumentMeta();
  const { sourceName } = useDocument();
  const store = historyStoreOf(client);
  const history = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const log = history.log;
  const kept = keptOf(history);
  const document = meta?.documentName || sourceName || strings.t(H.untitled);
  // The preference as stored; the editor applied it at boot, or keeps it
  // for the next document.
  const [depth, setDepth] = useState<number | null>(() =>
    HISTORY_DEPTH_SETTING.stored(scope)
      ? HISTORY_DEPTH_SETTING.read(scope)
      : null,
  );
  // A shallower depth than this history, waiting for "when to apply".
  const [pending, setPending] = useState<number | null>(null);
  const [when, setWhen] = useState<"future" | "shorten">("future");
  // The confirmation, and what it was last shown for.
  const [asked, setAsked] = useState<Asked | null>(null);
  const [askedAgain, setAskedAgain] = useState(false);
  const [busy, setBusy] = useState(false);
  // A depth the engine did not take: why, until the next choice.
  const [error, setError] = useState<string | null>(null);

  const shown = pending ?? depth ?? DEEPEST_HISTORY;
  const inForce = log?.depth ?? DEEPEST_HISTORY;

  const close = () => {
    setPending(null);
    setWhen("future");
    setAsked(null);
    setAskedAgain(false);
  };
  const choose = (next: number) => {
    setError(null);
    close();
    if (log !== null && next < kept) {
      setPending(next);
      return;
    }
    void applyDepth(scope, store, next).then((outcome) => {
      if (outcome.applied !== null) setDepth(outcome.applied);
      else setError(outcome.reason);
    });
  };
  const keepForNext = () => {
    if (pending === null) return;
    keepDepthForNextDocuments(scope, pending);
    setDepth(pending);
    close();
  };
  const confirm = () => {
    if (asked === null || busy) return;
    setBusy(true);
    void shortenIfUnchanged(scope, store, asked).then((outcome) => {
      setBusy(false);
      if (outcome.kind === "moved") {
        setAsked(outcome.now);
        setAskedAgain(true);
        return;
      }
      close();
      if (outcome.kind === "applied") setDepth(outcome.depth);
      else setError(outcome.reason);
    });
  };

  const moved = asked !== null && historyMoved(asked, history);
  const removing = pending === null ? 0 : Math.max(0, kept - pending);

  return (
    <div
      data-undo-history
      style={{ display: "flex", flexDirection: "column", gap: 8 }}
    >
      <label
        style={{
          display: "flex",
          gap: 8,
          alignItems: "center",
          fontSize: 12,
          color: color.mutedFg,
        }}
      >
        {strings.t(M.depth)}
        <FieldSelect
          data-history-depth
          aria-label={strings.t(M.depth)}
          value={String(shown)}
          disabled={asked !== null}
          onChange={(e) => choose(Number(e.currentTarget.value))}
        >
          {HISTORY_DEPTHS.map((d) => (
            <option key={d} value={String(d)}>
              {strings.t(M.depthValue, { count: d })}
            </option>
          ))}
        </FieldSelect>
      </label>
      <div style={rowStyle} data-history-limit={inForce}>
        <span>{strings.t(H.currentLimit)}</span>
        <span>{strings.t(M.depthValue, { count: inForce })}</span>
      </div>
      {log !== null ? (
        <div style={rowStyle} data-history-kept={kept}>
          <span>{strings.t(H.kept, { document })}</span>
          <span>{strings.t(M.depthValue, { count: kept })}</span>
        </div>
      ) : (
        <div style={rowStyle}>{strings.t(H.noDocument)}</div>
      )}
      {pending === null &&
      depth !== null &&
      log !== null &&
      depth !== inForce ? (
        <div data-history-next style={{ fontSize: 11, color: color.mutedFg }}>
          {strings.t(H.nextDocuments, {
            count: depth,
            document,
            current: inForce,
          })}
        </div>
      ) : null}
      {pending !== null && asked === null ? (
        <div
          data-history-when
          style={{ display: "flex", flexDirection: "column", gap: 6 }}
        >
          <SettingsChoices
            id="paged.history.depth.when"
            label={strings.t(H.whenToApply)}
            value={when}
            options={[
              ["future", strings.t(H.future, { count: kept })],
              ["shorten", strings.t(H.shorten, { document, count: removing })],
            ]}
            onChoose={setWhen}
          />
          <div
            role="note"
            style={{ fontSize: 11, color: status.warn }}
            data-history-discarded
          >
            {strings.t(H.discarded)}
          </div>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button
              type="button"
              style={buttonStyle}
              data-history-when-cancel
              onClick={close}
            >
              {strings.t(H.cancel)}
            </button>
            <button
              type="button"
              style={buttonStyle}
              data-history-when-apply={when}
              onClick={() =>
                when === "future"
                  ? keepForNext()
                  : setAsked({
                      depth: pending,
                      kept,
                      generation: history.generation,
                    })
              }
            >
              {strings.t(when === "future" ? H.futureOnly : H.shortenNow)}
            </button>
          </div>
        </div>
      ) : null}
      {asked !== null ? (
        <ShortenConfirmation
          depth={asked.depth}
          kept={kept}
          document={document}
          notice={moved || askedAgain}
          busy={busy}
          onCancel={close}
          onConfirm={confirm}
        />
      ) : null}
      {error !== null ? (
        <div
          data-history-depth-error
          role="status"
          style={{ padding: "4px 0", color: status.error, fontSize: 11 }}
        >
          {strings.t(M.depthRefused, { reason: error })}
        </div>
      ) : null}
      <button
        type="button"
        data-history-review
        onClick={() =>
          void registries.commands.invoke("paged.panel.show.paged.history")
        }
        style={{
          alignSelf: "flex-start",
          border: "none",
          background: "transparent",
          padding: 0,
          fontSize: 12,
          color: "var(--pg-link)",
          cursor: "pointer",
        }}
      >
        {strings.t(H.review)}
      </button>
    </div>
  );
}

/** Shorten history now: the numbers as the history is now, Cancel first. */
function ShortenConfirmation({
  depth,
  kept,
  document,
  notice,
  busy,
  onCancel,
  onConfirm,
}: {
  depth: number;
  kept: number;
  document: string;
  notice: boolean;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const strings = useStrings();
  const after = Math.min(kept, depth);
  const removed = kept - after;
  const cell = { padding: "2px 8px", textAlign: "right" } as const;
  return (
    <div
      role="alertdialog"
      aria-labelledby="undo-history-confirm-title"
      data-history-confirm
      data-history-removed={removed}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 6,
        padding: 10,
        borderRadius: 6,
        border: `1px solid ${color.border}`,
      }}
    >
      <div
        id="undo-history-confirm-title"
        style={{ fontSize: 13, fontWeight: 600 }}
      >
        {strings.t(H.confirmTitle, { count: depth })}
      </div>
      <table style={{ fontSize: 12, borderCollapse: "collapse" }}>
        <thead>
          <tr>
            <th style={{ ...cell, textAlign: "left" }}>
              {strings.t(H.colHistory)}
            </th>
            <th style={cell}>{strings.t(H.colNow)}</th>
            <th style={cell}>{strings.t(H.colAfter)}</th>
          </tr>
        </thead>
        <tbody>
          <tr data-history-row="kept">
            <td style={{ ...cell, textAlign: "left" }}>
              {strings.t(H.retained)}
            </td>
            <td style={cell}>{strings.t(H.number, { n: kept })}</td>
            <td style={cell}>{strings.t(H.number, { n: after })}</td>
          </tr>
          <tr data-history-row="removed">
            <td style={{ ...cell, textAlign: "left" }}>
              {strings.t(H.removed)}
            </td>
            <td style={cell}>{strings.t(H.number, { n: 0 })}</td>
            <td style={cell}>{strings.t(H.number, { n: removed })}</td>
          </tr>
        </tbody>
      </table>
      <div
        role="note"
        data-history-confirm-warn
        style={{ fontSize: 12, color: status.warn }}
      >
        {strings.t(H.confirmWarn, { count: removed, document })}
      </div>
      <div style={{ fontSize: 12 }}>
        {strings.t(H.newLimit, { count: depth })}
      </div>
      {notice ? (
        <div
          role="alert"
          data-history-moved
          style={{ fontSize: 12, color: status.warn }}
        >
          {strings.t(H.changed)}
        </div>
      ) : null}
      <div style={{ fontSize: 11, color: color.mutedFg }}>
        {strings.t(H.cancelKeeps)}
      </div>
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <button
          type="button"
          style={buttonStyle}
          data-history-confirm-cancel
          // Cancel, the safe answer, takes focus (the brief's 12.28).
          autoFocus
          onClick={onCancel}
        >
          {strings.t(H.cancel)}
        </button>
        <button
          type="button"
          style={buttonStyle}
          data-history-confirm-apply
          disabled={busy}
          onClick={onConfirm}
        >
          {strings.t(H.confirm)}
        </button>
      </div>
    </div>
  );
}
