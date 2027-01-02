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

import { useEffect, useEffectEvent, useLayoutEffect, useRef } from "react";
import {
  setActionsDoor,
  setCommentAnchorLookup,
  documentIdOf,
  documentRecordOf,
  editorOnScreen,
  editorShown,
  loadDocumentFile,
  mintBlankDocument,
  onEachDocument,
  openDocumentIn,
  importsForKind,
  takePendingImportSource,
  usePaged,
  useRegistries,
  useEditContextStack,
  useEditContextEntry,
  SchemaPanelRenderer,
  CatalogRegistryProvider,
  type ShellSchemaPanelRendererProps,
  notifySinkOf,
} from "@paged-media/shell";
import { loadBundle, mlObjectModel } from "@paged-media/plugin-sdk";
import { createEditorMlService } from "../ml/create-editor-ml";
import { browserPngCodec } from "../ml/png-codec";
import { setMlService } from "../ml/scope";
import type {
  NewDocumentPages,
  SchemaPanelRenderer as SchemaPanelRendererType,
} from "@paged-media/plugin-api";
import { journal, notePluginLoaded } from "../document/journal-sink";
import { createGuardedLoader } from "../plugins/plugin-load-guard";
import { answerScriptData } from "../document/script-data";
import { createBundleActivator } from "../plugins/plugin-bundle-loader";
import { createOpenDocuments } from "../plugins/plugin-open-documents";
import { pluginFailures } from "../plugins/plugin-failure";
import {
  createEditorHostOptions,
  hostOptionsForPlugin,
} from "../plugins/plugin-host-options";
import moduleManifest from "virtual:paged-modules";
// K-3 — the paged.image decode worker module, resolved as a served URL
// through Vite's `?worker&url` (a bundled, COOP/COEP-served chunk). The
// editor maps the bundle's DECLARED module path ("workers/decode.js") to
// this URL; the bundle can spawn only what the editor knows it ships.
// @ts-ignore — `?worker&url` is a Vite affordance (string URL).
import imageDecodeWorkerUrl from "@paged-media/image/decode-worker?worker&url";
// The paged.draw Image Trace worker, the same way. The bundle asks
// `host.workers` for "workers/trace.js" (`TRACE_WORKER_MODULE`); without
// a resolver for ITS plugin id the spawn is refused by name and the
// trace falls back to the calling thread — the UI thread, for anything
// from a third of a second to most of a minute on a noisy photograph.
// @ts-ignore — `?worker&url` is a Vite affordance (string URL).
import drawTraceWorkerUrl from "@paged-media/draw/trace-worker?worker&url";
import {
  STYLE_OPTIONS_PANEL,
  targetStyleOptions,
} from "../panels/styles/style-options-target";
import { installSourceReveal } from "../panels/inspector/source-reveal";
import { createEditorNativeDocumentBackend } from "../plugins/plugin-native-document";
import { CodeEditor } from "@paged-media/ui";
import { HostColorPicker } from "../plugins/plugin-color-picker";
import { HostNumericField } from "../plugins/plugin-numeric-field";
import {
  HostCheckbox,
  HostSelect,
  HostSlider,
} from "../plugins/plugin-field-widgets";
import {
  ObjectPropertyField,
  ObjectPropertyFrame,
  setRegisteredActionsSource,
  setDataDoorSource,
  setDataDropHandler,
} from "@paged-media/shell";
import { placeDropped } from "../document/data-drop";
import { cockpitActionsOf } from "@paged-media/shell";
import { requestListFocus } from "@paged-media/shell/state/list-focus";
import { referenceTypedCommands } from "@paged-media/helpers";
import { referenceDoorOf } from "../commands/reference-commands";
import { appCatalogRegistry } from "../panels/catalog-registry";
import { noteModuleContexts } from "../panels/output/export-center/sources";
import { problemsOf } from "../panels/review/problems-store";
import { exitEditContextAsked } from "./exit-edit-context";
import { useEditorInstance } from "./instance";
import { printAndSay } from "./print-pdf";

