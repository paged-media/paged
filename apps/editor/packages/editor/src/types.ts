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

// The public types of `@paged-media/editor` (docs/adr/PM-0013). The
// implementation is the editor's embedding API (apps/canvas/src/embed); this
// file is its published contract, written out so the declarations a host
// installs name no private package. Wire types come from the engine package,
// `@paged-media/paged`, a dependency. `test/conformance.ts` checks, at
// typecheck, that the implementation fits every type here.

import type {
  ExportPdfWireOptions,
  FieldValue as WireFieldValue,
  Role,
  TemplateFieldProblem,
  TemplateFieldSummary,
} from "@paged-media/paged";

export type {
  ExportPdfWireOptions,
  Role,
  TemplateFieldProblem,
  TemplateFieldSummary,
};

/** A field's value, as the handle takes and gives it. */
export type FieldValue = WireFieldValue;

/** A value `setFieldValues` takes: a field value, or text, or visibility. */
export type FieldInput = FieldValue | string | boolean;

// ── Profiles (docs/composable-editor.md §5) ─────────────────────────────

/** The regions of the editor's chrome a profile fills. */
export type RegionId =
  | "header"
  | "menubar"
  | "context-toolbar"
  | "tool-rail"
  | "left"
  | "canvas"
  | "right"
  | "panel-rail"
  | "mode-bar"
  | "palette"
  | "context-menu"
  | "form"
  | "actions-bar"
  | "shelf"
  | "document-row";

/** An entry of a region: an id, a separator, a spacer, a group, or the
 *  element left for a host component (`hostSlot`). */
export type RegionItem =
  | string
  | { readonly kind: "separator" }
  | { readonly kind: "spacer" }
  | {
      readonly kind: "group";
      readonly id: string;
      readonly items: readonly RegionItem[];
    }
  | { readonly kind: "host"; readonly id: string };

export interface RegionSpec {
  readonly items: "all" | readonly RegionItem[];
}

/** An item by id, or by position. */
export type ItemMatcher = string | number;

export type RegionEdit =
  | {
      readonly region: RegionId;
      readonly op: "remove";
      readonly match: ItemMatcher;
    }
  | {
      readonly region: RegionId;
      readonly op: "insert";
      readonly items: readonly RegionItem[];
      readonly before?: ItemMatcher;
      readonly after?: ItemMatcher;
    }
  | {
      readonly region: RegionId;
      readonly op: "set";
      readonly items: readonly RegionItem[];
    };

/** Where a workflow mode puts its panels. */
export interface ModeSlots {
  left: string;
  tabs?: string[];
  inspector?: string;
  canvas?: string;
}

export interface ProfileMode {
  readonly id: string;
  readonly title: string;
  readonly blurb?: string;
  readonly slots?: ModeSlots;
  readonly paletteSuggestions?: readonly string[];
  /** Context menus the mode keeps on the menu bar; `"*"` keeps all. */
  readonly menus?: readonly string[];
}

export interface CanvasFurniture {
  /** Without effect since 0.93: the document row names the document. Hide
   *  it as a region (`regions["document-row"]`). */
  readonly titleBar?: boolean;
  readonly rulers?: boolean;
  readonly thumbnails?: boolean;
  /** The canvas is a preview: it pans and zooms and edits nothing. */
  readonly preview?: boolean;
}

/** What a fill shape shows on a narrow screen (below 720 px): the form
 *  first with the preview folded away, or the canvas with the active
 *  field in a sheet. */
export type CompactLayout = "form-first" | "field-sheet";

/**
 * What an editor shows: a preset it extends and what it changes
 * (docs/composable-editor.md §5). Ids are the ones in
 * `@paged-media/editor/feature-ids.json`.
 */
