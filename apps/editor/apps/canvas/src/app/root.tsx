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

// The editor's root: the CanvasClient's lifecycle, the shell it is handed
// to, and what mounts inside that shell.

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  PagedShell,
  caretContribution,
  createValueStore,
  contentGrabberContribution,
  hitMarkerContribution,
  hoverPreselectContribution,
  marqueeContribution,
  toolPreviewContribution,
  pluginOverlayLayersContribution,
  guideOverlayContribution,
  pageDecorationsContribution,
  isolationDimContribution,
  subContextContribution,
  marginBandContribution,
  marginGuidesContribution,
  frameEdgesContribution,
  baselineGridContribution,
  oversetMarkersContribution,
  hiddenCharactersContribution,
  proofSurfaceContribution,
  pathEditContribution,
  resizeHandlesContribution,
  rotateHandleContribution,
  selectionChromeContribution,
  snapLinesContribution,
  gridOverlayContribution,
  tableCellOverlayContribution,
  threadingPortsContribution,
  threadLinesContribution,
  dataMarkersContribution,
  issueMarkersContribution,
  previewTargetsContribution,
  commentPinsContribution,
  fetchDefaultFont,
  fetchDefaultFontFaces,
  standInFace,
  useCanvasClient,
  usePaged,
  useRegistries,
  type OverlayContribution,
  useEditorRoot,
  useOptionalTheme,
  documentSessionsOf,
} from "@paged-media/shell";
import { t, useStrings } from "@paged-media/strings";
import {
  CanvasClient,
  engineAnswers,
  setBeforePdfExport,
} from "@paged-media/client";
import { TOOL_OPTION_DEFAULTS } from "@paged-media/tools";
// Vite `?worker` import — constructs the render worker in THIS (app) module
// graph so Vite emits the worker chunk AND follows its transitive `?url` wasm
// import into a real `.wasm` asset. Passing only a worker URL across the
// @paged-media/client package boundary defeated Vite's static worker analysis:
// prod dist shipped a raw un-transpiled `worker.ts` and no wasm (audit D6/E8).
// See CanvasClientOptions for the full rationale.
import { storyRanges } from "../document/story-range";
import CanvasRenderWorker from "../worker/worker.ts?worker";
import { DEV_TOOLS } from "./build-flags";
import { settleForPdf } from "./prepare-document";
import type { BootGate } from "../plugins/plugin-bundle-loader";
import { HostPrompts } from "../plugins/host-prompts";
import { CoreCommandDialog } from "../commands/core-command-dialog";
import { FindReplaceDialog, GoToDialog } from "../find/find-ui";
import { GlobalLightDialog } from "../panels/appearance/global-light-dialog";
import { HelpSupportDialogs } from "../commands/app/help-support";
import { TextFormatState } from "../commands/text-format-state";
import { InsertTableDialog } from "../commands/insert/table-dialog";
import { ViewPreferencesDialog } from "../panels/view/view-preferences-dialog";
import { TransformEachDialog } from "../panels/geometry/transform-each-dialog";
import { CreateGuidesDialog } from "../panels/pages/create-guides-dialog";
import { ExportArtboardsHost } from "../asset-export/boards-host";
import { DeletePagesConfirmation } from "../commands/insert/delete-pages-confirm";
import { PackageDialog } from "./package/package-command";
import { PublicationSetupDialog } from "./publication-setup/publication-setup-command";
import { ApplyStyleChangesDialog } from "../style-review/redefine-style";
import { IdmlCopyDialog } from "./idml-copy";
import { BatchDialog } from "../panels/automation/batch-dialog";
import { OpenAsTemplateDialog } from "../panels/data/template/open-as-template-dialog";
import { TemplateNotice } from "../panels/data/template/template-notice";
import {
  CpuRenderingNotice,
  DesktopScreenNotice,
  ProfileNotice,
} from "./runtime-notices";
import { CanvasContextMenuHost } from "../commands/canvas-context-menu";
import { StarDialog } from "../panels/geometry/star-dialog";
import { BarcodeDialog } from "../panels/geometry/barcode-dialog";
import { ReflectDialog } from "../panels/geometry/reflect-dialog";
import { CanvasPanel } from "../panels/canvas/canvas-panel";
import { editorProblemsOf } from "../panels/review/problems-store";
import { AddConstraintDialog } from "../constraints/add-constraint";
// Direct Layout ST — the app's own Settings pages (the interface language).
import "../settings/language-page";
// Direct Layout PN-2 — Settings ▸ Models is the Models panel (22.12).
import "../settings/models-page";
// Direct Layout PN-2 — Settings ▸ History and storage sets the undo
// depth (22.07).
import "../panels/review/history-depth";
import {
  constraintGlyphsContribution,
  fixPreviewContribution,
} from "../constraints/overlay";
import { CompareDialog } from "../compare/compare-dialog";
import { setSideEngineFactory } from "../compare/side-engine";
import { OpenRecentDialog } from "../panels/review/open-recent-dialog";
import { ReplacePictureSheet } from "../commands/insert/replace-picture";
import { PlaygroundController } from "../playground/PlaygroundController";
import { SampleLink } from "../samples/SampleLink";
import { debugFlag } from "./debug-flags";
import { IframeScriptBridge } from "../playground/IframeScriptBridge";
import { ScreenCalibrationDialog } from "../panels/view/screen-calibration-command";
import { CorpusPicker } from "../ui/CorpusPicker";
import { templateFieldsContribution } from "../overlays/template-fields";
import { xrayOverlayContribution } from "../overlays/xray-overlay";
import { typographyOverlayContribution } from "../overlays/typography-overlay";
import { tabRulerContribution } from "../overlays/tab-ruler";
import { wrapContourContribution } from "../overlays/wrap-contour";
import { liveShapeHandlesContribution } from "../overlays/live-shape-handles";
import { useEditorInstance } from "./instance";
import { M } from "./main-messages";
import { CanvasAppIntegration } from "./integration/canvas-app-integration";
import { PluginBundles } from "./plugin-bundles";

