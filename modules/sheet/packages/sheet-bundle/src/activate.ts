/*
 * This file is part of paged (https://paged.media).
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

// The paged.sheet bundle entry. T0 scope (the honest slice): import an
// XLSX into an in-memory engine, pick a sheet + range, and LOWER it to a
// page frame as a NATIVE Paged <Table> (S-03 RESOLVED — insertTable +
// cell pour + spans + cell strokes/fills; the spec §2.2 tab-text
// degradation is retained as the explicit fallback lane), bound via
// plugin metadata. Sheets mode (S-01) and persistence (S-08) remain
// honest gaps — the panel says so.
//
// Wiring mirrors plugin-draw/plugin-web: contributePanel for the workbook
// panel + the two commands (importXlsx opens the panel; lowerToFrame runs
// the session lower). The host tracks every registration; the session is
// the one thing allocated OUTSIDE a facade-tracked registration, so
// dispose tears it down.

import type {
  BindingProviderHandle,
  BundleHandle,
  BundleHost,
  ContentWheelEvent,
} from "@paged-media/plugin-api";
import { contributeMenu } from "./menu";
import { makeFormatBar } from "./bar/format-bar";
import { contributeSheetBar, makeSheetBar } from "./bar/sheet-bar";
import {
  contributePanel,
  contributeSchemaPanel,
} from "@paged-media/plugin-sdk";
import { parseBinding } from "../../sheet-host-model/src";
import { t } from "@paged-media/strings";

import manifest from "../manifest.json";

import { defaultCsvOptions } from "./engine-files";
import { shownBy } from "./former";
import { COMMANDS, FILES, NOTICES, PANELS } from "./messages";

import {
  DELIMITED_MIMES,
  ODS_EXTENSIONS,
  ODS_MIMES,
  openWorkbook,
  pickAndImport,
  placeIntoNewDocument,
  XLSM_MIME,
  XLSX_FAMILY_EXTENSIONS,
  XLSX_FAMILY_MIMES,
  XLSX_MIME,
} from "./import-xlsx";
import { makeSwatchesBindingProvider } from "./binding-provider/swatches-provider";
import { subscribeProviderInvalidation } from "./binding-provider/invalidation";
import { makeTextBindingProvider } from "./binding-provider/text-provider";
import { createWorkbookSession } from "./session";
import { contributeObjectModel } from "./object-model";
import { contributeApplication, refusals } from "./application";
import { contributeGridCommands } from "./grid-commands";
import { contributeLayoutCommands } from "./layout-commands";
import { contributeSheetTemplateFields } from "./template-fields";
import { makeWorkbookPanel } from "./panels/workbook-panel";
import { revealWorkbookSection } from "./panels/workbook-groups";
import { makeGridPanel } from "./panels/grid-panel";
import { chartOnShow } from "./sheet-tabs";
import { contributeWorkbookEditor } from "./workbook-editor";
import { contributeWorkbookKind } from "./workbook-kind";
import type { WorksheetUi } from "./surface/worksheet-ui";
import { makeSheetFrameSurface } from "./surface/sheet-frame-surface";
import { makeDatasetsPanel } from "./panels/datasets-panel";
import {
  PROPERTIES_PANEL_ID,
  sheetPropertiesPanel,
  publishPropertyBindings,
} from "./panels/properties-panel";

const PANEL_ID = "media.paged.sheet.panel.workbook";
const GRID_PANEL_ID = "media.paged.sheet.panel.grid";
const DATASETS_PANEL_ID = "media.paged.sheet.panel.datasets";

/** The raw id string of a frame-like `ElementId` (textFrame / rectangle
 *  carry a string `id`), or null. Structural so it needs no wire import. */
/** Whether keyboard focus is in a text field (keybindings stand down). */
function editableFocus(): boolean {
  const el = (globalThis as { document?: { activeElement?: unknown } }).document
    ?.activeElement as
    { tagName?: string; isContentEditable?: boolean } | null | undefined;
  if (!el) return false;
  return (
    el.tagName === "INPUT" ||
    el.tagName === "TEXTAREA" ||
    !!el.isContentEditable
  );
}

function frameIdOf(id: unknown): string | null {
  if (typeof id === "object" && id !== null) {
    const e = id as { id?: unknown };
    if (typeof e.id === "string") return e.id;
  }
  return null;
}

/**
 * ADR 024 — the commands that need a workbook say so.
 *
 * Gated on THIS PLUGIN'S OWN STATE rather than on the host's active
 * edit context, deliberately. "A workbook is open" is the condition
 * that actually decides whether the verb can do anything; the context
 * is a proxy for it and a worse one, since the panel lane works on a
 * selected sheet frame without entering the frame at all. It also
 * needs no duck-typing of a host shape this bundle cannot import.
 *
 * The predicate closes over `session`, which is created below — safe
 * because `when` is only ever evaluated at invoke/render time, never
 * at registration.
 */
