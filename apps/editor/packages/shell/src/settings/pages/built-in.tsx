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

// The shell's own Settings pages (Direct Layout ST, the brief's 12.04 –
// 12.32): each row reads and sets its setting through the binding its
// owner made (../bindings.ts), so the same value the menus, the header
// and the canvas use changes, as a preview the session can revert. A
// page the app owns (the interface language, the undo history, the
// models, the display calibration) is registered by the app.

import {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from "react";
import { defineMessages, useStrings } from "@paged-media/strings";
import { formatLength, formatLengthPair } from "@paged-media/ui";

import { useEffectiveTheme } from "../../state/theme-context";
import { useOptionalCamera } from "../../state/camera-context";
import { useOptionalDocument } from "../../state/document-context";
import { currentPageIndex } from "../../state/current-page";
import { layoutPageRects } from "../../cockpit/canvas-frame/page-layout";
import { SCREEN_MODES, type ScreenMode } from "../../state/screen-mode-context";
import { useEditorScope } from "../../state/editor-scope";
import { useRegistries } from "../../state/registries-context";
import { workspaceClassOf } from "../../cockpit/workspace-class";
import { useOptionalDirectLayout } from "../../layout/direct/direct-layout-state";
import { dockCollapseId, dockWidth } from "../../layout/direct/layout-model";
import { settingBinding } from "../bindings";
import {
  directoryEntry,
  DOCUMENT_ROWS,
  entriesOfPage,
  entryLabel,
  formatSettingValue,
  VALUE_LABELS as VALUE,
  type DirectoryEntry,
  type SettingsPageId,
} from "../directory";
import { registerSettingsPage } from "../pages";
import { useHostSettingsPolicy } from "../host-policy";
import { closeSettings } from "../session";
import {
  buttonStyle,
  Choices,
  keepsSettings,
  OWNER,
  ownerLabel,
  PageNote,
  PageSection,
  SettingRow,
  Toggle,
} from "../rows";
import { useBindingValue, useSetting } from "../use-bindings";
import { ShortcutLookup } from "./shortcuts";
import { GridPage, SmartGuidesPage, SnappingPage } from "./guides";
import { PixelInspection } from "./pixel";
import { NumericEntryPage } from "./numeric-entry";
import { ToolOptionsPage } from "./tool-options";
import { UNITS } from "./units-messages";
import { ViewScalePage } from "./view-scale";

export const PAGE = defineMessages("settings.pages", {
  effectiveTheme: "System is {theme} now",
  headerSwitch: "Edit ▸ Settings ▸ Appearance changes this same preference.",
  pasteboardNote:
    "The tone around the pages. It changes no page, proof or export.",
  sample: "Inspector preview",
  sampleSelected: "Feature title",
  sampleSelectedState: "Selected",
  sampleIndent: "Left indent",
  sampleSpaceAfter: "Space after",
  sampleLinked: "Linked style",
  sampleReadOnly: "Read only",
  sampleRestore: "Restore this section",
  sampleChanges: "{count, plural, one {# change} other {# changes}}",
  sampleUnavailable: "Unavailable",
  sampleNote: "Text and row heights grow together.",
  sampleZoom: "Document zoom stays at {zoom}%.",
  textSize: "{size} px",
  widthNow: "At this width ({width} px)",
  classWide: "Every dock shows beside the canvas.",
  classLaptop: "The right dock becomes a drawer; the left rail stays.",
  classNarrow: "Both docks become drawers; the canvas keeps the width.",
  leftDocked: "Left dock: docked, {width} px",
  leftDrawer: "Left dock: a drawer from its rail",
  leftClosed: "Left dock: closed",
  rightDocked: "Right dock: docked, {width} px",
  rightDrawer: "Right dock: a drawer from its rail",
  rightClosed: "Right dock: closed",
  fixedNote:
    "Keep panels docked holds the arrangement at every width. Automatic is always one choice away here.",
  tabMoveFocus: "Tab moves the focus from one control to the next, everywhere.",
  tabHides:
    "After a click on the canvas, Tab hides the tools and panels; Tab again brings them back. In a field, and on a canvas reached by keyboard, Tab still moves the focus.",
  hintUses: "Uses per tool",
  hintUsesNone: "No tool has shown its hints yet.",
  hintUse: "{count, plural, one {# use} other {# uses}}",
  resetTool: "Reset {tool}",
  resetAllTools: "Reset all tools",
  hideAll: "Hide all inspection overlays",
  inspectNote:
    "These overlays are temporary diagnostics. Hide all leaves the remembered editing aids as they are.",
  aidsNote:
    "Each aid is remembered in this browser. Proof view hides them for a while and shows them again on the way back to Normal.",
  displayNote:
    "Pixel Preview and Overprint Preview exclude each other: turning one on turns the other off.",
  storedNote:
    "Each choice the editor remembered, its value and whose it is. Saved actions, export presets, the library and recovery drafts are user data and stay.",
  storedNone: "This editor keeps no choices past this session.",
  clearRecents: "Clear recent commands",
  resetChoice: "Reset {name}",
  embeddedNote:
    "Each editor on a page keeps its own settings. The host can provide a value and keep it.",
  hostProvides:
    "The host provides {count, plural, one {# setting} other {# settings}}.",
  hostManagesSaving: "The host saves the document.",
  hostManagesSharing: "The host manages sharing.",
  launchedWith: "From the launch link",
  collabNone:
    "This editor has no collaboration service: there is no Share button, and nothing is sent anywhere. Hand the publication on as a file.",
  collabHost:
    "The host provides collaboration. It names the document, the people and their permission before any invitation.",
  exportPdf: "Export PDF…",
  saveCopy: "Save a copy…",
  documentNote:
    "These belong to the publication. A row opens the editor that owns it, for the active document.",
  openRow: "Open {name}",
  scopeDocument: "The active document",
  scopePage: "Page {current} of {total}",
});

/** A setting's name, translated. */
function labelOf(strings: ReturnType<typeof useStrings>, id: string): string {
  const entry = directoryEntry(id);
  return entry ? entryLabel(strings, entry) : id;
}

/** The setting rows of a page, each with its plain control (`except`:
 *  the rows the page draws itself). */
function RowsOf({
  page,
  except = [],
}: {
  page: SettingsPageId;
  except?: readonly string[];
}) {
  return (
    <>
      {entriesOfPage(page)
        .filter((e) => !except.includes(e.id))
        .map((e) => (
          <BoundRow key={e.id} entry={e} />
        ))}
    </>
  );
}

/** A row whose control follows from its value: a checkbox for an on/off
 *  setting, the value for one only its owner edits. */
function BoundRow({ entry }: { entry: DirectoryEntry }) {
  const strings = useStrings();
  const [value, set] = useSetting<unknown>(entry.id);
  if (value === undefined) return null; // its owner is not loaded here
  const label = entryLabel(strings, entry);
  return (
    <SettingRow id={entry.id}>
      {typeof value === "boolean" ? (
        <Toggle
          id={entry.id}
          label={label}
          checked={value}
          onChange={(on) => set(on)}
        />
      ) : (
        <span data-setting-control={entry.id} tabIndex={-1}>
          {formatSettingValue(strings, entry.id, value)}
        </span>
      )}
    </SettingRow>
  );
}

function AppearancePage() {
  const strings = useStrings();
  const [theme, setTheme] = useSetting<string>("paged.theme");
  const [pasteboard, setPasteboard] = useSetting<string>("paged.pasteboard");
  const effective = useEffectiveTheme();
  const t = strings.t;
  return (
    <>
      <SettingRow
        id="paged.theme"
        detail={
          <>
            <span data-effective-theme={effective}>
              {t(PAGE.effectiveTheme, {
                theme: effective === "dark" ? t(VALUE.dark) : t(VALUE.light),
              })}
            </span>
            {" · "}
            {t(PAGE.headerSwitch)}
          </>
        }
      >
        <Choices
          id="paged.theme"
          label={labelOf(strings, "paged.theme")}
          value={theme}
          options={[
            ["system", t(VALUE.system)],
            ["light", t(VALUE.light)],
            ["dark", t(VALUE.dark)],
          ]}
          onChoose={setTheme}
        />
      </SettingRow>
      <SettingRow id="paged.pasteboard" detail={t(PAGE.pasteboardNote)}>
        <Choices
          id="paged.pasteboard"
          label={labelOf(strings, "paged.pasteboard")}
          value={pasteboard}
          options={[
            ["interface", t(VALUE.asInterface)],
            ["light", t(VALUE.light)],
            ["medium", t(VALUE.midGrey)],
            ["dark", t(VALUE.dark)],
          ]}
          onChoose={setPasteboard}
        />
      </SettingRow>
    </>
  );
}

function DensityPage() {
  const strings = useStrings();
  const t = strings.t;
  const [density, setDensity] = useSetting<string>("paged.density");
  const [contrast, setContrast] = useSetting<string>("paged.contrast");
  const [size, setSize] = useSetting<number>("paged.textSize");
  // The document's zoom, which none of these choices changes.
  const cam = useOptionalCamera();
  const zoom = cam ? Math.round(cam.camera.scale * 100) : null;
  return (
    <>
      <SettingRow id="paged.density">
        <Choices
          id="paged.density"
          label={labelOf(strings, "paged.density")}
          value={density}
          options={[
            ["comfortable", t(VALUE.comfortable)],
            ["professional", t(VALUE.standard)],
            ["compact", t(VALUE.compact)],
          ]}
          onChoose={setDensity}
        />
      </SettingRow>
      {size !== undefined && (
        <SettingRow id="paged.textSize">
          <Choices
            id="paged.textSize"
            label={labelOf(strings, "paged.textSize")}
            value={size}
            options={[13, 14, 15].map(
              (n) => [n, t(PAGE.textSize, { size: n })] as const,
            )}
            onChoose={setSize}
          />
        </SettingRow>
      )}
      <SettingRow id="paged.contrast">
        <Choices
          id="paged.contrast"
          label={labelOf(strings, "paged.contrast")}
          value={contrast}
          options={[
            ["system", t(VALUE.system)],
            ["standard", t(VALUE.standard)],
            ["more", t(VALUE.high)],
          ]}
          onChoose={setContrast}
        />
      </SettingRow>
      <PageSection title={t(PAGE.sample)} />
      {/* An inspector dock's width: what the choices do to a panel. */}
      <div data-density-sample="" style={sampleStyle}>
        <div
          data-density-sample-field=""
          tabIndex={0}
          aria-selected="true"
          role="option"
          style={sampleSelectedStyle}
        >
          <span data-density-label="">{t(PAGE.sampleSelected)}</span>
          <span data-density-label="">{t(PAGE.sampleSelectedState)}</span>
        </div>
        <div style={samplePairStyle}>
          <label style={sampleLabelStyle}>
            <span data-density-label="">{t(PAGE.sampleIndent)}</span>
            <input
              data-density-sample-field=""
              defaultValue="0 mm"
              style={sampleFieldStyle}
            />
          </label>
          <label style={sampleLabelStyle}>
            <span data-density-label="">{t(PAGE.sampleSpaceAfter)}</span>
            <input
              data-density-sample-field=""
              defaultValue="12 pt"
              style={sampleFieldStyle}
            />
          </label>
        </div>
        <label style={sampleLabelStyle}>
          <span data-density-label="">{t(PAGE.sampleLinked)}</span>
          <input
            data-density-sample-field=""
            readOnly
            aria-readonly="true"
            value={t(PAGE.sampleReadOnly)}
            style={sampleFieldStyle}
          />
        </label>
        <button
          type="button"
          data-density-sample-field=""
          aria-expanded="false"
          style={sampleFoldStyle}
        >
          <span data-density-label="">{t(PAGE.sampleRestore)}</span>
          <span data-density-label="">
            {t(PAGE.sampleChanges, { count: 2 })}
          </span>
        </button>
        <button
          type="button"
          data-density-sample-field=""
          aria-disabled="true"
          style={buttonStyle}
        >
          <span data-density-label="">{t(PAGE.sampleUnavailable)}</span>
        </button>
      </div>
      <PageNote>
        <span data-density-note="">
          {t(PAGE.sampleNote)}
          {zoom !== null ? ` ${t(PAGE.sampleZoom, { zoom })}` : ""}
        </span>
      </PageNote>
    </>
  );
}

/** The width the workspace is arranged by: its editor's Direct Layout
 *  body's, else the editor's own (not the window's: an embedded editor is
 *  often narrower than its page). */
function workspaceWidthOf(from: Element | null): number {
  const editor = from?.closest<HTMLElement>("[data-paged-editor]") ?? null;
  const body = editor?.querySelector<HTMLElement>('[data-shell-body="direct"]');
  const w = body?.getBoundingClientRect().width;
  if (w && w > 0) return Math.round(w);
  return Math.round(editor?.clientWidth || window.innerWidth);
}

/** That width, re-read as the window or the editor changes size. */
function useWorkspaceWidth(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const update = () => setWidth(workspaceWidthOf(ref.current));
    update();
    window.addEventListener("resize", update);
    const editor = ref.current?.closest("[data-paged-editor]");
    const target =
      editor?.querySelector('[data-shell-body="direct"]') ?? editor ?? null;
    const ro =
      target && typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(update)
        : null;
    if (target) ro?.observe(target);
    return () => {
      window.removeEventListener("resize", update);
      ro?.disconnect();
    };
  }, [ref]);
  return width;
}