// Default overlay contributions for the canvas app. Order is
// descriptive — actual paint order is determined by the
// contributions' `z` values inside OverlayHost.
const BUILT_IN_OVERLAYS: OverlayContribution[] = [
  pageDecorationsContribution,
  // WP4.6 — the isolation veil outside an entered edit context or group.
  isolationDimContribution,
  // Editor ADR 301 — a header, footer or note edited in place: the veil
  // around it and its bar.
  subContextContribution,
  // Editor ADR 300 — the markup margin band: a bundle's balloons (tracked
  // changes, comments) beside the pages while its context is active.
  marginBandContribution,
  // Template fields (docs/composable-editor.md §7.10): outlines, labels and a
  // picture's Replace button, for an author and a filler only.
  templateFieldsContribution,
  // Editor ADR "Editing aids and Proof view": the aids (each on its own
  // remembered toggle) and Proof view's surface; the overlay host shows
  // each by the toggles and the screen mode (shell editing-aids.ts).
  proofSurfaceContribution,
  baselineGridContribution,
  marginGuidesContribution,
  frameEdgesContribution,
  oversetMarkersContribution,
  // Engine ADR 1306 — the hidden characters, where the engine says they
  // stand.
  hiddenCharactersContribution,
  // Editor ADR 287 — View ▸ Show grid / Show pixel grid.
  gridOverlayContribution,
  // W2.8 — the INTERACTIVE guide overlay supersedes the read-only
  // `rulerGuidesContribution` in the editor: it seeds its mirror from
  // the same `DocumentHandle.rulerGuides` AND drives create/move/
  // delete. The static one stays in the shell barrel for the viewer.
  guideOverlayContribution,
  // The hit marker is a diagnostic of the hit-test path (a crosshair at
  // every click): `?debug=hits` only.
  ...(debugFlag("hits") ? [hitMarkerContribution] : []),
  selectionChromeContribution,
  resizeHandlesContribution,
  rotateHandleContribution,
  // Editor ADR 310 — the live-shape widgets (corners, sides, star, pie).
  liveShapeHandlesContribution,
  // W2.9 — text-frame threading ports on the selection chrome.
  threadingPortsContribution,
  // B4 — the story's route across the spread (View ▸ Show text
  // threads). Draws nothing and fetches nothing until toggled on.
  threadLinesContribution,
  // Editor ADR 291 — View ▸ Show data markers: the frames the data is
  // placed in, in their sync state. Reads nothing until toggled on.
  dataMarkersContribution,
  // Engine ADR 1055 — a pin for every comment thread that is not on text.
  commentPinsContribution,
  // Editor ADR 1223 — View ▸ Show issue markers: the publication's issues
  // where they stand. Draws nothing until toggled on.
  issueMarkersContribution,
  // Editor ADRs 1240, 1241 — what a previewed action or a proposed change
  // will touch. Draws nothing without a preview.
  previewTargetsContribution,
  // Editor ADR 1233 — the design constraints' glyphs (an editing aid) and
  // where a previewed fix would move things.
  constraintGlyphsContribution,
  fixPreviewContribution,
  // Editor ADRs 1237 and 1238 — View ▸ X-Ray (every item outlined by
  // what shapes it) and View ▸ Typography debugger (the selected story's
  // lines by how tightly they are set). Draw nothing until toggled on.
  xrayOverlayContribution,
  typographyOverlayContribution,
  // Direct Layout 17.14 — the Tabs panel's ruler above the text column;
  // draws nothing while no Tabs panel shows stops.
  tabRulerContribution,
  wrapContourContribution,
  // W3.A2 — selected table cell outline.
  tableCellOverlayContribution,
  contentGrabberContribution,
  pathEditContribution,
  marqueeContribution,
  // IC6 — hover preselection: what a click would select.
  hoverPreselectContribution,
  // W-20 — plugins' retained overlay layers, just below the tool preview.
  pluginOverlayLayersContribution,
  toolPreviewContribution,
  snapLinesContribution,
  caretContribution,
];

