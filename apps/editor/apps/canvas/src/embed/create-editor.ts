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

// The embedding API (docs/composable-editor.md §8; plan task E3):
// `createEditor(element, config)` mounts an editor into a host's element and
// resolves, once the shell, its bundles and the first document are up, to a
// handle the host drives it by. Every write goes through the same doors the
// editor's own UI uses, so a filler's handle can change only what the
// template permits.

import type {
  CanvasClient,
  ExportPdfWireOptions,
  Override,
  Permission,
  Role,
  TemplateFieldProblem,
  TemplateFieldSummary,
  TemplateFieldValue,
} from "@paged-media/client";
import { onDocumentChange } from "@paged-media/client";
import {
  acceptKindLosses,
  askKindLosses,
  documentSessionsOf,
  expectDocument,
  finishKindEdit,
  holdsItsDocument,
  keepsKindFiles,
  kindDocumentOf,
  memoryStorage,
  mintBlankDocument,
  moduleDocumentOf,
  noStorage,
  onEachDocument,
  onModuleRevision,
  pageStorage,
  setHostSettingsPolicy,
  setHostTokens,
  type StorageAdapter,
  type EditorProfile,
  type FeatureId,
  type FeatureStore,
  type IdAliases,
  type IdDeprecation,
  type ProfileProblem,
  type ShellObjectsSurface,
} from "@paged-media/shell";
import { loadLocale } from "@paged-media/strings";

import type { HostActions, HostServices, ShellAccess } from "../app/instance";
import { openSideDocument } from "../compare/side-engine";
import { enter, type Stay } from "./stay";
import { isSeedId, SEED_PAGE_PT, SEEDS } from "../playground/seeds";
import { assertRole, bytesOf, checkConfig, localeOf } from "./config";
import { unknownFeatures, unknownNames, unknownTokens } from "./known-names";
import {
  hostPolicyOf,
  settingsStorage,
  type HostSettings,
} from "./host-settings";
import {
  EXPORT_PDF_COMMAND,
  assertPermitted,
  hostBringsDocument,
  permissionDenials,
  type EditorPermissions,
} from "./permissions";
import {
  assertEmbeddable,
  documentRejected,
  editorError,
  invalidConfig,
  isEditorError,
  unknownSample,
  unknownSeed,
} from "./errors";
import {
  diagnostic as makeDiagnostic,
  integrationReport,
  type Diagnostic,
  type IntegrationReport,
} from "./diagnostics";
import type { JobTag, JobToken, JobVerification } from "./job";
import {
  createHostDocuments,
  createJobDocument,
  listening,
  type DocumentFile,
  type HostDocuments,
  type JobDocument,
  type OpenDocument,
} from "./open-documents";
import { setJobSession } from "./job-scope";
import {
  createJobSession,
  mint,
  problemsOf,
  startsAfresh,
  toValues,
  type FieldInput,
  type HostQuote,
  type JobRequest,
  type JobSession,
  type ProofCheck,
  type ReviewState,
} from "./job-session";
import {
  HOST_TIMEOUT_MS,
  withHostTimeout,
  type Submission,
  type SubmitAck,
} from "./submission";
import { prepareDocument } from "../app/prepare-document";
import { hostProfile } from "../profiles/refuse";
import {
  catalogUrl,
  loadCatalog,
  openSample,
  type Sample,
} from "../samples/catalog";

/** A field's value, as the handle takes and gives it. */
export type FieldValue = TemplateFieldValue["value"];