export function activate(host: BundleHost): BundleHandle {
  // An application of workbooks keeps its workbook as a file (editor ADR
  // 1266): the session is then no Paged document's, and the browser stores
  // and restores nothing of it.
  const ownFiles = contributeWorkbookKind(
    host,
    () => session,
    () => screen,
  );
  const session = createWorkbookSession(host, {
    detached: ownFiles.active,
    // Cmd+F on the grid: a worksheet has its own find card, a sheet on a page
    // the grid panel's.
    onFindRequest: () => {
      if (ownFiles.active) application.ui.find();
      else host.shell.openPanel(GRID_PANEL_ID);
    },
  });
  const refused = refusals(host, ownFiles.active);
  /** The application shows the session's own notice (application.ts). */
  const clipboardRefused = (command: string, message: string) => {
    if (!ownFiles.active) refused(command, message);
  };
  const showFind = () => {
    if (ownFiles.active) return application.ui.find();
    host.shell.openPanel(GRID_PANEL_ID);
    session.requestFind();
  };
  /** See the note above `activate`: a workbook must be open for the
   *  clipboard verbs to have anything to act on. */
  // A booted engine is not an open workbook: after a failed import the
  // engine is up with an empty default sheet nobody opened (SHT-3). The
  // gate asks what the handlers ask: an engine AND an active sheet.
  const workbookIsOpen = () =>
    session.state().engine !== null && session.state().activeSheet !== null;
  /** The worksheet's screen in an application, once there is one. */
  let screen: WorksheetUi | null = null;
  /** What acts on a sheet is not offered while the pages of a print are on
   *  show in its place, and what acts on cells not on a chart sheet. */
  const sheetIsShown = () =>
    workbookIsOpen() && !(screen?.shown().printing ?? null);
  const cellsAreShown = () => sheetIsShown() && chartOnShow(session) === null;
  // ADR 023 — the binding-provider handle is the SECOND thing allocated
  // outside a facade-tracked registration (the session is the first), so
  // dispose tears it down explicitly. `null` on a host with no registry.
  let swatchesProviderHandle: BindingProviderHandle | null = null;
  // ADR 023 phase D — the VALUE-axis provider: the host's Character and
  // Paragraph panels, answered from the workbook's cell styles while the
  // `sheet` context is active.
  let textProviderHandle: BindingProviderHandle | null = null;
  // The re-read signal. `host.document.onDidChange` fires on ENGINE
  // mutations, and picking a different CELL is not one — it moves no
  // engine page. Without this the host panels go quietly stale on the
  // most common interaction there is, which is the class of lie this
  // platform refuses. Coarse by design: "re-read", not a per-path diff.
  let providerInvalidateSub: { dispose(): void } | null = null;

  // S-08: restore the last persisted workbook from host.blob, if any. A
  // cheap no-op (one blob read) when nothing was persisted or no blob
  // store is wired — the engine boots only when there are bytes to load.
  // ADR 323 — the object model (kinds + typed commands), live for the whole
  // session and headless: no DOM, no edit context. A restore, a document
  // open and a document undo/redo all end in `reconcile`, which loads the
  // workbook version the document's label names.
  // Its documents' doors are the session's: on the document whose workbook it
  // holds.
  const here = session.objectBridge().host;
  const objectModel = contributeObjectModel(here, session);
  // Extensions ADR 1102 — the grid and engine edit the workbooks other
  // bundles keep (a chart's data in paged.slide), each in a detached session.
  const workbookEditorDisposers = contributeWorkbookEditor(host);
  // Plan G3/G4: the template field kinds and the layout commands, through
  // the object model's write door.
  const templateFields = contributeSheetTemplateFields(
    here,
    session,
    objectModel,
  );
  const layoutCommands = contributeLayoutCommands(here, session);
  if (!ownFiles.active)
    void session.restore().then(() => objectModel.reconcile());
  // The workbook belongs to the DOCUMENT, and activation runs at app boot —
  // before any document is open. Every later open (File ▸ Open, File ▸ New,
  // a reopened .paged) restores that document's own workbook from its
  // container part. Every host reports each open through
  // `document.onDidOpen`.
  const documentOpenedSub = host.document.onDidOpen((opened) => {
    if (!ownFiles.active) void session.documentOpened(opened);
  });

  contributePanel(host, {
    id: PANEL_ID,
    title: t(PANELS.workbook),
    icon: "panel-canvas",
    component: makeWorkbookPanel(host, session, ownFiles.active),
    defaultDock: "right",
  });

  // The interim sheets-mode grid panel (spec §8.1, S-02 — NOT the in-frame
  // surface, which is still SDK-blocked). It shares the in-memory session.
  contributePanel(host, {
    id: GRID_PANEL_ID,
    title: t(PANELS.grid),
    icon: "panel-canvas",
    component: makeGridPanel(host, session),
    defaultDock: "right",
  });

  // S-15 — the datasets panel (the data-provider CONSUMER side): lists the
  // governed datasets the platform offers (host.dataProviders.discover) and
  // sources a sheet from one (session.sourceFromDataset). Consumes ONLY the
  // neutral host.dataProviders surface (§2.1 — never paged.data directly);
  // degrades to an honest empty state when no registry is wired.
  contributePanel(host, {
    id: DATASETS_PANEL_ID,
    title: t(PANELS.datasets),
    icon: "panel-canvas",
    component: makeDatasetsPanel(host, session),
    defaultDock: "right",
  });

  // ADR 323 — the object properties as host-rendered PropertyFields (a
  // schema panel of property rows over host.objects).
  const propertiesPanel = sheetPropertiesPanel();
  contributeSchemaPanel(host, {
    id: PROPERTIES_PANEL_ID,
    title: propertiesPanel.title,
    icon: propertiesPanel.icon,
    defaultDock: "right",
    schema: propertiesPanel,
  });
  const propertyBindings = publishPropertyBindings(host, session);

  host.contribute.command({
    id: "media.paged.sheet.command.importXlsx",
    title: t(COMMANDS.importXlsx),
    category: "Sheet",
    // File ▸ Open there, which asks about unsaved work.
    when: () => !ownFiles.active,
    // S-11: the command now opens the HOST file picker (and falls back to
    // the panel's own input when no picker is wired). It returns the import,
    // so whoever runs the command (a script, the palette, a test) can wait
    // for the workbook to be open.
    handler: () => pickAndImport(host, session, PANEL_ID),
  });
  // Sheet ADR 543 — what the pages show of a workbook the document had before
  // shows this one.
  host.contribute.command({
    id: "media.paged.sheet.command.relink",
    title: t(COMMANDS.relink),
    category: "Sheet",
    handler: async () => {
      const { relinked } = (await session.ensureRestored())
        ? await session.relinkPlacements()
        : { relinked: [] };
      host.notify({
        action: t(NOTICES.relinkAction),
        outcome: relinked.length > 0 ? "success" : "blocked",
        prominent: true,
        title:
          relinked.length > 0
            ? t(NOTICES.relinked, { count: relinked.length })
            : t(NOTICES.nothingRelinked),
        key: "sheet.former-workbook",
      });
    },
  });
  // Sheet ADR 521 — the active sheet as CSV through the host's save door;
  // the R1C1 reference style (kept in the workbook).
  host.contribute.command({
    id: "media.paged.sheet.command.exportCsv",
    title: t(COMMANDS.exportCsv),
    category: "Sheet",
    handler: async () => {
      const out = session.exportCsv(defaultCsvOptions());
      if (!out) {
        host.log.warn("exportCsv: no workbook / sheet to export");
        return;
      }
      if (!host.supports("shell.saveFile@1")) {
        host.log.warn("exportCsv: the host has no save door");
        return;
      }
      await host.shell.saveFile({
        suggestedName: out.fileName,
        bytes: out.bytes,
        mimeType: "text/csv",
      });
    },
  });
  host.contribute.command({
    id: "media.paged.sheet.command.toggleR1C1",
    title: t(COMMANDS.toggleR1C1),
    category: "Sheet",
    handler: () => {
      const now = session.formulaDisplay();
      if (!now) return;
      session.setFormulaDisplay({ r1c1: !now.r1c1 });
    },
  });
  host.contribute.command({
    id: "media.paged.sheet.command.lowerToFrame",
    title: t(COMMANDS.lowerToFrame),
    category: "Sheet",
    handler: () => session.lowerSelection(),
  });
  // Lower a parsed chart to a paged.draw vector frame (M2 charts track, spec
  // §8.4). T0 action lowers the FIRST chart in the workbook (the panel gains a
  // per-chart picker once the chart list UI lands); a chartless workbook is a
  // no-op the command logs.
  host.contribute.command({
    id: "media.paged.sheet.command.lowerChartToFrame",
    title: t(COMMANDS.lowerChartToFrame),
    category: "Sheet",
    handler: async () => {
      const charts = session.listCharts();
      if (charts.length === 0) {
        host.log.warn("lowerChartToFrame: the workbook has no charts");
        return;
      }
      await session.lowerChart(charts[0].index);
    },
  });
  host.contribute.command({
    id: "media.paged.sheet.command.openGrid",
    title: t(COMMANDS.openGrid),
    category: "Sheet",
    handler: () => host.shell.openPanel(GRID_PANEL_ID),
  });
  // The sheet's grid in the frame placed last: the same as a double-click
  // on it, and leaving it again.
  host.contribute.command({
    id: "media.paged.sheet.command.showGridInFrame",
    title: t(COMMANDS.showGridInFrame),
    category: "Sheet",
    handler: async () => {
      const id = session.placedFrame();
      if (!id) {
        host.log.warn("showGridInFrame: no target frame — lower a range first");
        return;
      }
      await host.shell.enterEditContext("sheet", { kind: "textFrame", id });
    },
  });
  host.contribute.command({
    id: "media.paged.sheet.command.hideGridInFrame",
    title: t(COMMANDS.hideGridInFrame),
    category: "Sheet",
    handler: async () => {
      await host.shell.exitEditContext({ commit: true });
    },
  });
  // Phase 4b — "Sort range…" leads to the workbook panel (key column /
  // direction / header); "Find & replace…" to the grid panel's find field,
  // where replace and the match toggles live too. The actual semantics are
  // the engine's (sheet.edit.*); the session routes + journals.
  host.contribute.command({
    id: "media.paged.sheet.command.sortRange",
    title: t(COMMANDS.sortRange),
    category: "Sheet",
    // In an entered sheet frame: the Sort card under the sheet bar (sheet
    // ADR 517); elsewhere the workbook panel's sort.
    handler: () => {
      if (
        !session.isInFrameActive() ||
        !session.openDataCard({ kind: "sort" })
      ) {
        revealWorkbookSection(session, "sort");
        host.shell.openPanel(PANEL_ID);
      }
    },
  });
  host.contribute.command({
    id: "media.paged.sheet.command.findReplace",
    title: t(COMMANDS.findReplace),
    category: "Sheet",
    handler: showFind,
  });
  // S-15 — open the datasets panel to source a sheet from a governed
  // dataset (the consumer flow: discover → pick → seed). The actual
  // discover/get/seed lives in the session + panel; the command is the
  // menu/keyboard entry that surfaces the panel.
  host.contribute.command({
    id: "media.paged.sheet.command.sheetFromDataset",
    title: t(COMMANDS.sheetFromDataset),
    category: "Sheet",
    handler: () => host.shell.openPanel(DATASETS_PANEL_ID),
  });
  // K-6 / S-14 — COPY the selected range to the system clipboard as a
  // tabular payload (+ a TSV text fallback). The engine owns the formatted
  // values (getRangeValues); host.clipboard owns the OS clipboard. Degrades
  // honestly when no range is selected / no clipboard backend is wired.
  host.contribute.command({
    id: "media.paged.sheet.command.copySelection",
    title: t(COMMANDS.copySelection),
    category: "Sheet",
    when: cellsAreShown,
    handler: async () => {
      const r = await session.copySelection();
      if (!r.ok) clipboardRefused("copySelection", r.message);
    },
  });
  // K-6 / S-14 — PASTE the system clipboard into the grid at the selection
  // anchor (tabular preferred, TSV fallback), each cell re-typed through the
  // journaled editCell lane as one grouped undo step.
  // ADR 024 — RETITLED and GATED, and the title was the worse half.
  //
  // This was called "Paste", and because the editor has no host
  // Copy/Paste command it was the ONLY match a user typing "paste" into
  // the palette could find. Outside a workbook it logged a warning and
  // nothing visible happened — a control named Paste that silently does
  // nothing, which is the most expensive kind of dead offer because the
  // user does not even learn that it failed.
  host.contribute.command({
    id: "media.paged.sheet.command.pasteSelection",
    title: t(COMMANDS.pasteSelection),
    category: "Sheet",
    when: cellsAreShown,
    handler: async () => {
      const r = await session.pasteAtSelection();
      if (!r.ok) clipboardRefused("pasteSelection", r.message);
    },
  });
  // S-04 — the palette entry for the panel's style-from-cell affordance
  // (session.newCellStyleFromSelection was implemented but commandless —
  // the editor-ui-coverage spec's finding). Auto-named here; the workbook
  // panel keeps the named form.
  host.contribute.command({
    id: "media.paged.sheet.command.styleFromCell",
    title: t(COMMANDS.styleFromCell),
    category: "Sheet",
    handler: async () => {
      const r = await session.newCellStyleFromSelection(
        t(COMMANDS.defaultStyleName),
      );
      host.log.info(
        r.ok
          ? `styleFromCell: captured ${r.capturedCount} propert${
              r.capturedCount === 1 ? "y" : "ies"
            }`
          : `styleFromCell: ${r.message}`,
      );
    },
  });

  // Wave 4 — "Paginate into threaded frames": the active range split
  // across the selected frame's thread, live (a resize re-paginates and
  // REPLACES the tables; edits refresh them). Built since Wave 2D, never
  // reachable until now.
  host.contribute.command({
    id: "media.paged.sheet.command.paginateToChain",
    title: t(COMMANDS.paginateToChain),
    category: "Sheet",
    when: cellsAreShown,
    handler: async () => {
      const r = await session.paginateSelection();
      if (!r.ok) refused("paginateToChain", r.message);
    },
  });
  // Wave 4 — a blank workbook to type into, without importing a file.
  host.contribute.command({
    id: "media.paged.sheet.command.newWorkbook",
    title: t(COMMANDS.newWorkbook),
    category: "Sheet",
    when: () => !ownFiles.active,
    handler: async () => {
      await session.newWorkbook();
      host.shell.openPanel(PANEL_ID);
    },
  });
  // Wave 4 — insert/delete rows or columns at the grid selection (the
  // engine rewrites every reference; it refuses, with the reason, when
  // preserved content would be left addressing the wrong cells).
  for (const [suffix, title, kind] of [
    ["insertRows", COMMANDS.insertRows, "insertRows"],
    ["deleteRows", COMMANDS.deleteRows, "deleteRows"],
    ["insertColumns", COMMANDS.insertColumns, "insertCols"],
    ["deleteColumns", COMMANDS.deleteColumns, "deleteCols"],
  ] as const) {
    host.contribute.command({
      id: `media.paged.sheet.command.${suffix}`,
      title: t(title),
      category: "Sheet",
      when: cellsAreShown,
      handler: () => {
        const r = session.structuralEdit(kind);
        if (!r.ok) refused(suffix, r.message);
      },
    });
  }
  host.contribute.command({
    id: "media.paged.sheet.command.addSheet",
    title: t(COMMANDS.addSheet),
    category: "Sheet",
    when: cellsAreShown,
    handler: () => {
      const r = session.addSheet();
      if (!r.ok) refused("addSheet", r.message);
    },
  });

  // Wave 5 — fill, clear and find verbs (palette + menu entries; the grid
  // keys reach the same session verbs).
  const inGrid = () => session.isInFrameActive() && !editableFocus();
  host.contribute.command({
    id: "media.paged.sheet.command.fillDown",
    title: t(COMMANDS.fillDown),
    category: "Sheet",
    when: cellsAreShown,
    handler: () => {
      const r = session.fillDown();
      if (!r.ok) refused("fillDown", r.message);
    },
  });
  host.contribute.command({
    id: "media.paged.sheet.command.fillRight",
    title: t(COMMANDS.fillRight),
    category: "Sheet",
    when: cellsAreShown,
    handler: () => {
      const r = session.fillRight();
      if (!r.ok) refused("fillRight", r.message);
    },
  });
  host.contribute.command({
    id: "media.paged.sheet.command.clearCells",
    title: t(COMMANDS.clearCells),
    category: "Sheet",
    when: cellsAreShown,
    handler: () => {
      const r = session.clearSelection();
      if (!r.ok) refused("clearCells", r.message);
    },
  });
  host.contribute.command({
    id: "media.paged.sheet.command.findInSheet",
    title: t(COMMANDS.findInSheet),
    category: "Sheet",
    when: cellsAreShown,
    handler: showFind,
  });
  host.contribute.command({
    id: "media.paged.sheet.command.findNext",
    title: t(COMMANDS.findNext),
    category: "Sheet",
    when: cellsAreShown,
    handler: () => {
      if (!session.findAgain())
        host.log.info("findNext: no match (or no search yet)");
    },
  });
  // Sheet ADR 510 — Excel's cut: copy now, empty the source when the paste
  // lands; and the Format Cells door (the Sheet properties panel).
  host.contribute.command({
    id: "media.paged.sheet.command.cutSelection",
    title: t(COMMANDS.cutSelection),
    category: "Sheet",
    when: cellsAreShown,
    handler: () => session.cutSelection(),
  });
  host.contribute.command({
    id: "media.paged.sheet.command.formatCells",
    title: t(COMMANDS.formatCells),
    category: "Sheet",
    when: cellsAreShown,
    handler: () => {
      void host.shell?.openPanel?.(PROPERTIES_PANEL_ID);
    },
  });
  host.contribute.command({
    id: "media.paged.sheet.command.pasteSpecial",
    title: t(COMMANDS.pasteSpecial),
    category: "Sheet",
    when: cellsAreShown,
    handler: () => session.openPasteSpecial(),
  });
  host.contribute.command({
    id: "media.paged.sheet.command.dataValidation",
    title: t(COMMANDS.dataValidation),
    category: "Sheet",
    when: cellsAreShown,
    handler: () => void session.openDataCard({ kind: "validation" }),
  });
  host.contribute.command({
    id: "media.paged.sheet.command.circleInvalid",
    title: t(COMMANDS.circleInvalid),
    category: "Sheet",
    when: cellsAreShown,
    handler: () => void session.toggleInvalidCircles(),
  });
  host.contribute.command({
    id: "media.paged.sheet.command.toggleFilter",
    title: t(COMMANDS.toggleFilter),
    category: "Sheet",
    when: cellsAreShown,
    handler: () => {
      const r = session.toggleAutofilter();
      if (!r.ok) refused("toggleFilter", r.message);
    },
  });
  host.contribute.command({
    id: "media.paged.sheet.command.hideSelection",
    title: t(COMMANDS.hideSelection),
    category: "Sheet",
    when: cellsAreShown,
    handler: () => {
      const r = session.hideSelection(true);
      if (!r.ok) refused("hideSelection", r.message);
    },
  });
  host.contribute.command({
    id: "media.paged.sheet.command.unhideSelection",
    title: t(COMMANDS.unhideSelection),
    category: "Sheet",
    when: cellsAreShown,
    handler: () => {
      const r = session.hideSelection(false);
      if (!r.ok) refused("unhideSelection", r.message);
    },
  });
  host.contribute.command({
    id: "media.paged.sheet.command.groupSelection",
    title: t(COMMANDS.groupSelection),
    category: "Sheet",
    when: cellsAreShown,
    handler: () => {
      const r = session.groupSelection(true);
      if (!r.ok) refused("groupSelection", r.message);
    },
  });
  host.contribute.command({
    id: "media.paged.sheet.command.ungroupSelection",
    title: t(COMMANDS.ungroupSelection),
    category: "Sheet",
    when: cellsAreShown,
    handler: () => {
      const r = session.groupSelection(false);
      if (!r.ok) refused("ungroupSelection", r.message);
    },
  });
  host.contribute.command({
    id: "media.paged.sheet.command.goalSeek",
    title: t(COMMANDS.goalSeek),
    category: "Sheet",
    when: cellsAreShown,
    handler: () => void session.openDataCard({ kind: "goalSeek" }),
  });
  // Sheet ADR 528 — a thread on the active cell: the card asks for the text,
  // the comments door starts it, the workbook takes it.
  host.contribute.command({
    id: "media.paged.sheet.command.newComment",
    title: t(COMMANDS.newComment),
    category: "Sheet",
    when: cellsAreShown,
    handler: () => void session.openDataCard({ kind: "comment" }),
  });
  const application = contributeApplication(host, session, {
    active: ownFiles.active,
    workbookIsOpen,
    refused,
  });
  screen = application.ui;
  const gridCommands = contributeGridCommands(
    host,
    session,
    { cells: cellsAreShown, sheet: sheetIsShown },
    refused,
  );
  // Where a comment thread's cell address points on the page (the host pins
  // the thread there instead of at the frame's top-left).
  const commentAnchorSub = host.supports("contribute.commentAnchor@1")
    ? host.contribute.commentAnchor({
        id: "media.paged.sheet.commentAnchor.cell",
        kind: "cell",
        resolve: (address, item) => session.commentAnchor(address, item),
        // The active cell, so the Comments panel's "New comment" starts a
        // thread on it.
        selected: (item) => session.selectedAddress(item),
      })
    : null;
  // Keys while a sheet frame is entered and focus is not in a text field.
  // Cmd+D is the editor's Place and Tab its chrome toggle (both registered
  // first, so they win) — those reach the grid through the edit-context
  // key forwarding instead (the editor shim in the Wave 5 report).
  for (const [key, command] of [
    ["cmd+c", "media.paged.sheet.command.copySelection"],
    ["ctrl+c", "media.paged.sheet.command.copySelection"],
    ["cmd+x", "media.paged.sheet.command.cutSelection"],
    ["ctrl+x", "media.paged.sheet.command.cutSelection"],
    ["cmd+v", "media.paged.sheet.command.pasteSelection"],
    ["ctrl+v", "media.paged.sheet.command.pasteSelection"],
    ["cmd+d", "media.paged.sheet.command.fillDown"],
    ["ctrl+d", "media.paged.sheet.command.fillDown"],
    ["cmd+r", "media.paged.sheet.command.fillRight"],
    ["ctrl+r", "media.paged.sheet.command.fillRight"],
    ["cmd+f", "media.paged.sheet.command.findInSheet"],
    ["ctrl+f", "media.paged.sheet.command.findInSheet"],
  ] as const) {
    host.contribute.keybinding({ key, command, when: inGrid });
  }

  // K-1 entry — double-click a lowered sheet frame to ENTER "sheet" mode:
  // the live grid lies over it; Esc / exit takes it away.
  // The objectType marks a frame as a sheet by its OWN binding metadata
  // (x-paged:media.paged.sheet — the host resolves the candidate's
  // metadata from this plugin's envelope, so `parseBinding` validates it)
  // and routes the double-click to the "sheet" context instead of group
  // descent. The cell-pointer editing channel (onContentPointerDown +
  // selectCell) lands with the editor's content-pointer delivery (K-1
  // ViewportCanvas wire) — see k1-modal-session-plan.md.
  host.contribute.objectType({
    type: "sheetFrame",
    bakedFallback: "rectangle",
    // The first frame of a paginated chain carries a binding too (its
    // chain record, ADR 522 amendment): it stays a text frame.
    matches: (c) => {
      const b = parseBinding(c.metadata);
      if (!b || b.data.chain) return false;
      // What shows a workbook the document had before is a plain table
      // (sheet ADR 543).
      const { engine } = session.state();
      return !engine || shownBy(engine)(b.data, "");
    },
    editContextType: "sheet",
  });
  host.contribute.editContext({
    type: "sheet",
    entry: "doubleClick",
    // Extensions ADR 1110 — the sheet's own Copy (the selected range's
    // values) and Export (the active sheet as CSV), editor ADR 1242.
    verbs: {
      copy: "media.paged.sheet.command.copySelection",
      export: "media.paged.sheet.command.exportCsv",
    },
    // Extensions ADR 1106 — the breadcrumb's name (F-45). Committed cell
    // edits are the workbook's at once (the session's journal), so leaving
    // keeps them without asking; a cell still being typed is the context's
    // sub-edit (Escape cancels it, ADR 1207) and asks before a document
    // switch.
    label: t(PANELS.contextLabel),
    // Extensions ADR 1108, sheet ADR 532 — the frame's Edit level says
    // what entering does: "Frame · Edit cells" (the strategy's §7.3).
    editLabel: t(PANELS.editCells),
    exitPolicy: "commit-if-safe",
    // ADR 024 — NO CANVAS TOOL EDITS A SPREADSHEET, and saying so is
    // now possible: a declared-empty list restricts to nothing, where
    // it used to collapse into "unrestricted" and leave the whole rail
    // lit. Inside a sheet you edit by keyboard and by panel — the
    // grid takes pointer and key events through this context's own
    // hooks below, not through a tool.
    //
    // Not a trap: the rail treats a pick outside the set as an EXIT
    // (it commits the context, then activates), so reaching for the
    // pointer walks you out of the sheet rather than doing nothing.
    toolIds: [],
    // The workbook panel is this context's own surface. Deliberately
    // NOT the host panels its binding providers serve (Swatches,
    // Character/Paragraph) — naming those here would put host panel
    // ids in plugin code, which is the coupling ADR 023 removed from
    // the value lane, and the host already infers "serves" from
    // `provides`.
    panelIds: [PANEL_ID],
    onEnter: (ctx) => {
      const id = frameIdOf(ctx.id);
      if (!id) return;
      // A frame entered before its document's workbook is loaded (a host
      // that never announced the open, or a restore still in flight)
      // restores it first instead of reporting "no workbook".
      void session.ensureRestored().then(() => session.showGridInFrame(id));
    },
    // K-1 — the editor delivers a pointer in FRAME-CONTENT coordinates
    // (it owns the page→content inversion via the frame's HitResult
    // bounds + item_transform; §8.5 — the plugin never compensates).
    // Map it to a cell + select it (re-renders the in-frame grid with
    // the selection chrome).
    onContentPointerDown: (e) => {
      if (e.button !== 0) return;
      session.pointerDownInFrame(e.contentPoint[0], e.contentPoint[1], {
        shift: e.modifiers.shift,
      });
    },
    // Wave 5 — drag extends the selection (or drags the fill handle);
    // the release ends the gesture (a fill-handle release fills).
    onContentPointerMove: (e) => {
      session.pointerMoveInFrame(e.contentPoint[0], e.contentPoint[1]);
    },
    onContentPointerUp: (e) => {
      session.pointerUpInFrame(e.contentPoint[0], e.contentPoint[1]);
    },
    // A plain wheel over the entered frame scrolls the grid window (by
    // whole rows / columns); declining at an edge lets the canvas pan.
    // Shift turns a vertical wheel horizontal.
    onContentWheel: (e: ContentWheelEvent) => {
      const [dx, dy] = e.delta;
      return e.modifiers.shift && dx === 0
        ? session.wheelInFrame(dy, 0)
        : session.wheelInFrame(dx, dy);
    },
    // K-1 + Wave 5 — every key the shell forwards goes through the grid's
    // key map (grid-nav.ts): typing edits the active cell, Enter/Tab
    // commit and move, arrows move (shift extends), F2 edits in place,
    // Delete/Backspace clear the selection, Cmd+C/V/D/R/A/F/Z. NOTE the
    // editor forwards only printable keys, Backspace and Delete while no
    // cell edit is open — arrows, Tab, Enter, F2 and Cmd combos reach
    // here only mid-edit until the editor forwards them (shim recorded in
    // the Wave 5 report); the keybindings below cover Cmd+C/V/F/R today.
    onContentKey: (e) => {
      if (session.handleGridKey(e)) e.preventDefault?.();
    },
    // The context is "dirty" while a cell edit is open — gates the shell's
    // Enter/Esc routing (to the cell) + a future discard prompt (§8.0).
    isDirty: () => session.isCellEditing(),
    // ADR-012 Tier 1 — this context OWNS undo while active: the shell
    // routes Cmd-Z / Cmd-Shift-Z (and Edit/Undo) to the session's
    // journal of committed cell edits (workbook grain), never the
    // document stack; the modal exit is the document's one-step grain
    // (Tier 2). In-session Cmd-Z stops at the session's start.
    onUndo: () => session.undoCellEdit(),
    onRedo: () => session.redoCellEdit(),
    onCanUndo: () => session.canUndoCellEdit(),
    onCanRedo: () => session.canRedoCellEdit(),
    // Wave 5 — the journal SURVIVES the exit: the session's edits land on
    // the page as one refresh (Tier 2), and a later host Cmd-Z that undoes
    // that refresh unwinds the workbook with it (the session's
    // document-undo follower). Inside the next session Cmd-Z stops at its
    // own start.
    onExit: () => {
      session.hideGridInFrame();
    },
  });

  // Sheet ADR 510 / extensions ADR 334 — while the frame is entered the
  // grid is a FRAME SURFACE: it lies over the frame with its headings, takes
  // the pointer and the keys itself, and the engine draws its cells (sheet
  // ADR 546). A host without frame surfaces (the command line) shows none.
  if (host.supports("editContext.frameSurface@1")) {
    host.contribute.frameSurface({
      contextType: "sheet",
      ...makeSheetFrameSurface(session, host),
    });
  }

  application.begin();

  // ADR 023 phase D — paged.sheet answers the HOST's Swatches panel
  // while the `sheet` context is active: the WORKBOOK PALETTE (the
  // document swatches this workbook's charts + data bars mint) instead
  // of the document's own swatch list, plus first refusal on
  // `editSwatch`.
  //
  // Registered INSIDE the editContext branch on purpose — the
  // provider's lifetime is BORROWED from that context's
  // onEnter/onExit, so a host that cannot host the context cannot host
  // the provider either. Where the host wires no binding-provider
  // registry (`bindings.provider@1` false) nothing would consult it.
  const providersConsulted = host.supports("bindings.provider@1");
  swatchesProviderHandle = providersConsulted
    ? host.contribute.bindingProvider(
        "sheet",
        makeSwatchesBindingProvider(host, session).provider,
      )
    : null;

  // ADR 023 phase D — the CHARACTER/PARAGRAPH provider (the VALUE
  // axis). Registered on the SAME context and therefore with the same
  // borrowed lifetime; a separate registration only because the two
  // answer different lanes about the same selection.
  textProviderHandle = providersConsulted
    ? host.contribute.bindingProvider(
        "sheet",
        makeTextBindingProvider(host, {
          textSelectionRange: () => session.textSelectionRange(),
          lowerRange: (sheet, range) => {
            const engine = session.state().engine;
            if (!engine) return null;
            // The STYLED door, not the frozen page-lowering one: the
            // Character panel is about the workbook's real cell fonts, and
            // `getRangeLowered` emits a key-0-only table by contract.
            return engine.getRangeStyled(sheet, range, {
              includeGridRules: false,
            });
          },
          textProps: (styles) =>
            session.state().engine?.page("textProps", { styles }) ?? [],
          // P7 — the host's Character / Paragraph / style panels write
          // the selected cells (sheet ADR 518 `setStyle`).
          applyStyle: (patch) => {
            const r = session.setStyle(patch);
            return r.ok ? { ok: true } : { ok: false, message: r.message };
          },
          swatchRef: (id) => session.documentSwatchRef(id),
        }).provider,
      )
    : null;

  if (swatchesProviderHandle || textProviderHandle) {
    // Each provider re-reads only on changes that can move its answer
    // (see binding-provider/invalidation.ts) — not on every signal.
    providerInvalidateSub = subscribeProviderInvalidation(session, {
      swatches: swatchesProviderHandle,
      text: textProviderHandle,
    });
  }

  // K-2 / S-06 — register the .xlsx IMPORTER so opening a spreadsheet
  // through the editor's File/Open or drag-drop routes its bytes HERE (the
  // host loads them into this in-memory session instead of the IDML
  // loader — it does NOT replace the document). Same path as the in-panel
  // import; degrades honestly if the host predates the door.
  host.contribute.importer({
    id: "media.paged.sheet.importer.xlsx",
    title: t(FILES.spreadsheet),
    // Sheet ADR 521 — the macro-enabled workbook and the templates are
    // the same package (macros kept, never run; a template opens as a
    // new workbook).
    extensions: XLSX_FAMILY_EXTENSIONS,
    mimeTypes: XLSX_FAMILY_MIMES,
    import: async ({ name, bytes, newDocument }) => {
      await openWorkbook(session, bytes, name);
      await placeIntoNewDocument(session, newDocument);
      host.shell.openPanel(PANEL_ID);
    },
  });
  // Wave 4 — CSV / TSV open through the same door: the text becomes a
  // one-sheet workbook (typed in Rust by the host language's locale).
  host.contribute.importer({
    id: "media.paged.sheet.importer.csv",
    title: t(FILES.delimited),
    extensions: [".csv", ".tsv"],
    mimeTypes: DELIMITED_MIMES,
    import: async ({ name, bytes, newDocument }) => {
      await openWorkbook(session, bytes, name);
      await placeIntoNewDocument(session, newDocument);
      host.shell.openPanel(PANEL_ID);
    },
  });
  // Sheet ADR 521 — OpenDocument spreadsheets, read (converted in Rust).
  host.contribute.importer({
    id: "media.paged.sheet.importer.ods",
    title: t(FILES.ods),
    extensions: ODS_EXTENSIONS,
    mimeTypes: ODS_MIMES,
    import: async ({ name, bytes, newDocument }) => {
      await openWorkbook(session, bytes, name);
      await placeIntoNewDocument(session, newDocument);
      host.shell.openPanel(PANEL_ID);
    },
  });
  // K-2 / S-06 — register the .xlsx EXPORTER: the Export Center pulls the
  // workbook bytes on demand (the host owns blob→download). Preservation-
  // first re-emit via session.saveWorkbook → engine.saveXlsx (§10.2).
  host.contribute.exporter({
    id: "media.paged.sheet.exporter.xlsx",
    title: t(FILES.xlsx),
    extension: ".xlsx",
    mimeType: XLSX_MIME,
    // A macro workbook saved as .xlsx leaves its VBA project out (Excel
    // refuses an .xlsx with one); the .xlsm exporter keeps it.
    export: () => session.saveWorkbookAs("xlsx"),
  });
  // Sheet ADR 521 — the macro-enabled workbook, and the active sheet as
  // CSV (UTF-8 with a BOM, the host language's list separator).
  host.contribute.exporter({
    id: "media.paged.sheet.exporter.xlsm",
    title: t(FILES.xlsm),
    extension: ".xlsm",
    mimeType: XLSM_MIME,
    export: () => session.saveWorkbookAs("xlsm"),
  });
  host.contribute.exporter({
    id: "media.paged.sheet.exporter.csv",
    title: t(FILES.csv),
    extension: ".csv",
    mimeType: "text/csv",
    export: () => session.exportCsv(defaultCsvOptions()),
  });

  host.log.info(`activated (apiVersion ${manifest.apiVersion})`);

  // F1 — the menu bar. Before plugin-api 0.2.33 there was no menu door,
  // so every command in this bundle lived behind Cmd+K and nowhere else.
  const menuSub = contributeMenu(host, ownFiles.active ? application.ui : null);
  // Direct Layout 09.63, 09.64 — the bar of the entered frame's cells.
  const disposeBar = contributeSheetBar(
    host,
    ownFiles.active
      ? makeFormatBar({ session, ui: application.ui, refused })
      : makeSheetBar(host, session, GRID_PANEL_ID),
  );

  return {
    dispose() {
      providerInvalidateSub?.dispose();
      providerInvalidateSub = null;
      swatchesProviderHandle?.dispose();
      swatchesProviderHandle = null;
      textProviderHandle?.dispose();
      menuSub.dispose();
      disposeBar();
      commentAnchorSub?.dispose();
      textProviderHandle = null;
      documentOpenedSub.dispose();
      propertyBindings?.dispose();
      templateFields.dispose();
      layoutCommands.dispose();
      gridCommands.dispose();
      application.dispose();
      objectModel.dispose();
      for (const d of workbookEditorDisposers) d();
      session.dispose();
    },
  };
}

export { manifest, PANEL_ID, GRID_PANEL_ID, DATASETS_PANEL_ID };