const DOCK_WORDS = {
  left: {
    docked: PAGE.leftDocked,
    drawer: PAGE.leftDrawer,
    closed: PAGE.leftClosed,
  },
  right: {
    docked: PAGE.rightDocked,
    drawer: PAGE.rightDrawer,
    closed: PAGE.rightClosed,
  },
} as const;

/** The Direct Layout's docks as they are now (the brief's 12.06): docked
 *  at their widths, a drawer from the rail, or closed. They follow the
 *  window as the allocator does. */
function DockPreview() {
  const strings = useStrings();
  const direct = useOptionalDirectLayout();
  if (!direct) return null;
  const { workspace, layout, keptOpen } = direct;
  return (
    <ul data-workspace-docks="" style={{ margin: 0, paddingLeft: 16 }}>
      {(["left", "right"] as const).map((side) => {
        const id = dockCollapseId(side);
        const state = layout.collapsed.includes(id)
          ? "closed"
          : layout.autoCollapsed.includes(id) && !keptOpen.includes(id)
            ? "drawer"
            : "docked";
        const width = dockWidth(workspace, side);
        return (
          <li
            key={side}
            data-workspace-dock={side}
            data-dock-state={state}
            data-dock-width={state === "docked" ? width : undefined}
          >
            {strings.t(DOCK_WORDS[side][state], { width })}
          </li>
        );
      })}
    </ul>
  );
}