export interface EditorConfig {
  /** A preset id (`template-fill`, `viewer`, `solo:draw`, …) or a profile.
   *  One that extends no preset refuses with an `EditorError` of code
   *  `unknownProfile`, before anything mounts (editor ADR 274, amendment
   *  of 2026-12-17). */
  profile?: string | EditorProfile;
  /** The session's role; overrides the profile's. */
  role?: Role;
  /** The document to open: a `.paged`, `.idml` or template. */
  document?: { bytes: Uint8Array; name?: string };
  /**
   * A seed document to start from, by name (`flyer`, `one-text-frame-selected`,
   * … : `playground/seeds.ts`): a blank US Letter page, then the seed's
   * `paged.*` prelude, as `?embed=script&seed=<name>` builds it. The seed
   * is the host's setup, so it runs whatever the session's role. Ignored
   * when `document` is given; an unknown name refuses with an
   * `EditorError` of code `unknownSeed`, before anything is mounted
   * (editor ADR 212, amendment 1).
   */
  seed?: string;
  /**
   * A sample publication to open, by its id in the sample catalog (editor
   * ADR 1243): its faces are registered, then its `.paged` opens. Ignored
   * when `document` is given. The catalog is read before anything mounts;
   * an id it does not list, or a catalog that cannot be read, refuses with
   * an `EditorError` of code `unknownSample` (editor ADR 212, amendment 2).
   * The host page's Content-Security-Policy must admit the catalog's host.
   */
  sample?: string;
  /** The sample catalog's URL; the module host's
   *  (`https://modules.paged.media/samples/catalog.json`) by default. */
  samplesUrl?: string;
  /**
   * Whose files the host keeps, where the profile is an application with
   * files of its own (Sheet: a workbook). `paged`, the default: `load` and
   * `save` carry a `.paged`. `application`: they carry the application's own
   * file (`.xlsx`), whose format `save` names.
   */
  files?: "paged" | "application";
  /** What the host decides: save, submit, close, back. */
  actions?: HostActions;
  /** Field values to set once the document is open. One the template
   *  refuses means no `ready`: `createEditor` rejects with an
   *  `EditorError` of code `invalidValues` (editor ADR 1253). */
  values?: Readonly<Record<string, FieldInput>>;
  /** The host's id for the job the config's document is (editor ADR
   *  1253); one is made when absent. Every event and reply names it. */
  jobId?: string;
  /** The host's product the job is for: part of the proof's id. */
  product?: string;
  /** How long a host action (save, submit, its status) may take before it
   *  counts as unanswered, in ms (default 30 s): a `hostTimeout`. */
  hostTimeoutMs?: number;
  /** What the customer may do beyond filling the document (editor ADR
   *  1253): `export`, `open`, `place`, each allowed unless set to false. A
   *  permission withheld is refused at every door: menus, the context
   *  menu, shortcuts, command search, pins, drops, scripts and this API
   *  (`exportPdf` refuses with `notPermitted`). Only false changes
   *  anything; an unknown name is ignored and reported as a diagnostic. */
  permissions?: EditorPermissions;
  /** Settings the host provides (the brief's 12.31): shown as the host's
   *  in the Settings directory and kept through a local reset. */
  settings?: HostSettings;
  /**
   * The services the page's own origin offers the editor. An embedded
   * editor asks it for nothing that is not named here: `assistant`, the
   * editor's proxy at `/api/ai`, and `models`, a local model host behind
   * `/api/ml`. The editor's own deployment (`embed.html`) has the first.
   */
  services?: HostServices;
  /** The language of the editor's words (`de`); English by default. */
  locale?: string;
  /** The locale's catalogue, when the host supplies it; else the editor's
   *  own, else `<assetBase>/locales/<locale>.json`. */
  messages?: Readonly<Record<string, string>>;
  /** Where the editor's files are served from (locales). */
  assetBase?: string;
  /**
   * Where the engine's wasm is served (`paged_canvas_wasm_bg.wasm` of
   * `@paged-media/paged`). The editor's own build when absent; the
   * `@paged-media/editor` package fills it from its dependency (PM-0013).
   */
  engineWasm?: string;
  /**
   * Where the editor keeps its settings (theme, workflow mode, dock tabs,
   * palette recents, export options, remembered grants): `"memory"` (the
   * default) for this editor's lifetime only, so an embedded editor never
   * reads or writes the host's origin storage unasked; `"local"` the
   * page's `localStorage`, under the editor's own keys; `"none"` nothing
   * kept; or the host's own store (Web Storage's getItem / setItem /
   * removeItem).
   */
  storage?: "local" | "memory" | "none" | EditorStorage;
}

/** A host's settings store for the editor (`EditorConfig.storage`). */
export type EditorStorage = StorageAdapter;

function storageKind(
  choice: EditorConfig["storage"],
): IntegrationReport["storage"] {
  if (choice === undefined) return "memory";
  return typeof choice === "string" ? choice : "host";
}

function storageOf(choice: EditorConfig["storage"]): StorageAdapter {
  // A page whose storage refuses a write keeps the session in memory, and
  // the Settings window says so (the brief's 12.31).
  if (choice === "local") return settingsStorage(pageStorage());
  if (choice === "none") return noStorage();
  if (choice === undefined || choice === "memory") return memoryStorage();
  return choice;
}

/** Every event names the job and the revision it is about (editor ADR
 *  1253): `job` is null before the first job opened, and for a change of
 *  another document than the job's. */
export type EditorEvent = {
  readonly job: JobTag | null;
  /** `change` and `fieldChange` in an editor that holds several documents
   *  (editor ADR 1250): the document's id. */
  readonly document?: string;
} & (
  | { type: "ready" }
  | { type: "change" }
  | { type: "fieldChange"; fields: readonly TemplateFieldSummary[] }
  /** An editor that holds several documents: one opened, closed, was shown
   *  or renamed. The open ones, in the order of their tabs. */
  | { type: "documents"; documents: readonly OpenDocument[] }
  /** The engine stopped: nothing more can change in this editor. The host
   *  disposes it and creates it again (its `actions.restart` is what the
   *  editor's own notice offers). */
  | { type: "engineFailure"; message: string }
  | ({ type: "idDeprecated" } & IdDeprecation)
  /** A gate of a job moved: what the host verifies before it accepts
   *  anything (`EditorHandle.verify`). */
  | { type: "jobStatus"; verification: JobVerification }
  /** The customer's submission moved (pending, unconfirmed, confirmed). */
  | { type: "submission"; submission: Submission }
  /** Something for the integrator (editor ADR 1253): a host-policy
   *  problem or a document problem, kept apart by `scope`. */
  | { type: "diagnostic"; diagnostic: Diagnostic }
);

