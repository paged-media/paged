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

// The canvas app's command tables, registered as one set: every command,
// menu item and key binding the app itself contributes.

import {
  documentTitleOf,
  historyKindOf,
  kindDocumentOf,
  onKindHistory,
  scopeOf,
  isActiveDocumentScope,
  selectionOfDocument,
  ACTUAL_SIZE_SCALE,
  calibratedScale,
  currentPageIndex,
  getScreenCalibration,
  zoomCameraTo,
  setPendingImportSource,
  isReplaceDeclined,
  useContentSelection,
  useSelection,
  useEditContextStack,
  tableCellElementId,
  type PagedEditor,
  type PlaceDropPayload,
  type TableCellSelection,
  AI_ASK_COMMAND,
  openAssistant,
  setAssistantOpener,
  operationFeedbackOf,
  saveTargetOf,
  type EditorScope,
} from "@paged-media/shell";
import { t } from "@paged-media/strings";
import {
  CanvasClient,
  rotateCameraAbout,
  type ElementId,
} from "@paged-media/client";
import { savePagedFile } from "./save-paged";
import {
  registerSaveDoors,
  saveCopyCommands,
  savePagedContext,
  type SaveDoorsContext,
} from "./save-doors";
import { generateImageHandler } from "../ml/generate-image";
import { mlServiceOf } from "../ml/scope";
import { buildTransformCommands } from "../commands/transform-commands";
import { FIND_COMMANDS, FIND_KEYBINDINGS } from "../find/find-commands";
import { GLOBAL_LIGHT_COMMANDS } from "../panels/appearance/global-light-dialog";
import { INSERT_TABLE_DIALOG_COMMANDS } from "../commands/insert/table-dialog";
import { buildViewCommands, VIEW_KEYBINDINGS } from "../commands/view-commands";
import { openViewPreferences } from "../panels/view/view-preferences-dialog";
import { buildTransformEachDialogCommands } from "../panels/geometry/transform-each-dialog";
import { buildCreateGuidesCommands } from "../panels/pages/create-guides-dialog";
import { buildPrintCommands } from "./print-pdf";
import { buildPackageCommands } from "./package/package-command";
import { buildPublicationSetupCommands } from "./publication-setup/publication-setup-command";
import { exportIdmlCopy, workingFileOf } from "./idml-copy";
import { buildBatchCommands } from "../panels/automation/batch-dialog";
import { OPEN_AS_TEMPLATE_COMMANDS } from "../panels/data/template/open-as-template-dialog";
import { buildCoreCommandEntries } from "../commands/core-command-entries";
import { pickFiles } from "../document/shell-file-picker";
import { pageDoorsOf } from "../plugins/plugin-pages";
import { cockpitActionsOf } from "@paged-media/shell";
import { APP_KEYBINDINGS, buildAppCommands } from "../commands/app";
import { onDocumentStepsChange } from "../commands/app/undo-steps";
import {
  arrangeSelection,
  buildObjectCommands,
  deleteSelection,
  groupSelection,
  hideSelection,
  lockSelection,
  makeClippingMask,
  nudgeSelection,
  OBJECT_DIAGNOSTIC_SOURCE,
  OBJECT_KEYBINDINGS,
  releaseClippingMask,
  editClippingContents,
  selectParentGroup,
  showAllOnSpread,
  ungroupSelection,
  unlockAllOnSpread,
  type ObjectCommandDeps,
} from "../commands/object";
import {
  CANVAS_CONTEXT_MENU_COMMAND,
  CANVAS_CONTEXT_MENU_KEYBINDINGS,
  SELECT_ABOVE_COMMAND,
  SELECT_BELOW_COMMAND,
} from "../commands/canvas-context-menu";
import {
  browserClipboard,
  buildClipboardCommands,
  CLIPBOARD_DIAGNOSTIC_SOURCE,
  CLIPBOARD_KEYBINDINGS,
} from "../commands/clipboard-commands";
import {
  buildStrokeDashCommands,
  STROKE_DASH_DIAGNOSTIC_SOURCE,
} from "../commands/stroke-dash-commands";
import {
  APPEARANCE_DIAGNOSTIC_SOURCE,
  buildAppearanceCommands,
} from "../commands/appearance-commands";
import { buildReflectCommands } from "../commands/reflect-commands";
import { A11Y_KEYBINDINGS, buildA11yCommands } from "../commands/a11y-commands";
import { buildStarCommands } from "../commands/star-commands";
import { buildBarcodeCommands } from "../commands/barcode-commands";
import {
  buildReferenceCommands,
  REFERENCE_DIAGNOSTIC_SOURCE,
} from "../commands/reference-commands";
import { openReflectOptions } from "../panels/geometry/reflect-dialog";
import {
  buildCornerCommands,
  CORNER_DIAGNOSTIC_SOURCE,
} from "../commands/corner-commands";
import {
  TEXT_FORMAT_DIAGNOSTIC_SOURCE,
  TEXT_FORMAT_KEYBINDINGS,
  buildTextFormatCommands,
} from "../commands/text-format-commands";
import {
  buildPathfinderCommands,
  PATHFINDER_DIAGNOSTIC_SOURCE,
} from "../commands/pathfinder-commands";
import { buildSvgCommands } from "../commands/svg-commands";
import { buildAssetExportCommands } from "../asset-export/commands";
import { buildArtboardCommands } from "../commands/artboards";
import { buildVerbCommands } from "../commands/verb-commands";
import {
  addPage,
  appendPage,
  insertOptionsOf,
  buildInsertCommands,
  INSERT_DIAGNOSTIC_SOURCE,
  INSERT_KEYBINDINGS,
  insertEllipse,
  insertLine,
  insertRectangle,
  insertTable,
  tableSizeOf,
  insertTextFrame,
  placeImage,
  pageTargetFor,
  setFacingPages,
  type InsertReport,
  requestDeletePages,
} from "../commands/insert";
import { hostMenuRows } from "../commands/host-menu";
import {
  TARGET_DIAGNOSTIC_SOURCE,
  buildTargetCommands,
  templateAuthorFeature,
} from "../commands/target-commands";
import { relinkFromPicker } from "../document/relink";
import { cellAabb } from "../panels/tables/cell-geometry";
import { buildEffectMenuCommands } from "../commands/effect-menu";
import type { ProblemsStore } from "../panels/review/problems-store";
import { recordCompatReport } from "../panels/review/compatibility-report-store";
import { ADD_CONSTRAINT_COMMAND } from "../constraints/add-constraint";
import { pageStep, selectionRect, spreadRect } from "../ui/fit-views";
import { openScreenCalibration } from "../panels/view/screen-calibration-command";
import { documentBounds, fitCamera, layoutPages } from "../ui/layout";
import {
  SELECT_ALL_COMMAND,
  SELECT_ALL_KEYBINDINGS,
} from "../commands/select-all";
import type { EditorInstance } from "./instance";
import { M } from "./main-messages";
import type {
  CameraContext,
  CameraTween,
  DocumentState,
  LiveView,
  NavigateCamera,
  Registries,
} from "./integration/types";