export interface EditorProfile {
  /** The preset this profile starts from (`full`, `template-fill`, `form`, …). */
  readonly extends?: string;
  /** Product name: the mode title and the title-bar badge. */
  readonly title?: string;
  readonly blurb?: string;
  /** Plugin bundles to activate, by manifest id; `"all"` for every one. */
  readonly bundles?: "all" | readonly string[];
  /** The editor's own panels; plugin panels arrive with their bundle. */
  readonly panels?: "all" | readonly string[];
  /** Workflow modes; `"all"` keeps the editor's own set. */
  readonly modes?: "all" | readonly ProfileMode[];
  /** Regions. An absent key inherits the preset's; `null` removes it. */
  readonly regions?: Partial<Record<RegionId, RegionSpec | null>>;
  /** Region edits, applied in order after the chain is merged. */
  readonly adjust?: readonly RegionEdit[];
  readonly canvas?: CanvasFurniture;
  /** The size of the document created at start when none is open, in points. */
  readonly documentSizePt?: readonly [number, number];
  /** Suffix that separates this profile's stored layout and mode. */
  readonly storageScope?: string;
  /** Feature switches seeded at start, by feature id or glob. */
  readonly features?: Readonly<Record<string, boolean>>;
  /** The session's role. */
  readonly role?: Role;
  /** The layout below 720 px; `null` keeps the desktop layout. The
   *  `template-fill` and `form` presets set one. */
  readonly compact?: CompactLayout | null;
}

// ── Features (docs/composable-editor.md §6) ─────────────────────────────

export type FeatureKind =
  | "command"
  | "panel"
  | "tool"
  | "menu"
  | "keybinding"
  | "overlay"
  | "control"
  | "chrome";

/** `command:paged.object.lock`, `menu:Window/*`, `chrome:rulers`, … */
export type FeatureId = `${FeatureKind}:${string}`;

/** A rule: on, off, or a predicate over the editor state and the answer
 *  of the rules set before it. */
export type FeatureRule =
  | boolean
  | ((ctx: { id: FeatureId; state: unknown; previous: boolean }) => boolean);

export interface FeatureStore {
  enable(pattern: FeatureId | readonly FeatureId[]): void;
  disable(pattern: FeatureId | readonly FeatureId[]): void;
  /** Sets a rule for an id or a glob (`command:paged.object.*`). */
  set(pattern: FeatureId | readonly FeatureId[], rule: FeatureRule): void;
  /** Removes every rule set for exactly this pattern. */
  reset(pattern: FeatureId): void;
  /** Whether a concrete feature is enabled now. */
  isEnabled(id: FeatureId): boolean;
  /** Shorthand for `isEnabled(\`${kind}:${id}\`)`. */
  allows(kind: FeatureKind, id: string): boolean;
  /** The rules, oldest first. */
  rules(): readonly { pattern: FeatureId; rule: FeatureRule }[];
  /** Fires after any rule changes. */
  onChange(handler: () => void): { dispose(): void };
  /** The features the host's permissions withhold: no rule lifts them. */
  denials?(): readonly FeatureId[];
}

/** A setting the host provides (`HostSettings.provided`). */
export interface HostProvidedSetting {
  /** The value it applies (absent: the editor's own value stays, but the
   *  row still says the host decides it). */
  value?: unknown;
  /** The Settings directory shows the value and offers no control.
   *  Default true. */
  locked?: boolean;
}

/** What the host manages itself, named in the Settings directory. */
export type HostManaged = "saving" | "sharing";

/** The host's settings policy (`EditorConfig.settings`; the brief's
 *  12.31). A host that supplies `actions.save` manages saving whether or
 *  not it says so here. */
export interface HostSettings {
  /** Settings by id (`paged.locale`, `paged.units`, …). A local reset
   *  of preferences keeps them. */
  provided?: Readonly<Record<string, HostProvidedSetting>>;
  managed?: readonly HostManaged[];
  /** The host offers live collaboration (people, invitations); without
   *  it the editor shows no Share control. */
  collaboration?: boolean;
}

/** What the customer may do beyond filling the document, each allowed
 *  unless set to false. A withheld permission is refused at every door:
 *  the menus, the context menu, shortcuts, command search, pinned items,
 *  drops, scripts and the API (`exportPdf` refuses with `notPermitted`).
 *  Only false changes anything, but for `open` in a customer's preset; a
 *  name the editor does not know is ignored and reported as a
 *  `diagnostic`. A withheld export is refused
 *  by the engine as well (engine ADR 1399), so a script or a plugin
 *  inside the editor cannot export either; saving is not an export. */