export interface EditorHandle {
  /**
   * Open a job: its document, and its values (editor ADR 1253). Resolves
   * with the job's token once it is the active job; until then the open
   * job stays as it is. A document that does not open rejects with
   * `documentRejected`, refused values with `invalidValues`, and the open
   * job stays active, its submission paused until a retry or `returnTo`.
   */
  load(document: JobRequest): Promise<JobToken>;
  /** What each gate of the requested and the active job says. */
  verify(): JobVerification;
  /** Go on with the active job after a failed `load`: drops the failed
   *  request. False when `jobId` is not the active job. */
  returnTo(jobId: string): boolean;
  /** Check the active job's proof now. */
  checkProof(): Promise<ProofCheck>;
  /** The host's price for the active job; false when it names another
   *  job. A new quote asks the customer to review again. */
  setQuote(quote: HostQuote | null): boolean;
  /** The customer's review: the current proof, the quote, the approval. */
  review(): ReviewState;
  /** The customer's submission now. */
  submission(): Submission;
  /** An acknowledgement the host sends on its own; true when it named the
   *  pending request. Another request's is ignored. */
  acknowledge(ack: SubmitAck): boolean;
  /** How this editor is set up, for the integrator: transport, isolation,
   *  engine, profile and role, storage, the host actions it answers and
   *  what needs attention (a region command without a handler). */
  diagnose(): IntegrationReport;
  /**
   * Open a document beside the open ones and show it (editor ADR 1250).
   * Only where the profile's feature `workspace.multipleDocuments` is on:
   * elsewhere it refuses with `notPermitted`. Bytes that do not open reject
   * with `documentRejected` and leave everything as it was. The methods
   * without an id (`save`, `exportPdf`, the fields) act on the document on
   * screen; `load` and the job's methods on the job's.
   */
  open(document: DocumentFile): Promise<{ id: string }>;
  /** The open documents, in the order of their tabs. */
  documents(): readonly OpenDocument[];
  /** Show a document. False when it is not open, or the customer chose to
   *  finish what they have open in the one on screen. */
  activate(id: string): Promise<boolean>;
  /** Close a document, after the question its tab asks when it has changes
   *  (`discard`: without asking). False when the customer kept it, or it is
   *  not open. Refuses with `notPermitted` where `open` does. */
  close(id: string, options?: { discard?: boolean }): Promise<boolean>;
  /** Start a blank one-page document of this size, in points, in place of
   *  the open one. */
  newDocument(widthPt: number, heightPt: number): Promise<void>;
  /** The open document as `.paged` bytes; in an application with files of its
   *  own (`files: "application"`), its file in the format it has. Rejects with
   *  an `AbortError` when the customer, asked about what cannot be in it,
   *  goes on editing. */
  save(): Promise<Uint8Array>;
  /** The open document as a PDF. */
  exportPdf(options?: ExportPdfWireOptions): Promise<Uint8Array>;
  /** The template's fields, in form order, with their values. */
  fields(): Promise<readonly TemplateFieldSummary[]>;
  /** Zoom the view to the selection, as View ▸ Fit selection in window
   *  does; with nothing selected the view stays (editor ADR 212,
   *  amendment 1). */
  fitSelection(): Promise<void>;
  /**
   * The editor's look: its dark or light theme, and design tokens
   * (`--paged-*`, `--chrome-*`, … from apps/editor/docs/theme-tokens.json)
   * the host overrides with its brand. A token set to null returns to the
   * editor's own. Both are set on the editor's root element
   * (`[data-paged-editor]`), never on the host's page.
   */
  setTheme(theme: {
    mode?: "dark" | "light";
    tokens?: Readonly<Record<string, string | null>>;
  }): void;
  /** The template's values by field name. */
  getFieldValues(): Promise<Record<string, FieldValue>>;
  /** Fill fields: one undo step, checked against the session's role. The
   *  answer names the job and the revision it reached; no job when the
   *  document on screen is another than the job's. */
  setFieldValues(values: Readonly<Record<string, FieldInput>>): Promise<
    | { ok: true; job: JobTag | null }
    | {
        ok: false;
        problems: readonly TemplateFieldProblem[];
        job: JobTag | null;
      }
  >;
  /** Change the session's role (the engine's and the UI's). A customer's
   *  (`filler`, `viewer`) starts the history there: what the host built
   *  before is not theirs to undo. */
  setRole(role: Role): Promise<void>;
  /** Switch features on and off (ids from `feature-ids.json`; a deprecated
   *  id is read as its replacement, PM-0013, amendment 2). */
  readonly features: FeatureStore;
  /** Listen; returns the unsubscribe. `idDeprecated` reaches every
   *  listener, for the old ids met before it subscribed too (the config's
   *  profile). */
  on(listener: (event: EditorEvent) => void): () => void;
  /**
   * The element a profile's `{ kind: "host", id }` region item leaves for
   * the host (concept §8.4): the host renders its own component into it.
   * Null until the region is rendered, or when the profile has no such item.
   */
  hostSlot(id: string): HTMLElement | null;
  /** The engine client of the document on screen, for what the handle does
   *  not cover. */
  readonly client: CanvasClient;
  /** The object model the loaded modules contribute to: their typed
   *  commands (`invoke`, `commands`) and objects, for what the handle does
   *  not cover (paged.publish's PDF preflight and exporter, say). */
  readonly objects: ShellObjectsSurface;
  /** Unmount the editor and release its worker. */
  dispose(): void;
}

