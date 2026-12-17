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

// THE SETTINGS DIRECTORY'S WINDOW (Direct Layout ST, the brief's 12.01–
// 12.03). Edit ▸ Settings… and the command search open the same window;
// the rows under Edit ▸ Settings ▸ stay, as shortcuts to the same values.
// Search and the actions stay at the top and the bottom; the pages come
// from the directory (directory.ts), generated from the settings
// inventory. A change previews on the real editor at once; Done keeps
// it, and Revert changes, Escape or a press outside put back what the
// session's snapshot held (session.ts).

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { defineMessages, t, useStrings } from "@paged-media/strings";
import { Tab, TabList } from "@paged-media/panel-kit";

import { ModalDialog, ModalDialogTitle } from "../components/ui/modal-dialog";
import { placed } from "../chrome/menu/placement";
import { useEscapeHandler } from "../interaction/escape-arbiter";
import { useOptionalDocument } from "../state/document-context";
import { scopeOf, useEditorScope } from "../state/editor-scope";
import { useRegistries } from "../state/registries-context";
import { ChangedView } from "./changed";
import {
  directoryEntry,
  entriesOfPage,
  entryLabel,
  formatSettingValue,
  GROUP_TITLES,
  PAGE_TITLES,
  SETTINGS_GROUPS,
  type SettingsPageId,
} from "./directory";
import { useHostSettingsPolicy } from "./host-policy";
import { settingsPageElement } from "./pages";
import "./pages/built-in";
import "./shell-bindings";
import {
  buttonStyle,
  keepsSettings,
  OWNER,
  primaryButtonStyle,
  SettingRow,
} from "./rows";
import { searchSettings, type SettingsResult } from "./search";
import {
  closeSettings,
  openSettings,
  revertSettings,
  updateSettingsView,
  useSettingsView,
} from "./session";
import { useBindingValue, useChangedFromDefaults } from "./use-bindings";

export const SETTINGS = defineMessages("settings", {
  title: "Settings",
  open: "Settings…",
  search: "Find settings, tools or document options",
  changed: "Changed from defaults · {count}",
  pages: "Settings pages",
  revert: "Revert changes",
  done: "Done",
  clearSearch: "Clear search",
  backToResults: "Back to results",
  matches: "{count, plural, one {# match} other {# matches}}",
  noMatches: "No setting, page or document option matches.",
  documentNote:
    "Document results open the relevant panel. Changes there belong to the document.",
  showShortcuts: "Settings: Shortcut lookup",
  showModels: "Settings: Models and processing",
});

// The Edit menu row's own words (its translation is the menu's).
defineMessages("menu", {
  "Settings…": "Settings…",
});

/** The command that opens the window. */
export const SETTINGS_COMMAND = "paged.settings.open";

/** Register Edit ▸ Settings… for the lifetime of the calling component. */
function useSettingsCommand(): void {
  const registries = useRegistries();
  useEffect(() => {
    const disposables = [
      registries.commands.register({
        id: SETTINGS_COMMAND,
        title: t(SETTINGS.open),
        category: "Edit",
        // A payload opens a page or a control: `{ page, focus }`.
        handler: (paged: unknown, target?: unknown) =>
          openSettings(
            scopeOf(paged),
            (target ?? {}) as { page?: string; focus?: string },
          ),
      }),
      // Direct Layout MN-3 — a page of the window by command (the brief's
      // Help ▸ Keyboard shortcuts and the models' rows): the window opens
      // on that page.
      ...[
        {
          id: "paged.settings.show.shortcuts",
          title: t(SETTINGS.showShortcuts),
          category: "Edit",
          handler: (paged: unknown) =>
            openSettings(scopeOf(paged), { page: "shortcuts" }),
        },
        {
          id: "paged.settings.show.models",
          title: t(SETTINGS.showModels),
          category: "Edit",
          handler: (paged: unknown) =>
            openSettings(scopeOf(paged), { page: "models" }),
        },
      ].map((c) => registries.commands.register(c)),
      registries.menus.register(placed(SETTINGS_COMMAND)),
      // ⌘, on a Mac and Ctrl+, elsewhere, as every application's Settings.
      registries.keybindings.register({
        key: "cmd+,",
        command: SETTINGS_COMMAND,
      }),
      registries.keybindings.register({
        key: "ctrl+,",
        command: SETTINGS_COMMAND,
      }),
    ];
    return () => {
      for (const d of disposables) d.dispose();
    };
  }, [registries]);
}

