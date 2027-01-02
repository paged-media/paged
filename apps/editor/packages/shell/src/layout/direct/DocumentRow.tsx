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

// The Direct Layout document row (brief ch03, "Middle"): where the user
// is, and what the document's state is.
//
//   [document tabs] · document › page › selection · save · readiness
//                                                 · Undo Redo · Proof ▾
//
// · The breadcrumb opens with the document chip (the name, the
//   load's stage, the engine's state), then the page, then the
//   selection: the page the selected objects lie on (Direct Layout 07.08,
//   "Issue 04 → Page 7 → Paper fold"), or without a selection the page in
//   view, with its eye. The pages picked in the Pages panel follow the
//   trail apart from it: they are not where the selection is. A document
//   that is what its context edits (ADR 1268) is named only.
// · The save status is the editor's one SaveStatus (editor ADR 1203); the
//   publication's readiness follows it when the document carries a
//   contract (editor ADR 1236).
// · Undo and Redo run the document's history (`paged.editor.undo`,
//   `.redo`), never the workspace's (Window ▸ Undo workspace change).
// · In a narrow row the page and the selection give way to the name
//   (globals.css, `.pg-document-row`): the shelf and the bar say them too.
// · Proof ▾ lists Normal and the View menu's screen modes (its "proof"
//   group: Proof view, Outline, Overprint and Pixel Preview), checked as
//   the menu checks them; Normal is what none of them is. An application
//   (editor ADR 1265) has the ones its own menus name.
// · State, history and views are groups with a divider between them. One
//   that shows nothing is not drawn, nor its divider (globals.css).
// · The document tabs (DocumentTabs.tsx, editor ADR 1250) show from the
//   second open document on, where the profile allows several.

import { useStrings } from "@paged-media/strings";
import { Fragment, useId, type CSSProperties } from "react";

import { DocumentChip } from "../../chrome/DocumentChip";
import { WhyNote, whyIdOf } from "../../chrome/menu/why";
import { menuLabel } from "../../chrome/messages";
import { ReadinessBadge } from "../../chrome/ReadinessBadge";
import { SaveStatus } from "../../chrome/SaveStatus";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { Icon } from "../../icons";
import type { RouteChecked } from "../../registries/menu";
import { commandsOfTable } from "../../profile/menu-table";
import { entryApplicability, entryApplies } from "../../registries/types";
import { useChromeRegions } from "../../state/chrome-regions";
import { useRegistryView } from "../../state/live";
import { useOptionalPaged } from "../../state/paged-editor";
import { useContextStays } from "../../state/edit-context-stack";
import { useRegistries } from "../../state/registries-context";
import { useEditorScope } from "../../state/editor-scope";
import { SCREEN_MODE } from "../../state/messages";
import { useScreenMode } from "../../state/screen-mode-context";
import { setViewToggle, viewModeOf } from "../../state/view-toggles";
import { useSelection } from "../../state/selection-context";
import { useOptionalDocument } from "../../state/document-context";
import {
  applicationOf,
  textIsDocument,
} from "../../state/documents/document-kind";
import {
  PAGE_SELECTION,
  pagesPhrase,
  usePageSelection,
} from "../../state/page-selection";
import { usePageWords } from "../../state/page-words";
import { PAGED_FILE_PUBLICATION_SETUP } from "../../state/commands/new-document";
import { SCREEN_PREVIEW_TOGGLE_COMMAND } from "../../state/commands/tool-commands";
import { useCurrentPage } from "../../state/use-current-page";
import { useViewedSpread } from "../../state/viewed-spread";
import { DocumentTabs } from "./DocumentTabs";
import { DL } from "./messages";
import { proofRows } from "./proof-rows";

export const DOCUMENT_UNDO = "paged.editor.undo";
export const DOCUMENT_REDO = "paged.editor.redo";