function WorkspaceBehaviorPage() {
  const strings = useStrings();
  const t = strings.t;
  const [adaptive, setAdaptive] = useSetting<boolean>(
    "paged.adaptiveWorkspace",
  );
  const preview = useRef<HTMLDivElement | null>(null);
  const width = useWorkspaceWidth(preview);
  const direct = useOptionalDirectLayout() !== null;
  const cls = workspaceClassOf(width);
  return (
    <>
      <SettingRow
        id="paged.adaptiveWorkspace"
        detail={adaptive === false ? t(PAGE.fixedNote) : undefined}
      >
        <Choices
          id="paged.adaptiveWorkspace"
          label={labelOf(strings, "paged.adaptiveWorkspace")}
          value={adaptive !== false}
          options={[
            [true, t(VALUE.automatic)],
            [false, t(VALUE.keepDocked)],
          ]}
          onChoose={setAdaptive}
        />
      </SettingRow>
      <div
        ref={preview}
        data-workspace-preview={adaptive === false ? "wide" : cls}
        style={sampleStyle}
      >
        <strong>
          {t(PAGE.widthNow, { width: width.toLocaleString(strings.locale) })}
        </strong>
        {direct ? (
          <DockPreview />
        ) : (
          <span>
            {adaptive === false || cls === "wide"
              ? t(PAGE.classWide)
              : cls === "laptop"
                ? t(PAGE.classLaptop)
                : t(PAGE.classNarrow)}
          </span>
        )}
      </div>
    </>
  );
}