// W3.1 — the schema-panel renderer the host injects. The shell renderer
// walks a `PanelSchema` through the catalog's `CompositionRenderer`,
// which needs the app's `CatalogRegistryProvider` in scope (the same
// provider the editor's own composition panels mount). Wrap it here at
// the app boundary (apps/canvas owns `appCatalogRegistry`).
function HostSchemaPanelRenderer(props: ShellSchemaPanelRendererProps) {
  return (
    <CatalogRegistryProvider registry={appCatalogRegistry()}>
      <SchemaPanelRenderer {...props} />
    </CatalogRegistryProvider>
  );
}

// Compat assertion (same discipline as plugin-api-compat.ts): the
// injected renderer must satisfy the plugin-api contract type. A drift
// on either side fails THIS typecheck at the injection seam, never a
// plugin author's build.
type _AssertSchemaRenderer =
  typeof HostSchemaPanelRenderer extends SchemaPanelRendererType ? true : never;
const _schemaRendererCompat: _AssertSchemaRenderer = true;
void _schemaRendererCompat;

/**
 * plugin-draw D3 — load first-party plugin bundles through the public
 * SDK surface (`@paged-media/plugin-sdk`). One `loadBundle` call per
 * bundle; the returned handle's dispose unregisters every
 * contribution (tools, activation commands, guarded shortcuts), so
 * removing this component removes the plugins cleanly — the
 * platform-honesty smoke test. Side-effect-only child of PagedShell
 * (the CanvasAppIntegration pattern). The thunk resolves the LIVE
 * editor handle per call (the command-registry idiom), so bundle
 * handlers never close over a stale snapshot.
 */

/** The load's progress goes nowhere: an importer says its own. */
const SILENT = { setStatus: () => {}, pushWarning: () => {} };

/** `bytes` in a fresh (non-shared) buffer: a plugin's may be backed by
 *  shared memory, which is no valid BlobPart. */
function ownBytes(bytes: Uint8Array): ArrayBuffer {
  const own = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(own).set(bytes);
  return own;
}