export function DocumentRow({ status }: { status?: string }) {
  const strings = useStrings();
  return (
    <div
      className="pg-document-row"
      data-dl-region="document-row"
      role="group"
      aria-label={strings.t(DL.documentRow)}
      style={rowStyle}
    >
      <DocumentTabs />
      <Breadcrumb status={status} />
      <span style={{ flex: 1 }} />
      <span data-row-group="state">
        <SaveStatus />
        {/* Editor ADR 1236: the publication contract's readiness. */}
        <ReadinessBadge />
      </span>
      <span data-row-group="history">
        <HistoryButtons />
      </span>
      <span data-row-group="views">
        <ProofChooser />
      </span>
    </div>
  );
}

function Breadcrumb({ status }: { status?: string }) {
  const strings = useStrings();
  const page = useCurrentPage();
  const words = usePageWords();
  const { elementSelection, placedGeometry } = useSelection();
  // A document that is what its context edits, or a text one types in, has no
  // place beyond its name.
  const text = textIsDocument(useEditorScope());
  const whole = useContextStays() || text;
  const selected = elementSelection.length;
  // The three concepts, each with its own mark: the viewed spread (an eye),
  // the page selection (a page) and the object selection (a frame).
  const viewed = useViewedSpread();
  const picked = usePageSelection();
  const order = (useOptionalDocument()?.handle?.pageIds ?? []).map(String);
  // The pages the selected objects lie on (a pasteboard item on the page
  // nearest it), in document order.
  const lying = new Set(placedGeometry.map((g) => g.pageId).filter(Boolean));
  const holding = selected > 0 ? order.filter((id) => lying.has(id)) : [];
  return (
    <nav
      aria-label={strings.t(DL.breadcrumb)}
      data-dl-breadcrumb
      // It gives way to the tabs and the save state before they narrow. By
      // far: a state narrower by a tenth of a pixel already ends in "…".
      style={{ minWidth: 0, flexShrink: 1e6, overflow: "hidden" }}
    >
      <ol style={crumbsStyle}>
        <li style={crumbStyle} data-dl-crumb="name">
          <DocumentName status={status} />
        </li>
        {whole ? null : holding.length > 0 ? (
          <li
            style={crumbStyle}
            data-dl-crumb="page"
            data-dl-crumb-pages={holding.join(" ")}
            title={strings.t(PAGE_SELECTION.objectsOn, {
              pages: pagesPhrase(holding, order, false, words),
            })}
          >
            <Separator />
            <span className="pg-value">
              {pagesPhrase(holding, order, true, words)}
            </span>
          </li>
        ) : (
          page.count > 0 &&
          page.index >= 0 && (
            <li style={crumbStyle} data-dl-crumb="page">
              <Separator />
              <Icon
                name="ui-eye"
                size={12}
                title={
                  words.noun
                    ? undefined
                    : strings.t(PAGE_SELECTION.viewed, {
                        pages: pagesPhrase(viewed.pageIds, order),
                      })
                }
              />
              <span className="pg-value">
                {words.noun
                  ? pagesPhrase([order[page.index]!], order, true, words)
                  : strings.t(DL.page, { number: page.index + 1 })}
              </span>
            </li>
          )
        )}
        {!whole && selected > 0 && (
          <li style={crumbStyle} data-dl-crumb="selection">
            <Separator />
            <Icon
              name="ui-frame"
              size={12}
              title={strings.t(PAGE_SELECTION.objects)}
            />
            <span aria-current="location">
              {strings.t(DL.selectedItems, { count: selected })}
            </span>
          </li>
        )}
        {picked.length > 0 && (
          <li style={crumbStyle} data-dl-crumb="pages">
            <span style={dividerStyle} aria-hidden />
            <Icon
              name="ui-page"
              size={12}
              title={strings.t(PAGE_SELECTION.selectedShort)}
            />
            <span className="pg-value">
              {pagesPhrase(picked, order, true, words)}
            </span>
          </li>
        )}
      </ol>
    </nav>
  );
}

function Separator() {
  return (
    <Icon
      name="ui-chevron-right"
      size={12}
      aria-hidden
      style={{ color: "var(--pg-text-secondary)", flexShrink: 0 }}
    />
  );
}

