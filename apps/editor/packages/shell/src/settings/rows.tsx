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

// The rows a Settings page is made of. Each names its setting by the
// inventory id, so a search's deep link finds the control
// (`data-setting-control`), the row says whose the value is (this
// browser, this session, the host), and a setting the host locked shows
// its value with the control disabled.

import type { CSSProperties, ReactNode } from "react";
import { defineMessages, useStrings, type Strings } from "@paged-media/strings";
import { ChoiceGroup, ChoiceRow } from "@paged-media/panel-kit";
import { KitCheckbox } from "@paged-media/ui";

import { useEditorScope, type EditorScope } from "../state/editor-scope";
import { editorStorage } from "../state/storage";
import {
  directoryEntry,
  entryLabel,
  type DirectoryEntry,
  type SettingScope,
} from "./directory";
import { isHostLocked, useHostSettingsPolicy } from "./host-policy";

export const OWNER = defineMessages("settings.owner", {
  app: "This browser",
  workspace: "This workspace",
  publication: "This document",
  session: "This session",
  host: "Provided by the host",
  sessionOnly:
    "Changes apply for this session. This editor has no persistent settings storage.",
  locked: "Set by the embedding application",
});

/** Whether `scope`'s editor keeps its settings past this session. */
export function keepsSettings(scope: EditorScope): boolean {
  return editorStorage(scope).persistent !== false;
}

/** Whose a setting is, in words. */
export function ownerLabel(
  strings: Strings,
  scope: EditorScope,
  entry: Pick<DirectoryEntry, "id" | "scope">,
): string {
  if (isHostLocked(scope, entry.id)) return strings.t(OWNER.host);
  const s: SettingScope =
    entry.scope === "app" && !keepsSettings(scope) ? "session" : entry.scope;
  return strings.t(OWNER[s]);
}

export const rowStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "minmax(140px, 1fr) minmax(0, 2fr)",
  alignItems: "start",
  gap: 12,
  padding: "8px 0",
  borderBottom: "1px solid var(--pg-border)",
};

const ownerStyle: CSSProperties = {
  display: "block",
  fontSize: "var(--dock-text-2)",
  color: "var(--pg-text-secondary)",
  marginTop: 2,
};

/** One setting: its name and owner on the left, its control on the right. */
export function SettingRow({
  id,
  label,
  detail,
  children,
}: {
  /** The inventory id (a page may show a row the inventory has not, by a
   *  page-local id). */
  id: string;
  /** Overrides the inventory label. */
  label?: string;
  /** A line under the control: what the choice means, why it is off. */
  detail?: ReactNode;
  children: ReactNode;
}) {
  const strings = useStrings();
  const scope = useEditorScope();
  useHostSettingsPolicy(); // re-render when the host's policy changes
  const entry = directoryEntry(id);
  const locked = isHostLocked(scope, id);
  const name = label ?? (entry ? entryLabel(strings, entry) : id);
  const labelId = `settings-row-${id}`;
  return (
    <div
      style={rowStyle}
      data-setting-row={id}
      data-host-locked={locked ? "true" : undefined}
      role="group"
      aria-labelledby={labelId}
    >
      <div>
        <span id={labelId} style={{ fontWeight: 500 }}>
          {name}
        </span>
        {entry && (
          <span style={ownerStyle} data-setting-owner>
            {ownerLabel(strings, scope, entry)}
          </span>
        )}
      </div>
      <div>
        <fieldset
          disabled={locked}
          style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}
        >
          {children}
        </fieldset>
        {locked && (
          <span style={ownerStyle} data-host-note>
            {strings.t(OWNER.locked)}
          </span>
        )}
        {detail && <div style={ownerStyle}>{detail}</div>}
      </div>
    </div>
  );
}

/** One of a few values: a radio group, arrows to move, Space to choose. */
export function Choices<T extends string | number | boolean>({
  id,
  label,
  value,
  options,
  onChoose,
  disabled = false,
}: {
  id: string;
  label: string;
  value: T;
  options: ReadonlyArray<readonly [T, string]>;
  onChoose: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <ChoiceGroup label={label} style={choicesStyle}>
      {options.map(([v, text], i) => (
        <ChoiceRow
          key={String(v)}
          checked={v === value}
          aria-disabled={disabled || undefined}
          // The first option is the control a deep link focuses.
          data-setting-control={i === 0 ? id : undefined}
          data-choice={String(v)}
          onChoose={() => {
            if (!disabled) onChoose(v);
          }}
          style={choiceStyle(v === value)}
        >
          {text}
        </ChoiceRow>
      ))}
    </ChoiceGroup>
  );
}

const choicesStyle: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: 4,
};

const choiceStyle = (on: boolean): CSSProperties => ({
  padding: "4px 10px",
  borderRadius: "var(--radius-md)",
  border: `1px solid ${on ? "var(--pg-focus)" : "var(--pg-border)"}`,
  background: on ? "var(--pg-selected-ref)" : "transparent",
  color: on ? "var(--pg-selected-ref-fg)" : "var(--pg-text-primary)",
  cursor: "pointer",
  userSelect: "none",
});

/** An on/off setting: a checkbox. */
export function Toggle({
  id,
  label,
  checked,
  onChange,
  disabled = false,
}: {
  id: string;
  label: string;
  checked: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <KitCheckbox
      data-setting-control={id}
      checked={checked}
      disabled={disabled}
      onChange={(e) => onChange(e.currentTarget.checked)}
      labelProps={{
        style: { display: "inline-flex", alignItems: "center", gap: 6 },
      }}
    >
      <span>{label}</span>
    </KitCheckbox>
  );
}

/** A paragraph under a page's rows. */
export function PageNote({ children }: { children: ReactNode }) {
  return (
    <p style={{ margin: "12px 0 0", color: "var(--pg-text-secondary)" }}>
      {children}
    </p>
  );
}

/** A heading inside a page. */
export function PageSection({ title }: { title: string }) {
  return (
    <h3
      style={{
        margin: "16px 0 4px",
        fontSize: "var(--dock-text)",
        fontWeight: 600,
      }}
    >
      {title}
    </h3>
  );
}

export const buttonStyle: CSSProperties = {
  padding: "5px 12px",
  borderRadius: "var(--radius-md)",
  border: "1px solid var(--pg-border)",
  background: "transparent",
  color: "var(--pg-text-primary)",
  fontSize: "var(--dock-text)",
  cursor: "pointer",
};

export const primaryButtonStyle: CSSProperties = {
  ...buttonStyle,
  border: "1px solid var(--pg-primary)",
  background: "var(--pg-primary)",
  color: "var(--pg-primary-fg)",
};
