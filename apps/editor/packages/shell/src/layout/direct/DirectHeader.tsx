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

// The Direct Layout header (brief ch03, 48 px at Standard density,
// `--chrome-header-h`):
//
//   brand · menus | search | workspace ▾ · Export ▾
//
// The menus are the editor's one MenuBar (chrome/menu); the search entry
// opens the command palette; the workspace selector chooses among the
// registered workflow modes (a placeholder mode is not offered) and the user's saved workspaces, and saves, renames,
// deletes and resets them (WorkspaceDialogs.tsx); Export runs the PDF export and lists the other export
// commands the File ▸ Export menu holds. A profile that lists the
// header's items replaces the right-hand cluster with them.

import { useStrings } from "@paged-media/strings";
import { useId, type CSSProperties, type ReactNode } from "react";

import { notifyPalette } from "../../chrome/CommandPalette";
import { FileDrop } from "../../chrome/FileDrop";
import { Brand } from "../../chrome/Brand";
import { prettyKey } from "../../chrome/menu/accelerators";
import { WhyNote, whyIdOf } from "../../chrome/menu/why";
import { MenuBarZone } from "../../chrome/menu/MenuBarZone";
import { useMenuBarZoneStyle } from "../../chrome/menu/more";
import { menuLabel } from "../../chrome/messages";
import { CommandButton, RegionItems } from "../../chrome/RegionItems";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { Icon } from "../../icons";
import { entryApplicability, entryApplies } from "../../registries/types";
import { useChromeRegions } from "../../state/chrome-regions";
import { useCompactLayout } from "../../state/compact";
import { applicationOf } from "../../state/documents/document-kind";
import { useEditorScope } from "../../state/editor-scope";
import { useRegistryView } from "../../state/live";
import { useOptionalPaged } from "../../state/paged-editor";
import { useRegistries } from "../../state/registries-context";
import { useWorkflowMode } from "../../state/workflow-mode-context";
import { useDirectLayout } from "./direct-layout-state";
import { exportRows, PRIMARY_EXPORT } from "./export-rows";
import { isNamed, namedWorkspaces } from "./layout-model";
import { DL } from "./messages";
import { openWorkspaceDialog } from "./workspace-dialog-store";

export function DirectHeader({
  onFile,
  headerExtras,
  beside = false,
}: {
  onFile: (file: File) => void;
  headerExtras?: ReactNode;
  /** The host's actions share its row (DirectBody): the row has the frame,
   *  and the header the room they leave. */
  beside?: boolean;
}) {
  const chrome = useChromeRegions();
  const headerRegion = chrome.region("header");
  // The column of the brand and the menus keeps the Menu trigger's room.
  const left = useMenuBarZoneStyle(leftStyle);
  // A fill shape on a phone (editor ADR 294): the header grows to hold
  // touch-sized buttons and keeps its sides close.
  const compact = useCompactLayout() !== null;
  return (
    <header
      data-dl-region="header"
      data-header-compact={compact ? "" : undefined}
      style={{
        ...(compact ? compactHeaderStyle : headerStyle),
        ...(beside ? besideStyle : null),
      }}
    >
      <div style={left}>
        <Brand />
        {chrome.has("menubar") && (
          <>
            <span style={dividerStyle} aria-hidden />
            <MenuBarZone />
          </>
        )}
      </div>
      {chrome.has("palette") ? (
        <div style={centreStyle}>
          <SearchEntry />
        </div>
      ) : (
        <div style={{ flex: 1 }} />
      )}
      <div style={compact ? compactRightStyle : rightStyle}>
        <FileDrop onFile={onFile} hidden />
        {headerRegion?.kind === "list" ? (
          <RegionItems items={headerRegion.items} />
        ) : (
          <>
            {headerExtras != null && (
              <div style={extrasStyle}>{headerExtras}</div>
            )}
            <span style={dividerStyle} aria-hidden />
            <WorkspaceSelector />
            <ApplicationActions />
            <ExportSplitButton />
            {headerRegion && headerRegion.append.length > 0 && (
              <RegionItems items={headerRegion.append} />
            )}
          </>
        )}
      </div>
    </header>
  );
}

/** A field-styled entry that opens the command palette (⌘K). In a narrow
 *  header the key goes first (it wraps out of the one line shown), then
 *  the words are cut; the whole name stays on the button. */
function SearchEntry() {
  const strings = useStrings();
  const scope = useEditorScope();
  return (
    <button
      type="button"
      data-dl-search
      title={strings.t(DL.search)}
      aria-keyshortcuts="Meta+K Control+K"
      onClick={() => notifyPalette(scope, "open")}
      style={searchStyle}
    >
      <Icon name="ui-search" size={15} style={{ flexShrink: 0 }} />
      <span style={searchLineStyle}>
        <span style={searchTextStyle}>{strings.t(DL.search)}</span>
        <kbd style={kbdStyle}>{prettyKey("cmd+k")}</kbd>
      </span>
    </button>
  );
}

