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

// What the find dialogs and the Find results panel share: the words, the
// scope and option controls, the status line and the styles. None of it is
// in the first load: both dialogs and the panel load with their first use.

import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent } from "react";

import { isComposingKey, useContentSelection } from "@paged-media/shell";
import { color, keepFieldKeys, radius } from "@paged-media/panel-kit";
import { KitCheckbox, KitSelect } from "@paged-media/ui";
import { defineMessages, useStrings } from "@paged-media/strings";

import {
  type FindOptions,
  type FindScope,
  type SkipReason,
} from "./find-model";
import { type FindStatus } from "./find-state";

export const M = defineMessages("app.find", {
  dialogTitle: "Find and replace",
  find: "Find",
  replaceWith: "Replace with",
  matchCase: "Match case",
  wholeWord: "Whole words only",
  mode: "Search",
  literal: "Text",
  wildcards: "Use wildcards",
  regex: "Regular expression",
  scope: "Scope",
  scopeStory: "This story",
  scopeSelection: "Selection",
  scopePublication: "Publication",
  noScopeStory: "Place a text caret in a story to search it.",
  noScopeSelection: "Select text first to search within it.",
  skippedLocked:
    "This match is on a locked frame or layer: Replace passes it by.",
  skippedHidden:
    "This match is on a hidden frame or layer: Replace passes it by.",
  skippedParent: "This match is on a master page: Replace passes it by.",
  skippedOverset: "This match is overset text: Replace passes it by.",
  findStyle: "Find style",
  replaceStyle: "Replace with style",
  paragraphStyle: "Paragraph style",
  characterStyle: "Character style",
  anyStyle: "Any",
  noStyle: "Keep",
  special: "Special",
  findNext: "Find next",
  findPrevious: "Find previous",
  replace: "Replace",
  replaceAll: "Replace all",
  close: "Close",
  found: "{index} of {count}",
  notFound: "Not found",
  replaced: "{count, plural, one {# replacement} other {# replacements}}",
  error: "Cannot search: {message}",
  paragraph: "Paragraph mark (^p)",
  tab: "Tab (^t)",
  lineBreak: "Line break (^l)",
  pageBreak: "Page break (^m)",
  anyCharacter: "Any character (^?)",
  anyDigit: "Any digit (^#)",
  anyLetter: "Any letter (^$)",
  foundText: "Found text (^&)",
  goToTitle: "Go to page",
  pageLabel: "Page label",
  pageRange: "1–{count}",
  go: "Go to",
  goToLabel: "Go to {label}",
  goToHint:
    "Use the printed label, or choose a physical page by position: +4 is the fourth page.",
  section: "Section {n}",
  sectionPrefixed: "Section {n} ({prefix})",
  pageOf: "Page {n} of {count}",
  labelShared: "{count} pages are labeled {label}: choose one.",
  cancel: "Cancel",
});

// ----------------------------------------------------------------- deps

const SKIPPED: Record<SkipReason, string> = {
  locked: M.skippedLocked,
  hidden: M.skippedHidden,
  parent: M.skippedParent,
  overset: M.skippedOverset,
};

export function statusText(
  strings: ReturnType<typeof useStrings>,
  status: FindStatus | null,
): string {
  if (!status) return "";
  switch (status.kind) {
    case "found":
      return strings.t(M.found, {
        index: status.index + 1,
        count: status.count,
      });
    case "notFound":
      return strings.t(M.notFound);
    case "replaced":
      return strings.t(M.replaced, { count: status.count });
    case "skipped":
      return strings.t(SKIPPED[status.reason]);
    case "error":
      return strings.t(M.error, { message: status.message });
    case "noScope":
      return strings.t(
        status.scope === "story" ? M.noScopeStory : M.noScopeSelection,
      );
  }
}

/** Where the search looks (the brief's 17.06): This story, Selection or
 *  Publication. Choosing Selection keeps the text range selected now, so
 *  going to a hit (which moves the selection) does not narrow the scope;
 *  without a range to keep, Selection cannot be chosen. */