/** The window, mounted by every shell body (layout/ShellServices.tsx),
 *  and its command. */
export function SettingsDirectory() {
  useSettingsCommand();
  const view = useSettingsView();
  return view.open ? <SettingsWindow key={view.session} /> : null;
}

function SettingsWindow() {
  const strings = useStrings();
  const scope = useEditorScope();
  const view = useSettingsView();
  const changed = useChangedFromDefaults();
  useHostSettingsPolicy();
  const doc = useOptionalDocument();
  const documentName = doc?.handle ? (doc.sourceName ?? null) : null;
  const main = useRef<HTMLDivElement>(null);
  const [scrollTo, setScrollTo] = useState<number | null>(null);
  const leave = () => closeSettings(scope, "revert");
  // Escape leaves and reverts: the modal tier of the Escape arbiter (ADR
  // 1207); a control that listens for keys (the shortcut lookup) answers
  // first from the menu tier.
  useEscapeHandler({
    id: "paged.settings",
    tier: "modal",
    isActive: () => true,
    resolve: () => leave(),
  });

  // A deep link: reveal and focus the control once its page shows.
  useLayoutEffect(() => {
    if (!view.focus) return;
    const el = main.current?.querySelector<HTMLElement>(
      `[data-setting-control="${CSS.escape(view.focus)}"]`,
    );
    if (!el) return;
    el.scrollIntoView?.({ block: "nearest" });
    el.focus();
    updateSettingsView(scope, { focus: null });
  }, [view.focus, view.page, view.chosen, scope]);

  // A cleared search puts the scroll offset back.
  useLayoutEffect(() => {
    if (scrollTo === null || !main.current) return;
    main.current.scrollTop = scrollTo;
    setScrollTo(null);
  }, [scrollTo]);

  const searching = view.query.trim() !== "" && view.chosen === null;
  const results = searching
    ? searchSettings(strings, scope, view.query, documentName)
    : [];

  const onQuery = (query: string) => {
    if (view.query === "" && query !== "")
      updateSettingsView(scope, {
        query,
        chosen: null,
        beforeSearch: {
          page: view.page,
          mode: view.mode,
          scrollTop: main.current?.scrollTop ?? 0,
        },
      });
    else if (query === "") clearSearch();
    else updateSettingsView(scope, { query, chosen: null });
  };

  const clearSearch = () => {
    const before = view.beforeSearch;
    updateSettingsView(scope, {
      query: "",
      chosen: null,
      beforeSearch: null,
      ...(before ? { page: before.page, mode: before.mode } : {}),
    });
    if (before) setScrollTo(before.scrollTop);
  };

  const choose = (r: SettingsResult) =>
    updateSettingsView(scope, {
      page: r.page,
      mode: "page",
      chosen: r.id,
      focus: r.focus,
    });

  const persistent = keepsSettings(scope);

  return (
    <ModalDialog
      onClose={leave}
      dismissOnOutside
      data-settings-dialog=""
      style={dialogStyle}
    >
      <div style={headerStyle}>
        <ModalDialogTitle id="settings-title" style={titleStyle}>
          {strings.t(SETTINGS.title)}
        </ModalDialogTitle>
        <input
          type="search"
          role="searchbox"
          data-settings-search=""
          aria-label={strings.t(SETTINGS.search)}
          placeholder={strings.t(SETTINGS.search)}
          value={view.query}
          onChange={(e) => onQuery(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" && results.length) {
              e.preventDefault();
              main.current
                ?.querySelector<HTMLElement>("[data-settings-result]")
                ?.focus();
            } else if (e.key === "Enter" && results[0]) {
              e.preventDefault();
              choose(results[0]);
            }
          }}
          style={searchStyle}
        />
        {view.query !== "" && (
          <button
            type="button"
            data-settings-clear-search=""
            onClick={clearSearch}
            style={buttonStyle}
          >
            {strings.t(SETTINGS.clearSearch)}
          </button>
        )}
        <button
          type="button"
          data-settings-changed-view=""
          aria-pressed={view.mode === "changed"}
          onClick={() =>
            updateSettingsView(scope, {
              mode: view.mode === "changed" ? "page" : "changed",
              query: "",
              chosen: null,
              beforeSearch: null,
            })
          }
          style={buttonStyle}
        >
          {strings.t(SETTINGS.changed, { count: changed.length })}
        </button>
      </div>
      <div style={bodyStyle}>
        <TabList
          label={strings.t(SETTINGS.pages)}
          orientation="vertical"
          style={navStyle}
          data-settings-nav=""
        >
          {SETTINGS_GROUPS.map((group) => (
            <div key={group.id} role="presentation">
              <div role="presentation" style={groupStyle}>
                {strings.t(GROUP_TITLES[group.id])}
              </div>
              {group.pages.map((page) => (
                <Tab
                  key={page}
                  // The page shown is the row's one tab stop, in every view.
                  selected={view.page === page}
                  data-settings-page-tab={page}
                  aria-controls="settings-panel"
                  onClick={() =>
                    updateSettingsView(scope, {
                      page,
                      mode: "page",
                      query: "",
                      chosen: null,
                      beforeSearch: null,
                    })
                  }
                  style={tabStyle(
                    view.page === page && view.mode === "page" && !searching,
                  )}
                >
                  {strings.t(PAGE_TITLES[page])}
                </Tab>
              ))}
            </div>
          ))}
        </TabList>
        <div
          ref={main}
          id="settings-panel"
          role="tabpanel"
          aria-label={
            searching
              ? strings.t(SETTINGS.matches, { count: results.length })
              : strings.t(PAGE_TITLES[view.page])
          }
          data-settings-panel={
            searching
              ? "search"
              : view.mode === "changed"
                ? "changed"
                : view.page
          }
          style={mainStyle}
        >
          {searching ? (
            <SearchResults results={results} onChoose={choose} />
          ) : view.mode === "changed" ? (
            <ChangedView />
          ) : (
            <>
              {view.chosen !== null && (
                <button
                  type="button"
                  data-settings-back-to-results=""
                  onClick={() => updateSettingsView(scope, { chosen: null })}
                  style={{ ...buttonStyle, marginBottom: 8 }}
                >
                  {strings.t(SETTINGS.backToResults)}
                </button>
              )}
              <PageBody page={view.page} />
            </>
          )}
        </div>
      </div>
      <div style={footerStyle}>
        {!persistent && (
          <span data-settings-session-only="" style={noteStyle}>
            {strings.t(OWNER.sessionOnly)}
          </span>
        )}
        <span style={{ flex: 1 }} />
        <button
          type="button"
          data-settings-revert=""
          onClick={() => revertSettings(scope)}
          style={buttonStyle}
        >
          {strings.t(SETTINGS.revert)}
        </button>
        <button
          type="button"
          data-settings-done=""
          onClick={() => closeSettings(scope, "keep")}
          style={primaryButtonStyle}
        >
          {strings.t(SETTINGS.done)}
        </button>
      </div>
    </ModalDialog>
  );
}

