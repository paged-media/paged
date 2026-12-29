// The image's HISTORY SNAPSHOTS and the History brush's source (image ADR
// 477), under the Layers section's step list: New snapshot, each snapshot
// with Restore (one undo step), Rename and Delete, the source the History
// and Art History brushes paint from (the opened state, the state before
// the last edit, any step, any snapshot), and History Options. PURE.

import { useState } from "react";

import { defineMessages, t, formatFixed } from "@paged-media/strings";
import { FieldSelect, space } from "@paged-media/panel-kit";

import type { HistorySource } from "../../brush-dynamics";
import type { LayerHistory } from "../../engine";
import { historySourceChoices } from "../../history-source";
import { note, row } from "./styles";

const M = defineMessages("image.historySection", {
  snapshots: "Snapshots",
  newSnapshot: "New snapshot",
  options: "History options…",
  none: "No snapshots. A snapshot keeps a state of the image for this session; restoring one is a single undo step.",
  restore: "Restore",
  restoreTitle: "Return to {name} (one undo step)",
  rename: "Rename",
  delete: "Delete",
  deleteTitle: "Delete the snapshot {name}",
  source: "History brush source",
  memory: "Snapshots hold {mb} MB of their own.",
});

export function HistorySection({
  history,
  source,
  disabled,
  onSnapshot,
  onRestore,
  onRename,
  onDelete,
  onSource,
  onOptions,
}: {
  history: LayerHistory | null;
  source: HistorySource;
  disabled: boolean;
  onSnapshot: () => void;
  onRestore: (id: number) => void;
  onRename: (id: number, name: string) => void;
  onDelete: (id: number) => void;
  onSource: (source: HistorySource) => void;
  onOptions: () => void;
}) {
  const [editing, setEditing] = useState<{ id: number; name: string } | null>(
    null,
  );
  const snaps = history?.snapshots ?? [];
  const choices = historySourceChoices(history);
  // A source that no longer names a held step reads as "As opened",
  // which is what the engine falls back to as well.
  const shown = choices.some((c) => c.value === source) ? source : "open";
  return (
    <div data-image-history-snapshots>
      <div style={{ ...row, borderBottom: "none" }}>
        <strong style={{ fontSize: "var(--dock-text-2, 13px)" }}>
          {t(M.snapshots)}
        </strong>
        <span style={{ display: "flex", gap: space[1] }}>
          <button
            type="button"
            data-image-snapshot-new
            disabled={disabled || !history}
            onClick={onSnapshot}
          >
            {t(M.newSnapshot)}
          </button>
          <button
            type="button"
            data-image-history-options-open
            onClick={onOptions}
          >
            {t(M.options)}
          </button>
        </span>
      </div>
      {snaps.length === 0 ? (
        <div style={note}>{t(M.none)}</div>
      ) : (
        <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {snaps.map((s) => (
            <li
              key={s.id}
              data-image-snapshot={s.id}
              style={{ ...row, gap: space[1] }}
            >
              {editing?.id === s.id ? (
                <input
                  type="text"
                  autoFocus
                  data-image-snapshot-name-input={s.id}
                  aria-label={t(M.rename)}
                  value={editing.name}
                  onChange={(e) =>
                    setEditing({ id: s.id, name: e.target.value })
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      onRename(s.id, editing.name);
                      setEditing(null);
                    } else if (e.key === "Escape") setEditing(null);
                  }}
                  onBlur={() => {
                    onRename(s.id, editing.name);
                    setEditing(null);
                  }}
                  className="pg-input"
                  style={{ flex: 1, minWidth: 0 }}
                />
              ) : (
                <span style={{ flex: 1, minWidth: 0 }} data-image-snapshot-name>
                  {s.name}
                </span>
              )}
              <button
                type="button"
                data-image-snapshot-restore={s.id}
                title={t(M.restoreTitle, { name: s.name })}
                disabled={disabled}
                onClick={() => onRestore(s.id)}
              >
                {t(M.restore)}
              </button>
              <button
                type="button"
                data-image-snapshot-rename={s.id}
                onClick={() => setEditing({ id: s.id, name: s.name })}
              >
                {t(M.rename)}
              </button>
              <button
                type="button"
                data-image-snapshot-delete={s.id}
                title={t(M.deleteTitle, { name: s.name })}
                onClick={() => onDelete(s.id)}
              >
                {t(M.delete)}
              </button>
            </li>
          ))}
        </ul>
      )}
      {history && history.snapshotBytes > 0 ? (
        <div style={note}>
          {t(M.memory, {
            mb: formatFixed(history.snapshotBytes / (1024 * 1024), 1),
          })}
        </div>
      ) : null}
      <label className="pg-field">
        <span className="pg-field-name">{t(M.source)}</span>
        <FieldSelect
          data-image-history-source
          value={shown}
          disabled={disabled}
          onChange={(e) => onSource(e.target.value as HistorySource)}
          className="pg-select"
          style={{ maxWidth: "60%" }}
        >
          {choices.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </FieldSelect>
      </label>
    </div>
  );
}
