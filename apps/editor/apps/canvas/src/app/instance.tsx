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

// One mounted editor (docs/composable-editor.md §8; plan task E1): the
// profile it was mounted with, the surfaces that profile registers, the
// actions its host supplies, and everything the editor keeps while it runs
// (its services and its scope's stores). `mountEditor` builds one per mount
// and hands it down through context, so nothing about one editor lives in
// module state and two editors on one page stay apart.

import { createContext, useContext, type ReactNode } from "react";

import type {
  CanvasClient,
  Override,
  Permission,
  Role,
} from "@paged-media/client";
import type {
  CommandContribution,
  FeatureId,
  IdAliases,
  PagedEditor,
  PanelContribution,
  ShellRegistries,
  ProfileProblem,
  ResolvedProfile,
  ToolContribution,
} from "@paged-media/shell";
import { whenNeeds } from "@paged-media/shell";
import { defineMessages, t } from "@paged-media/strings";

import { completeJob, jobSessionOf } from "../embed/job-scope";
import {
  submitApplicability,
  type SubmitGate,
} from "../panels/data/template/submit-gate";
import type {
  SubmitAck,
  SubmitRequest,
  SubmitStatus,
} from "../embed/submission";

import {
  createBindingProviderRegistry,
  type BindingProviderBackend,
  type loadBundle,
} from "@paged-media/plugin-sdk";
import {
  confirmLeave,
  createEditorScope,
  setDocumentSourceSink,
  type DirtySource,
  type EditorScope,
} from "@paged-media/shell";

import {
  createDocumentIdentity,
  indexedDbHandleStore,
  type DocumentIdentity,
} from "../document/document-identity";
import { editorObjectsOf, type EditorObjects } from "../document/object-model";
import {
  createBootGate,
  type BootGate,
  type BundleActivator,
  type BundleEntry,
} from "../plugins/plugin-bundle-loader";
import {
  createEditorConsentBackend,
  type EditorConsent,
} from "../plugins/plugin-consent";
import {
  createEditorDocuments,
  type EditorDocuments,
} from "../plugins/plugin-documents";
import type { EditorHostOptions } from "../plugins/plugin-host-options";
import { pageDoorsOf, type PageDoors } from "../plugins/plugin-pages";
import {
  createEditorSecretStore,
  type EditorSecretStore,
} from "../plugins/plugin-secret-store";
import {
  createWillSaveRegistry,
  type WillSaveRegistry,
} from "../plugins/plugin-will-save";
import type { PluginBundle } from "../plugins/plugin-bundle-table";
import type { AppSurfaces } from "../profiles/apply";

/** The surfaces a profile registers in this app. */
export type EditorSurfaces = AppSurfaces<
  PanelContribution,
  ToolContribution,
  BundleEntry<PluginBundle>
>;

/**
 * What the embedding host decides (concept §8.3). Each is optional; an
 * action the host supplies replaces the editor's own behaviour or adds a
 * command (`paged.host.<name>`) a profile can place in a region.
 */
export interface HostActions {
  /** Save: the `.paged` bytes, instead of a file write or a download, with
   *  the job and the revision they hold (editor ADR 1253). The revision is
   *  saved once the returned promise resolves: an edit made meanwhile stays
   *  unsaved. An editor that holds several documents names the saved one
   *  (`EditorHandle.documents`, editor ADR 1250); one that is not the job's
   *  has no `jobId`. */
  save?(file: {
    bytes: Uint8Array;
    name: string;
    jobId?: string;
    revision?: number;
    document?: string;
    /** The file's format, of an application's own document (editor ADR
     *  1266). Absent: `.paged`. */
    format?: { id: string; extension: string; mimeType: string };
  }): Promise<void> | void;
  /** The actions bar's primary button (`paged.host.submit`) and the
   *  review's basket action: the customer's request for the approved
   *  proof at the reviewed quote, sent once (editor ADR 1253). It answers
   *  with the acknowledgement, or nothing and acknowledges later
   *  (`EditorHandle.acknowledge`). The request is absent only from a
   *  `mountEditor` mount, which has no job model. */
  submit?(
    request?: SubmitRequest,
  ): Promise<SubmitAck | void> | SubmitAck | void;
  /** What the host knows of an earlier request: asked before a retry, when
   *  a submit's answer did not arrive. */
  submitStatus?(requestId: string): Promise<SubmitStatus> | SubmitStatus;
  /** Leave the editor (`paged.host.close`). */
  close?(): void;
  /** Go back in the host (`paged.host.back`). */
  back?(): void;
  /** Start the editor again after its engine stopped (dispose it and
   *  create it anew): what the failure notice's Restart button asks for.
   *  An embedded editor never reloads its host's page; without this the
   *  notice has no button and the host hears the `engineFailure` event. */
  restart?(): void;
}

/**
 * The services of the page's own origin an editor may ask for. The editor's
 * own deployment has both; a host's site usually has neither, and an
 * embedded editor asks it for one only when the host names it.
 */
