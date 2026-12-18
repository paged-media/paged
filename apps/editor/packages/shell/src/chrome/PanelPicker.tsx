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

// All panels (the brief's 07.01): ONE picker, opened from Window ▸ All
// panels…, a group's "+" and the shelf's All panels. It finds a panel by
// its name, its aliases, its category or its owner, after the host
// profile has filtered what is offered (panel-picker-model.ts), and shows
// for each its owner (Core, or the module or plugin that contributes it)
// and where it is ("Right dock · Swatches group", or "Not open").
// Choosing an open panel shows and focuses its existing tab, never a
// second one; choosing a closed panel opens it, into the group the "+"
// was pressed on when there is one.
//
// The body that mounts it says where panels are and how one is opened
// (`locationOf`, `choose`): the picker holds no layout of its own. The
// request lives in the editor's scope (`openPanelPicker`), so a command
// can open it from anywhere.

import { defineMessages, useStrings } from "@paged-media/strings";
import {
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react";

import { ModalDialog, ModalDialogTitle } from "../components/ui/modal-dialog";
import { pluginDisplayName } from "../shell/registration/window-menu";
import {
  createValueStore,
  scoped,
  useScoped,
  type EditorScope,
  type ValueStore,
} from "../state/editor-scope";
import { useRegistryView } from "../state/live";
import { useRegistries } from "../state/registries-context";
import { pickerEntries, rankEntries } from "./panel-picker-model";

export const PICKER = defineMessages("shell.panelPicker", {
  title: "All panels",
  titleForGroup: "Add a panel to the {group} group",
  query: "Find a panel",
  placeholder: "Name, alias, category or module",
  results: "Panels",
  core: "Core",
  notOpen: "Not open",
  count: "{count, plural, one {# panel} other {# panels}}",
  none: "No panel matches “{query}”.",
  hintOpen: "Enter shows its tab.",
  hintClosed: "Enter opens it.",
  hintAdd: "Enter adds it to the {group} group.",
});

/** A request to show the picker: for a group's "+" (`group`) or not. */
export interface PanelPickerRequest {
  readonly group: string | null;
  readonly n: number;
}

export const PANEL_PICKER = scoped<ValueStore<PanelPickerRequest | null>>(
  "panelPicker",
  () => createValueStore<PanelPickerRequest | null>(null),
);

/** Open the picker in `scope`, for `group` or for the whole workspace. */
export function openPanelPicker(
  scope: EditorScope,
  group: string | null = null,
): void {
  const store = scope.get(PANEL_PICKER);
  store.set({ group, n: (store.get()?.n ?? 0) + 1 });
}

export interface PanelPickerProps {
  /** Where `id` is open, in words ("Right dock · Swatches group"), or
   *  null when it is not. */
  locationOf(id: string): string | null;
  /** Choose `id`: an open panel's existing tab is shown and focused; a
   *  closed panel opens (into `group`, when the picker is for one). */
  choose(id: string, group: string | null): void;
  /** The name of the group the picker was opened for. */
  groupName(group: string): string;
}

export function PanelPicker(props: PanelPickerProps) {
  const store = useScoped(PANEL_PICKER);
  const request = useSyncExternalStore(store.subscribe, store.get, store.get);
  if (request === null) return null;
  return (
    <PickerDialog
      key={request.n}
      group={request.group}
      onClose={() => store.set(null)}
      {...props}
    />
  );
}

function PickerDialog({
  group,
  onClose,
  locationOf,
  choose,
  groupName,
}: PanelPickerProps & { group: string | null; onClose(): void }) {
  const strings = useStrings();
  const registries = useRegistries();
  const panels = useRegistryView(registries.panels);
  const features = useRegistryView(registries.features);
  const commands = useRegistryView(registries.commands);
  const menus = useRegistryView(registries.menus);
  const ids = useId();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  // The chosen tab takes the focus, not what opened the picker.
  const chose = useRef(false);

  const entries = pickerEntries(
    panels.list(),
    (id) => features.allows("panel", id),
    {
      owner: (source) =>
        typeof source === "string" && source.trim() !== ""
          ? pluginDisplayName(source)
          : strings.t(PICKER.core),
      aliases: (id) => {
        const show = `paged.panel.show.${id}`;
        const keywords = commands.get(show)?.keywords ?? "";
        return [
          ...keywords
            .split(",")
            .map((k) => k.trim())
            .filter(Boolean),
          ...menus.routesOf(show).flatMap((r) => r.aliases ?? []),
        ];
      },
    },
  );
  const results = rankEntries(entries, query);
  const at = Math.min(active, Math.max(0, results.length - 1));
  const current = results[at] ?? null;
  const optionId = (id: string) => `${ids}-${id}`;
  const listId = `${ids}-list`;
  const titleId = `${ids}-title`;

  const pick = (id: string) => {
    chose.current = true;
    onClose();
    choose(id, group);
  };
  const hint =
    current === null
      ? null
      : locationOf(current.id) !== null
        ? strings.t(PICKER.hintOpen)
        : group !== null
          ? strings.t(PICKER.hintAdd, { group: groupName(group) })
          : strings.t(PICKER.hintClosed);

  return (
    <ModalDialog
      onClose={onClose}
      data-panel-picker={group ?? ""}
      aria-labelledby={titleId}
      onCloseAutoFocus={(e) => {
        if (chose.current) e.preventDefault();
      }}
      style={dialogStyle}
    >
      <ModalDialogTitle id={titleId} style={titleStyle}>
        {group === null
          ? strings.t(PICKER.title)
          : strings.t(PICKER.titleForGroup, { group: groupName(group) })}
      </ModalDialogTitle>
      <input
        type="search"
        role="combobox"
        aria-label={strings.t(PICKER.query)}
        aria-expanded
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={current ? optionId(current.id) : undefined}
        placeholder={strings.t(PICKER.placeholder)}
        data-panel-picker-query
        value={query}
        // eslint-disable-next-line jsx-a11y/no-autofocus -- the picker is a search: typing starts at once
        autoFocus
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          const last = results.length - 1;
          if (e.key === "ArrowDown") setActive(Math.min(last, at + 1));
          else if (e.key === "ArrowUp") setActive(Math.max(0, at - 1));
          else if (e.key === "Home" && e.ctrlKey) setActive(0);
          else if (e.key === "End" && e.ctrlKey) setActive(Math.max(0, last));
          else if (e.key === "Enter") {
            if (current) pick(current.id);
          } else return;
          e.preventDefault();
        }}
        style={queryStyle}
      />
      <p role="status" style={countStyle} data-panel-picker-count>
        {results.length === 0
          ? strings.t(PICKER.none, { query })
          : strings.t(PICKER.count, { count: results.length })}
      </p>
      <ul
        id={listId}
        role="listbox"
        aria-label={strings.t(PICKER.results)}
        style={listStyle}
      >
        {results.map((p, i) => {
          const where = locationOf(p.id);
          return (
            <li
              key={p.id}
              id={optionId(p.id)}
              role="option"
              aria-selected={i === at}
              data-panel-picker-option={p.id}
              data-panel-picker-open={where !== null || undefined}
              onPointerMove={() => {
                if (i !== at) setActive(i);
              }}
              onClick={() => pick(p.id)}
              style={optionStyle(i === at)}
            >
              <span style={nameStyle}>{p.title}</span>
              <span style={metaStyle} data-panel-picker-owner>
                {p.owner}
              </span>
              <span style={metaStyle} data-panel-picker-location>
                {where ?? strings.t(PICKER.notOpen)}
              </span>
            </li>
          );
        })}
      </ul>
      {hint !== null && (
        <p style={hintStyle} data-panel-picker-hint>
          {hint}
        </p>
      )}
    </ModalDialog>
  );
}

