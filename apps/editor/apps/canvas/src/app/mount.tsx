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

// First: the Trusted Types default policy, before anything starts a worker.
import "../boot/install-trusted-types";
// The app's translations, registered before anything shows a word.
import "./strings";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import {
  admitAiService,
  withholdAiService,
  setApplication,
  setLibrary,
  setChromeStorageScope,
  recoveryCloseFor,
  resolveProfile,
  type EditorProfile,
} from "@paged-media/shell";
import {
  StringsProvider,
  createStrings,
  setActiveStrings,
  type Strings,
} from "@paged-media/strings";
import "@paged-media/shell/styles/globals.css";
import { CanvasClient } from "@paged-media/client";
import LibraryWorker from "../document/library-worker.ts?worker";
import { connectLibrary } from "@paged-media/repository";
import { startRecovery } from "./recovery-start";
import { profileFromSearch } from "../profiles/from-url";
import { hostProfile } from "../profiles/refuse";
import { registeredSurfaces } from "./registered-surfaces";
import { HostColorPicker } from "../plugins/plugin-color-picker";
import { setHostColorPicker } from "@paged-media/panel-kit";
import { editorIdAliases } from "./id-deprecations";
import {
  createEditorScope,
  migrateProfileIds,
  memoryStorage,
  flagCodec,
  setEditorStorage,
  storedSetting,
  type EditorScope,
  type IdDeprecation,
  type StorageAdapter,
} from "@paged-media/shell";
import { assertCrossOriginIsolated } from "../boot/cross-origin-isolation-check";
import { markStartDecided } from "../document/session-continuity";
import {
  EditorInstanceProvider,
  createEditorServices,
  createRoleStore,
  type ShellAccess,
  type EditorInstance,
  type HostActions,
  type HostServices,
} from "./instance";
import { PAGED_FILE_PRESETS, PRESETS } from "../profiles/presets";
import {
  hostPermissions,
  permissionDenials,
  permissionOverrides,
  type EditorPermissions,
} from "../embed/permissions";
import { CanvasAppRoot } from "./root";

// The editor's panels and the built-ins' sections share one colour input
// (panel-kit's `ColorInput`); in the editor it opens the host mixer.
setHostColorPicker(HostColorPicker);

// ── THE EDITOR PROFILE ───────────────────────────────────────────────
//
// Resolved ONCE PER MOUNT, before anything renders (docs/composable-editor.md
// §5; solo mode is the preset `solo:<name>`, ADR 213), and handed down in an
// EditorInstance (plan task E1).
//
// NOT recomputed in render: `PagedShell` registers panels in an effect whose
// deps include the `panels` array and whose ref guard resets on cleanup, so a
// NEW ARRAY IDENTITY disposes ~55 panels and re-registers them. One instance
// per mount keeps every list's identity for the editor's lifetime.
//
// Resolution is TOTAL: an unknown preset resolves to the ordinary editor and
// reports a problem. A host's profile (`options.profile`) is refused when it
// names no preset (editor ADR 274, amendment of 2026-12-17); the URL's stays
// lenient and the editor says so in its notice strip.