/** The workspaces: the workflow modes' own and the user's saved ones
 *  (07.04), with Save as…, Rename…, Delete and Reset…. Choosing one is not
 *  an undo step; the others are. */
function WorkspaceSelector() {
  const strings = useStrings();
  const scope = useEditorScope();
  const modes = useRegistryView(useRegistries().modes);
  const layout = useDirectLayout();
  const { mode } = useWorkflowMode();
  const list = modes.list().filter((m) => !m.placeholder || m.id === mode);
  const saved = namedWorkspaces(layout.layout);
  if (list.length < 2 && saved.length === 0) return null;
  const key = layout.name;
  const named = isNamed(layout.layout.workspaces[key]);
  const current = named ? key : (modes.get(key)?.title ?? key);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        data-dl-workspace={key}
        aria-label={strings.t(DL.workspace, { name: current })}
        style={selectorStyle}
      >
        <Icon name="ui-workspace" size={15} />
        <span>{current}</span>
        <Icon name="ui-chevron-down" size={12} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={4}>
        <DropdownMenuRadioGroup
          value={key}
          onValueChange={(id) => layout.chooseWorkspace(id)}
          aria-label={strings.t(DL.workspaces)}
        >
          <DropdownMenuLabel>{strings.t(DL.modesHeading)}</DropdownMenuLabel>
          {list.map((m) => (
            <DropdownMenuRadioItem
              key={m.id}
              value={m.id}
              data-dl-workspace-option={m.id}
            >
              {m.title}
            </DropdownMenuRadioItem>
          ))}
          {saved.length > 0 && (
            <DropdownMenuLabel>{strings.t(DL.savedHeading)}</DropdownMenuLabel>
          )}
          {saved.map((w) => (
            <DropdownMenuRadioItem
              key={w.name}
              value={w.name}
              data-dl-workspace-option={w.name}
            >
              {w.name}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          data-dl-workspace-action="save"
          onSelect={() => openWorkspaceDialog(scope, "save")}
        >
          {strings.t(DL.saveWorkspaceAs)}
        </DropdownMenuItem>
        <DropdownMenuItem
          data-dl-workspace-action="rename"
          disabled={!named}
          onSelect={() => openWorkspaceDialog(scope, "rename")}
        >
          {strings.t(DL.renameWorkspace)}
        </DropdownMenuItem>
        <DropdownMenuItem
          data-dl-workspace-action="delete"
          disabled={!named}
          onSelect={() => layout.deleteWorkspace(key)}
        >
          {strings.t(DL.deleteWorkspace)}
        </DropdownMenuItem>
        <DropdownMenuItem
          data-dl-workspace-action="reset"
          onSelect={() => openWorkspaceDialog(scope, "reset")}
        >
          {strings.t(DL.resetWorkspace)}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** What an application has a button of its own for. */
function ApplicationActions() {
  const strings = useStrings();
  const actions = applicationOf(useEditorScope())?.actions ?? [];
  return actions.map(({ command, label }) => (
    <CommandButton
      key={command}
      id={command}
      label={menuLabel(strings, label)}
    />
  ));
}

/** Export: the face runs the PDF export; the menu lists the File menu's
 *  other exports (export-rows.ts). An application names its own. */
function ExportSplitButton() {
  const strings = useStrings();
  const registries = useRegistries();
  const commands = useRegistryView(registries.commands);
  const menus = useRegistryView(registries.menus);
  const paged = useOptionalPaged();
  const named = applicationOf(useEditorScope())?.exports;
  const face = named ? (named[0] ?? "") : PRIMARY_EXPORT;
  const primary = commands.get(face);
  const applies = (id: string) =>
    entryApplies(undefined, id, commands, () => paged);
  const verdict = entryApplicability(undefined, face, commands, () => paged);
  const here = verdict.state === "here";
  const why = here ? undefined : verdict.reason;
  const whyId = whyIdOf("export", useId());
  const rows = named
    ? named.slice(1).map((command) => ({ command, label: null }))
    : exportRows(menus.list()).map((m) => ({
        command: m.command!,
        label: menuLabel(strings, m.path.split("/").pop() ?? m.path),
      }));
  const more = rows.filter(
    ({ command }) =>
      commands.get(command) !== undefined &&
      commands.offered?.(command) !== false,
  );
  if (!primary && more.length === 0) return null;
  return (
    <div data-dl-export role="group" style={splitStyle}>
      {primary && commands.offered?.(face) !== false && (
        <button
          type="button"
          data-dl-export-primary
          aria-disabled={here ? undefined : true}
          aria-describedby={why ? whyId : undefined}
          onClick={() => {
            if (here) void commands.invoke(face);
          }}
          aria-label={primary.title}
          title={why ? `${primary.title}: ${why}` : primary.title}
          style={here ? exportStyle : { ...exportStyle, ...greyedStyle }}
        >
          {strings.t(DL.export)}
          {why && <WhyNote id={whyId} text={why} />}
        </button>
      )}
      {more.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger
            data-dl-export-more
            aria-label={strings.t(DL.exportMore)}
            title={strings.t(DL.exportMore)}
            style={primary ? caretStyle : { ...caretStyle, ...aloneStyle }}
          >
            <Icon name="ui-chevron-down" size={13} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" sideOffset={4}>
            {more.map(({ command, label }) => (
              <DropdownMenuItem
                key={command}
                data-dl-export-item={command}
                disabled={!applies(command)}
                onSelect={() => void commands.invoke(command)}
              >
                {label ?? commands.get(command)!.title}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

// ── visuals: theme roles and density variables only ──────────────────

const headerStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 12,
  flexShrink: 0,
  height: "var(--chrome-header-h)",
  padding: "0 12px",
  background: "var(--pg-frame)",
  color: "var(--pg-text-primary)",
  borderBottom: "1px solid var(--pg-group-perimeter)",
};

const compactHeaderStyle: CSSProperties = {
  ...headerStyle,
  height: "auto",
  minHeight: 52,
  gap: 8,
  padding: "4px 8px",
};

const besideStyle: CSSProperties = {
  flex: "1000 1 auto",
  minWidth: 0,
  borderBottom: "none",
};

const leftStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 12,
  minWidth: 0,
};

const centreStyle: CSSProperties = {
  flex: 1,
  minWidth: 36,
  display: "flex",
  justifyContent: "flex-end",
};

const rightStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  flexShrink: 0,
};

const compactRightStyle: CSSProperties = {
  ...rightStyle,
  gap: 4,
  flexShrink: 1,
  minWidth: 0,
  overflowX: "auto",
};

const dividerStyle: CSSProperties = {
  width: 1,
  height: 20,
  background: "var(--pg-group-perimeter)",
};

const extrasStyle: CSSProperties = {
  display: "flex",
  maxWidth: 200,
  minWidth: 0,
  overflow: "hidden",
};

const searchStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  width: "min(280px, 100%)",
  minWidth: 0,
  height: "var(--density-control-h)",
  padding: "0 10px",
  borderRadius: "var(--density-field-radius)",
  background: "var(--pg-field)",
  border: "1px solid var(--pg-field-outline)",
  color: "var(--pg-text-secondary)",
  cursor: "text",
};

const searchLineStyle: CSSProperties = {
  flex: 1,
  minWidth: 0,
  height: 18,
  lineHeight: "18px",
  display: "flex",
  flexWrap: "wrap",
  columnGap: 8,
  overflow: "hidden",
};

const searchTextStyle: CSSProperties = {
  flex: "1 1 auto",
  maxWidth: "100%",
  textAlign: "left",
  fontSize: "var(--dock-text)",
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
};

const kbdStyle: CSSProperties = {
  fontFamily: "var(--font-sans)",
  fontSize: "var(--dock-text-2)",
  color: "var(--pg-text-secondary)",
};

const selectorStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  height: "var(--density-control-h)",
  padding: "0 10px",
  borderRadius: "var(--density-field-radius)",
  background: "transparent",
  border: "none",
  color: "var(--pg-text-primary)",
  fontFamily: "var(--font-sans)",
  fontSize: "var(--dock-text)",
  fontWeight: 500,
  cursor: "pointer",
};

const splitStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "stretch",
  height: "var(--density-control-h)",
  boxSizing: "border-box",
  border: "1px solid var(--pg-field-outline)",
  borderRadius: "var(--density-field-radius)",
  background: "var(--pg-panel)",
};

// One quiet control of two parts: the bar keeps the interface blue for
// what is being edited.
const exportStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  padding: "0 6px 0 14px",
  border: "none",
  borderRadius: "var(--density-field-radius) 0 0 var(--density-field-radius)",
  background: "transparent",
  color: "var(--pg-text-primary)",
  fontFamily: "var(--font-sans)",
  fontSize: "var(--dock-text)",
  fontWeight: 600,
  cursor: "pointer",
};

const greyedStyle: CSSProperties = { opacity: 0.5, cursor: "default" };

const caretStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: 30,
  border: "none",
  borderRadius: "0 var(--density-field-radius) var(--density-field-radius) 0",
  background: "transparent",
  color: "var(--pg-text-primary)",
  cursor: "pointer",
};

const aloneStyle: CSSProperties = {
  borderRadius: "var(--density-field-radius)",
};