function KeyboardPage() {
  const strings = useStrings();
  const t = strings.t;
  const [hides, setHides] = useSetting<boolean>(
    "paged.keyboard.tabHidesPanels",
  );
  return (
    <SettingRow
      id="paged.keyboard.tabHidesPanels"
      detail={hides ? t(PAGE.tabHides) : t(PAGE.tabMoveFocus)}
    >
      <Choices
        id="paged.keyboard.tabHidesPanels"
        label={labelOf(strings, "paged.keyboard.tabHidesPanels")}
        value={hides === true}
        options={[
          [false, t(VALUE.moveFocus)],
          [true, t(VALUE.hidePanels)],
        ]}
        onChoose={setHides}
      />
    </SettingRow>
  );
}

function HintsPage() {
  const strings = useStrings();
  const t = strings.t;
  const registries = useRegistries();
  const scope = useEditorScope();
  const [mode, setMode] = useSetting<string>("paged.modifierHints.always");
  const [uses, setUses] = useSetting<Record<string, number>>(
    "paged.modifierHints.uses",
  );
  const toolTitle = (id: string) =>
    registries.tools.list().find((tool) => tool.id === id)?.title ?? id;
  return (
    <>
      <SettingRow id="paged.modifierHints.always">
        <Choices
          id="paged.modifierHints.always"
          label={labelOf(strings, "paged.modifierHints.always")}
          value={mode}
          options={[
            ["always", t(VALUE.always)],
            ["firstFive", t(VALUE.firstFive)],
            ["never", t(VALUE.never)],
          ]}
          onChoose={setMode}
        />
      </SettingRow>
      <SettingRow id="paged.modifierHints.uses" label={t(PAGE.hintUses)}>
        {!uses || Object.keys(uses).length === 0 ? (
          <span data-setting-control="paged.modifierHints.uses" tabIndex={-1}>
            {t(PAGE.hintUsesNone)}
          </span>
        ) : (
          <>
            <ul style={{ margin: 0, paddingInlineStart: 16 }}>
              {Object.entries(uses).map(([tool, count], i) => (
                <li key={tool} data-hint-uses={tool}>
                  {toolTitle(tool)} · {t(PAGE.hintUse, { count })}{" "}
                  <button
                    type="button"
                    data-setting-control={
                      i === 0 ? "paged.modifierHints.uses" : undefined
                    }
                    data-reset-tool={tool}
                    onClick={() => {
                      const next = { ...uses };
                      delete next[tool];
                      setUses(next);
                    }}
                    style={buttonStyle}
                  >
                    {t(PAGE.resetTool, { tool: toolTitle(tool) })}
                  </button>
                </li>
              ))}
            </ul>
            <button
              type="button"
              data-reset-all-tools=""
              onClick={() =>
                settingBinding("paged.modifierHints.uses")?.reset(scope)
              }
              style={{ ...buttonStyle, marginTop: 6 }}
            >
              {t(PAGE.resetAllTools)}
            </button>
          </>
        )}
      </SettingRow>
      <RowsOf
        page="hints"
        except={["paged.modifierHints.always", "paged.modifierHints.uses"]}
      />
    </>
  );
}