/** The feature store with a host's deprecated ids read as their
 *  replacements (PM-0013, amendment 2); an id with none switches nothing. */
export function aliasedFeatures(
  store: FeatureStore,
  aliases: IdAliases,
  /** Hears the patterns a host switches (the check for unknown names). */
  switched?: (patterns: readonly FeatureId[]) => void,
): FeatureStore {
  const map = (p: FeatureId | readonly FeatureId[]): FeatureId[] => {
    const next = (typeof p === "string" ? [p] : [...p]).flatMap((id) => {
      const to = aliases.feature(id);
      return to === null ? [] : [to];
    });
    switched?.(next);
    return next;
  };
  return {
    ...store,
    enable: (p) => store.set(map(p), true),
    disable: (p) => store.set(map(p), false),
    set: (p, rule) => store.set(map(p), rule),
    reset(p) {
      const [next] = map(p);
      if (next) store.reset(next);
    },
    isEnabled(id) {
      const next = aliases.feature(id);
      return next === null ? true : store.isEnabled(next);
    },
    allows: (kind, id) => {
      const next = aliases.feature(`${kind}:${id}`);
      return next === null ? true : store.isEnabled(next);
    },
  };
}

/** A problem of the host's profile, for the integrator. */
function ofProfile(problem: ProfileProblem): Diagnostic {
  const option = problem.path ? `profile.${problem.path}` : "profile";
  const end = problem.message.endsWith("?") ? "" : ".";
  return makeDiagnostic(
    "unknownOption",
    `${option}: ${problem.message}${end}`,
    {
      option,
      ...(problem.suggestion ? { suggestion: problem.suggestion } : {}),
    },
  );
}

/** The profile a config asks for: its preset or profile, with the config's
 *  role over the profile's (a viewer's chrome with an editing role is the
 *  docs' scripting lab, editor ADR 212, amendment 1). */
export function profileOf(
  config: Pick<EditorConfig, "profile" | "role">,
): EditorProfile {
  const preset = config.profile ?? "full";
  const role = config.role ? { role: config.role } : {};
  return typeof preset === "string"
    ? { extends: preset, ...role }
    : { ...preset, ...role };
}

/**
 * Mount an editor into `element` and resolve to its handle. On a page that
 * is not cross-origin isolated it mounts nothing and rejects with an
 * `EditorError` of code `notCrossOriginIsolated` (decision 1 of 2026-10-24:
 * no degraded mode; the iframe is the path for such a host). A profile that
 * names no preset rejects with code `unknownProfile`, a role that is none
 * with `unknownRole`, and any other option it cannot use with
 * `invalidConfig`, also before anything mounts. What it does not know, it
 * ignores and reports as diagnostics (`unknownOption`).
 */
export async function createEditor(
  element: HTMLElement,
  input: EditorConfig = {},
): Promise<EditorHandle> {
  assertEmbeddable();
  if (element?.nodeType !== 1)
    throw invalidConfig("element", "the element the editor is mounted into");
  const stay = enter(element);
  return Promise.race([
    start(element, input, stay).catch((error: unknown) => {
      stay.left();
      throw error;
    }),
    stay.replaced,
  ]);
}