export interface HostServices {
  /** The assistant: the editor's proxy at `/api/ai`. */
  readonly assistant?: boolean;
  /** The local image models: `paged-ml-host` behind `/api/ml`. */
  readonly models?: boolean;
}

/**
 * The host's actions as commands (concept §8.3): one per action the host
 * supplied, so a profile can place it in a region (the actions bar, the
 * header) and a feature can switch it off. `save` is not one: it replaces
 * the editor's own save.
 */
const HOST = defineMessages("hostAction", {
  submit: "Submit",
  close: "Close",
  back: "Back",
  leaving: "Leaving the editor",
});

/**
 * The brief's 14.06: the shop owns Back and Close, and the editor asks
 * first when an edit has not been saved — the same question File ▸ Open
 * asks (save, don't save, cancel), whose Save is the host's save. A save
 * the host acknowledged marks only the revision its bytes hold, so an edit
 * made while it was under way still asks.
 */
async function mayLeave(
  editor: { client?: unknown; scope?: EditorScope } | null | undefined,
  scope: EditorScope | undefined,
): Promise<boolean> {
  const client = editor?.client as DirtySource | undefined;
  const at = scope ?? editor?.scope;
  if (!client || !at || typeof client.documentMeta !== "function") return true;
  // A design the shop has just confirmed, unchanged since, is the shop's
  // now (the receipt's View basket): nothing is lost by leaving.
  const session = jobSessionOf(at);
  const sent = session?.submission();
  if (
    sent?.state === "confirmed" &&
    session?.tag()?.revision === sent.request.revision
  )
    return true;
  return confirmLeave(
    { scope: at, client: client as CanvasClient },
    t(HOST.leaving),
  );
}

export function hostCommands(
  actions: HostActions,
  scope?: EditorScope,
  /** Direct Layout 22.19 — what the template still lacks: Submit is
   *  offered once every required field holds a value and fits. */
  gate: SubmitGate | null = null,
): CommandContribution[] {
  const out: CommandContribution[] = [];
  const { submit, close, back } = actions;
  if (submit)
    out.push({
      id: "paged.host.submit",
      title: t(HOST.submit),
      applicability: (editor) =>
        submitApplicability(gate, whenNeeds("document")(editor)),
      // Editor ADR 1253 — an embedded editor's Submit goes through its job
      // session: one request for the approved proof, never two.
      handler: () => {
        const session = scope ? jobSessionOf(scope) : null;
        return session && scope ? completeJob(scope, session) : submit();
      },
    });
  if (close)
    out.push({
      id: "paged.host.close",
      title: t(HOST.close),
      handler: async (editor) => {
        if (await mayLeave(editor as never, scope)) close();
      },
    });
  if (back)
    out.push({
      id: "paged.host.back",
      title: t(HOST.back),
      handler: async (editor) => {
        if (await mayLeave(editor as never, scope)) back();
      },
    });
  return out;
}

/** What a host reaches once the shell is up: its editor and registries. */
export interface ShellAccess {
  readonly paged: PagedEditor;
  readonly registries: ShellRegistries;
  readonly client: CanvasClient;
  /** Switches the editor between its dark and light theme. */
  readonly setThemeMode: (mode: "dark" | "light") => void;
  /** The editor's root element (`[data-paged-editor]`): its tokens, its
   *  theme class and its popovers are there, never on the page. */
  readonly root: HTMLElement;
}

/** The session's role, changeable while the editor runs (`setRole`). */
export interface RoleStore {
  get(): Role;
  set(role: Role): void;
  subscribe(listener: () => void): () => void;
}