const UNIT_IDS = ["pt", "pc", "in", "mm", "cm", "px"] as const;

/** Units and measurement (the brief's 12.13): a display choice only. */
function UnitsPage() {
  const strings = useStrings();
  const t = strings.t;
  const [unit, setUnit] = useSetting<(typeof UNIT_IDS)[number]>("paged.units");
  if (unit === undefined) return null;
  return (
    <>
      <SettingRow
        id="paged.units"
        detail={
          <span data-units-example="">
            {t(UNITS.example, {
              size: formatLengthPair(595.276, 841.89, unit),
            })}
          </span>
        }
      >
        <Choices
          id="paged.units"
          label={labelOf(strings, "paged.units")}
          value={unit}
          options={UNIT_IDS.map((u) => [u, t(UNITS[u])] as const)}
          onChoose={setUnit}
        />
      </SettingRow>
      <p data-units-conversion="" style={{ margin: "8px 0 0" }}>
        {t(UNITS.conversion, {
          mm: formatLength(72, "mm"),
          in: formatLength(72, "in"),
          pt: formatLength(72, "pt"),
        })}
      </p>
      <p data-units-points="" style={{ margin: "4px 0 0" }}>
        {t(UNITS.keptInPoints, {
          type: formatLength(112, "pt"),
          stroke: formatLength(0.5, "pt"),
        })}
      </p>
      <PageNote>{t(UNITS.note)}</PageNote>
    </>
  );
}