export function ScopePick({
  options,
  set,
}: {
  options: FindOptions;
  set: (patch: Partial<FindOptions>) => void;
}) {
  const strings = useStrings();
  const { contentSelection: sel } = useContentSelection();
  const range =
    sel && !sel.cell && sel.end > sel.start
      ? { storyId: sel.storyId, start: sel.start, end: sel.end }
      : null;
  return (
    <label className="pg-field">
      <span className="pg-field-name">{strings.t(M.scope)}</span>
      <KitSelect
        data-find-scope=""
        value={options.scope}
        onChange={(e) => {
          const scope = e.target.value as FindScope;
          set(
            scope === "selection"
              ? { scope, scopeRange: range ?? options.scopeRange }
              : { scope, scopeRange: null },
          );
        }}
      >
        <option value="story">{strings.t(M.scopeStory)}</option>
        <option value="selection" disabled={!range && !options.scopeRange}>
          {strings.t(M.scopeSelection)}
        </option>
        <option value="publication">{strings.t(M.scopePublication)}</option>
      </KitSelect>
    </label>
  );
}

/** Stop the editor's keys from acting on a key typed into a field here
 *  (Esc still closes, Enter runs the field's action). */
export function fieldKeys(
  e: ReactKeyboardEvent,
  onEnter: (shift: boolean) => void,
  onEscape: () => void,
): void {
  // Enter and Escape that end an input method's composition are its own.
  if (isComposingKey(e.nativeEvent)) {
    e.stopPropagation();
    return;
  }
  if (e.key === "Enter") {
    e.preventDefault();
    onEnter(e.shiftKey);
  } else if (e.key === "Escape") {
    e.preventDefault();
    onEscape();
  }
  keepFieldKeys(e);
}

// --------------------------------------------------------------- dialog

export function Check({
  id,
  label,
  on,
  set,
}: {
  id: string;
  label: string;
  on: boolean;
  set: (v: boolean) => void;
}) {
  return (
    <KitCheckbox
      data-find-option={id}
      checked={on}
      onChange={(e) => set(e.target.checked)}
      labelProps={{ style: inline }}
    >
      <span>{label}</span>
    </KitCheckbox>
  );
}

export function Action({
  id,
  label,
  disabled = false,
  primary = false,
  run,
}: {
  id: string;
  label: string;
  disabled?: boolean;
  primary?: boolean;
  run: () => void;
}) {
  return (
    <button
      type="button"
      data-find-action={id}
      disabled={disabled}
      onClick={run}
      style={{
        ...button,
        background: primary ? color.primary : "transparent",
        color: primary ? color.primaryFg : color.fg,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      {label}
    </button>
  );
}

// ---------------------------------------------------------------- go to

export const dialog: CSSProperties = {
  position: "fixed",
  top: 72,
  right: 24,
  zIndex: 1000,
  width: "min(380px, 92vw)",
  maxHeight: "calc(100vh - 96px)",
  overflowY: "auto",
  padding: 14,
  borderRadius: radius.lg,
  border: `1px solid ${color.border}`,
  background: color.elevated,
  color: color.fg,
  boxShadow: "0 16px 48px rgba(0,0,0,0.35)",
  fontSize: "var(--dock-text)",
};

export const heading: CSSProperties = {
  margin: "0 0 10px",
  fontSize: "var(--dock-text)",
  fontWeight: 600,
};

export const rowLabel: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  marginBottom: 6,
};

export const labelText: CSSProperties = {
  minWidth: 84,
  color: color.mutedFg,
};

export const inline: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 5,
};

export const input: CSSProperties = {
  flex: 1,
  minWidth: 0,
  height: 28,
  padding: "0 8px",
  borderRadius: 6,
  border: `1px solid ${color.border}`,
  background: color.bg,
  color: color.fg,
  fontSize: "var(--dock-text)",
};

export const fieldset: CSSProperties = {
  border: `1px solid ${color.border}`,
  borderRadius: 6,
  padding: "6px 8px 2px",
  margin: "0 0 8px",
};

export const legend: CSSProperties = { padding: "0 4px", color: color.mutedFg };

export const status: CSSProperties = {
  minHeight: 16,
  color: color.mutedFg,
  fontSize: "var(--dock-text-2)",
};

export const buttons: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  justifyContent: "flex-end",
  gap: 6,
  marginTop: 8,
};

export const button: CSSProperties = {
  padding: "5px 10px",
  borderRadius: 6,
  fontSize: "var(--dock-text)",
  cursor: "pointer",
  border: `1px solid ${color.border}`,
  color: color.fg,
  background: "transparent",
};