/** How a host mounts an editor (concept §8.1). */
export interface MountOptions {
  /** A preset id (`template-fill`) or a profile; else the URL's. One that
   *  extends no preset throws an `EditorError` of code `unknownProfile`. */
  profile?: string | EditorProfile;
  /** The query string a URL-configured editor reads (`?profile=`, `?solo=`). */
  search?: string;
  /** The deprecated menu ids a host's profile and feature set may name
   *  (`loadMenuDeprecations`); without them an old menu id is not read as
   *  its replacement. `createEditor` loads them; the page entry names no
   *  menu id. */
  menuDeprecations?: readonly IdDeprecation[];
  /** What the host decides: save, submit, close, back, restart. */
  actions?: HostActions;
  /** What the customer may do beyond filling the document (editor ADR
   *  1253): a permission set to false is withheld at every door. In an
   *  embedded customer's preset `open` is (`hostPermissions`). */
  permissions?: EditorPermissions;
  /** The services the page's origin offers (`HostServices`). Absent, the
   *  page is the editor's own and both are asked for; an embedding host's
   *  origin is asked only for what it names. */
  services?: HostServices;
  /** Start the local document library (OPFS). Default: the plain editor only. */
  library?: boolean;
  /** Keep a recovery journal of unsaved work (OPFS; editor ADR 1204) and
   *  offer a crashed session's work back at the next start. Default: as
   *  `library`. */
  recovery?: boolean;
  /** Called once the editor's client exists. */
  onClient?: (client: CanvasClient) => void;
  /** Called once the shell is mounted (the embedding API's handle). */
  onShell?: (shell: ShellAccess) => void;
  /** The words the editor shows (a locale's catalogue); else English. */
  strings?: Strings;
  /** Whose files an application keeps (editor ADR 1266): its own, or
   *  `.paged`. Default: its own where the editor is the page, `.paged` in an
   *  embedding host, which stores those today. */
  files?: "paged" | "application";
  /** Where the engine's wasm is served; else this build's own asset. */
  engineWasm?: string;
  /** The page's dev and demo tools: the live-demo playground and the docs'
   *  iframe scripting bridge, which drive the page's `__canvas`. The page
   *  entry's (entry.tsx); an embedded editor has none. */
  devTools?: boolean;
  /** The editor is the page (the page entry): keys typed with nothing
   *  focused are its from the start. Default false: an embedded editor
   *  takes the keyboard once it is pointed at or focused, and keys typed
   *  in the host's own elements stay the host's. */
  ownsPage?: boolean;
  /** Ask before the page unloads with unsaved edits (`beforeunload`).
   *  Default false: the page is the host's, and so is that question. The
   *  page entry asks. */
  guardUnload?: boolean;
  /** Where the editor keeps its settings (theme, workflow mode, dock tabs,
   *  palette recents, export options, remembered grants): an adapter with
   *  Web Storage's getItem / setItem / removeItem, `localStorage` itself
   *  for the page entry. Default: memory, for this editor's lifetime, so
   *  an embedded editor never touches its host's origin storage unasked. */
  storage?: StorageAdapter;
}

export function createEditorInstance(
  options: MountOptions = {},
): EditorInstance {
  // The editor's own stores, and its services over them.
  const scope = createEditorScope();
  // PM-0013, amendment 2: old ids keep working (id-deprecations.ts).
  const idAliases = editorIdAliases(scope, options.menuDeprecations);
  // A host's profile must resolve: an unknown preset would start the full
  // editor, and a role that is none the preset's (profiles/refuse.ts). A
  // development URL stays lenient and says so (ProfileNotice).
  const host =
    options.profile === undefined ? null : hostProfile(options.profile);
  // A host stores `.paged` until it asks for the application's own files.
  const pagedFiles =
    (options.files ?? (options.ownsPage ? "application" : "paged")) === "paged";
  const resolved = host
    ? resolveProfile(
        migrateProfileIds(host.profile, idAliases),
        pagedFiles ? PAGED_FILE_PRESETS : PRESETS,
      )
    : profileFromSearch(options.search ?? "");
  const profile = resolved.profile;
  // Namespace the chrome's localStorage before the first read. A solo
  // preset runs under the mode id "design", and `paged.layout.v2` is keyed
  // BY MODE ID — unscoped, solo and the ordinary editor would overwrite
  // each other's docks.
  setChromeStorageScope(scope, profile.storageScope);
  setEditorStorage(scope, options.storage ?? memoryStorage());
  // ALLOW-LIST: a profile names what it SHOWS, so a host panel added later
  // is absent from a preset until someone puts it there deliberately
  // (`scripts/profile-presets-guard.mjs` catches a renamed id).
  // Editor ADR 207, amendment of 2026-12-17: the developer panels and the
  // panels without an engine behind them are registered only in a
  // development build's page entry (or with `?debug=panels`), and only
  // under a profile that permits them (the brief's §23).
  const surfaces = registeredSurfaces(profile, options.devTools === true);
  const services = createEditorServices(scope);
  setApplication(scope, profile.application, {
    pagedFiles,
    ready: () => services.boot.settled(),
  });
  const problems = [
    ...(host?.problems ?? []),
    ...resolved.problems,
    ...surfaces.problems,
  ];
  for (const problem of problems) {
    console.warn(`[editor profile] ${problem.path}: ${problem.message}`);
  }
  return {
    profile,
    surfaces,
    actions: options.actions ?? {},
    denials: permissionDenials(
      options.ownsPage === true
        ? options.permissions
        : hostPermissions(profile.chain, options.permissions),
    ).denials,
    overrides: permissionOverrides(options.permissions),
    hostServices: options.services ?? { assistant: true, models: true },
    problems,
    onClient: options.onClient,
    onShell: options.onShell,
    role: createRoleStore(profile.role),
    devTools: options.devTools === true,
    ownsPage: options.ownsPage === true,
    guardUnload: options.guardUnload === true,
    scope,
    services,
    idAliases,
    ...(options.engineWasm ? { engineWasm: options.engineWasm } : {}),
  };
}