export interface EditorPermissions {
  /** Export or download the document (PDF, IDML, SVG, assets). */
  readonly export?: boolean;
  /** Start, open or import another file, from a menu or a drop. In the
   *  presets `template-fill`, `form` and `viewer` the host brings the
   *  document, and this is false unless it is set to true. It never
   *  withholds the handle's `load` and `newDocument`. */
  readonly open?: boolean;
  /** Place a file into the document. */
  readonly place?: boolean;
}

// ── The host ────────────────────────────────────────────────────────────

/** What the host decides (docs/composable-editor.md §8.3). Each answer
 *  that takes longer than `EditorConfig.hostTimeoutMs` counts as none: an
 *  `EditorError` of code `hostTimeout`. */
export interface HostActions {
  /** Save: the `.paged` bytes, instead of a file write or a download, with
   *  the job and the revision they hold. Only that revision counts as
   *  saved once it resolves. An editor that holds several documents names
   *  the saved one (`EditorHandle.documents`); one that is not the job's
   *  has no `jobId`. */
  save?(file: {
    bytes: Uint8Array;
    name: string;
    jobId?: string;
    revision?: number;
    document?: string;
    /** The file's format, with `EditorConfig.files: "application"`. Absent:
     *  a `.paged`. */
    format?: { id: string; extension: string; mimeType: string };
  }): Promise<void> | void;
  /** The actions bar's primary button (`paged.host.submit`). With a job,
   *  the request the customer approved: answer with its acknowledgement,
   *  or nothing and call `EditorHandle.acknowledge` later. */
  submit?(
    request?: SubmitRequest,
  ): Promise<SubmitAck | void> | SubmitAck | void;
  /** What became of an earlier request: asked before a retry, so an
   *  unanswered submit is never sent twice. */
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

/** The services of the page's own origin (`EditorConfig.services`). */
export interface HostServices {
  /** The assistant: the editor's proxy at `/api/ai`. */
  readonly assistant?: boolean;
  /** The local image models: `paged-ml-host` behind `/api/ml`. */
  readonly models?: boolean;
}

export interface EditorConfig {
  /** A preset id (`template-fill`, `viewer`, `solo:draw`, …) or a profile.
   *  One that extends no preset refuses with an `EditorError` of code
   *  `unknownProfile`, before anything mounts. */
  profile?: string | EditorProfile;
  /** The session's role; overrides the profile's. */
  role?: Role;
  /** The document to open: a `.paged`, `.idml` or template. */
  document?: { bytes: Uint8Array; name?: string };
  /**
   * A seed document to start from, by name: a blank US Letter page built by
   * the seed's `paged.*` prelude, whatever the session's role. The seeds:
   * `blank`, `one-text-frame-selected`, `two-frames`, `styled-story`,
   * `swatches-and-styles`, `image-frame`, `a-table`, `flyer`,
   * `article-spread`, `report-page`, `catalog`, `starter-page`. Ignored when
   * `document` is given; an unknown name refuses with an `EditorError` of
   * code `unknownSeed`.
   */
  seed?: string;
  /**
   * A sample publication to open, by its id in the sample catalog: its
   * faces are registered, then its `.paged` opens. Ignored when `document`
   * is given. The catalog is read before anything mounts; an id it does not
   * list, or a catalog that cannot be read, refuses with an `EditorError` of
   * code `unknownSample`. The host page's Content-Security-Policy must admit
   * the catalog's host.
   */
  sample?: string;
  /** The sample catalog's URL; `https://modules.paged.media/samples/catalog.json`
   *  by default. */
  samplesUrl?: string;
  /**
   * Whose files the host keeps, where the profile is an application with
   * files of its own (Sheet: a workbook). `paged`, the default: `load` and
   * `save` carry a `.paged`. `application`: they carry the application's own
   * file (`.xlsx`), whose format `save` names. `solo:sheet` is a worksheet
   * with `application`; with `paged` it is a page that holds the workbook's
   * table.
   */
  files?: "paged" | "application";
  /** What the host decides: save, submit, close, back, restart. */
  actions?: HostActions;
  /** Field values to set once the document is open. One the template
   *  refuses means no `ready`: the editor refuses with an `EditorError` of
   *  code `invalidValues`, whose `problems` say which. */
  values?: Readonly<Record<string, FieldInput>>;
  /** The host's id for the job the config's document is; one is made when
   *  absent. Every event and reply names it. */
  jobId?: string;
  /** The host's product the job is for: part of the proof's id. */
  product?: string;
  /** How long a host action (save, submit, its status) may take before it
   *  counts as unanswered, in ms (default 30 s). */
  hostTimeoutMs?: number;
  /** What the customer may do beyond filling the document. */
  permissions?: EditorPermissions;
  /** Settings the host provides: the editor's Settings show them as the
   *  host's, and a local reset never changes them. */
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
  /**
   * Where the host serves a copy of this package's `dist/` directory, as a
   * URL ending in `/`. Needed only when the host's bundler does not copy the
   * package's files (README, "Assets"): the engine's wasm is then read from
   * `<assetBase>paged_canvas_wasm_bg.wasm`, the default faces from
   * `<assetBase>assets/`, paged.data's engines from `<assetBase>bin/`, and
   * locales from `<assetBase>locales/`.
   */
  assetBase?: string;
  /**
   * The URL of the engine's wasm (`@paged-media/paged/paged_canvas_wasm_bg.wasm`),
   * when the host serves it somewhere of its own. Wins over `assetBase`.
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

/** A host's settings store for the editor (`EditorConfig.storage`): Web
 *  Storage's item methods, so `localStorage` is one. */
export interface EditorStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * A deprecated id the editor met in the host's profile or feature set: it is
 * read as `replacement` (null: nothing replaces it, and it is ignored) until
 * `removeIn`. The list is `feature-ids.json`'s `deprecated`. A renamed
 * region of the profile is named the same way (`region:panel-rail`).
 */
export interface IdDeprecation {
  readonly id: FeatureId | `region:${string}`;
  readonly replacement: FeatureId | `region:${string}` | null;
  /** The release that deprecated the id. */
  readonly deprecatedIn: string;
  /** The first release without the alias. */
  readonly removeIn: string;
}

/** One open document of an editor that holds several
 *  (`EditorHandle.documents`). */
export interface OpenDocument {
  /** What `activate` and `close` take, and what a save names. */
  readonly id: string;
  /** The name its tab shows. */
  readonly name: string;
  /** Is it the one on screen: what `save`, `exportPdf` and the field
   *  methods act on. */
  readonly active: boolean;
  /** Has it changes that are not saved. */
  readonly unsaved: boolean;
}

export type EditorEvent = {
  /** The job and revision the event is about; null before any job, and for
   *  a change of another document than the job's. */
  readonly job: JobTag | null;
  /** `change` and `fieldChange` in an editor that holds several documents:
   *  the document's id. */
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
  /** Once per old id, to every listener (also for ids met before it
   *  subscribed: the config's profile). */
  | ({ type: "idDeprecated" } & IdDeprecation)
  /** A gate of a job moved (`EditorHandle.verify`). */
  | { type: "jobStatus"; verification: JobVerification }
  /** The customer's submission moved. */
  | { type: "submission"; submission: Submission }
  /** Something for the integrator: a host-policy problem or a document
   *  problem, kept apart by `scope`. */
  | { type: "diagnostic"; diagnostic: Diagnostic }
);

// ── Jobs ────────────────────────────────────────────────────────────────

/** Which job, at which revision, a message is about. An event or reply of
 *  an older job or revision is stale: a host drops it. */
export interface JobTag {
  readonly jobId: string;
  readonly revision: number;
}

/** The gates a job passes before it can be submitted, in order. */
export type GateName = "ready" | "document" | "values" | "proof";

/** How far a job has come at one gate. `stale` is a proof checked at an
 *  older revision. */
export type Gate =
  | { readonly state: "pending" }
  | {
      readonly state: "passed";
      readonly revision: number;
      readonly id: string | null;
    }
  | {
      readonly state: "stale";
      readonly revision: number;
      readonly id: string | null;
    }
  | {
      readonly state: "failed";
      readonly reason: string;
      readonly problems?: readonly TemplateFieldProblem[];
    };

/** One job, as the host verifies it. */
export interface JobStatus {
  readonly jobId: string;
  readonly product: string | null;
  /** The document on screen is this job's. */
  readonly active: boolean;
  readonly docId: string | null;
  readonly revision: number;
  readonly gates: Readonly<Record<GateName, Gate>>;
}

/** Why a submission cannot start now. `jobFailed`: the host asked for
 *  another job and it failed; the active job stays, paused until the host
 *  retries or calls `returnTo`. */
export type SubmissionPause =
  "noJob" | "jobPending" | "jobFailed" | "notReady" | "proofStale";

/** What the host checks before it accepts anything from the editor. */
export interface JobVerification {
  /** The job the host asked for last. */
  readonly requested: JobStatus | null;
  /** The job whose document is open. */
  readonly active: JobStatus | null;
  readonly submission:
    | { readonly open: true }
    | { readonly open: false; readonly reason: SubmissionPause };
}

/** What `load` answers: the job that is now on screen. */
export interface JobToken {
  readonly jobId: string;
  readonly docId: string | null;
  readonly revision: number;
}

/** What the host asks the editor to open. */
export interface JobRequest {
  readonly bytes: Uint8Array;
  readonly name?: string;
  /** The host's id for the job; one is made when absent. */
  readonly jobId?: string;
  /** Values to fill in before the job becomes active. */
  readonly values?: Readonly<Record<string, FieldInput>>;
  /** The host's product the job is for. */
  readonly product?: string;
}

/** The host's price for the active job; the host formats it. */
export interface HostQuote {
  /** The job it prices; absent, the active one. */
  readonly jobId?: string;
  readonly quoteId: string;
  readonly quantity: number;
  readonly unit?: string;
  readonly stock?: string;
  /** The total as the host formats it (`€39.00`). */
  readonly total: string;
  readonly currency: string;
  readonly terms?: string;
  readonly allowDownload?: boolean;
}

/** Where the customer's review is. */
export interface ReviewState {
  readonly proofId: string | null;
  readonly quote: HostQuote | null;
  readonly approved: {
    readonly proofId: string;
    readonly quoteId: string;
  } | null;
  /** What changed since the approval, so it must be reviewed again. */
  readonly changed: "proof" | "quote" | null;
}

/** A proof check's outcome. A proof id names the document, its revision,
 *  the values, the pages and the product. */
export type ProofCheck =
  | { readonly ok: true; readonly proofId: string }
  | {
      readonly ok: false;
      readonly reason:
        | "noJob"
        | "stale"
        | "requiredMissing"
        /** A field shows a value the template refused. */
        | "refused"
        | "overset";
      /** The fields the reason is about, by name. */
      readonly fields?: readonly string[];
    };

/** What the editor asks the host to accept. */
export interface SubmitRequest {
  readonly jobId: string;
  readonly requestId: string;
  readonly proofId: string;
  readonly quoteId: string;
  /** Equal for every request of the same job, proof and quote: keep one
   *  line per key and the design is never added twice. */
  readonly idempotencyKey: string;
  readonly revision: number;
}

/** The host's answer to a request; one naming another request is
 *  ignored. */
export interface SubmitAck {
  readonly requestId: string;
  readonly accepted: boolean;
  readonly proofId?: string;
  readonly quantity?: number;
  readonly unit?: string;
  readonly total?: string;
  readonly currency?: string;
  readonly reference?: string;
  readonly reason?: string;
}

/** What the host says about an earlier request. `unknown`: it never
 *  arrived, so a retry is safe. */
export interface SubmitStatus {
  readonly requestId: string;
  readonly state: "accepted" | "refused" | "pending" | "unknown";
  readonly ack?: SubmitAck;
}

/** Where a submission is. */
export type Submission =
  | { readonly state: "idle" }
  | { readonly state: "pending"; readonly request: SubmitRequest }
  | {
      readonly state: "unconfirmed";
      readonly request: SubmitRequest;
      readonly reason: "timeout" | "error";
      readonly message: string;
      readonly retryable: boolean;
    }
  | { readonly state: "checking"; readonly request: SubmitRequest }
  | {
      readonly state: "confirmed";
      readonly request: SubmitRequest;
      readonly ack: SubmitAck;
    }
  | {
      readonly state: "refused";
      readonly request: SubmitRequest;
      readonly reason: string;
    };

// ── Diagnostics ─────────────────────────────────────────────────────────

export type DiagnosticCode =
  | "malformedMessage"
  | "unknownMessage"
  | "missingHandler"
  | "unknownPermission"
  | "unknownOption"
  | "ackMismatch"
  /** `submit` or `submitStatus` answered with something that says neither
   *  yes nor no: taken as no answer. */
  | "malformedAnswer"
  /** A host action threw. */
  | "hostActionFailed"
  | "hostTimeout"
  | "jobRefused";

/** Something for the integrator. `host`: the integration's (a refused
 *  message, a missing handler, an unknown permission, or `unknownOption`:
 *  a name in the config the editor does not know, with the closest one it
 *  does in `detail.suggestion`); `document`: the job's document or
 *  values. */
export interface Diagnostic {
  readonly code: DiagnosticCode;
  readonly scope: "host" | "document";
  readonly severity: "error" | "warning";
  readonly message: string;
  readonly detail?: Readonly<Record<string, string | number | boolean>>;
}

/** How an embedded editor is set up (`EditorHandle.diagnose`; a framed
 *  editor sends it to its host as it becomes ready). */
export interface IntegrationReport {
  readonly transport: "direct" | "iframe";
  /** `direct`: a mount on the host's page, which takes no messages;
   *  `originChecked`: a frame, which hears its parent window on
   *  `parentOrigin` only, never a sibling frame on the same origin. */
  readonly messages: "direct" | "originChecked";
  /** The origin of the page that drives a framed editor. */
  readonly parentOrigin?: string;
  readonly crossOriginIsolated: boolean;
  readonly engine: "ready" | "failed";
  readonly profile: string;
  readonly role: string;
  readonly storage: "memory" | "local" | "none" | "host";
  readonly handlers: Readonly<
    Record<
      "save" | "submit" | "submitStatus" | "close" | "back" | "restart",
      boolean
    >
  >;
  readonly diagnostics: readonly Diagnostic[];
}

/** Why `createEditor`, `mountEditor` or `connectEditor` refused. */
export type EditorErrorCode =
  /** The page (or the frame's host page) is not cross-origin isolated.
   *  There is no degraded mode: serve the page with COOP and COEP, or embed
   *  through `@paged-media/editor/iframe`; the message says how. */
  | "notCrossOriginIsolated"
  /** `EditorConfig.seed` names no seed document; the message lists them. */
  | "unknownSeed"
  /** `EditorConfig.sample` names no sample in the catalog, or the catalog
   *  could not be read; the message says which catalog and what it lists. */
  | "unknownSample"
  /** `EditorConfig.profile` (or `MountOptions.profile`) extends no preset,
   *  or its presets extend each other in a circle. Nothing is mounted: the
   *  editor never falls back to the full editor for a misspelt preset. The
   *  message names the closest preset and lists them all. */
  | "unknownProfile"
  /** The role is none of `author`, `editor`, `filler` and `viewer`
   *  (`"Filler"` is not `"filler"`): in the config, in a profile or in
   *  `setRole`. The message names the closest one. */
  | "unknownRole"
  /** An option the editor knows has a value it cannot use; the message
   *  names the option (`document.bytes`) and what it takes. */
  | "invalidConfig"
  /** The initial values, or a job's, were refused by the template; the
   *  error's `problems` say which. No `ready` follows. */
  | "invalidValues"
  /** A job's document did not open. */
  | "documentRejected"
  /** A host action did not answer within `hostTimeoutMs`. */
  | "hostTimeout"
  /** Another editor was created in the same element since; the last one
   *  stays, this one is disposed. */
  | "replaced"
  /** The editor's permissions do not allow what was asked. */
  | "notPermitted";

/** An error the editor refuses with; `isEditorError` tells it apart. */
export interface EditorError extends Error {
  readonly name: "EditorError";
  readonly code: EditorErrorCode;
  /** `invalidValues`: the fields refused and why. */
  readonly problems?: readonly TemplateFieldProblem[];
}

/** A mounted editor, as the host drives it (docs/composable-editor.md §8.2). */
export interface EditorHandle {
  /** Open a job: it replaces the open one once its document opened and its
   *  values were accepted. A job that fails rejects (`documentRejected`,
   *  `invalidValues`); the open job stays, paused until a retry or
   *  `returnTo`. */
  load(document: JobRequest): Promise<JobToken>;
  /** The jobs as the host verifies them before accepting anything. */
  verify(): JobVerification;
  /** Go on with the active job after a failed `load`. */
  returnTo(jobId: string): boolean;
  /** Check the active job's proof at the current revision. */
  checkProof(): Promise<ProofCheck>;
  /** The host's price for the active job; false when it names another
   *  job. A new quote asks the customer to review again. */
  setQuote(quote: HostQuote | null): boolean;
  /** The customer's review: the proof, the quote, the approval. */
  review(): ReviewState;
  /** The customer's submission now. */
  submission(): Submission;
  /** An acknowledgement the host sends on its own; true when it named the
   *  pending request. */
  acknowledge(ack: SubmitAck): boolean;
  /** How this editor is set up, for the integrator. */
  diagnose(): IntegrationReport;
  /**
   * Open a document beside the open ones and show it. Only where the
   * profile's feature `workspace.multipleDocuments` is on: elsewhere it
   * refuses with `notPermitted`. Bytes that do not open reject with
   * `documentRejected` and leave everything as it was. The methods without
   * an id (`save`, `exportPdf`, the fields) act on the document on screen;
   * `load` and the job's methods on the job's.
   */
  open(document: { bytes: Uint8Array; name?: string }): Promise<{
    id: string;
  }>;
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
   *  does; with nothing selected the view stays. */
  fitSelection(): Promise<void>;
  /**
   * The editor's look: its dark or light theme, and design tokens
   * (`--paged-*`, `--chrome-*`, … from `@paged-media/editor/theme-tokens.json`)
   * the host overrides with its brand. A token set to null returns to the
   * editor's own. `--paged-primary` (hex or `H S% L%`) is the brand colour:
   * the interface's other accent tokens follow it in light, dark and high
   * contrast, except the ones the host sets too. All are set on the editor's
   * root element (`[data-paged-editor]`), never on the host's page.
   */
  setTheme(theme: {
    mode?: "dark" | "light";
    tokens?: Readonly<Record<string, string | null>>;
  }): void;
  /** The template's values by field name. */
  getFieldValues(): Promise<Record<string, FieldValue>>;
  /** Fill fields: one undo step, checked against the session's role. */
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
   *  before is not theirs to undo. Rejects with `unknownRole`. */
  setRole(role: Role): Promise<void>;
  /** Switch features on and off (ids from `feature-ids.json`; a deprecated
   *  id is read as its replacement and reported as `idDeprecated`). */
  readonly features: FeatureStore;
  /** Listen; returns the unsubscribe. */
  on(listener: (event: EditorEvent) => void): () => void;
  /**
   * The element a profile's `{ kind: "host", id }` region item leaves for
   * the host: the host renders its own component into it. Null until the
   * region is rendered, or when the profile has no such item.
   */
  hostSlot(id: string): HTMLElement | null;
  /** Unmount the editor and release its worker. */
  dispose(): void;
}

/** Options of the lower-level `mountEditor`. */
export interface MountOptions {
  /** A preset id or a profile. One that extends no preset throws an
   *  `EditorError` of code `unknownProfile`; nothing is mounted. */
  profile?: string | EditorProfile;
  /** What the host decides: save, submit, close, back, restart. */
  actions?: HostActions;
  /** As `EditorConfig.services`. */
  services?: HostServices;
  /** As `EditorConfig.assetBase`. */
  assetBase?: string;
  /** As `EditorConfig.engineWasm`. */
  engineWasm?: string;
  /** Where the editor keeps its settings; default memory, for this
   *  editor's lifetime (as `EditorConfig.storage`). */
  storage?: EditorStorage;
  /** As `EditorConfig.permissions`. */
  permissions?: EditorPermissions;
}

/** A mounted editor without the handle: only its disposal. */
export interface MountedEditor {
  /** Unmount the editor and release its worker. */
  dispose(): void;
}

// ── The iframe bridge (`@paged-media/editor/iframe`) ──────────────────────

/** The handle's methods a host reaches through a frame. */
export type BridgedMethod =
  | "load"
  | "open"
  | "documents"
  | "activate"
  | "close"
  | "newDocument"
  | "save"
  | "exportPdf"
  | "fields"
  | "fitSelection"
  | "getFieldValues"
  | "setFieldValues"
  | "setRole"
  | "setTheme"
  | "verify"
  | "returnTo"
  | "checkProof"
  | "setQuote"
  | "review"
  | "submission"
  | "acknowledge"
  | "diagnose";

type Async<F> = F extends (...a: infer A) => infer R
  ? (...a: A) => Promise<Awaited<R>>
  : never;

/** The handle over a frame: the data methods of `EditorHandle`, async. */
export type RemoteEditorHandle = {
  [M in BridgedMethod]: Async<EditorHandle[M]>;
} & {
  /** Runs `paged.*` script source in the frame (dev and demo builds of the
   *  editor only; a production frame refuses it). */
  runScript(
    source: string,
  ): Promise<{ output: string[]; error: string | null }>;
  on(listener: (event: EditorEvent) => void): () => void;
  /** What the bridge refused or the editor reported for the integrator. */
  onDiagnostic(listener: (diagnostic: Diagnostic) => void): () => void;
  /** The job and revision of the editor's latest answer or event. */
  job(): JobTag | null;
  /** The editor's set-up as the frame reported it when it became ready:
   *  transport, isolation, engine, profile and role, storage, the host
   *  actions it has, and what needs the integrator's attention. Null from
   *  a frame that sent none. */
  report(): IntegrationReport | null;
  dispose(): void;
};

/** The config of a framed editor: `EditorConfig` without its functions. */
export interface ConnectConfig extends Omit<
  EditorConfig,
  "actions" | "engineWasm" | "storage"
> {
  actions?: HostActions;
  /** As `EditorConfig.storage`, without a store of the host's own: it has
   *  functions, which a frame cannot be handed (`invalidConfig`). */
  storage?: "local" | "memory" | "none";
  /** Hears what the bridge refused or the editor reported for the
   *  integrator from the start: the report's findings (a missing handler,
   *  an unknown permission) arrive before `connectEditor` resolves. */
  onDiagnostic?: (diagnostic: Diagnostic) => void;
  /** The frame's origin (an address will do); else the iframe's `src`
   *  origin. */
  origin?: string;
  /** How long to wait for the frame, in ms (default 60 s). */
  timeout?: number;
  /**
   * Move the bytes the host passes (`document`, `load`) into the frame
   * instead of copying them. Off by default: the bridge copies, and the
   * host's arrays stay whole. When on, a `Uint8Array` that spans its whole
   * buffer is empty (`byteLength` 0) once it has been passed, as is every
   * other view on that buffer: for a host that hands over a large document
   * and does not read it again.
   */
  transferBuffers?: boolean;
}
