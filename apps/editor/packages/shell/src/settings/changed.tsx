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

// "Changed from defaults" (the brief's 12.03) and the reset contract's
// preview (ch34). Each changed setting is a row with a named Restore; a
// section restores its reset group. A restored row stays where it was
// until the window closes, so the focus does not jump. A section's or
// every section's reset first shows what it covers: the scope, each
// setting with its storage key, and what it keeps (protected data, the
// host's values); Cancel has the focus. Nothing here is an undo step of
// the document, and Revert changes still puts the session's values back.

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { defineMessages, useStrings, type Strings } from "@paged-media/strings";

import { useEditorScope } from "../state/editor-scope";
import { isChanged, settingBinding } from "./bindings";
import {
  directoryEntry,
  entryLabel,
  formatSettingValue,
  GROUP_TITLES,
  PAGE_TITLES,
  type DirectoryEntry,
} from "./directory";
import { applyReset, planReset, type ResetPlan } from "./reset";
import { OWNER } from "./rows";
import { changedFromDefaults, useChangedFromDefaults } from "./use-bindings";

export const CHANGED = defineMessages("settings.changed", {
  none: "Every setting has its default.",
  restore: "Restore",
  restoreNamed: "Restore {name}",
  restoreSection:
    "Restore this section · {count, plural, one {# setting} other {# settings}}",
  restoreAll: "Restore all settings…",
  isDefault: "Default",
  defaultIs: "Default · {value}",
  note: "Changes preview immediately. Revert restores the values from when Settings opened.",
  previewTitle: "Restore defaults",
  previewScope: "Scope · {scopes}",
  previewKept: "Kept unchanged",
  previewHost: "Provided by the host · stays as the host set it",
  previewNothing: "Nothing to restore.",
  cancel: "Cancel",
  confirm: "Restore {count, plural, one {# setting} other {# settings}}",
});

/** The name of a reset group. */
export function resetGroupTitle(strings: Strings, group: string): string {
  switch (group) {
    case "stored":
      return strings.t(PAGE_TITLES.stored);
    case "inspect":
      return strings.t(PAGE_TITLES.inspect);
    case "display":
      return strings.t(PAGE_TITLES["page-display"]);
  }
  const title = (GROUP_TITLES as Record<string, string>)[group];
  return title ? strings.t(title) : group;
}

export function ChangedView() {
  const strings = useStrings();
  const scope = useEditorScope();
  const live = useChangedFromDefaults();
  // The rows the view opened with stay, restored or not, until it closes.
  const [opened] = useState(() => changedFromDefaults(scope));
  const ids = [...opened, ...live.filter((id) => !opened.includes(id))];
  const [preview, setPreview] = useState<ResetPlan | null>(null);

  const groups: Array<[string, DirectoryEntry[]]> = [];
  for (const id of ids) {
    const entry = directoryEntry(id);
    if (!entry?.resetGroup) continue;
    let group = groups.find(([g]) => g === entry.resetGroup);
    if (!group) {
      group = [entry.resetGroup, []];
      groups.push(group);
    }
    group[1].push(entry);
  }

  return (
    <div data-settings-changed="">
      {groups.length === 0 && (
        <p style={noteStyle}>{strings.t(CHANGED.none)}</p>
      )}
      {groups.map(([group, entries]) => {
        const changedNow = entries.filter((e) => live.includes(e.id));
        return (
          <section
            key={group}
            data-changed-group={group}
            style={{ marginBottom: 12 }}
          >
            <div style={groupHeadStyle}>
              <h3
                style={{
                  margin: 0,
                  fontSize: "var(--dock-text)",
                  fontWeight: 600,
                }}
              >
                {resetGroupTitle(strings, group)}
              </h3>
              <button
                type="button"
                data-restore-section={group}
                aria-disabled={changedNow.length === 0 || undefined}
                onClick={() => {
                  if (!changedNow.length) return;
                  setPreview(
                    planReset(
                      scope,
                      group,
                      changedNow.map((e) => e.id),
                    ),
                  );
                }}
                className="pg-outline-button"
              >
                {strings.t(CHANGED.restoreSection, {
                  count: changedNow.length,
                })}
              </button>
            </div>
            {entries.map((entry) => (
              <ChangedRow
                key={entry.id}
                entry={entry}
                changed={live.includes(entry.id)}
              />
            ))}
          </section>
        );
      })}
      {preview && (
        <ResetPreview
          plan={preview}
          onCancel={() => setPreview(null)}
          onConfirm={() => {
            applyReset(scope, preview);
            setPreview(null);
          }}
        />
      )}
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <p style={{ ...noteStyle, flex: 1 }}>{strings.t(CHANGED.note)}</p>
        <button
          type="button"
          data-restore-all=""
          onClick={() => setPreview(planReset(scope, "all"))}
          className="pg-outline-button"
        >
          {strings.t(CHANGED.restoreAll)}
        </button>
      </div>
    </div>
  );
}