function EditingAidsPage() {
  const strings = useStrings();
  return (
    <>
      <RowsOf page="editing-aids" except={["paged.view.editingAids"]} />
      <PageNote>{strings.t(PAGE.aidsNote)}</PageNote>
    </>
  );
}

function TextAidsPage() {
  const strings = useStrings();
  return (
    <>
      <RowsOf page="text-aids" />
      <PageNote>{strings.t(PAGE.aidsNote)}</PageNote>
    </>
  );
}

/** Hide every inspection overlay; nothing else (the brief's 12.24). */
export function hideInspectOverlays(
  scope: ReturnType<typeof useEditorScope>,
): string[] {
  const hidden: string[] = [];
  for (const e of entriesOfPage("inspect")) {
    const binding = settingBinding(e.id);
    if (binding && binding.get(scope) === true) {
      binding.set(scope, false);
      hidden.push(e.id);
    }
  }
  return hidden;
}

function InspectPage() {
  const strings = useStrings();
  const scope = useEditorScope();
  return (
    <>
      <RowsOf page="inspect" />
      <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
        <button
          type="button"
          data-inspect-hide-all=""
          onClick={() => hideInspectOverlays(scope)}
          style={buttonStyle}
        >
          {strings.t(PAGE.hideAll)}
        </button>
      </div>
      <PageNote>{strings.t(PAGE.inspectNote)}</PageNote>
    </>
  );
}

function PageDisplayPage() {
  const strings = useStrings();
  const [mode, setMode] = useSetting<ScreenMode>("view.screenMode");
  return (
    <>
      {mode !== undefined && (
        <SettingRow id="view.screenMode">
          <Choices
            id="view.screenMode"
            label={labelOf(strings, "view.screenMode")}
            value={mode}
            options={SCREEN_MODES.map((m) => [m.mode, m.label] as const)}
            onChoose={setMode}
          />
        </SettingRow>
      )}
      <RowsOf page="page-display" except={["view.screenMode"]} />
      <PageNote>{strings.t(PAGE.displayNote)}</PageNote>
    </>
  );
}

function PixelPreviewPage() {
  const strings = useStrings();
  return (
    <>
      <RowsOf page="pixel-preview" />
      <PixelInspection />
      <PageNote>{strings.t(PAGE.displayNote)}</PageNote>
    </>
  );
}

/** Stored choices (the brief's 12.30): each remembered choice with its
 *  value, its owner and a named reset; Clear recent commands. */
function StoredPage() {
  const strings = useStrings();
  const t = strings.t;
  const scope = useEditorScope();
  if (!keepsSettings(scope)) return <PageNote>{t(PAGE.storedNone)}</PageNote>;
  return (
    <>
      <PageNote>{t(PAGE.storedNote)}</PageNote>
      {entriesOfPage("stored")
        .filter((e) => !e.protected)
        .map((e) => (
          <StoredRow key={e.id} entry={e} />
        ))}
    </>
  );
}

function StoredRow({ entry }: { entry: DirectoryEntry }) {
  const strings = useStrings();
  const t = strings.t;
  const scope = useEditorScope();
  const value = useBindingValue(entry.id);
  const binding = settingBinding(entry.id);
  if (!binding) return null;
  const name = entryLabel(strings, entry);
  const recents = entry.id === "paged.palette.recents.v1";
  return (
    <SettingRow id={entry.id}>
      <span style={{ marginInlineEnd: 8 }} data-stored-value={entry.id}>
        {formatSettingValue(strings, entry.id, value)}
      </span>
      <button
        type="button"
        data-setting-control={entry.id}
        data-reset-choice={entry.id}
        onClick={() => binding.reset(scope)}
        style={buttonStyle}
      >
        {recents ? t(PAGE.clearRecents) : t(PAGE.resetChoice, { name })}
      </button>
    </SettingRow>
  );
}