export function createRoleStore(initial: Role): RoleStore {
  let role = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => role,
    set(next) {
      if (next === role) return;
      role = next;
      for (const l of [...listeners]) l();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** A loaded bundle, as the activator keeps it. */
export interface LiveBundle {
  id: string;
  active: boolean;
  dispose(): void;
}

/**
 * What one editor keeps while it runs: the doors its bundle hosts are built
 * with and its dialogs and panels share. Each was a module singleton of
 * main.tsx; now each editor has its own (plan task E1).
 */
export interface EditorServices {
  /** Editor ADR 264 — the open document's identity, as this host knows it:
   *  the key a remembered grant is kept under. The shell's loader declares
   *  each load's source to it (through the scope); `PluginBundles` attaches
   *  the live engine client so it follows the open document. */
  readonly documentIdentity: DocumentIdentity;
  /** D-03 — the network-consent backend: `PluginBundles` injects `backend`
   *  into every bundle host, `<ConsentDialog>` renders the prompts from
   *  `controller`. */
  readonly consent: EditorConsent;
  /** D-26 (ADR 219) — the plugin documents door (host.documents). */
  readonly documents: EditorDocuments;
  /** D-11 — the reference credential store (host.secrets) and its prompt. */
  readonly secrets: EditorSecretStore;
  /** ADR 023 phase C — THE binding-provider registry of this editor: handed
   *  to every bundle host AND to `<PagedShell bindingProviders>`; they must
   *  be the same object. */
  readonly bindingProviders: BindingProviderBackend;
  /** v66 — `host.document.onWillSave`: Save (.paged) runs it first. */
  readonly willSave: WillSaveRegistry;
  /** ADR 323 — the object registry (in the scope, so panels reach it). */
  readonly objects: EditorObjects;
  /** v70 — the page and text-reveal doors (in the scope). */
  readonly pages: PageDoors;
  /** ADR 222 — no document opens before the boot bundles are active. */
  readonly boot: BootGate;
  /** The bundles while they run: the activator of the mounted
   *  `PluginBundles` (StrictMode mounts it twice; only the live one may
   *  settle the boot lane or serve `ensure`) and the host options every
   *  bundle got. Null before the shell mounts. */
  readonly bundles: BundleLane;
}

/** Load one more bundle through the same loader and host options. */
export type LoadOneBundle = (
  bundle: Parameters<typeof loadBundle>[1],
) => ReturnType<typeof loadBundle>;

/** The live bundle lane of the mounted `PluginBundles`. */
export interface BundleLane {
  activator(): BundleActivator<LiveBundle> | null;
  hostOptions(): EditorHostOptions | null;
  loadBundle(): LoadOneBundle | null;
  /** What the mounted `PluginBundles` built; returns the release (a no-op
   *  once a later mount attached its own). */
  attach(live: {
    activator: BundleActivator<LiveBundle>;
    hostOptions: EditorHostOptions;
    loadBundle: LoadOneBundle;
  }): () => void;
}

function createBundleLane(): BundleLane {
  let live: Parameters<BundleLane["attach"]>[0] | null = null;
  return {
    activator: () => live?.activator ?? null,
    hostOptions: () => live?.hostOptions ?? null,
    loadBundle: () => live?.loadBundle ?? null,
    attach(next) {
      live = next;
      return () => {
        if (live === next) live = null;
      };
    },
  };
}

/** One editor's services, over its scope. */
export function createEditorServices(scope: EditorScope): EditorServices {
  const documentIdentity = createDocumentIdentity({
    store: indexedDbHandleStore(),
  });
  setDocumentSourceSink(scope, documentIdentity);
  return {
    documentIdentity,
    // Remembered grants live in the editor's settings store.
    consent: createEditorConsentBackend({
      identity: documentIdentity,
      scope,
    }),
    documents: createEditorDocuments(scope),
    secrets: createEditorSecretStore(),
    bindingProviders: createBindingProviderRegistry(),
    willSave: createWillSaveRegistry(),
    objects: editorObjectsOf(scope),
    pages: pageDoorsOf(scope),
    boot: createBootGate(),
    bundles: createBundleLane(),
  };
}

export { createEditorScope };

export interface EditorInstance {
  readonly profile: ResolvedProfile;
  readonly surfaces: EditorSurfaces;
  readonly actions: HostActions;
  /** The features the host's permissions withhold (editor ADR 1253): set
   *  as denials before the first paint, a ceiling no rule lifts. */
  readonly denials: readonly FeatureId[];
  /** The template permissions the host's permissions withhold in the
   *  engine (engine ADR 1399): the session policy's overrides. */
  readonly overrides: readonly [Permission, Override][];
  readonly problems: readonly ProfileProblem[];
  /** Called once the editor's client exists. */
  readonly onClient?: (client: CanvasClient) => void;
  /** Called once the shell is mounted, with what a host drives it by. */
  readonly onShell?: (shell: ShellAccess) => void;
  /** The session's role; the profile's at mount. */
  readonly role: RoleStore;
  /** What the page's origin offers the editor. */
  readonly hostServices: HostServices;
  /** Renders the page's dev and demo tools (`MountOptions.devTools`). */
  readonly devTools: boolean;
  /** The editor is the page (`MountOptions.ownsPage`). */
  readonly ownsPage: boolean;
  /** Asks before the page unloads with unsaved edits. */
  readonly guardUnload: boolean;
  /** The editor's own stores (the shell's and the app's), handed to
   *  `<PagedShell scope>`. */
  readonly scope: EditorScope;
  /** What the editor keeps while it runs. */
  readonly services: EditorServices;
  /** Deprecated ids, read as their replacements (PM-0013, amendment 2). */
  readonly idAliases: IdAliases;
  /** Where the engine's wasm is served, when the host names it; else the
   *  build's own asset. */
  readonly engineWasm?: string;
}

const InstanceContext = createContext<EditorInstance | null>(null);

export function EditorInstanceProvider({
  instance,
  children,
}: {
  instance: EditorInstance;
  children: ReactNode;
}) {
  return (
    <InstanceContext.Provider value={instance}>
      {children}
    </InstanceContext.Provider>
  );
}

/** The editor this component is mounted in; null outside a mount (a panel
 *  rendered on its own, a DOM test). */
export function useOptionalEditorInstance(): EditorInstance | null {
  return useContext(InstanceContext);
}

/** The editor this component is mounted in. */
export function useEditorInstance(): EditorInstance {
  const instance = useContext(InstanceContext);
  if (!instance) throw new Error("useEditorInstance outside an editor mount");
  return instance;
}