async function start(
  element: HTMLElement,
  input: EditorConfig,
  stay: Stay,
): Promise<EditorHandle> {
  const { config, diagnostics: setup } = checkConfig(input);
  /** What the integrator must hear about the config: said once in the
   *  console, then to every listener and in the report. */
  const notes: Diagnostic[] = [];
  const note = (found: readonly Diagnostic[]) => {
    for (const d of found) console.warn(`[paged editor] ${d.message}`);
    notes.push(...found);
  };
  note(setup);
  if (config.seed !== undefined && !isSeedId(config.seed))
    throw unknownSeed(config.seed, Object.keys(SEEDS));
  // An embed never starts as the base profile because its preset was
  // misspelt (editor ADR 274, amendment of 2026-12-17): refused before
  // anything loads or mounts.
  const { profile: known, problems } = hostProfile(config.profile ?? "full");
  const profile = profileOf({ ...config, profile: known });
  note(problems.map(ofProfile));
  const sample =
    config.sample !== undefined && !config.document
      ? await findSample(config.sample, config.samplesUrl)
      : undefined;
  // Loaded once the page is known to run it: a refused page loads nothing.
  // The deprecated menu ids come with it: a host's profile or feature set
  // may name one (PM-0013, amendment 2).
  const [{ mountEditor }, menuDeprecations, unknown] = await Promise.all([
    import("../main"),
    import("../app/id-deprecations").then((m) => m.loadMenuDeprecations()),
    unknownNames(known),
  ]);
  note(unknown);
  // The locale's catalogue, once the editor's code is in: each package
  // registers its translation as it loads (`defineTranslationsLoader`), and
  // `loadLocale` loads all of them before the editor mounts, so a German
  // editor paints German first.
  const { strings, problem } = await loadLocale(localeOf(config), {
    ...(config.messages ? { messages: config.messages } : {}),
    ...(config.assetBase ? { assetBase: config.assetBase } : {}),
  });
  if (problem)
    note([makeDiagnostic("unknownOption", problem, { option: "locale" })]);
  let resolveShell!: (shell: ShellAccess) => void;
  const shellReady = new Promise<ShellAccess>((r) => (resolveShell = r));
  const timeoutMs = config.hostTimeoutMs ?? HOST_TIMEOUT_MS;
  // The session exists once the shell is up; the host's save reads it
  // when it runs.
  let session: JobSession | null = null;
  let jobDocument: JobDocument | null = null;
  /** The job a saved document is of: none for another than the job's. */
  const jobOf = (document?: string) =>
    document === undefined || jobDocument?.is(document) ? session?.tag() : null;
  let emitLater: ((event: EditorEvent) => void) | null = null;
  const storage = storageOf(config.storage);
  let leave = () => {};
  stay.take(() => leave());
  const mounted = mountEditor(element, {
    profile,
    menuDeprecations,
    actions: timedActions(config.actions ?? {}, timeoutMs, jobOf, (error) =>
      emitLater?.({
        type: "diagnostic",
        diagnostic: isEditorError(error)
          ? makeDiagnostic("hostTimeout", error.message, { action: "save" })
          : makeDiagnostic(
              "hostActionFailed",
              `The host's save failed: ${error instanceof Error ? error.message : String(error)}`,
              { action: "save" },
            ),
        job: session?.tag() ?? null,
      }),
    ),
    library: false,
    ...(config.files ? { files: config.files } : {}),
    strings,
    ...(config.permissions ? { permissions: config.permissions } : {}),
    services: config.services ?? {},
    onShell: (shell) => resolveShell(shell),
    ...(config.engineWasm ? { engineWasm: config.engineWasm } : {}),
    storage,
  });
  leave = () => mounted.dispose();
  // The Settings directory's view of the host (the brief's 12.31; the
  // shell's host policy): set before the shell first renders.
  setHostSettingsPolicy(
    mounted.instance.scope,
    hostPolicyOf({
      ...(config.settings ? { settings: config.settings } : {}),
      hostSaves: typeof config.actions?.save === "function",
    }),
  );
  // A document the host brings is on its way: "Opening…" from the first
  // paint (editor ADR 274, amendment of 2026-12-30), not the start screen,
  // whose New, Open… and samples are not a customer's.
  const arrived =
    config.document ||
    sample ||
    config.seed !== undefined ||
    hostBringsDocument(mounted.instance.profile.chain, config.permissions)
      ? expectDocument(
          mounted.instance.scope,
          config.document?.name ?? sample?.title,
        )
      : () => {};
  const shell = await shellReady;
  await mounted.instance.services.boot.settled();
  stay.check();
  const { client, paged, registries } = shell;
  const aliases = mounted.instance.idAliases;
  // The instance has said its own in the console.
  notes.push(...mounted.instance.problems.map(ofProfile));

  const listeners = new Set<(event: EditorEvent) => void>();
  const themed = new Set<string>();
  const emit = (event: EditorEvent) => {
    for (const l of [...listeners]) l(event);
  };
  emitLater = emit;
  /** Something for the integrator that came up while the editor runs. */
  const tell = (d: Diagnostic) => {
    console.warn(`[paged editor] ${d.message}`);
    emit({ type: "diagnostic", diagnostic: d, job: session?.tag() ?? null });
  };
  const offAliases = aliases.subscribe((d) =>
    emit({ type: "idDeprecated", ...d, job: session?.tag() ?? null }),
  );
  const documents: HostDocuments = createHostDocuments(paged, strings);
  const jobDoc = (jobDocument = createJobDocument(paged));
  const jobs = createJobSession({
    get client() {
      return jobDoc.client;
    },
    docId: () => jobDoc.docId(),
    revision: () => jobDoc.revision(),
    // The second engine reads `.paged` and IDML, not an application's files.
    ...(keepsKindFiles(mounted.instance.scope)
      ? { keep: () => jobDoc.keep() }
      : {}),
    open: (file) => jobDoc.open(file),
    async trial(bytes) {
      if (keepsKindFiles(mounted.instance.scope)) return null;
      const side = await openSideDocument(mounted.instance.scope, bytes);
      return side ? { client: side.client, dispose: side.dispose } : null;
    },
    pages: () => jobDoc.pages(),
    form: () => jobDoc.form(),
    note: tell,
    role: () => mounted.instance.role.get(),
    ...(config.actions?.submit
      ? { submit: (request) => config.actions!.submit!(request) }
      : {}),
    ...(config.actions?.submitStatus
      ? {
          submitStatus: (requestId) => config.actions!.submitStatus!(requestId),
        }
      : {}),
    timeoutMs,
    emit(event) {
      emit(event);
      const s = event.type === "submission" ? event.submission : null;
      if (s?.state === "unconfirmed" && s.reason === "timeout")
        emit({
          type: "diagnostic",
          diagnostic: makeDiagnostic("hostTimeout", s.message, {
            action: "submit",
            requestId: s.request.requestId,
          }),
          job: event.job,
        });
    },
    watch: (listener) => jobDoc.watch(() => listener()),
  });
  session = jobs;
  setJobSession(mounted.instance.scope, jobs);
  const report = (): IntegrationReport => {
    let framed = false;
    try {
      framed = globalThis.top !== globalThis.self;
    } catch {
      framed = true;
    }
    const resolved = mounted.instance.profile;
    return integrationReport({
      config: notes,
      framed,
      crossOriginIsolated:
        (globalThis as { crossOriginIsolated?: unknown })
          .crossOriginIsolated === true,
      engineFailed: client.failure !== null,
      profile: resolved.title ?? resolved.chain.at(-1) ?? "full",
      role: mounted.instance.role.get(),
      storage: storageKind(config.storage),
      regions: resolved.regions,
      actions: (config.actions ?? {}) as Record<string, unknown>,
      permissions: permissionDenials(config.permissions).diagnostics,
    });
  };
  jobs.ready();
  // A refused value leaves the document, and so its revision, as it is: a
  // proof that passed for what the form no longer shows is checked again.
  let refused = jobDoc.form().refused;
  const offForm = jobDoc.watchForm(() => {
    const now = jobDoc.form().refused;
    if (now === refused) return;
    refused = now;
    if (jobs.review().proofId !== null) void jobs.checkProof();
  });
  const tag = () => jobs.tag();

  // Every change of a document: a gesture's or a script's as much as a
  // panel's. The fields are read after the change; a read that settles
  // once another edit or another job has come is dropped.
  const offClient = onEachDocument(paged.scope, (session) => {
    const { key: id, client: of } = session;
    let lastFields = "";
    const named = () => (documents.several() ? { document: id } : {});
    return onDocumentChange(of, () => {
      // What the engine does beside an application's own document is none
      // of its changes.
      if (moduleDocumentOf(session.scope)) return;
      const at = jobDoc.is(id) ? tag() : null;
      emit({ type: "change", job: at, ...named() });
      const mark = of.editMark;
      of.templateFields().then(
        (rows) => {
          if (at ? !jobs.model.isCurrent(at) : of.editMark !== mark) return;
          const key = JSON.stringify(rows.map((r) => [r.field.name, r.value]));
          if (key === lastFields) return;
          lastFields = key;
          emit({ type: "fieldChange", fields: rows, job: at, ...named() });
        },
        () => {
          // The document closed while it was read, or the engine stopped
          // (`engineFailure` says so).
        },
      );
    });
  });
  const offModule = onModuleRevision(paged.scope, () =>
    emit({ type: "change", job: tag() }),
  );
  const offDocuments = documents.onChange((open) => {
    if (documents.several())
      emit({ type: "documents", documents: open, job: tag() });
  });

  const offFatal = client.onFatal((error) =>
    emit({ type: "engineFailure", message: error.message, job: tag() }),
  );

  /** A job as a host asks for it: bytes that are none are refused before
   *  the open job is touched. */
  const loadJob = async (request: JobRequest): Promise<JobToken> => {
    const bytes = bytesOf(request?.bytes);
    if (!bytes)
      throw documentRejected(
        request?.jobId ?? "",
        "its bytes are no Uint8Array and no ArrayBuffer",
      );
    return jobs.load({ ...request, bytes });
  };

  let disposed = false;
  const handle: EditorHandle = {
    load: (request) =>
      loadJob(request).catch((error: unknown) => {
        if (isEditorError(error))
          emit({
            type: "diagnostic",
            diagnostic: makeDiagnostic("jobRefused", error.message, {
              jobId: request?.jobId ?? "",
              code: error.code,
            }),
            job: tag(),
          });
        throw error;
      }),
    verify: () => jobs.verification(),
    returnTo: (jobId) => jobs.returnTo(jobId),
    checkProof: () => jobs.checkProof(),
    setQuote: (quote) => jobs.setQuote(quote),
    review: () => jobs.review(),
    submission: () => jobs.submission(),
    acknowledge(ack) {
      const kept = jobs.acknowledge(ack);
      if (!kept)
        emit({
          type: "diagnostic",
          diagnostic: makeDiagnostic(
            "ackMismatch",
            `An acknowledgement for request "${ack.requestId}" was ignored: it is not the pending request.`,
            { requestId: ack.requestId },
          ),
          job: tag(),
        });
      return kept;
    },
    diagnose: () => report(),
    open: (file) => documents.open(file),
    documents: () => documents.list(),
    activate: (id) => documents.activate(id),
    close: (id, options) => documents.close(id, options),
    async newDocument(widthPt, heightPt) {
      const { said, sinks: heard } = listening();
      const made = await mintBlankDocument(
        paged,
        [widthPt, heightPt],
        heard,
        undefined,
        { replace: true },
      );
      if (!made)
        throw editorError(
          "documentRejected",
          `A document of ${widthPt} × ${heightPt} pt was not made${said.length > 0 ? ` (${said.join("; ")})` : ""}.`,
        );
    },
    async save() {
      const { scope } = documents.active();
      const own = kindDocumentOf(scope);
      const kept = () => new DOMException("kept", "AbortError");
      if (own && !(await finishKindEdit(scope))) throw kept();
      if (!own || !holdsItsDocument(own.kind)) {
        const { willSave } = mounted.instance.services;
        const prepared = await prepareDocument(paged.scope, willSave, "host");
        if (prepared !== "ready") throw kept();
      }
      if (!own) return documents.active().client.exportPaged();
      // An application's own file, in the document's format. What that one
      // cannot hold is the person's to decide, once for a file.
      const { key, format, accepted } = own;
      const { bytes, losses } = await own.kind.serialize(format.id);
      const lost = losses.filter((l) => !accepted.includes(l));
      if (lost.length > 0) {
        const fileName = own.name ?? `${own.kind.title}${format.extensions[0]}`;
        const question = { fileName, format, losses: lost };
        if ((await askKindLosses(scope, question)) !== "write") throw kept();
        acceptKindLosses(scope, key, lost);
      }
      return bytes;
    },
    async exportPdf(options = {}) {
      // The one permission check (editor ADR 1253): the API asks what
      // File ▸ Export asks; the engine refuses it too, for the session's
      // `document.export` override (engine ADR 1399).
      assertPermitted(registries.commands, EXPORT_PDF_COMMAND, "exportPdf");
      const r = await documents.active().client.exportPdf(options);
      return r.bytes;
    },
    fields: () => documents.active().client.templateFields(),
    async fitSelection() {
      await registries.commands.invoke(FIT_SELECTION);
    },
    async getFieldValues() {
      const out: Record<string, FieldValue> = {};
      for (const row of await handle.fields()) {
        if (row.value) out[row.field.name] = row.value;
      }
      return out;
    },
    async setFieldValues(values) {
      const at = documents.active();
      const result = await at.client.setTemplateFields(toValues(values));
      const job = jobDoc.is(at.key) ? tag() : null;
      if (result.ok) return { ok: true, job };
      return { ok: false, problems: problemsOf(result), job };
    },
    async setRole(role) {
      assertRole(role);
      const { role: store, overrides } = mounted.instance;
      store.set(role);
      await client.setSessionPolicy({ role, overrides: [...overrides] });
      if (startsAfresh(role))
        await Promise.all(
          documentSessionsOf(paged.scope)
            .snapshot()
            .open.map((s) => s.client.startHistory()),
        );
    },
    features: aliasedFeatures(registries.features, aliases, (patterns) =>
      unknownFeatures(patterns).then((found) => {
        note(found);
        for (const d of found)
          emit({ type: "diagnostic", diagnostic: d, job: tag() });
      }),
    ),
    on(listener) {
      listeners.add(listener);
      // Sticky: the old ids met before this listener (the config's
      // profile), and what the integrator must fix in the setup (a region
      // command without a handler).
      const past = [...aliases.used()];
      const setup = report().diagnostics;
      if (past.length || setup.length)
        queueMicrotask(() => {
          if (!listeners.has(listener)) return;
          for (const d of past)
            listener({ type: "idDeprecated", ...d, job: tag() });
          for (const d of setup)
            listener({ type: "diagnostic", diagnostic: d, job: tag() });
        });
      return () => listeners.delete(listener);
    },
    setTheme({ mode, tokens }) {
      if (mode) shell.setThemeMode(mode);
      // On the editor's root element: its popovers and floating panels
      // portal inside it and read the same tokens; the host's page keeps
      // its own.
      const names = Object.keys(tokens ?? {});
      for (const name of names)
        if (!name.startsWith("--"))
          throw new Error(`setTheme: "${name}" is not a token (--name)`);
      // The interface's other accent tokens follow the brand colour.
      setHostTokens(mounted.instance.scope, shell.root, tokens ?? {});
      // Each new name is looked at once: a host sets its theme again and
      // again as the customer picks a colour.
      void unknownTokens(names.filter((name) => !themed.has(name))).then(
        (found) => found.forEach(tell),
      );
      for (const name of names) themed.add(name);
    },
    hostSlot: (id) =>
      element.querySelector<HTMLElement>(
        `[data-host-component="${CSS.escape(id)}"]`,
      ),
    get client() {
      return documents.active().client;
    },
    objects: mounted.instance.services.objects.model.objects,
    dispose() {
      if (disposed) return;
      disposed = true;
      offClient();
      offModule();
      offDocuments();
      stay.left();
      offFatal();
      offForm();
      offAliases();
      jobs.dispose();
      jobDoc.dispose();
      setJobSession(mounted.instance.scope, null);
      setHostSettingsPolicy(mounted.instance.scope, {});
      listeners.clear();
      for (const name of themed) shell.root.style.removeProperty(name);
      mounted.dispose();
    },
  };

  leave = () => handle.dispose();
  const jobId = config.jobId ?? null;
  try {
    if (config.document) {
      // The config's document is the first job: its values are tried with
      // it, and a refusal means no `ready`.
      await jobs.load({
        ...config.document,
        ...(jobId ? { jobId } : {}),
        ...(config.values ? { values: config.values } : {}),
        ...(config.product ? { product: config.product } : {}),
      });
    } else {
      if (sample) {
        const { said, sinks } = listening();
        await openSample(paged, sample, sinks, {
          base: config.samplesUrl ?? catalogUrl(),
        }).catch((error: unknown) => {
          throw editorError(
            "documentRejected",
            `The sample "${sample.id}" did not open: ${[error instanceof Error ? error.message : String(error), ...said].join("; ")}.`,
          );
        });
      } else if (config.seed !== undefined && isSeedId(config.seed))
        await seedDocument(
          handle,
          client,
          SEEDS[config.seed].prelude,
          mounted.instance.role.get(),
          mounted.instance.overrides,
        );
      await jobs.adopt(jobId ?? mint("job"), config.product, config.values);
    }
  } catch (error) {
    // Nothing is left mounted behind a refusal.
    handle.dispose();
    throw error;
  }
  arrived();
  emit({ type: "ready", job: tag() });
  return handle;
}