export function PluginBundles() {
  const { surfaces, scope, services, hostServices } = useEditorInstance();
  const hostHasModels = hostServices.models === true;
  const paged = usePaged();
  const registries = useRegistries();
  // ADR 323 — the editor's object registry's core seam reads this editor.
  services.objects.setEditor(paged);
  // v66 — `host.shell.enterEditContext`: the same entry the double-click
  // takes, by type (its closure tracks the registries and client).
  const { enterContextByType } = useEditContextEntry();
  // The mount-once effect below hands out closures that read the live
  // editor handle and entry through these refs, each
  // written after its render commits (ADR 229).
  const pagedRef = useRef(paged);
  const enterContextRef = useRef(enterContextByType);
  useLayoutEffect(() => {
    pagedRef.current = paged;
    enterContextRef.current = enterContextByType;
  });
  // Extensions ADR 334 — `host.shell.exitEditContext`: leave the ACTIVE
  // context when it is of `type` (commit or cancel first). The live stack
  // through an effect event, as the undo routing reads it.
  const exitStack = useEditContextStack();
  const liveExitStack = useEffectEvent(() => exitStack);
  // A field's inherited value shows its style's definition (Direct Layout
  // ch32 "Inherited").
  useEffect(() => installSourceReveal(scope), [scope]);
  useEffect(() => {
    const {
      bindingProviders,
      boot,
      bundles,
      consent: editorConsent,
      documentIdentity,
      documents: editorDocuments,
      objects,
      pages,
      secrets: editorSecrets,
      willSave,
    } = services;
    const problemsSink = problemsOf(scope);
    // What the bundles' doors address: the document on screen, from the
    // moment it is (React draws the switch a little later).
    const shownEditor = () => pagedRef.current && editorShown(pagedRef.current);
    // Shell actions the host APP owns (the panel
    // placement) — injected so the SDK's adapter stays a pure
    // function over the editor handle.
    // D-03 (paged.data §11): the network-consent door. Injecting `consent`
    // flips supports("network.consent@1") true and makes the per-origin gate
    // live; absent it the door denies every origin. The OUTER wall is the CSP
    // connect-src (vite.config.ts + _headers). Today every bundle declares
    // `network: false`, so the door is dormant but correctly wired for the
    // first bundle that asks (paged.data's remote adapter, M1).
    const consent = editorConsent.backend;
    const detachIdentity = documentIdentity.attach(() => documentIdOf(scope));
    // D-11 (rfc-credential-store): the reference-only credential store behind
    // host.secrets — lets a bundle (paged.data's authenticated DB-attach /
    // remote sources) have the host HOLD a credential by ref. set/exists/forget
    // only; NO get (secret bytes never return to the plugin; the host injects
    // them at the attach door). Injecting `secrets` flips supports("secrets@1")
    // true; the SDK door owns the capability gate + namespacing. The backing
    // tiers honestly: WebCrypto-wrapped IndexedDB with a user passphrase (the
    // weaker pure-web tier), else session-only in-memory (refs die with the
    // tab). `set` PROMPTS via <SecretPromptDialog> — "via host UI only".
    const secrets = editorSecrets.backend;
    // ADR-022 Phase 3: the whole-native-document door behind
    // host.nativeDocument — lets an import/export plugin (paged.publish, the
    // IDML adapter) read the core native parts (document.pgm / document.pgd)
    // and REPLACE the active document by loading native bytes it produced
    // (an importer's output), through the live engine client. Injecting it
    // flips supports("document.readNative@1"/"…openNative@1") true; the SDK
    // door owns the readNative/openNative capability gates. Absent it the
    // door answers honest null/[]/reject.
    // The full document-open orchestration (loadDocumentFile: load with the
    // default font, setHandle, snapshot) — the SAME flow File▸Open runs — so an
    // importer-opened native document actually renders. Mirrors PagedShell's
    // own drop handler; status/warnings go to the plugin's own log, so they no-op.
    const openBytes = async (bytes: Uint8Array, name: string) => {
      const editor = shownEditor();
      if (!editor) return;
      // U14 — `nativeDocument.open(bytes)` carries no file name, so the
      // backend hands a generic one ("Imported document"); the shell
      // parked the REAL picked/dropped file name when it dispatched the
      // import. Single-shot take: only an importer that actually opens
      // consumes it.
      const sourceFileName = takePendingImportSource(scope) ?? name;
      const ofKind = importsForKind(scope);
      const opened = await openDocumentIn(
        editor,
        (target) =>
          loadDocumentFile(
            target.client,
            new File([ownBytes(bytes)], sourceFileName),
            target.callbacks(SILENT, { remember: !ofKind }),
          ),
        // The importer goes on building the document through doors that
        // address the one on screen: this one, from here.
        { now: true },
      );
      // UXI-FIL-001 — a load that did not land is a failure the importer
      // must hear (it says so through `host.notify`), not an open: the
      // loader kept the open document and listed the failure in Problems
      // (editor ADR 1219).
      if (!opened.landed)
        throw new Error(`${sourceFileName} could not be opened`);
      // What the importer reads next through the editor's own handle (the
      // page count, the selection) is this document's.
      await editorOnScreen(editor);
    };
    const makeBlank = async ({ size, count, margin = 0 }: NewDocumentPages) => {
      const editor = shownEditor();
      if (!editor) return;
      const made = await mintBlankDocument(
        editor,
        size,
        SILENT,
        {
          pages: count,
          setup: { margins: [margin, margin, margin, margin] },
        },
        { now: true },
      );
      if (!made) throw new Error("the new document could not be made");
      await editorOnScreen(editor);
    };
    const nativeDocument = createEditorNativeDocumentBackend(
      scope,
      () => shownEditor()?.client ?? null,
      openBytes,
      makeBlank,
    );
    // D-26 — the same File > Open orchestration for a plugin-built document,
    // but strict: it resolves the handle (the door answers its page ids) and
    // THROWS when the bytes do not load (loadDocumentFile reports a failure
    // through setStatus only). It never consumes the parked import name;
    // the name is the one the plugin asked for.
    const detachDocuments = editorDocuments.attach({
      getClient: () => shownEditor()?.client ?? null,
      openBytes: async (bytes, name) => {
        const editor = shownEditor();
        if (!editor)
          throw new Error("no engine client to open the document in");
        let failure: string | null = null;
        // `.paged` is appended so the loader's extension strip leaves the
        // asked-for name whole ("Catalog v1.2" keeps its ".2").
        const opened = await openDocumentIn(editor, (target) =>
          loadDocumentFile(
            target.client,
            new File([ownBytes(bytes)], `${name}.paged`),
            target.callbacks({
              setStatus: (status) => {
                if (status.startsWith("load failed")) failure = status;
              },
              pushWarning: () => {},
            }),
          ),
        );
        const handle = documentRecordOf(opened.scope).handle();
        if (failure || !opened.landed || !handle)
          throw new Error(failure ?? "the document did not load");
        return handle;
      },
    });
    const documents = editorDocuments.backend;
    // The options every bundle host gets (`./plugin-host-options.ts`, where
    // the BundleHost contract tests build the same object).
    const openDocuments = createOpenDocuments(
      scope,
      () => pagedRef.current,
      willSave,
    );
    objects.followShown(shownEditor);
    // The object registry's answers are the document's: before a bundle
    // hears of another one, it reads that one's.
    openDocuments.backend.onDidChange(() =>
      objects.registry.core?.invalidate(),
    );
    const hostOptions = createEditorHostOptions({
      getEditor: shownEditor,
      openDocuments: openDocuments.backend,
      panels: cockpitActionsOf(scope),
      panelTarget: (panelId, target) => {
        if (panelId === STYLE_OPTIONS_PANEL) targetStyleOptions(scope, target);
      },
      // Extensions ADR 348 amendment 4: the list row the focus returns to.
      panelFocus: (panelId, focus) => requestListFocus(scope, panelId, focus),
      enterEditContext: (type, elementId, options) =>
        enterContextRef.current(type, elementId, options),
      exitEditContext: (type, opts) =>
        exitEditContextAsked(scope, () => liveExitStack(), type, opts),
      printPdf: (pdf) => printAndSay(scope, pdf),
      widgets: {
        CodeEditor,
        ColorPicker: HostColorPicker,
        NumericField: HostNumericField,
        Checkbox: HostCheckbox,
        Select: HostSelect,
        Slider: HostSlider,
        PropertyField: ObjectPropertyField,
        PropertyFrame: ObjectPropertyFrame,
      },
      schemaPanelRenderer: HostSchemaPanelRenderer as SchemaPanelRendererType,
      workerResolvers: {
        "media.paged.image": (module) =>
          module === "workers/decode.js" ? imageDecodeWorkerUrl : null,
        "media.paged.draw": (module) =>
          module === "workers/trace.js" ? drawTraceWorkerUrl : null,
      },
      moduleManifest,
      origin: window.location.origin,
      consent,
      secrets,
      documents,
      nativeDocument,
      bindingProviders,
      willSave,
      objects: objects.registry,
      diagnosticsSink: problemsSink,
      notifySink: notifySinkOf(scope),
      pages,
    });
    // Editor ADR 1240 — the user's recorded actions on the `actions@1`
    // door every bundle host shares.
    if (hostOptions.shared.actions)
      setActionsDoor(scope, hostOptions.shared.actions);
    // Editor ADRs 291, 292: the Data panel and the bind popover read the
    // document's data from the same shared backend the bundles meet at.
    const dataBackend = hostOptions.shared.data;
    // Engine ADR 1014, amendment 2: a script's `paged.data.*` reads the same
    // backend, through the worker's blocking bridge: each open document's
    // own, while it is on screen (the backend holds that one's data).
    const offScriptData = dataBackend
      ? onEachDocument(scope, ({ client }) => {
          client.setScriptData((method, args) =>
            answerScriptData(
              shownEditor()?.client === client
                ? (dataBackend.current()?.service ?? null)
                : null,
              method,
              args,
            ),
          );
          return () => client.setScriptData(null);
        })
      : null;
    if (dataBackend) {
      setDataDoorSource(scope, dataBackend);
      // Editor ADR 291: a field, a table or a record dropped on the document
      // is placed there; a refusal (no frame under it, a line, a design
      // without a <<field>>) reaches Problems.
      setDataDropHandler(scope, (drag, at) => {
        const paged = shownEditor();
        if (!paged) return;
        void placeDropped(
          paged,
          dataBackend.current()?.service ?? null,
          drag,
          at,
        ).then((r) =>
          problemsSink.publish(
            "media.paged.data",
            "drag-to-place",
            "error" in r
              ? [
                  {
                    severity: "warning",
                    message: r.error,
                    source: "drag-to-place",
                  },
                ]
              : [],
          ),
        );
      });
    }
    // Editor ADR 291: the picture column picker lists the actions every
    // bundle registers into the one shared registry.
    if (hostOptions.shared.actions)
      setRegisteredActionsSource(scope, hostOptions.shared.actions);
    // Extensions ADR 1101: the comment pins ask the registry where a module's
    // address (a sheet's cell) points.
    if (hostOptions.shared.commentAnchors)
      setCommentAnchorLookup(scope, hostOptions.shared.commentAnchors);
    // Editor ADR 290: the ML service registers its providers into the ML
    // backend every bundle shares (ml.*@1), Settings ▸ Models reads it, and
    // scripts reach generation through paged.ml.generate / paged.ml.edit.
    const mlBackend = hostOptions.shared.ml;
    const mlService = mlBackend
      ? createEditorMlService(mlBackend, scope, {
          host: hostHasModels,
        })
      : null;
    const mlCommands = mlBackend
      ? objects.registry.register({
          plugin: "paged.ml",
          model: mlObjectModel(mlBackend, browserPngCodec),
        })
      : null;
    if (mlService) {
      setMlService(scope, mlService);
      void mlService.start();
    }
    // P2 — the reference inserts as typed commands: scripts, the CLI and
    // paged.doc's References dialogs call `paged.insert.footnote` & co.
    const referenceTypedCommandsHandle = objects.registry.register({
      plugin: "paged.insert",
      model: {
        kinds: [],
        commands: referenceTypedCommands(
          referenceDoorOf({
            client: {
              send: (m) => shownEditor()!.client.send(m),
              mutate: (m) => shownEditor()!.client.mutate(m),
            },
            getSelection: () =>
              shownEditor()?.contentSelection.contentSelection ?? null,
          }),
        ) as never,
      },
    });
    const hostOptionsFor = (pluginId: string) =>
      hostOptionsForPlugin(hostOptions.shared, pluginId);
    // One bundle's activation failure must not take the seven after it down.
    // The guard lives in `plugin-load-guard.ts` so its FAILURE path is
    // unit-testable without a browser.
    const load = (bundle: Parameters<typeof loadBundle>[1]) => {
      noteModuleContexts(scope, bundle.manifest);
      return loadBundle(
        shownEditor,
        bundle,
        hostOptionsFor(bundle.manifest.id),
      );
    };
    const loadGuarded = createGuardedLoader({
      load,
      record: (entry) => journal.record(entry),
      notePlugin: notePluginLoaded,
      publishProblem: pluginFailures(scope),
    });
    // The profile's bundles only (a solo preset names ONE). Filtering
    // here (rather than after registration) means the others never
    // activate at all, so their panels, tools, menus, importers and edit
    // contexts are never registered and nothing has to un-register them —
    // and, since the bundles are dynamic imports (ADR 222), their chunks
    // are never fetched either.
    const activator = createBundleActivator({
      entries: surfaces.bundles,
      activate: loadGuarded,
      record: (entry) => journal.record(entry),
      publishProblem: pluginFailures(scope),
      importers: registries.importers,
    });
    const release = bundles.attach({
      activator,
      hostOptions,
      // Load a bundle through the SAME loader and host options every real
      // bundle gets: the page entry's `__loadTestBundle` (a journey
      // exercises a plugin door end to end without a published plugin).
      loadBundle: load,
    });
    // Non-blocking: the shell is already mounted and painting. Document
    // loads wait for this (the gated client in CanvasAppRoot).
    void activator.boot().then(() => {
      if (bundles.activator() === activator) boot.markSettled();
    });
    return () => {
      activator.dispose();
      release();
      detachDocuments();
      detachIdentity();
      offScriptData?.();
      openDocuments.dispose();
      objects.followShown(null);
      setMlService(scope, null);
      mlService?.dispose();
      mlCommands?.dispose();
      referenceTypedCommandsHandle.dispose();
    };
    // Mount-once by design; the ref keeps the handle live. The services
    // are the instance's and the registries the shell's, fixed for the
    // editor's lifetime.
  }, [surfaces.bundles, services, scope, registries, hostHasModels]);
  return null;
}