function SearchResults({
  results,
  onChoose,
}: {
  results: SettingsResult[];
  onChoose: (r: SettingsResult) => void;
}) {
  const strings = useStrings();
  if (!results.length)
    return <p style={noteStyle}>{strings.t(SETTINGS.noMatches)}</p>;
  return (
    <div>
      <p style={noteStyle} data-settings-match-count="">
        {strings.t(SETTINGS.matches, { count: results.length })}
      </p>
      <ul role="list" style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {results.map((r) => (
          <li key={r.id}>
            <button
              type="button"
              data-settings-result={r.id}
              data-result-kind={r.kind}
              onClick={() => onChoose(r)}
              onKeyDown={(e) => {
                if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
                const all = [
                  ...(e.currentTarget
                    .closest("ul")
                    ?.querySelectorAll<HTMLElement>("[data-settings-result]") ??
                    []),
                ];
                const at = all.indexOf(e.currentTarget);
                const next = all[at + (e.key === "ArrowDown" ? 1 : -1)];
                if (next) {
                  e.preventDefault();
                  next.focus();
                }
              }}
              style={resultStyle}
            >
              <span style={{ fontWeight: 500 }}>{r.title}</span>
              <span style={noteStyle}>
                {[r.path, r.value, r.owner].filter(Boolean).join(" · ")}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {results.some((r) => r.kind === "document") && (
        <p style={noteStyle}>{strings.t(SETTINGS.documentNote)}</p>
      )}
    </div>
  );
}

function PageBody({ page }: { page: SettingsPageId }) {
  const strings = useStrings();
  const body = settingsPageElement(page);
  return (
    <section aria-labelledby="settings-page-title" data-settings-page={page}>
      <h2 id="settings-page-title" style={pageTitleStyle}>
        {strings.t(PAGE_TITLES[page])}
      </h2>
      {body ?? <GenericPage page={page} />}
    </section>
  );
}

/** A page no owner registered a body for: its settings and their values. */
function GenericPage({ page }: { page: SettingsPageId }) {
  return (
    <>
      {entriesOfPage(page).map((e) => (
        <GenericRow key={e.id} id={e.id} />
      ))}
    </>
  );
}

function GenericRow({ id }: { id: string }) {
  const strings = useStrings();
  const value = useBindingValue(id);
  const entry = directoryEntry(id)!;
  return (
    <SettingRow id={id}>
      <span data-setting-control={id} tabIndex={-1}>
        {value === undefined
          ? entryLabel(strings, entry)
          : formatSettingValue(strings, id, value)}
      </span>
    </SettingRow>
  );
}

const dialogStyle: CSSProperties = {
  width: "min(880px, 94vw)",
  height: "min(620px, 90vh)",
  display: "flex",
  flexDirection: "column",
  borderRadius: "var(--radius-lg)",
  border: "1px solid var(--pg-border)",
  background: "var(--pg-panel)",
  color: "var(--pg-text-primary)",
  boxShadow: "var(--shadow-floating)",
  fontSize: 13,
};

const headerStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  padding: "12px 16px",
  borderBottom: "1px solid var(--pg-border)",
};

const titleStyle: CSSProperties = {
  margin: 0,
  fontSize: 14,
  fontWeight: 600,
  marginRight: 8,
};

const searchStyle: CSSProperties = {
  flex: 1,
  minWidth: 120,
  height: "var(--density-control-h)",
  padding: "0 8px",
  borderRadius: "var(--radius-md)",
  border: "1px solid var(--pg-field-outline)",
  background: "var(--pg-field)",
  color: "var(--pg-text-primary)",
};

const bodyStyle: CSSProperties = {
  display: "flex",
  flex: 1,
  minHeight: 0,
};

const navStyle: CSSProperties = {
  width: 220,
  flexShrink: 0,
  overflowY: "auto",
  padding: "8px 0",
  borderRight: "1px solid var(--pg-border)",
};

const groupStyle: CSSProperties = {
  padding: "8px 16px 2px",
  fontSize: 11,
  fontWeight: 600,
  color: "var(--pg-text-secondary)",
};

const tabStyle = (on: boolean): CSSProperties => ({
  display: "block",
  width: "100%",
  textAlign: "start",
  padding: "4px 16px 4px 24px",
  border: 0,
  background: on ? "var(--pg-selected-ref)" : "transparent",
  color: on ? "var(--pg-selected-ref-fg)" : "var(--pg-text-primary)",
  fontSize: 12,
  cursor: "pointer",
});

const mainStyle: CSSProperties = {
  flex: 1,
  minWidth: 0,
  overflowY: "auto",
  padding: "12px 20px",
};

const pageTitleStyle: CSSProperties = {
  margin: "0 0 8px",
  fontSize: 14,
  fontWeight: 600,
};

const footerStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  padding: "10px 16px",
  borderTop: "1px solid var(--pg-border)",
};

const noteStyle: CSSProperties = {
  margin: 0,
  fontSize: 11,
  color: "var(--pg-text-secondary)",
};

const resultStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: 2,
  width: "100%",
  padding: "6px 8px",
  border: 0,
  borderRadius: "var(--radius-md)",
  background: "transparent",
  color: "var(--pg-text-primary)",
  textAlign: "start",
  cursor: "pointer",
};