/** Embedded editor settings (the brief's 12.31): whose each value is,
 *  what the host provides and manages, and whether anything persists. */
function EmbeddedPage() {
  const strings = useStrings();
  const t = strings.t;
  const scope = useEditorScope();
  const policy = useHostSettingsPolicy();
  const provided = Object.keys(policy.provided ?? {});
  return (
    <>
      <PageNote>{t(PAGE.embeddedNote)}</PageNote>
      <p
        data-settings-storage={keepsSettings(scope) ? "persistent" : "session"}
      >
        {keepsSettings(scope) ? t(OWNER.app) : t(OWNER.sessionOnly)}
      </p>
      {provided.length > 0 && (
        <>
          <p data-host-provides={provided.length}>
            {t(PAGE.hostProvides, { count: provided.length })}
          </p>
          <ul>
            {provided.map((id) => {
              const entry = directoryEntry(id);
              return (
                <li key={id} data-host-provided={id}>
                  {entry ? entryLabel(strings, entry) : id} ·{" "}
                  {entry ? ownerLabel(strings, scope, entry) : t(OWNER.host)}
                </li>
              );
            })}
          </ul>
        </>
      )}
      {policy.managed?.includes("saving") && <p>{t(PAGE.hostManagesSaving)}</p>}
      {policy.managed?.includes("sharing") && (
        <p>{t(PAGE.hostManagesSharing)}</p>
      )}
      {entriesOfPage("embedded").map((e) => (
        <SettingRow key={e.id} id={e.id}>
          <span data-setting-control={e.id} tabIndex={-1}>
            {t(PAGE.launchedWith)}
          </span>
        </SettingRow>
      ))}
    </>
  );
}

/** Collaboration (the brief's 12.32): no service, no Share; the file
 *  routes instead. */
function CollaborationPage() {
  const strings = useStrings();
  const t = strings.t;
  const scope = useEditorScope();
  const registries = useRegistries();
  const policy = useHostSettingsPolicy();
  const run = (command: string) => {
    if (!registries.commands.get(command)) return;
    closeSettings(scope, "keep");
    void registries.commands.invoke(command);
  };
  // A route the host withholds (an embed's `permissions`, editor ADR 1253)
  // is not offered here either: the one permission check every door asks.
  const offered = (command: string) =>
    registries.commands.offered?.(command) !== false;
  return (
    <>
      <p data-collaboration={policy.collaboration ? "host" : "none"}>
        {policy.collaboration ? t(PAGE.collabHost) : t(PAGE.collabNone)}
      </p>
      <div style={{ display: "flex", gap: 8 }}>
        {offered("paged.file.exportPdf") && (
          <button
            type="button"
            data-collab-route="paged.file.exportPdf"
            data-setting-control="page.collaboration"
            onClick={() => run("paged.file.exportPdf")}
            style={buttonStyle}
          >
            {t(PAGE.exportPdf)}
          </button>
        )}
        {offered("paged.file.savePaged") && (
          <button
            type="button"
            data-collab-route="paged.file.savePaged"
            data-setting-control={
              offered("paged.file.exportPdf") ? undefined : "page.collaboration"
            }
            onClick={() => run("paged.file.savePaged")}
            style={buttonStyle}
          >
            {t(PAGE.saveCopy)}
          </button>
        )}
      </div>
    </>
  );
}

/** Publication and proof settings (the brief's 12.25, 12.26): a
 *  directory of the document's own settings; a row opens their editor. */
/** The page in view (1-based) and the document's page count: what a
 *  page-scoped row's editor pins when it opens. Null without a document. */
function useViewedPage(): { current: number; total: number } | null {
  const doc = useOptionalDocument();
  const cam = useOptionalCamera();
  const handle = doc?.handle;
  if (!handle || !cam) return null;
  const rects = layoutPageRects(handle.pageSizesPt, handle.pageOriginsPt);
  const index = currentPageIndex(rects, cam.camera, cam.viewportSize);
  return index >= 0 ? { current: index + 1, total: rects.length } : null;
}