// ADR 180 — the local library (every document a repository in the
// origin-private file system). Optional: without OPFS, or with
// `paged.library` = "off" in the editor's storage (the page's
// `localStorage` for the page entry), the editor runs exactly as before.
// Storage blocked: on, the library needs it no more than the check does.
export const LIBRARY_SETTING = storedSetting<boolean>(
  "paged.library",
  true,
  undefined,
  { codec: flagCodec("on", "off") },
);

function startLibrary(scope: EditorScope): void {
  if (!LIBRARY_SETTING.read(scope)) return;
  const storage = navigator.storage as StorageManager & {
    getDirectory?: unknown;
  };
  if (typeof storage?.getDirectory !== "function") return;
  setLibrary(scope, connectLibrary(new LibraryWorker()));
  // Ask the browser not to evict the library under storage pressure.
  void storage.persist?.().catch(() => false);
}
/** A mounted editor (concept §8). */
export interface MountedEditor {
  readonly instance: EditorInstance;
  /** Unmount the editor and release its worker. */
  dispose(): void;
}

/**
 * Mount an editor into `element` (plan task E1). The page entry
 * (`entry.tsx`) mounts one into `#root` configured by the URL; an embedding
 * host passes a preset or a profile and its actions.
 */
export function mountEditor(
  element: HTMLElement,
  options: MountOptions = {},
): MountedEditor {
  // Fail fast + loud if the static host didn't ship the COOP/COEP headers
  // the worker's SharedArrayBuffer needs — otherwise the editor dies deep in
  // the worker with an opaque SecurityError far from the real cause (W0.17).
  assertCrossOriginIsolated();
  const strings = options.strings ?? createStrings();
  // The words of what is built before the first render (the profile's
  // panels and modes) follow the editor's locale too.
  setActiveStrings(strings);
  if (options.services && options.services.assistant !== true)
    withholdAiService();
  else admitAiService();
  // The editor's engine client, once it exists: whether its engine stopped
  // decides how the recovery session closes.
  let client: CanvasClient | null = null;
  const instance = createEditorInstance({
    ...options,
    onClient: (c) => {
      client = c;
      options.onClient?.(c);
    },
  });
  const { application } = instance.profile;
  // An application says what it keeps by itself, where it is the page.
  const own = options.ownsPage === true ? application : null;
  const library = options.library ?? own?.library ?? instance.surfaces.plain;
  if (library) startLibrary(instance.scope);
  // Editor ADR 1204 — the recovery journal, this editor's own session.
  const recovery =
    (options.recovery ?? own?.recovery ?? library)
      ? startRecovery(instance.scope, (docId) =>
          instance.services.documentIdentity.of(docId),
        )
      : Promise.resolve(null);
  // The start is decided once the journal has said what it offers: then
  // the document open last may come back (UX audit F-06).
  void recovery.then(() => markStartDecided(instance.scope));
  const root = createRoot(element);
  root.render(
    <StrictMode>
      <StringsProvider strings={strings}>
        <EditorInstanceProvider instance={instance}>
          <CanvasAppRoot />
        </EditorInstanceProvider>
      </StringsProvider>
    </StrictMode>,
  );
  return {
    instance,
    dispose: () => {
      root.unmount();
      // A clean close: this session's checkpoints go with it. An editor
      // whose engine stopped keeps them: its host restarts it (or the page
      // is reloaded), and the next start offers the work back (Direct
      // Layout 13.25).
      const close = recoveryCloseFor(client as CanvasClient | null);
      void recovery.then((stop) => stop?.(close));
    },
  };
}