/** The document's name; where the editor offers Publication setup, the
 *  name opens it (Direct Layout 18.05: the setup belongs to the
 *  document). */
function DocumentName({ status }: { status?: string }) {
  const commands = useRegistryView(useRegistries().commands);
  const paged = useOptionalPaged();
  const command = commands.get(PAGED_FILE_PUBLICATION_SETUP);
  if (!command || commands.offered?.(PAGED_FILE_PUBLICATION_SETUP) === false)
    return <DocumentChip status={status} />;
  return (
    <button
      type="button"
      data-dl-publication-setup=""
      title={command.title}
      disabled={
        !entryApplies(
          undefined,
          PAGED_FILE_PUBLICATION_SETUP,
          commands,
          () => paged,
        )
      }
      onClick={() => void commands.invoke(PAGED_FILE_PUBLICATION_SETUP)}
      style={nameButtonStyle}
    >
      <DocumentChip status={status} />
    </button>
  );
}

/** The document's Undo and Redo, greyed as their Edit rows are: with no
 *  document, and with nothing to undo or redo. A greyed one keeps the
 *  focus, so undoing the last step with the keyboard does not lose it. */
function HistoryButtons() {
  const header = useChromeRegions().region("header");
  const registries = useRegistries();
  const commands = useRegistryView(registries.commands);
  const menus = useRegistryView(registries.menus);
  const uid = useId();
  const paged = useOptionalPaged();
  const steps = (
    [
      [DOCUMENT_UNDO, "ui-undo"],
      [DOCUMENT_REDO, "ui-redo"],
    ] as const
  ).flatMap(([id, icon]) => {
    const command = commands.get(id);
    // A profile that lists the header's buttons may have put it there.
    const listed = header?.kind === "list" && header.items.includes(id);
    return !command || commands.offered?.(id) === false || listed
      ? []
      : [{ id, icon, command }];
  });
  if (steps.length === 0) return null;
  return (
    <div role="group" style={{ display: "inline-flex", gap: 2 }}>
      {steps.map(({ id, icon, command }) => {
        const route = menus.route(id);
        const { state, reason } = entryApplicability(
          route?.when,
          id,
          commands,
          () => paged,
          route?.applicability,
        );
        const here = state === "here";
        const why = here ? undefined : reason;
        const whyId = whyIdOf("history", `${uid}/${id}`);
        return (
          <Fragment key={id}>
            <button
              type="button"
              data-dl-history={id}
              aria-label={command.title}
              title={why ? `${command.title}: ${why}` : command.title}
              aria-disabled={here ? undefined : true}
              aria-describedby={why ? whyId : undefined}
              onClick={() => {
                if (here) void commands.invoke(id);
              }}
              style={
                here ? iconButtonStyle : { ...iconButtonStyle, ...greyedStyle }
              }
            >
              <Icon name={icon} size={16} />
            </button>
            {why && <WhyNote id={whyId} text={why} />}
          </Fragment>
        );
      })}
    </div>
  );
}