function DocumentPage({ page }: { page: "publication" | "proof" }) {
  const strings = useStrings();
  const t = strings.t;
  const scope = useEditorScope();
  const registries = useRegistries();
  const viewed = useViewedPage();
  return (
    <>
      <PageNote>{t(PAGE.documentNote)}</PageNote>
      {DOCUMENT_ROWS.filter((r) => r.page === page).map((r) => (
        <div key={r.id} style={documentRowStyle}>
          <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <span>{t(r.title)}</span>
            <span
              data-document-row-scope={r.id}
              style={{ fontSize: 11, color: "var(--pg-text-secondary)" }}
            >
              {r.pageScoped && viewed
                ? t(PAGE.scopePage, viewed)
                : t(PAGE.scopeDocument)}
            </span>
          </span>
          <button
            type="button"
            data-setting-control={r.id}
            data-document-row={r.id}
            onClick={() => {
              if (!registries.commands.get(r.command)) return;
              closeSettings(scope, "keep");
              void registries.commands.invoke(r.command, r.args);
            }}
            style={buttonStyle}
          >
            {t(PAGE.openRow, { name: t(r.title) })}
          </button>
        </div>
      ))}
    </>
  );
}

function PublicationPage() {
  return <DocumentPage page="publication" />;
}

function ProofPage() {
  return <DocumentPage page="proof" />;
}

registerSettingsPage("appearance", AppearancePage);
registerSettingsPage("density", DensityPage);
registerSettingsPage("workspace-behavior", WorkspaceBehaviorPage);
registerSettingsPage("units", UnitsPage);
registerSettingsPage("numeric", NumericEntryPage);
registerSettingsPage("keyboard", KeyboardPage);
registerSettingsPage("shortcuts", ShortcutLookup);
registerSettingsPage("hints", HintsPage);
registerSettingsPage("grid", GridPage);
registerSettingsPage("smart-guides", SmartGuidesPage);
registerSettingsPage("snapping", SnappingPage);
registerSettingsPage("pixel-preview", PixelPreviewPage);
registerSettingsPage("view-scale", ViewScalePage);
registerSettingsPage("tool-options", ToolOptionsPage);
registerSettingsPage("editing-aids", EditingAidsPage);
registerSettingsPage("text-aids", TextAidsPage);
registerSettingsPage("page-display", PageDisplayPage);
registerSettingsPage("inspect", InspectPage);
registerSettingsPage("stored", StoredPage);
registerSettingsPage("embedded", EmbeddedPage);
registerSettingsPage("collaboration", CollaborationPage);
registerSettingsPage("publication", PublicationPage);
registerSettingsPage("proof", ProofPage);

const sampleStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 8,
  // An inspector dock's width (the brief's 12.05: a 280 px dock).
  width: 280,
  maxWidth: "100%",
  boxSizing: "border-box",
  padding: 12,
  borderRadius: "var(--radius-md)",
  border: "1px solid var(--pg-border)",
};

const sampleSelectedStyle: CSSProperties = {
  padding: "0 8px",
  minHeight: "var(--density-row-h)",
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  flexWrap: "wrap",
  gap: 8,
  borderRadius: "var(--radius-md)",
  background: "var(--pg-selected-ref)",
  color: "var(--pg-selected-ref-fg)",
};

const samplePairStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "1fr 1fr",
  gap: 8,
};

const sampleLabelStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 2,
  minWidth: 0,
};

const sampleFoldStyle: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  justifyContent: "space-between",
  alignItems: "center",
  gap: 8,
  minHeight: "var(--density-row-h)",
  padding: "0 8px",
  border: "1px solid var(--pg-border)",
  borderRadius: "var(--radius-md)",
  background: "transparent",
  color: "inherit",
  font: "inherit",
  textAlign: "left",
};

const sampleFieldStyle: CSSProperties = {
  minHeight: "var(--density-row-h)",
  minWidth: 0,
  boxSizing: "border-box",
  padding: "0 6px",
  border: "1px solid var(--pg-field-outline)",
  background: "var(--pg-field)",
  color: "var(--pg-text-primary)",
};

const documentRowStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  padding: "8px 0",
  borderBottom: "1px solid var(--pg-border)",
};