/** File-command failures the user must see. Save and export both end in
 *  a browser download, so "nothing happened" looks like "it went to your
 *  Downloads folder", and there is no autosave behind either: a
 *  console.error alone is invisible to the person who just lost the save.
 *  Routes to the Problems channel the insert refusals use, and keeps the
 *  console line for a developer reading a trace. */
const FILE_DIAGNOSTIC_SOURCE = "paged.file";
function reportFileFailure(
  problemsSink: ProblemsStore,
  what: string,
  err: unknown,
): void {
  const message = err instanceof Error ? err.message : String(err);
  problemsSink.publish(FILE_DIAGNOSTIC_SOURCE, "file", [
    {
      severity: "error",
      message: t(M.fileFailed, { what, message }),
      source: "file",
    },
  ]);
  // eslint-disable-next-line no-console
  console.error(`${what} failed:`, err);
}

/** What the canvas app's commands read, as CanvasAppIntegration holds it:
 *  the editor, the document, the camera's tween and, live when a command
 *  runs, the view, the edit context and the selections. */
export interface CanvasCommandContext {
  instance: EditorInstance;
  /** The document the commands are registered for (editor ADR 1250): what
   *  one of them started stays with it. */
  scope: EditorScope;
  client: CanvasClient;
  handle: DocumentState["handle"];
  sourceName: DocumentState["sourceName"];
  registries: Registries;
  problemsSink: ProblemsStore;
  navigation: CameraContext["navigation"];
  animateCamera: CameraTween["animateTo"];
  cameraDestination: CameraTween["destination"];
  navigateCamera: NavigateCamera;
  liveView: () => LiveView;
  currentEditContext: () => ReturnType<typeof useEditContextStack>;
  currentSelection: () => ReturnType<typeof useSelection>;
  currentContentSelection: () => ReturnType<
    typeof useContentSelection
  >["contentSelection"];
  /** The Table panel's cell selection, when a provider holds one. */
  currentTableSelection?: () => {
    cell: TableCellSelection | null;
    selectCell(cell: TableCellSelection, options?: { refine?: boolean }): void;
    extendCell(focus: { row: number; col: number }): void;
  } | null;
}

/** SDK Phase 4 — register the canvas app's commands, menu items and key
 *  bindings; returns their disposer. CanvasAppIntegration's registering
 *  effect calls it. */