/**
 * The host's actions with their deadlines (editor ADR 1253): a save that
 * does not answer in time fails as `hostTimeout`, so the edit stays
 * unsaved and the customer is told, instead of the editor waiting for ever.
 * The save also says which job and revision its bytes hold. Submit and its
 * status lookup get their deadline in the session (submission.ts).
 */
export function timedActions(
  actions: HostActions,
  timeoutMs: number,
  job: (document?: string) => JobTag | null | undefined,
  /** Hears a save that failed, or did not answer in time (an
   *  `EditorError`). One the host's user called off is neither. */
  failed?: (error: unknown) => void,
): HostActions {
  const save = actions.save;
  if (!save) return actions;
  return {
    ...actions,
    save: (file) => {
      const at = job(file.document);
      return withHostTimeout(
        Promise.resolve().then(() =>
          save({ ...file, ...(at ? { jobId: at.jobId } : {}) }),
        ),
        timeoutMs,
        "save",
      ).catch((error: unknown) => {
        if ((error as { name?: unknown })?.name !== "AbortError")
          failed?.(error);
        throw error;
      });
    },
  };
}

/**
 * The catalog entry `id` names, read before the editor mounts, so a host
 * that names a sample the catalog does not list (or a catalog that cannot
 * be read) gets an `unknownSample` refusal and nothing on its page.
 */