/**
 * ADR 222 — no document opens before the boot plugin bundles are active.
 *
 * The bundles are fetched after the shell mounts, so without this a fast
 * open (a test's direct `client.loadDocument`, a site-bridge document, the
 * solo boot artboard) could reach the worker before a bundle subscribed to
 * `document.onDidOpen` — and that bundle's container parts (a workbook, a
 * data session, draw recipes) would not be restored for the first document.
 * Every load path (File ▸ Open, importers via nativeDocument.open, File ▸
 * New, scripts) goes through these two methods, so this is the one gate.
 * The chunks download in parallel with the worker's wasm boot, so in
 * practice the wait is already over by the time a document is asked for.
 */
class GatedCanvasClient extends CanvasClient {
  readonly #boot: BootGate;

  constructor(
    boot: BootGate,
    options: ConstructorParameters<typeof CanvasClient>[0],
  ) {
    super(options);
    this.#boot = boot;
  }

  override async loadDocument(
    ...args: Parameters<CanvasClient["loadDocument"]>
  ): ReturnType<CanvasClient["loadDocument"]> {
    await this.#boot.settled();
    return super.loadDocument(...args);
  }

  override async newBlankDocument(
    ...args: Parameters<CanvasClient["newBlankDocument"]>
  ): ReturnType<CanvasClient["newBlankDocument"]> {
    await this.#boot.settled();
    return super.newBlankDocument(...args);
  }
}

/** Hands the mounted shell to the embedding API (`onShell`), once. */
function InstanceBridge() {
  const instance = useEditorInstance();
  const paged = usePaged();
  const registries = useRegistries();
  const client = useCanvasClient();
  const theme = useOptionalTheme();
  const setThemeMode = theme?.setTheme;
  const root = useEditorRoot();
  const handed = useRef(false);
  useEffect(() => {
    if (handed.current || !instance.onShell || !root) return;
    handed.current = true;
    instance.onShell({
      paged,
      registries,
      client,
      setThemeMode: (mode) => setThemeMode?.(mode),
      root,
    });
  }, [instance, paged, registries, client, setThemeMode, root]);
  return null;
}