export function registerCanvasCommands({
  instance,
  scope,
  client,
  handle,
  sourceName,
  registries,
  problemsSink,
  navigation,
  animateCamera,
  cameraDestination,
  navigateCamera,
  liveView,
  currentEditContext,
  currentSelection,
  currentContentSelection,
  currentTableSelection,
}: CanvasCommandContext): () => void {
  const pageSizes = handle?.pageSizesPt ?? [];
  const rects = layoutPages(pageSizes, handle?.pageOriginsPt);
  // Direct Layout 13.11 and 13.12 — the save's doors: Save a copy… and
  // Couldn't update file's answers, over the one save.
  const saveDoors: SaveDoorsContext = {
    instance,
    client,
    sourceName,
    failed: (what, err) => reportFileFailure(problemsSink, what, err),
  };
  const commands = buildAppCommands({
    undo: () => {
      const owner = currentEditContext().activeContribution;
      if (owner?.onUndo) {
        owner.onUndo();
        return;
      }
      const own = historyKindOf({ scope, registries });
      if (own) return own.undo?.();
      void client.undo();
    },
    redo: () => {
      const owner = currentEditContext().activeContribution;
      if (owner?.onUndo) {
        owner.onRedo?.();
        return;
      }
      const own = historyKindOf({ scope, registries });
      if (own) return own.redo?.();
      void client.redo();
    },
    onUndoStepsChange: (listener) => {
      const stops = [
        onDocumentStepsChange(client, listener),
        onKindHistory({ scope, registries }, listener),
      ];
      return { dispose: () => stops.forEach((stop) => stop()) };
    },
    // File ▸ Open PDF… — pick a PDF or Illustrator file and route it to the
    // paged.pdf importer (the PDF reader → host.nativeDocument.open). The
    // menu-driven counterpart to drag-drop; resolves the importer by the
    // file's extension, so it degrades quietly if the plugin isn't loaded.
    //
    // The importer opens through `host.nativeDocument.open`, whose backend
    // asks the replace question (ADR 230); the parked name lets it name
    // the file, as File ▸ Open… and a drop do.
    openPdf: async () => {
      const [file] = await pickFiles({
        accept: [".pdf", ".ai", "application/pdf"],
      });
      if (!file) return;
      const importer = registries.importers.resolve(file.name);
      if (!importer) return;
      setPendingImportSource(scope, file.name);
      await Promise.resolve()
        .then(() =>
          importer.import({
            name: file.name,
            bytes: file.bytes,
            mimeType: file.mimeType,
          }),
        )
        .catch((err: unknown) => {
          if (!isReplaceDeclined(err))
            reportFileFailure(problemsSink, t(M.openPdf), err);
        })
        .finally(() => setPendingImportSource(scope, null));
    },
    // W3.B2 — Save As IDML: an interchange copy of the loaded document.
    // Direct Layout 13.21: the copy is prepared, its converted and left-out
    // items are reviewed when there are any, and only then is the browser
    // asked to download it; the working file and its destination stay.
    saveAsIdml: async () => {
      if (!handle || handle.pageCount === 0) return;
      // U14 — same identity preference as the doc title bar:
      // meta.documentName, else the loaded file's name.
      try {
        const documentName = await client.documentMeta().then(
          (meta) => documentTitleOf(meta.documentName, sourceName),
          // meta unavailable — the file's name, or the untitled one
          () => documentTitleOf(null, sourceName),
        );
        await exportIdmlCopy({
          scope: scope,
          client,
          documentName,
          working: workingFileOf(saveTargetOf(scope)),
        });
      } catch (err) {
        reportFileFailure(problemsSink, t(M.saveAsIdml), err);
      }
    },
    // Save (.paged) — the native container. Same download shape as
    // Save As IDML, and deliberately so: the bytes ARE an IDML
    // package, with `manifest.json`, `paged/core/model/document.pgm`
    // and the loaded bundles' `paged/<plugin>/…` parts appended. The
    // difference that matters to a user is what survives a reopen —
    // a sheet's workbook, a web frame's source, a Word file's
    // original OPC — none of which an IDML export can carry.
    savePaged: async () => {
      if (!kindDocumentOf(scope) && !handle?.pageCount) return;
      await savePagedFile(savePagedContext(saveDoors)).catch((err: unknown) => {
        // A failed save that reaches only the devtools console is a
        // failed save the user believes succeeded — and with no
        // autosave behind it, believing wrongly is how work is lost.
        reportFileFailure(problemsSink, t(M.savePaged), err);
      });
    },
    zoomIn: () => {
      const { camera, vw, vh } = liveView();
      const cx = vw / 2;
      const cy = vh / 2;
      const docX = (cx - camera.tx) / camera.scale;
      const docY = (cy - camera.ty) / camera.scale;
      const newScale = camera.scale * 1.5;
      animateCamera({
        scale: newScale,
        tx: cx - docX * newScale,
        ty: cy - docY * newScale,
      });
    },
    zoomOut: () => {
      const { camera, vw, vh } = liveView();
      const cx = vw / 2;
      const cy = vh / 2;
      const docX = (cx - camera.tx) / camera.scale;
      const docY = (cy - camera.ty) / camera.scale;
      const newScale = camera.scale / 1.5;
      animateCamera({
        scale: newScale,
        tx: cx - docX * newScale,
        ty: cy - docY * newScale,
      });
    },
    zoom100: () => {
      const { camera, vw, vh } = liveView();
      const cx = vw / 2;
      const cy = vh / 2;
      const docX = (cx - camera.tx) / camera.scale;
      const docY = (cy - camera.ty) / camera.scale;
      animateCamera({ scale: 1, tx: cx - docX, ty: cy - docY });
    },
    // ADR 1201 D-12 — the named views beside 100 %: Standard size (an inch
    // as 96 CSS px) and Print size (an inch as an inch on this screen).
    // Zooms about the viewport's centre, not navigations.
    actualSize: () => {
      const { camera, vw, vh } = liveView();
      animateCamera(zoomCameraTo(camera, ACTUAL_SIZE_SCALE, [vw, vh]));
    },
    calibratedSize: () => {
      const scale = calibratedScale(
        getScreenCalibration(scope),
        globalThis.devicePixelRatio || 1,
      );
      // Not calibrated yet: the calibration, which applies the view
      // when it is saved.
      if (scale === null) {
        openScreenCalibration(scope, { apply: true });
        return;
      }
      const { camera, vw, vh } = liveView();
      animateCamera(zoomCameraTo(camera, scale, [vw, vh]));
    },
    calibrateScreen: () => openScreenCalibration(scope),
    // Editor ADR 1211, amendment of 2026-12-17 — through the location
    // trail: the camera and the selection the place had (not an undo
    // step), or the nearest surviving page with a notice.
    navigateBack: () => {
      if (navigation.attached()) {
        navigation.travel(-1);
        return;
      }
      const to = navigation.back(cameraDestination());
      if (to) animateCamera(to);
    },
    navigateForward: () => {
      if (navigation.attached()) {
        navigation.travel(1);
        return;
      }
      const to = navigation.forward(cameraDestination());
      if (to) animateCamera(to);
    },
    zoomFit: () => {
      if (rects.length === 0) return;
      const { vw, vh, rot } = liveView();
      navigateCamera(fitCamera(vw, vh, documentBounds(rects), 40, rot), {
        strategy: "fitDocument",
      });
    },
    // The fit commands and the page keys (F-31, F-16, ADR 257). The
    // current page is the one at the viewport's centre once the camera
    // arrives: a key pressed while the last one's tween runs steps from
    // where that tween is going (Next, First pressed quickly lands on
    // the first page, not on the second the tween went on to).
    fitPage: () => {
      const { vw, vh, rot } = liveView();
      const at = currentPageIndex(rects, cameraDestination(), [vw, vh]);
      if (at < 0) return;
      navigateCamera(fitCamera(vw, vh, rects[at]!, 40, rot), {
        strategy: "fitPage",
      });
    },
    fitSpread: async () => {
      const { vw, vh, rot } = liveView();
      const at = currentPageIndex(rects, cameraDestination(), [vw, vh]);
      if (at < 0 || !handle) return;
      let spreads: (string | null)[] = [];
      try {
        const pages = await client.collection<{
          selfId: string;
          spreadId?: string | null;
        }>("pages");
        const byId = new Map(pages.map((p) => [p.selfId, p.spreadId]));
        spreads = handle.pageIds.map((id) => byId.get(id) ?? null);
      } catch {
        /* no spread map: the page is a spread of its own */
      }
      const rect = spreadRect(rects, spreads, at);
      // The spread's pages, for the location trail ("pp. 6–7").
      const spread = spreads[at] ?? null;
      const pageIds = handle.pageIds
        .map(String)
        .filter((_, i) => (spread === null ? i === at : spreads[i] === spread));
      if (rect)
        navigateCamera(fitCamera(vw, vh, rect, 40, rot), {
          strategy: "fitSpread",
          pageIds,
        });
    },
    fitSelection: async () => {
      if (!handle) return;
      const { vw, vh, rot } = liveView();
      const ids = currentSelection().elementSelection;
      if (ids.length === 0) return;
      // A group's box is its leaves' (the page-position readout's rule).
      const leaves: ElementId[] = [];
      for (const id of ids) {
        if (id.kind !== "group") leaves.push(id);
        else leaves.push(...(await client.groupLeaves(id.id as string)));
      }
      const items = await client.elementGeometry(leaves).catch(() => []);
      const rect = selectionRect(
        rects,
        handle.pageIds.map(String),
        items.map((g) => ({
          pageId: g.pageId == null ? null : String(g.pageId),
          bounds: g.bounds,
          itemTransform: g.itemTransform,
        })),
      );
      if (!rect) return;
      // A line has no height (or width): fit a point of it, not nothing.
      const w = Math.max(rect.w, 1);
      const h = Math.max(rect.h, 1);
      navigateCamera(
        fitCamera(
          vw,
          vh,
          {
            x: rect.x - (w - rect.w) / 2,
            y: rect.y - (h - rect.h) / 2,
            w,
            h,
          },
          40,
          rot,
        ),
        { strategy: "fitSelection" },
      );
    },
    goToPage: (which) => {
      const { vw, vh, rot } = liveView();
      const at = currentPageIndex(rects, cameraDestination(), [vw, vh]);
      const target = pageStep(which, at, rects.length);
      if (target === null) return;
      navigateCamera(fitCamera(vw, vh, rects[target]!, 40, rot), {
        strategy: "fitPage",
      });
    },
    // ADR 1218 — the palette's "Go to page …": the editor's one page
    // go-to, the Go to page dialog's (Direct Layout 13.05, 13.06). It fits
    // the page and records the place it leaves, so Back returns there.
    goToPageId: (pageId) =>
      void pageDoorsOf(scope).pages.goToPage(pageId, "page"),
    showPanel: (panelId) =>
      cockpitActionsOf(scope).openPanel?.(panelId, {
        activate: true,
      }),
  });
  // `paged.object.*` — the object verbs (Arrange ×4, Group, Ungroup,
  // Select parent group, Delete, Nudge ×8, Make / Release clipping
  // mask). The deps bag is the ONLY
  // place the module touches the app: the live selection through the
  // ref, the worker-first selection write the overlays key on, and a
  // report channel that lands in the Problems panel rather than the
  // console.
  // The selection of the document these commands were registered for: a
  // verb that ends with another on screen leaves that one's alone (editor
  // ADR 1250).
  const selection = () =>
    isActiveDocumentScope(scope)
      ? currentSelection()
      : selectionOfDocument(scope, currentSelection());
  const objectDeps: ObjectCommandDeps = {
    client,
    getSelection: () => selection().elementSelection,
    // F-41 — the spread "Unlock all / Show all on spread" act on when
    // nothing is selected: the page at the viewport's centre.
    pageInView: () =>
      pageTargetFor({
        handle,
        camera: liveView().camera,
        viewportSize: liveView().viewportSize,
      })?.pageId ?? null,
    // ADR 024 — read through the SAME ref the undo routing uses, so
    // the two cannot disagree about which context is active.
    activeEditContext: () => currentEditContext().active,
    setSelection: async (ids) => {
      const applied = await client.setElementSelection(ids, "replace");
      selection().setElementSelection(applied);
      try {
        selection().setElementGeometry(await client.elementGeometry(applied));
      } catch {
        /* geometry is selection CHROME — its absence never blocks the edit. */
      }
    },
    // A nudge moves what is selected without changing WHAT is
    // selected, so it re-reads the ids the chrome is already drawn
    // from — for a selected group those are its leaves, which the
    // group id itself could not be asked for.
    refreshSelectionGeometry: async () => {
      const selected = selection().elementSelection;
      const shown = selection().elementGeometry.map((g) => g.id);
      const ids = shown.length > 0 ? shown : selected;
      if (ids.length === 0) return;
      const items = await client.elementGeometry(ids);
      // The selection moved on while the engine answered: the path
      // that changed it fetched its own geometry, and this answer is
      // for something no longer on screen.
      if (selection().elementSelection !== selected) return;
      selection().setElementGeometry(items);
    },
    report: (severity, message) =>
      problemsSink.publish(OBJECT_DIAGNOSTIC_SOURCE, "object", [
        { severity, message, source: "object" },
      ]),
  };
  // Every object verb starts from a clean slate, so the panel shows
  // the LAST invocation's outcome and never a stale one.
  const fresh = (run: () => Promise<void>) => async () => {
    problemsSink.clear(OBJECT_DIAGNOSTIC_SOURCE);
    await run();
  };
  const objectCommands = buildObjectCommands({
    bringToFront: fresh(() => arrangeSelection(objectDeps, "front")),
    bringForward: fresh(() => arrangeSelection(objectDeps, "forward")),
    sendBackward: fresh(() => arrangeSelection(objectDeps, "backward")),
    sendToBack: fresh(() => arrangeSelection(objectDeps, "back")),
    group: fresh(() => groupSelection(objectDeps)),
    ungroup: fresh(() => ungroupSelection(objectDeps)),
    selectParentGroup: fresh(() => selectParentGroup(objectDeps)),
    delete: fresh(() => deleteSelection(objectDeps)),
    nudge: (direction, large) =>
      fresh(() => nudgeSelection(objectDeps, direction, large))(),
    makeClippingMask: fresh(() => makeClippingMask(objectDeps)),
    releaseClippingMask: fresh(() => releaseClippingMask(objectDeps)),
    editClippingContents: fresh(() => editClippingContents(objectDeps)),
    lock: fresh(() => lockSelection(objectDeps)),
    unlockAllOnSpread: fresh(() => unlockAllOnSpread(objectDeps)),
    hide: fresh(() => hideSelection(objectDeps)),
    showAllOnSpread: fresh(() => showAllOnSpread(objectDeps)),
  });
  // `paged.pathfinder.*` — the ten Pathfinder verbs; the panel's buttons
  // run the same two functions.
  const pathfinderCommands = buildPathfinderCommands(
    {
      client,
      getSelection: objectDeps.getSelection,
      setSelection: objectDeps.setSelection,
    },
    (message) =>
      problemsSink.publish(PATHFINDER_DIAGNOSTIC_SOURCE, "pathfinder", [
        { severity: "error", message, source: "pathfinder" },
      ]),
    () => problemsSink.clear(PATHFINDER_DIAGNOSTIC_SOURCE),
  );
  // `paged.corners.*` — the five corner presets.
  const cornerCommands = buildCornerCommands(
    { client, getSelection: objectDeps.getSelection },
    (message) =>
      problemsSink.publish(CORNER_DIAGNOSTIC_SOURCE, "corners", [
        { severity: "error", message, source: "corners" },
      ]),
    () => problemsSink.clear(CORNER_DIAGNOSTIC_SOURCE),
  );
  // `paged.insert.*` references — footnote, endnote, bookmark,
  // cross-reference, index entry at the caret (P2).
  const referenceCommands = buildReferenceCommands(
    { client, getSelection: () => currentContentSelection() },
    (panelId) => void registries.commands.invoke(`paged.panel.show.${panelId}`),
    (message) =>
      problemsSink.publish(REFERENCE_DIAGNOSTIC_SOURCE, "insert", [
        { severity: "error", message, source: "insert" },
      ]),
    () => problemsSink.clear(REFERENCE_DIAGNOSTIC_SOURCE),
  );
  // `paged.text.*` — the text-format verbs (bold, sizes, alignment, indents,
  // line spacing) on the live text selection.
  const textFormatCommands = buildTextFormatCommands(
    {
      client,
      getSelection: () => currentContentSelection(),
    },
    (message) =>
      problemsSink.publish(TEXT_FORMAT_DIAGNOSTIC_SOURCE, "text", [
        { severity: "error", message, source: "text" },
      ]),
    () => problemsSink.clear(TEXT_FORMAT_DIAGNOSTIC_SOURCE),
  );
  // `paged.appearance.*` — the Appearance panel's stack operations.
  const appearanceCommands = buildAppearanceCommands(
    { client, getSelection: objectDeps.getSelection },
    (message) =>
      problemsSink.publish(APPEARANCE_DIAGNOSTIC_SOURCE, "appearance", [
        { severity: "error", message, source: "appearance" },
      ]),
    () => problemsSink.clear(APPEARANCE_DIAGNOSTIC_SOURCE),
  );
  // `paged.stroke.dash*` — the four dash presets.
  const strokeDashCommands = buildStrokeDashCommands(
    { client, getSelection: objectDeps.getSelection },
    (message) =>
      problemsSink.publish(STROKE_DASH_DIAGNOSTIC_SOURCE, "stroke", [
        { severity: "error", message, source: "stroke" },
      ]),
    () => problemsSink.clear(STROKE_DASH_DIAGNOSTIC_SOURCE),
  );
  // `paged.insert.*` — the object-authoring verbs (U7). Unlike the
  // object layer's deps bag, every runner reads its state (camera,
  // page layout, caret, edit context) off the LIVE `PagedEditor` the
  // command registry materialises at invoke time — nothing here is
  // captured, so the effect's re-run cadence cannot stale a
  // placement. Same Problems-panel report channel + clean-slate
  // discipline as `paged.object.*`.
  const insertReport: InsertReport = (severity, message) =>
    problemsSink.publish(INSERT_DIAGNOSTIC_SOURCE, "insert", [
      { severity, message, source: "insert" },
    ]);
  const freshInsert =
    (run: (paged: PagedEditor) => Promise<unknown>) =>
    async (paged: PagedEditor) => {
      problemsSink.clear(INSERT_DIAGNOSTIC_SOURCE);
      return run(paged);
    };
  // IMG-2 — Place's errors (a file it cannot read) are reported where the
  // user sees them, not only into a panel nobody has open. A pasted picture
  // takes this path too (ADR 231).
  const place = (p: PagedEditor, dropped?: PlaceDropPayload) => {
    problemsSink.clear(INSERT_DIAGNOSTIC_SOURCE);
    return placeImage(
      p,
      (severity, message) => {
        insertReport(severity, message);
        if (severity === "error") {
          void registries.commands.invoke("paged.panel.show.paged.problems");
        }
      },
      dropped,
    );
  };
  const insertCommands = buildInsertCommands({
    deletePage: freshInsert((p) => requestDeletePages(p, insertReport)),
    textFrame: freshInsert((p) => insertTextFrame(p, insertReport)),
    rectangle: freshInsert((p) => insertRectangle(p, insertReport)),
    ellipse: freshInsert((p) => insertEllipse(p, insertReport)),
    line: freshInsert((p) => insertLine(p, insertReport)),
    table: (p, payload) =>
      freshInsert((q) => insertTable(q, insertReport, tableSizeOf(payload)))(p),
    placeImage: place,
    // Editor ADR 313 — Generate Image into any image frame; the service
    // is read when the command runs (it is set in another effect).
    generateImage: (p, payload) => {
      problemsSink.clear(INSERT_DIAGNOSTIC_SOURCE);
      return generateImageHandler({
        generate: (request, options) => {
          const service = mlServiceOf(scope);
          if (!service) throw new Error("the ML service does not run here");
          return service.generateImage(request, options);
        },
        report: insertReport,
      })(p, payload);
    },
    newPage: (p, payload) => {
      problemsSink.clear(INSERT_DIAGNOSTIC_SOURCE);
      return addPage(p, insertReport, insertOptionsOf(payload));
    },
    appendPage: (p, payload) => {
      problemsSink.clear(INSERT_DIAGNOSTIC_SOURCE);
      return appendPage(p, insertReport, insertOptionsOf(payload));
    },
    facingPages: (p, facing) => {
      problemsSink.clear(INSERT_DIAGNOSTIC_SOURCE);
      return setFacingPages(p, insertReport, facing);
    },
  });
  // ADR 323 — Align / Distribute and Transform Each as TYPED commands
  // (transform-commands.ts): declared args, one batch = one undo.
  // WP4.4 — Object ▸ Transform ▸ Transform each… opens its dialog over
  // the selection's addresses.
  // Layout ▸ Create guides…, File ▸ Print… and File ▸ Save a copy…
  // (Direct Layout DG).
  const createGuidesCommands = buildCreateGuidesCommands();
  const printCommands = buildPrintCommands({
    sourceName: () => sourceName ?? null,
  });
  // File ▸ Package… (Direct Layout 13.22).
  const packageCommands = buildPackageCommands();
  const publicationSetupCommands = buildPublicationSetupCommands();
  const saveCopy = saveCopyCommands(saveDoors);
  const transformEachDialogCommands = buildTransformEachDialogCommands(
    (paged) =>
      ((paged as PagedEditor | null)?.selection.elementSelection ?? []).map(
        (id) => instance.services.objects.addressOfElement(id),
      ),
  );
  // `paged.transform.*` — Reflect and Transform again, over the same
  // addresses and the same batch door.
  const reflectCommands = buildReflectCommands({
    objects: instance.services.objects.registry,
    selectionOf: (paged) =>
      ((paged as PagedEditor | null)?.selection.elementSelection ?? []).map(
        (id) => instance.services.objects.addressOfElement(id),
      ),
    elementIdOf: (address) =>
      instance.services.objects.model.elementIdOf?.(address) ?? null,
    openOptions: openReflectOptions,
  });
  // `paged.insert.star` — Insert star…, beside the other inserts.
  const starCommands = buildStarCommands(insertReport, () =>
    problemsSink.clear(INSERT_DIAGNOSTIC_SOURCE),
  );
  // `paged.insert.barcode` — Insert barcode…, in every kind of document.
  const barcodeCommands = buildBarcodeCommands(insertReport, () =>
    problemsSink.clear(INSERT_DIAGNOSTIC_SOURCE),
  );
  const alignCommands = buildTransformCommands(
    instance.services.objects.registry,
  );
  // ADR 221 — every Claude entry point opens the AI Assistant panel;
  // the palette's "Ask Claude" row also runs the request there.
  setAssistantOpener(
    scope,
    () =>
      void registries.commands.invoke("paged.panel.show.paged.ai-assistant"),
  );
  const aiCommands = [
    {
      id: AI_ASK_COMMAND,
      title: t(M.askClaude),
      category: "Assistant",
      args: { kind: "text" } as const,
      handler: (_paged: unknown, payload?: unknown) => {
        openAssistant(scope, {
          view: "ask",
          draft: String(payload ?? ""),
          autoRun: true,
        });
      },
    },
  ];
  // ADR 231 — the page-item clipboard: Cut, Copy, Paste, Paste in
  // place, Duplicate. Cut's delete is Object ▸ Delete's own.
  const clipboardCommands = buildClipboardCommands({
    // Editor ADR 1219 — a clipboard verb's end is a brief result on the
    // one toast channel (a refusal says nothing changed), not a lasting
    // Problems row; repeats of one message update one toast.
    // A pasted SVG's losses (the warnings) go to the compatibility
    // report below, which says their summary once.
    report: (severity, message) => {
      if (severity === "warning") return;
      operationFeedbackOf(scope).report({
        action: message,
        title: message,
        outcome: severity === "error" ? "recoverable-failure" : "blocked",
        document: "unchanged",
        key: `${CLIPBOARD_DIAGNOSTIC_SOURCE}|${message}`,
        source: CLIPBOARD_DIAGNOSTIC_SOURCE,
      });
    },
    system: browserClipboard(),
    deleteItems: (ids) => deleteSelection(objectDeps, ids),
    placeImage: place,
    compat: (losses) =>
      recordCompatReport(scope, {
        id: "paged.clipboard|paste",
        direction: "import",
        format: "svg",
        losses,
        source: "paged.clipboard",
      }),
  });
  // Engine ADR 1031 — File ▸ Import ▸ SVG… and File ▸ Export ▸ SVG.
  const svgCommands = buildSvgCommands({
    report: (rows) =>
      problemsSink.publish(
        "paged.svg",
        "svg",
        rows.map((r) => ({ ...r, source: "svg" })),
      ),
    // Editor ADR 1222 — the import's losses, with what it made.
    compat: ({ name, losses, made }) =>
      recordCompatReport(scope, {
        id: "paged.svg|import",
        direction: "import",
        format: "svg",
        name,
        losses,
        made: made.filter(Boolean),
        source: "paged.svg",
      }),
  });
  // Editor ADR 287 — View ▸ Outline / Overprint / Pixel Preview, the
  // grids, snapping and Rotate View.
  const viewCommands = buildViewCommands({
    rotateView: (deg) => {
      const { camera, vw, vh } = liveView();
      animateCamera(
        rotateCameraAbout(camera, (deg * Math.PI) / 180, vw / 2, vh / 2),
      );
    },
    resetRotation: () => {
      const { camera, vw, vh, rot } = liveView();
      animateCamera(rotateCameraAbout(camera, -rot, vw / 2, vh / 2));
    },
    openPreferences: (paged) => openViewPreferences(scopeOf(paged)),
  });
  // Direct Layout MN-3 — the commands the target-typed context menus and
  // the brief's menus name: text, picture, selection, table cell, page.
  const targetCommands = buildTargetCommands({
    report: (severity, message) =>
      problemsSink.publish(TARGET_DIAGNOSTIC_SOURCE, "target", [
        { severity, message, source: "target" },
      ]),
    clear: () => problemsSink.clear(TARGET_DIAGNOSTIC_SOURCE),
    // Direct Layout 22.15 — a refused fit is an operation's refusal: a
    // toast, and Activity and errors with its remedy and Retry.
    refuse: (report) => operationFeedbackOf(scope).report(report),
    role: () => instance.role.get(),
    addressOf: (id) => instance.services.objects.addressOfElement(id),
    tableCell: () => {
      const cell = currentTableSelection?.()?.cell ?? null;
      return cell
        ? {
            storyId: cell.storyId,
            tableId: cell.tableId,
            row: cell.row,
            col: cell.col,
          }
        : null;
    },
    selectTableCell: (cell, focus) => {
      const tables = currentTableSelection?.();
      if (!tables) return;
      const base: TableCellSelection = {
        ...cell,
        // Until the geometry answers: the panel works, the outline waits.
        pageId: "" as TableCellSelection["pageId"],
        frameBounds: null,
        cellRect: null,
      };
      tables.selectCell(base);
      // Select row, column or table: the range to its far corner.
      if (focus) tables.extendCell(focus);
      void client
        .elementGeometry([tableCellElementId(base)])
        .then(([item]) => {
          if (item?.pageId)
            tables.selectCell(
              { ...base, pageId: item.pageId, cellRect: cellAabb(item) },
              { refine: true },
            );
        })
        .catch(() => {
          /* the cell's outline waits; the cell is selected */
        });
    },
    replacePicture: async (paged, frame) => {
      await relinkFromPicker(paged as PagedEditor, frame);
    },
  });
  const releaseTemplateRule = templateAuthorFeature(
    registries.features,
    instance.role,
  );
  const cmdDisposables = [
    ...commands,
    ...aiCommands,
    ...clipboardCommands,
    ...svgCommands,
    // Editor ADR 288 — Asset Export.
    ...buildAssetExportCommands(),
    ...buildArtboardCommands(),
    // Editor ADR 1242 — the verbs every object answers.
    ...buildVerbCommands(),
    CANVAS_CONTEXT_MENU_COMMAND,
    SELECT_BELOW_COMMAND,
    SELECT_ABOVE_COMMAND,
    // Editor ADR 1233 — Object ▸ Add constraint….
    ADD_CONSTRAINT_COMMAND,
    ...objectCommands,
    ...pathfinderCommands,
    ...cornerCommands,
    ...textFormatCommands,
    ...referenceCommands,
    ...appearanceCommands,
    ...strokeDashCommands,
    ...insertCommands,
    ...starCommands,
    ...barcodeCommands,
    ...alignCommands,
    ...GLOBAL_LIGHT_COMMANDS,
    ...INSERT_TABLE_DIALOG_COMMANDS,
    // Editor ADR 309 — Object ▸ Effects ▸ <group> ▸ <effect>.
    ...buildEffectMenuCommands(),
    ...transformEachDialogCommands,
    ...createGuidesCommands,
    ...printCommands,
    ...packageCommands,
    ...publicationSetupCommands,
    ...reflectCommands,
    ...buildBatchCommands(),
    ...viewCommands,
    ...OPEN_AS_TEMPLATE_COMMANDS,
    SELECT_ALL_COMMAND,
    // The object tree and the selection cycle (editor ADR "An accessible
    // object tree").
    ...buildA11yCommands({
      showPanel: (id) => registries.commands.invoke(`paged.panel.show.${id}`),
    }),
    // ADR 303 — Find & Replace, Go to page.
    ...FIND_COMMANDS,
    // ADR 323 §4 — the typed core commands' menu / palette doors.
    ...buildCoreCommandEntries(),
    ...targetCommands,
    ...saveCopy,
  ].map((c) => registries.commands.register(c));
  const unregisterSaveDoors = registerSaveDoors(saveDoors, registries);
  const menuDisposables = hostMenuRows()
    // The profile keeps only the host menus its menu bar names. Whole-
    // menu removal falls out of this for free: MenuBar builds a top-level
    // menu only if at least one item carries that first path segment,
    // so dropping every `Layout/…` item removes the Layout menu — no
    // per-menu predicate needed, and none exists.
    .filter((m) => instance.surfaces.keepMenu(m))
    .map((m) => registries.menus.register(m));
  const keyDisposables = [
    ...APP_KEYBINDINGS,
    ...SELECT_ALL_KEYBINDINGS,
    ...FIND_KEYBINDINGS,
    ...CLIPBOARD_KEYBINDINGS,
    ...CANVAS_CONTEXT_MENU_KEYBINDINGS,
    ...OBJECT_KEYBINDINGS,
    ...INSERT_KEYBINDINGS,
    ...VIEW_KEYBINDINGS,
    ...TEXT_FORMAT_KEYBINDINGS,
    ...A11Y_KEYBINDINGS,
  ].map((k) => registries.keybindings.register(k));
  return () => {
    releaseTemplateRule();
    for (const d of cmdDisposables) d.dispose();
    for (const d of menuDisposables) d.dispose();
    for (const d of keyDisposables) d.dispose();
    unregisterSaveDoors();
  };
}