/** Proof ▾: the View menu's screen modes. */
function ProofChooser() {
  const strings = useStrings();
  const registries = useRegistries();
  const menus = useRegistryView(registries.menus);
  const commands = useRegistryView(registries.commands);
  const { screenMode } = useScreenMode();
  const own = applicationOf(useEditorScope())?.menus;
  const named = own && commandsOfTable(own);
  const items = proofRows(menus.list()).filter(
    (m) =>
      (!named || named.includes(m.command!)) &&
      commands.get(m.command!) !== undefined &&
      commands.offered?.(m.command!) !== false,
  );
  // An application without the proof view itself has no such button: the
  // other modes are rows of its View menu.
  if (
    items.length === 0 ||
    (own && !items.some((m) => m.command === SCREEN_PREVIEW_TOGGLE_COMMAND))
  )
    return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        data-dl-proof
        data-screen-mode={screenMode}
        aria-label={strings.t(DL.proofOptions)}
        // Any mode but Normal says so: the page isn't shown as edited.
        style={
          screenMode === "normal"
            ? chooserStyle
            : { ...chooserStyle, color: "var(--pg-link)" }
        }
      >
        <Icon name="ui-eye" size={16} />
        {strings.t(DL.proof)}
        <Icon name="ui-chevron-down" size={12} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={4}>
        <ProofItems items={items} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The view modes the engine draws, off in the normal view. */
const ENGINE_VIEWS = ["outline", "overprintPreview", "pixelPreview"] as const;

/** The menu's rows. Mounted when the menu opens, so each opening reads
 *  the screen mode as it is then. */
function ProofItems({
  items,
}: {
  items: readonly {
    path: string;
    command?: string;
    checked?: RouteChecked | ((state: unknown) => RouteChecked);
  }[];
}) {
  const strings = useStrings();
  const commands = useRegistryView(useRegistries().commands);
  const paged = useOptionalPaged();
  const scope = useEditorScope();
  const { screenMode, setScreenMode } = useScreenMode();
  return (
    <>
      <DropdownMenuCheckboxItem
        data-dl-proof-item="normal"
        checked={screenMode === "normal" && viewModeOf(scope) === "preview"}
        onSelect={() => {
          setScreenMode("normal");
          for (const mode of ENGINE_VIEWS) setViewToggle(scope, mode, false);
        }}
      >
        {strings.t(SCREEN_MODE.normal)}
      </DropdownMenuCheckboxItem>
      {items.map((m) => (
        <DropdownMenuCheckboxItem
          key={m.path}
          data-dl-proof-item={m.command}
          checked={isChecked(m.checked, paged)}
          onSelect={() => void commands.invoke(m.command!)}
        >
          {menuLabel(strings, m.path.slice(m.path.lastIndexOf("/") + 1))}
        </DropdownMenuCheckboxItem>
      ))}
    </>
  );
}

/** A route's tick for the checkbox row: "mixed" shows as indeterminate,
 *  and a predicate that throws shows unchecked (as the menu bar does). */
function isChecked(
  checked: RouteChecked | ((state: unknown) => RouteChecked) | undefined,
  paged: unknown,
): boolean | "indeterminate" {
  const value =
    typeof checked === "function" ? readChecked(checked, paged) : checked;
  return value === "mixed" ? "indeterminate" : value === true;
}

function readChecked(
  checked: (state: unknown) => RouteChecked,
  paged: unknown,
): RouteChecked {
  try {
    return checked(paged);
  } catch {
    return false;
  }
}

// ── visuals: theme roles and density variables only ──────────────────

const rowStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 10,
  flexShrink: 0,
  height: "calc(max(var(--density-control-h), var(--target)) + 4px)",
  paddingInlineEnd: 12,
  background: "var(--pg-frame)",
  color: "var(--pg-text-primary)",
  borderBottom: "1px solid var(--pg-group-perimeter)",
  fontSize: "var(--dock-text)",
};

const crumbsStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  margin: 0,
  padding: "0 0 0 12px",
  listStyle: "none",
  minWidth: 0,
};

const crumbStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  minWidth: 0,
  whiteSpace: "nowrap",
};

const dividerStyle: CSSProperties = {
  width: 1,
  height: 18,
  background: "var(--pg-group-perimeter)",
};

const iconButtonStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: 28,
  height: 28,
  padding: 0,
  border: "none",
  borderRadius: "var(--density-field-radius)",
  background: "transparent",
  color: "var(--pg-text-primary)",
  cursor: "pointer",
};

const greyedStyle: CSSProperties = { opacity: 0.5, cursor: "default" };

const chooserStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  height: 28,
  padding: "0 6px",
  border: "none",
  borderRadius: "var(--density-field-radius)",
  background: "transparent",
  color: "var(--pg-text-primary)",
  fontFamily: "var(--font-sans)",
  fontSize: "var(--dock-text)",
  cursor: "pointer",
};

const nameButtonStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  minWidth: 0,
  padding: "2px 4px",
  margin: "0 -4px",
  border: "none",
  borderRadius: 4,
  background: "transparent",
  color: "inherit",
  font: "inherit",
  cursor: "pointer",
};