function ChangedRow({
  entry,
  changed,
}: {
  entry: DirectoryEntry;
  changed: boolean;
}) {
  const strings = useStrings();
  const scope = useEditorScope();
  const binding = settingBinding(entry.id);
  if (!binding) return null;
  const name = entryLabel(strings, entry);
  return (
    <div style={rowStyle} data-changed-row={entry.id}>
      <span style={{ fontWeight: 500 }}>{name}</span>
      <span data-changed-value="">
        {formatSettingValue(strings, entry.id, binding.get(scope))}
      </span>
      <span style={noteStyle}>
        {changed
          ? strings.t(CHANGED.defaultIs, {
              value: formatSettingValue(strings, entry.id, binding.defaults),
            })
          : strings.t(CHANGED.isDefault)}
      </span>
      <button
        type="button"
        data-restore-row={entry.id}
        aria-label={strings.t(CHANGED.restoreNamed, { name })}
        // Focusable after its restore, so the focus stays on the row.
        aria-disabled={!changed || undefined}
        onClick={() => {
          if (changed && isChanged(binding, scope)) binding.reset(scope);
        }}
        className="pg-outline-button"
      >
        {strings.t(CHANGED.restore)}
      </button>
    </div>
  );
}

/** What a reset covers, before it runs (the reset contract). */
export function ResetPreview({
  plan,
  onCancel,
  onConfirm,
  confirmLabel,
}: {
  plan: ResetPlan;
  onCancel: () => void;
  onConfirm: () => void;
  confirmLabel?: string;
}) {
  const strings = useStrings();
  const cancel = useRef<HTMLButtonElement>(null);
  // The safe choice has the focus (ADR 1248, the risky-prompt rule).
  useEffect(() => {
    cancel.current?.focus();
  }, []);
  const scopes = plan.scopes.map((s) => strings.t(OWNER[s])).join(", ");
  return (
    <div
      role="group"
      aria-label={strings.t(CHANGED.previewTitle)}
      data-reset-preview={plan.group}
      style={previewStyle}
    >
      <h3
        style={{
          margin: "0 0 6px",
          fontSize: "var(--dock-text)",
          fontWeight: 600,
        }}
      >
        {strings.t(CHANGED.previewTitle)}
      </h3>
      {plan.rows.length === 0 ? (
        <p style={noteStyle}>{strings.t(CHANGED.previewNothing)}</p>
      ) : (
        <>
          <p style={noteStyle} data-reset-scope="">
            {strings.t(CHANGED.previewScope, { scopes })}
          </p>
          <ul style={listStyle} data-reset-rows="">
            {plan.rows.map((r) => (
              <li key={r.entry.id} data-reset-row={r.entry.id}>
                {entryLabel(strings, r.entry)}:{" "}
                {formatSettingValue(strings, r.entry.id, r.value)} →{" "}
                {formatSettingValue(strings, r.entry.id, r.defaults)}
                {r.entry.key && (
                  <code style={keyStyle} data-reset-key={r.entry.key}>
                    {r.entry.key}
                  </code>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      <p style={{ ...noteStyle, marginTop: 6 }}>
        {strings.t(CHANGED.previewKept)}
      </p>
      <ul style={listStyle} data-reset-kept="">
        {plan.protectedEntries.map((e) => (
          <li key={e.id} data-reset-protected={e.id}>
            {entryLabel(strings, e)}
          </li>
        ))}
        {plan.hostEntries.map((e) => (
          <li key={e.id} data-reset-host={e.id}>
            {entryLabel(strings, e)} · {strings.t(CHANGED.previewHost)}
          </li>
        ))}
      </ul>
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <button
          ref={cancel}
          type="button"
          data-reset-cancel=""
          onClick={onCancel}
          className="pg-outline-button"
        >
          {strings.t(CHANGED.cancel)}
        </button>
        <button
          type="button"
          data-reset-confirm=""
          disabled={plan.rows.length === 0}
          onClick={onConfirm}
          className="pg-outline-button pg-primary-button"
        >
          {confirmLabel ??
            strings.t(CHANGED.confirm, { count: plan.rows.length })}
        </button>
      </div>
    </div>
  );
}

const noteStyle: CSSProperties = {
  margin: 0,
  fontSize: "var(--dock-text-2)",
  color: "var(--pg-text-secondary)",
};

const groupHeadStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
  padding: "4px 0",
};

const rowStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "minmax(120px, 1.2fr) 1fr 1fr auto",
  alignItems: "center",
  gap: 8,
  padding: "6px 0",
  borderBottom: "1px solid var(--pg-border)",
};

const previewStyle: CSSProperties = {
  margin: "8px 0 12px",
  padding: 12,
  borderRadius: "var(--radius-md)",
  border: "1px solid var(--pg-warning-fg)",
  background: "var(--pg-warning-bed)",
};

const listStyle: CSSProperties = {
  margin: "4px 0 8px",
  paddingInlineStart: 18,
};

const keyStyle: CSSProperties = {
  marginInlineStart: 6,
  fontFamily: "var(--font-mono)",
  fontSize: "var(--dock-text-2)",
  color: "var(--pg-text-secondary)",
};