/**
 * Root: owns the CanvasClient lifecycle and hands it to PagedShell.
 */
export function CanvasAppRoot() {
  const instance = useEditorInstance();
  const strings = useStrings();
  const role = useSyncExternalStore(
    instance.role.subscribe,
    instance.role.get,
    instance.role.get,
  );
  // The engine client is the effect's own: it starts a worker, so it is
  // made after the commit and disposed with the instance, and the render
  // reads it through a store the effect publishes to.
  const [clientStore] = useState(() =>
    createValueStore<CanvasClient | null>(null),
  );
  const client = useSyncExternalStore(
    clientStore.subscribe,
    clientStore.get,
    clientStore.get,
  );

  useEffect(() => {
    // SDK Phase 1 — `@paged-media/client` is framework-agnostic, so the
    // Worker is constructed HERE in the app's module graph. We hand the
    // client a `workerFactory` backed by Vite's `?worker` import (see the
    // top-of-file import): Vite then fully bundles the worker chunk and its
    // `?url` wasm asset, instead of opaquely copying a raw `.ts` URL across
    // the package boundary (the D6/E8 prod-dist bug).
    const c = new GatedCanvasClient(instance.services.boot, {
      workerFactory: () => {
        const w = new CanvasRenderWorker();
        // The first message, before the client's own: the worker boots
        // the engine from it (worker.ts `startInit`).
        if (instance.engineWasm)
          w.postMessage({ kind: "engineWasm", url: instance.engineWasm });
        return w;
      },
      // U5/A7 — the default-font invariant. Any document load that
      // reaches the client WITHOUT explicit font bytes (the plugin
      // native-document fallback, a direct `client.loadDocument` from
      // scripts/tests) still gets the editor's Inter, so text set in
      // fonts the document doesn't resolve renders through the default
      // instead of silently disappearing. The shell's own loaders pass
      // Inter explicitly and never hit this. Failure is LOUD: an
      // unfetchable default font is exactly the "blank text" precondition.
      defaultFontProvider: async () => {
        const bytes = await fetchDefaultFont();
        if (!bytes) {
          editorProblemsOf(instance.scope).publish(
            "paged.editor",
            "default-font",
            [
              {
                severity: "warning",
                message: t(M.defaultFontUnavailable),
                source: "fonts",
              },
            ],
          );
        }
        return bytes;
      },
      // Inter's italic beside the roman default face: registered after
      // every load, so Inter Italic runs set in a slanted face.
      defaultFontFaces: fetchDefaultFontFaces,
      standInFace,
    });
    instance.services.willSave.followEngine(() => engineAnswers(c));
    setBeforePdfExport(c, async (asked) => {
      // Another open document's work went in when it left the screen.
      const shown = documentSessionsOf(instance.scope).snapshot().active;
      if (asked.openDocument === shown.client?.openDocument)
        await settleForPdf(instance.scope, instance.services.willSave);
    });
    clientStore.set(c);
    instance.onClient?.(c);
    // Editor ADRs 1234 and 1235 — a second engine on the same worker build
    // and default fonts, for reading a checkpoint's or a variant's state
    // without touching the open document. Made per use, disposed after.
    setSideEngineFactory(
      instance.scope,
      () =>
        new CanvasClient({
          workerFactory: () => {
            const w = new CanvasRenderWorker();
            if (instance.engineWasm)
              w.postMessage({ kind: "engineWasm", url: instance.engineWasm });
            return w;
          },
          defaultFontProvider: fetchDefaultFont,
          defaultFontFaces: fetchDefaultFontFaces,
          standInFace,
        }),
    );
    return () => {
      setSideEngineFactory(instance.scope, null);
      c.dispose();
      clientStore.set(null);
    };
  }, [instance, clientStore]);

  if (!client) {
    return (
      <div
        style={{
          fontFamily:
            'system-ui, -apple-system, "Segoe UI", Roboto, Oxygen, Ubuntu, sans-serif',
          padding: 16,
        }}
      >
        {strings.t(M.initialising)}
      </div>
    );
  }

  return (
    <PagedShell
      client={client}
      panels={instance.surfaces.panels}
      overlays={BUILT_IN_OVERLAYS}
      tools={instance.surfaces.tools}
      toolOptionDefaults={TOOL_OPTION_DEFAULTS}
      modes={instance.surfaces.modes}
      canvasComponent={CanvasPanel}
      // The corpus picker is an Envato IDML-pack browser — DTP
      // furniture with no meaning in a drawing app — of the dev server:
      // an embedding host is never asked for its list.
      headerExtras={
        instance.surfaces.plain && instance.devTools && DEV_TOOLS ? (
          <CorpusPicker />
        ) : null
      }
      // A template opened as a document says so and offers "Edit
      // template" (ADR 293); a URL profile that names no preset, a canvas
      // drawn on the CPU and a desktop editor on a phone say so too
      // (runtime-notices.tsx).
      notices={
        <>
          <TemplateNotice />
          <ProfileNotice problems={instance.problems} />
          <CpuRenderingNotice />
          <DesktopScreenNotice />
        </>
      }
      initialMode={instance.surfaces.initialMode}
      initialDocumentSizePt={instance.surfaces.initialDocumentSizePt}
      regions={instance.profile.regions}
      canvasFurniture={instance.profile.canvas}
      compactLayout={instance.profile.compact}
      features={instance.profile.features}
      application={instance.profile.application}
      sessionPolicy={{ role, overrides: [...instance.overrides] }}
      onSessionRoleChange={instance.role.set}
      bindingProviders={instance.services.bindingProviders}
      objectModel={instance.services.objects.model}
      storyRanges={storyRanges}
      scope={instance.scope}
      ownsPage={instance.ownsPage}
      guardUnload={instance.guardUnload}
    >
      <CanvasAppIntegration />
      <InstanceBridge />
      <CanvasContextMenuHost />
      <PluginBundles />
      <HostPrompts services={instance.services} />
      <CoreCommandDialog />
      <GlobalLightDialog />
      <HelpSupportDialogs />
      <TextFormatState />
      <InsertTableDialog />
      <ViewPreferencesDialog />
      {/* UX audit F-06 — File ▸ Open recent… */}
      <OpenRecentDialog />
      {/* Direct Layout 13.09 — a dropped picture over one asks first. */}
      <ReplacePictureSheet />
      {/* Editor ADR 1233 — Object ▸ Add constraint… */}
      <AddConstraintDialog />
      {/* Editor ADRs 1234 and 1235 — a checkpoint's preview, a comparison. */}
      <CompareDialog />
      <ScreenCalibrationDialog />
      <TransformEachDialog />
      <CreateGuidesDialog />
      {/* The brief's 08.06 — Layout ▸ Delete pages… */}
      <DeletePagesConfirmation />
      <ExportArtboardsHost />
      <PackageDialog />
      <PublicationSetupDialog />
      <ApplyStyleChangesDialog />
      <IdmlCopyDialog />
      <ReflectDialog />
      <StarDialog />
      <BarcodeDialog />
      <BatchDialog />
      <OpenAsTemplateDialog />
      <FindReplaceDialog />
      <GoToDialog />
      {/* The live-demo playground UI and the docs' iframe scripting bridge:
          the page entry's tools (they drive the page's `__canvas`), only in
          the dev, e2e and `demo` builds, only when the URL asks (they render
          null otherwise). */}
      {instance.devTools && DEV_TOOLS && <PlaygroundController />}
      {instance.devTools && DEV_TOOLS && <IframeScriptBridge />}
      {/* Editor ADR 1243 — `?sample=<id>` opens a sample document. */}
      {instance.devTools && <SampleLink />}
    </PagedShell>
  );
}