// ── visuals: theme roles and density variables only ──────────────────

const dialogStyle: CSSProperties = {
  width: 460,
  maxHeight: "min(560px, 80vh)",
  display: "flex",
  flexDirection: "column",
  gap: 8,
  padding: "16px 18px",
  background: "var(--pg-panel)",
  color: "var(--pg-text-primary)",
  border: "1px solid var(--pg-group-perimeter)",
  borderRadius: "var(--density-panel-radius)",
  boxShadow: "var(--shadow-floating)",
  fontFamily: "var(--font-sans)",
  fontSize: 13,
};

const titleStyle: CSSProperties = { margin: 0, fontSize: 15, fontWeight: 600 };

const queryStyle: CSSProperties = {
  height: "var(--density-control-h)",
  padding: "0 8px",
  border: "1px solid var(--pg-field-outline)",
  borderRadius: "var(--density-field-radius)",
  background: "var(--pg-field)",
  color: "var(--pg-text-primary)",
  fontFamily: "var(--font-sans)",
  fontSize: 13,
};

const countStyle: CSSProperties = {
  margin: 0,
  color: "var(--pg-text-secondary)",
  fontSize: 12,
};

const listStyle: CSSProperties = {
  flex: 1,
  minHeight: 0,
  overflowY: "auto",
  margin: 0,
  padding: 0,
  listStyle: "none",
};

function optionStyle(on: boolean): CSSProperties {
  return {
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr) auto",
    gridTemplateRows: "auto auto",
    columnGap: 12,
    padding: "6px 8px",
    borderRadius: "var(--density-field-radius)",
    background: on ? "var(--pg-primary-soft)" : "transparent",
    cursor: "default",
  };
}

const nameStyle: CSSProperties = { gridColumn: 1, fontWeight: 500 };

const metaStyle: CSSProperties = {
  color: "var(--pg-text-secondary)",
  fontSize: 12,
};

const hintStyle: CSSProperties = {
  margin: 0,
  color: "var(--pg-text-secondary)",
  fontSize: 12,
};