export async function findSample(
  id: string,
  url: string = catalogUrl(),
  fetcher: typeof fetch = fetch,
): Promise<Sample> {
  const samples = await loadCatalog(fetcher, url);
  const found = samples.find((s) => s.id === id);
  if (!found)
    throw unknownSample(
      id,
      url,
      samples.map((s) => s.id),
    );
  return found;
}

/** View ▸ Fit selection in window (commands/app/ids.ts,
 *  `PAGED_VIEW_FIT_SELECTION`; named here so the embedding entry does not
 *  load the app's command module). */
export const FIT_SELECTION = "paged.view.fitSelection";

/**
 * A seed document: a blank US Letter page, then the seed's prelude through
 * `executeScript`, the door the docs playground's bridge uses
 * (`playground/IframeScriptBridge.tsx`). A role that may change nothing (a
 * filler, a viewer) is lifted to `editor` while the prelude runs and put
 * back after: the seed is the host's setup, as a loaded document is.
 */
export async function seedDocument(
  handle: Pick<EditorHandle, "newDocument">,
  client: Pick<CanvasClient, "setSessionPolicy" | "executeScript">,
  prelude: string,
  role: Role,
  overrides: readonly [Permission, Override][] = [],
): Promise<void> {
  await handle.newDocument(SEED_PAGE_PT[0], SEED_PAGE_PT[1]);
  if (!prelude) return;
  const lift = role === "filler" || role === "viewer";
  if (lift) await client.setSessionPolicy({ role: "editor", overrides: [] });
  let failure: string | null = null;
  try {
    failure = (await client.executeScript(prelude)).error;
  } finally {
    if (lift)
      await client.setSessionPolicy({ role, overrides: [...overrides] });
  }
  if (failure) throw new Error(`createEditor: the seed failed: ${failure}`);
}
