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

// ADR 023 phase C — the HOST side of the binding-provider seam.
//
// Phase A (plugin-sdk `ee778c5`) landed the contract and the shared
// registry: while a plugin's edit context is ACTIVE, that plugin
// resolves what the HOST's own panels bind to. This module is the other
// end of that wire — the hooks a host panel uses to read/write THROUGH
// the registry, with fall-through to core when nobody claims.
//
// THREE rules this file exists to enforce, all of them from phase A:
//
//   1. FALL-THROUGH IS THE HOST'S JOB. The registry answers a claim or a
//      typed `resolved:false` / `handled:false` refusal and holds no
//      engine handle — deliberately, so the isolate implementation can
//      be an RPC proxy of exactly that shape. So the "read core
//      instead" branch lives HERE, once, rather than in every panel.
//   2. `absent` MUST NOT FALL THROUGH. A provider answering
//      `{kind:"absent"}` OWNS the target and says the path does not
//      apply to it. Reading core at that point shows a raster layer the
//      leading of a core text frame. `readProvidedProperty` therefore
//      returns a THREE-state verdict and never silently substitutes.
//   3. NO IDENTITY BRANCHING. Nothing in this module (or in any panel
//      built on it) may look at WHICH plugin answered in order to decide
//      what to do. `provider` is carried for diagnostics, for a
//      "provided by" affordance and for tests — never for control flow.
//      A host panel containing `if (pluginId === …)` is the anti-pattern
//      ADR 023's Consequences section names, and it would make the whole
//      inversion pointless.
//
// WHY A STRUCTURAL MIRROR AND NOT AN IMPORT: `@paged-media/shell` sits
// BELOW `apps/canvas` in the consumer chain and does not depend on
// `@paged-media/plugin-sdk`, whose runtime the registry is — only the app
// does. (It depends on the type-only `plugin-api` since ADR 226, for the
// contribution types; the mirror predates that.) The app
// builds the ONE registry (`createBindingProviderRegistry()`), asserts it
// satisfies this mirror at the injection point, and hands it down through
// `BindingProviderProvider`. A contract change therefore fails the
// EDITOR's typecheck at the seam, which is the plugin-api-compat
// discipline applied to phase A.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type PropsWithChildren,
} from "react";

import type {
  CollectionName,
  ElementId,
  Mutation,
  PropertyPath,
  Value,
} from "@paged-media/client";

import { useObjectModel } from "./object-model";
import type { ShellObjectOp } from "./object-model-types";
import { useCanvasClient } from "../state/canvas-client-context";
import { contextLabel, titleCaseType } from "../state/edit-context-store";
import { useRegistryView } from "../state/live";
import { useRegistries } from "../state/registries-context";
import { useCollectionRead } from "./use-collection";
import { useReportBindingSurface } from "./panel-binding-surface";
import { onDidChangeOf, useLive, type Listen } from "../state/live";

/** Stable empty literals — `useReportBindingSurface` keys off CONTENT, but
 *  a fresh `[]` every render is still garbage nobody needs. */
const NO_COLLECTIONS: readonly CollectionName[] = [];
const NO_PATHS: readonly PropertyPath[] = [];

// --------------------------------------------------------------- mirror
//
// Structural mirror of the HOST-FACING slice of plugin-sdk's
// `BindingProviderBackend`. The adapter-facing half (`register`,
// `setContextActive`, `notifyChanged`) is deliberately NOT mirrored: the
// editor must never call it. Activation is written by the SDK adapter
// from the shell's own `onEnter`/`onExit`, so there is exactly ONE notion
// of "who is active" — a second writer here would be the drift phase A
// borrowed the lifetime to prevent.

/** What a provider addresses. Mirrors `BindingTarget`. */
export type ShellBindingTarget =
  | { kind: "selection"; scope: "element" | "content" }
  | { kind: "element"; id: ElementId }
  | { kind: "row"; collection: CollectionName; id: string };

/** The answers that CLAIM the target. Mirrors `BindingResolved`. */
export type ShellBindingResolved =
  | { kind: "value"; value: Value }
  | { kind: "mixed" }
  | { kind: "absent"; reason?: string };

export type ShellBindingReadResult =
  | { resolved: true; provider: string; read: ShellBindingResolved }
  | { resolved: false; reason: string };

export type ShellBindingWriteResult =
  | { handled: true; provider: string; outcome: unknown }
  | { handled: false; reason: string };

export type ShellBindingCollectionResult =
  | { resolved: true; provider: string; rows: readonly unknown[] }
  | { resolved: false; reason: string };

/** What a provider declares it serves. Mirrors `BindingProviderScope`. */
export interface ShellBindingProviderScope {
  paths?: readonly PropertyPath[];
  /** The subset of `paths` that accepts WRITES. Omitted ⇒ all of them.
   *  See {@link useSelectionPathWritable}. */
  writablePaths?: readonly PropertyPath[];
  collections?: readonly CollectionName[];
  ops?: readonly string[];
}

/** One entry of the ACTIVE provider stack, innermost FIRST (= precedence
 *  order). Mirrors `ActiveBindingProvider`. */
export interface ShellActiveBindingProvider {
  plugin: string;
  contextType: string;
  elementId: string | null;
  provides: ShellBindingProviderScope;
}

/** The host-facing slice of the shared registry. */
export interface ShellBindingProviderHost {
  activeProviders(): readonly ShellActiveBindingProvider[];
  readProperty(request: {
    path: PropertyPath;
    target: ShellBindingTarget;
  }): Promise<ShellBindingReadResult>;
  writeProperty(request: {
    path: PropertyPath;
    target: ShellBindingTarget;
    value: Value;
  }): Promise<ShellBindingWriteResult>;
  readCollection(request: {
    collection: CollectionName;
  }): Promise<ShellBindingCollectionResult>;
  applyMutation(mutation: Mutation): Promise<ShellBindingWriteResult>;
  /** A row chosen in a panel, to the provider whose edits go to it; false
   *  when no provider has a current row in that collection. */
  chooseRow?(request: { collection: CollectionName; id: string }): boolean;
  onDidChange(listener: () => void): { dispose(): void };
  /** Extensions ADR 340 — the active context's workspace (rulers, guides,
   *  grid area). Optional: a registry predating the lane answers nothing,
   *  and the rulers stay the page's. */
  readWorkspace?(): Promise<ShellWorkspaceResult>;
  /** A guide edit for the workspace the host is showing. */
  editGuide?(edit: ShellGuideEdit): Promise<ShellBindingWriteResult>;
  /** The host's grid and snap state, for the context's own tools. */
  setWorkspaceView?(view: ShellWorkspaceView): void;
  /** Rows the active context adds to a readout surface (the Info panel). */
  readReadouts?(request: { surface: "info" }): Promise<ShellReadoutsResult>;
  /** Extensions ADR 1104 — a host Eyedropper sample, to the active
   *  context that takes it (an image's foreground or background). */
  takeEyedropperSample?(request: {
    pageId: string;
    point: [number, number];
    sampleSize: number;
    secondary: boolean;
  }): Promise<ShellEyedropperResult>;
}

/** The answer to an Eyedropper sample: the colour a provider took
 *  (8-bit sRGB), or `resolved: false` (the host samples the page). */
export type ShellEyedropperResult =
  | { resolved: true; provider: string; rgb: [number, number, number] }
  | { resolved: false; reason: string };

// ------------------------------------------------- workspace + readouts
// Mirrors of the contract's `BindingWorkspace` family (extensions ADR
// 340); see `@paged-media/plugin-api` binding-provider.ts for the field
// docs.

export interface ShellWorkspaceGuide {
  id: string;
  orientation: "horizontal" | "vertical";
  position: number;
}

export interface ShellWorkspace {
  pageId: string;
  origin: [number, number];
  ptPerBase: number;
  size: [number, number];
  unit: { label: string; basePerUnit: number };
  basePerPoint: number;
  guideStep?: number;
  guides: readonly ShellWorkspaceGuide[];
  guidesVisible: boolean;
  guidesLocked: boolean;
}

export type ShellWorkspaceResult =
  | {
      resolved: true;
      provider: string;
      elementId: string | null;
      workspace: ShellWorkspace;
    }
  | { resolved: false; reason: string };

export type ShellGuideEdit =
  | {
      kind: "create";
      orientation: "horizontal" | "vertical";
      position: number;
    }
  | { kind: "move"; id: string; position: number }
  | { kind: "delete"; id: string };

export interface ShellWorkspaceView {
  showGrid: boolean;
  snapToGrid: boolean;
  gridEveryPt: number;
  gridSubdivisions: number;
  snapTolerancePx: number;
}

export interface ShellReadoutSection {
  id: string;
  title: string;
  rows: readonly {
    id: string;
    label: string;
    value: string;
    swatch?: string;
  }[];
}

export type ShellReadoutsResult =
  | {
      resolved: true;
      provider: string;
      sections: readonly ShellReadoutSection[];
    }
  | { resolved: false; reason: string };

// -------------------------------------------------------------- context

const Context = createContext<ShellBindingProviderHost | null>(null);

/**
 * Publish the app's ONE shared binding-provider registry to the panel
 * tree. Absent (or `null`) is a first-class state, not a degraded one:
 * every hook below then answers "core", which is exactly right for a
 * host that loads no bundles (the styleguide, a headless render).
 */
export function BindingProviderProvider({
  host,
  children,
}: PropsWithChildren<{ host: ShellBindingProviderHost | null }>) {
  return <Context.Provider value={host}>{children}</Context.Provider>;
}

/** The shared registry, or `null` when the host wired none. */
export function useBindingProviderHost(): ShellBindingProviderHost | null {
  return useContext(Context);
}

/** Re-render whenever the active provider stack changes or a provider
 *  calls `invalidate()`. Returns a monotonic tick so callers can use it
 *  as an effect dependency. */
function useProviderTick(host: ShellBindingProviderHost | null): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!host) return;
    const d = host.onDidChange(() => setTick((n) => n + 1));
    return () => d.dispose();
  }, [host]);
  return tick;
}

/**
 * The ACTIVE provider stack, innermost first. A host panel reads this to
 * decide what it may OFFER at all — §18.10's "phase C must actually READ
 * `activeProviders()` and disable rather than assume". Empty when no
 * registry is wired or no plugin edit context is active.
 */
export function useActiveBindingProviders(): readonly ShellActiveBindingProvider[] {
  const host = useBindingProviderHost();
  // Read during render through a view the registry's `onDidChange`
  // replaces (ADR 229), so the list is the registry's own at every render.
  return useLive(
    host ?? NO_PROVIDER_HOST,
    onDidChangeOf as Listen<ProviderStack>,
  ).activeProviders();
}

/**
 * What a host panel's "provided by" note says: the name of the content a
 * provider serves, the edit context's own label ("Image"), else its type
 * in words. Null when nothing provides the collection, or the provider is
 * not on the active stack: a plugin id is never shown.
 */
export function useProviderName(
  provider: string | null | undefined,
): string | null {
  const active = useActiveBindingProviders();
  const editContexts = useRegistryView(useRegistries().editContexts);
  const owner = provider ? active.find((p) => p.plugin === provider) : null;
  if (!owner) return null;
  const contribution = editContexts.get(owner.contextType);
  return contribution
    ? contextLabel(contribution)
    : titleCaseType(owner.contextType);
}

/** The slice of the registry the active stack is read from. */
type ProviderStack = Pick<
  ShellBindingProviderHost,
  "activeProviders" | "onDidChange"
>;

/** No registry wired: no active provider, ever. */
const NO_PROVIDER_HOST: ProviderStack = {
  activeProviders: () => [],
  onDidChange: () => ({ dispose() {} }),
};

/**
 * Does any ACTIVE provider own `collection`, and if so does it declare
 * `path`? Answers the only question a host panel legitimately asks about
 * provider identity — a CAPABILITY question, phrased so the answer is a
 * boolean rather than a plugin id.
 *
 *   · no active owner  → `true` (core answers; core serves the path)
 *   · an owner that declares the path → `true`
 *   · an owner that does NOT → `false` (blank/disable the control; do
 *     NOT show core's value for a row core has never heard of)
 */
export function useCollectionPathOffered(
  collection: CollectionName,
  path: PropertyPath,
): boolean {
  const active = useActiveBindingProviders();
  const owner = active.find((p) =>
    p.provides.collections?.includes(collection),
  );
  if (!owner) return true;
  return owner.provides.paths?.includes(path) ?? false;
}

/**
 * The OP-shaped sibling of {@link useCollectionPathOffered}: does the
 * ACTIVE owner of `collection` take first refusal on `op`?
 *
 * WHY BOTH EXIST, and why one was not enough — this is the phase-C gap
 * the SWATCHES consumer found, and it is a consequence of the SHAPE
 * difference ADR 023 chose the three proof consumers for.
 *
 * A Layers row's editable state IS core `PropertyPath`s (`layerName`,
 * `layerVisible`, `layerLocked`), so "may this control work?" is a
 * question about `provides.paths` and `useCollectionPathOffered`
 * answers it. A SWATCH's editable state is not: the `PropertyPath`
 * union has no `swatchName`, no swatch colour — core models a swatch's
 * whole mutable surface as the STRUCTURAL ops `createSwatch` /
 * `editSwatch` / `deleteSwatch`, each carrying a complete `SwatchSpec`.
 * So over a document RESOURCE collection there is no path to ask about,
 * and asking the path question would answer `false` for every control
 * on the panel.
 *
 * The information was already in the contract — `provides.ops` rides on
 * `ActiveBindingProvider` exactly like `provides.paths` — so this is a
 * missing HOST HOOK, not a missing contract member. Phase A needed no
 * change.
 *
 * Same three rules as its sibling: the question is a CAPABILITY
 * question, the answer is a boolean, and no plugin id reaches the
 * caller's control flow.
 *
 *   · no active owner of the collection → `true` (core answers, and
 *     core serves every op it models)
 *   · an owner that declares the op → `true`
 *   · an owner that does NOT → `false`. Disable the control. Do NOT
 *     let the op fall through to core: it would apply to the DOCUMENT's
 *     resource list while the panel is showing somebody else's, which
 *     is the write-side form of the `absent` lie.
 */
export function useCollectionOpOffered(
  collection: CollectionName,
  op: string,
): boolean {
  const active = useActiveBindingProviders();
  const owner = active.find((p) =>
    p.provides.collections?.includes(collection),
  );
  if (!owner) return true;
  return owner.provides.ops?.includes(op) ?? false;
}

// ---------------------------------------------------------- collections

/** A collection read resolved through the seam. `provider` is `null`
 *  when CORE answered — carried for diagnostics and tests, never for
 *  control flow (see rule 3 in the module header). */
export interface ProvidedCollection<T> {
  rows: T[] | null;
  provider: string | null;
  /** Why the engine's list could not be read (never an empty list:
   *  Direct Layout, PP); `null` when it was, or when a provider answers. */
  error?: string | null;
  /** Read the engine's list again. */
  retry?: () => void;
}

/**
 * The retargeting collection read: ask the active providers first, fall
 * through to the engine collection when nobody claims it.
 *
 * This is the whole of ADR 023 for a list-shaped panel. The panel keeps
 * binding to `"layers"`; WHO answers changes with the selection, and the
 * panel never learns which plugin that was.
 *
 * The core lane runs UNCONDITIONALLY (hooks may not be conditional, and
 * the fall-through must be warm the instant a context exits). Its
 * re-fetch is also the provider re-read trigger: a provider whose rows
 * derive from engine state has no other signal on a plain mutation, and
 * `invalidate()` covers only the changes the engine never sees.
 */
export function useProvidedCollection<T>(
  name: CollectionName | null,
): ProvidedCollection<T> {
  // `null` = this list is not collection-backed at all (the published-
  // binding lane). The hook still runs — hooks may not be conditional —
  // but NO provider is consulted, because asking one for rows the panel
  // will discard is how a seam starts doing work nobody can see.
  const coreRead = useCollectionRead<T>((name ?? "swatches") as CollectionName);
  const coreItems = coreRead.items;
  // ADR 023 follow-up — tell the shell that the panel this hook renders
  // inside is bound to `name`. That is what makes "does entering this
  // context displace a panel it serves?" answerable from the SAME
  // vocabulary the provider declares, with nothing for a panel author to
  // remember (panel-binding-surface.tsx).
  useReportBindingSurface(name === null ? NO_COLLECTIONS : [name], NO_PATHS);
  const host = useBindingProviderHost();
  const tick = useProviderTick(host);
  const [claim, setClaim] = useState<{
    provider: string;
    rows: readonly unknown[];
  } | null>(null);
  // No registry, or no collection: core answers, and the last claim goes
  // while rendering (React's "storing information from previous renders")
  // so a later claim starts from core.
  const asks = host !== null && name !== null;
  if (!asks && claim !== null) setClaim(null);

  useEffect(() => {
    if (!host || name === null) return;
    let cancelled = false;
    void host
      .readCollection({ collection: name })
      .then((r) => {
        if (cancelled) return;
        setClaim(r.resolved ? { provider: r.provider, rows: r.rows } : null);
      })
      .catch(() => {
        // A throwing provider must not wedge the panel; core answers.
        if (!cancelled) setClaim(null);
      });
    return () => {
      cancelled = true;
    };
    // The core rows are in the deps on purpose — see the doc comment.
  }, [host, name, tick, coreItems]);

  if (claim) return { rows: claim.rows as T[], provider: claim.provider };
  // A failed read is not an empty list: no rows, and the error.
  return {
    rows: coreRead.error !== null ? [] : coreItems,
    provider: null,
    error: coreRead.error,
    retry: coreRead.retry,
  };
}

// ------------------------------------------------------------ property

/** A property read resolved through the seam. THREE states, because
 *  collapsing any two of them produces a user-visible lie (phase A
 *  §18.3):
 *
 *    · `claimed`  — a provider answered; `read` is value | mixed | absent
 *    · `core`     — nobody claimed; the caller reads the engine
 *
 *  There is deliberately no fourth "absent, so read core" state. */
export type ProvidedProperty =
  | { source: "provider"; provider: string; read: ShellBindingResolved }
  | { source: "core" };

const CORE_ANSWERS: ProvidedProperty = { source: "core" };

// ------------------------------------------------ the SELECTION lane
//
// ADR 023's THIRD proof consumer — Character/Paragraph, the VALUE axis.
// The other two resolve by ROW identity (`layers`) or by no target at
// all (`swatches`); this one resolves `{kind:"selection"}`, which is the
// lane a `WidgetValueBinding`'s `scope` maps to 1:1. It is deliberately
// NOT a hook: `useBindings` resolves a WHOLE binding record in one
// effect, and hooks may not run in a loop.

/** One selection-lane resolution. `writable` rides ALONG with the claim
 *  rather than being asked separately, so no caller ever has to look up
 *  a provider's declaration — the seam does it once, here.
 *
 *  On `provider`: it names WHO answered, for the DOM hook, diagnostics
 *  and tests. `writablePaths` is then read off THAT provider's own
 *  declaration — which is the opposite of identity branching, not an
 *  instance of it: nothing is compared to a known plugin id, and the
 *  answer is a boolean. The rule this module forbids is a caller
 *  deciding what to do because the answer came from "image"; asking
 *  "whoever answered — do you take writes for this path?" is the
 *  capability question in its selection-lane form. */
export type SelectionResolution =
  | { source: "core" }
  | {
      source: "provider";
      provider: string;
      read: ShellBindingResolved;
      /** Does the CLAIMING provider accept writes for this path?
       *  `writablePaths` omitted ⇒ true (every declared path writable —
       *  the behaviour before that member existed). */
      writable: boolean;
    };

/**
 * Does the entry that answered accept writes for `path`, per its own
 * declaration?
 *
 * The match is (plugin AND declares-the-path), not plugin alone, and the
 * difference is not theoretical: ONE plugin may register SEVERAL
 * providers on one context — paged.sheet registers two, a swatches one
 * and a text one, because they answer different lanes about the same
 * selection. Keying on the plugin id alone reads the wrong entry's
 * declaration and hands back the wrong answer, which is one more reason
 * the identity is not the key here. The CAPABILITY is.
 */
function writableByDeclaration(
  active: readonly ShellActiveBindingProvider[],
  provider: string,
  path: PropertyPath,
): boolean {
  const entry = active.find(
    (p) => p.plugin === provider && (p.provides.paths?.includes(path) ?? false),
  );
  if (!entry) return false;
  const w = entry.provides.writablePaths;
  if (w === undefined) return true;
  return w.includes(path);
}

/**
 * Resolve ONE path on the current selection through the seam.
 *
 * `{source:"core"}` means nobody claimed — the caller reads the engine,
 * which is the whole of the fall-through rule. Everything else is a
 * CLAIM, including `absent`: a provider that owns the selection and has
 * no such property is answering, not abstaining, and re-reading core at
 * that point shows a spreadsheet cell the leading of whatever text the
 * caret last touched. That conflation is the single most expensive one
 * on this axis, because the two selections are independent — entering a
 * plugin's edit context does not clear the text caret.
 */
export async function resolveSelectionProperty(
  host: ShellBindingProviderHost,
  path: PropertyPath,
  scope: "element" | "content",
): Promise<SelectionResolution> {
  let r: ShellBindingReadResult;
  try {
    r = await host.readProperty({ path, target: { kind: "selection", scope } });
  } catch {
    // A throwing provider must not wedge the panel; core answers.
    return { source: "core" };
  }
  if (!r.resolved) return { source: "core" };
  return {
    source: "provider",
    provider: r.provider,
    read: r.read,
    writable: writableByDeclaration(host.activeProviders(), r.provider, path),
  };
}

/**
 * Write ONE path on the current selection through the seam. `false`
 * means NOBODY claimed it and the caller writes core.
 *
 * The caller must NOT treat `false` as "core, then" for a path a
 * provider CLAIMED on the read — that is the write-side form of the
 * `absent` lie, and it is why `writablePaths` exists: a read-only
 * provider says so up front, the control renders read-only, and this
 * function is never reached for it.
 */
export async function writeSelectionProperty(
  host: ShellBindingProviderHost,
  path: PropertyPath,
  scope: "element" | "content",
  value: Value,
): Promise<boolean> {
  try {
    const w = await host.writeProperty({
      path,
      target: { kind: "selection", scope },
      value,
    });
    return w.handled;
  } catch {
    // The provider owned it and threw. Reporting "not handled" here
    // would send the same write to core behind its back.
    return true;
  }
}

/**
 * The selection-lane sibling of {@link useCollectionPathOffered} /
 * {@link useCollectionOpOffered}: may a control bound to `path` WRITE,
 * given who is active? `true` when no active provider declares the path
 * (core answers, and core writes everything it models).
 *
 * Exported for panels with bespoke controls that resolve their own
 * bindings; the composition-rendered leaves get this for free, because
 * `useBindings` withholds `onCommit` and the leaves already render a
 * missing commit path as read-only.
 */
export function useSelectionPathWritable(path: PropertyPath): boolean {
  const active = useActiveBindingProviders();
  // The owner is the entry that DECLARES the path — see
  // `writableByDeclaration`: one plugin may register several providers on
  // one context, so "the first entry from that plugin" is a different
  // question and sometimes a different answer.
  const owner = active.find((p) => p.provides.paths?.includes(path));
  if (!owner) return true;
  const w = owner.provides.writablePaths;
  return w === undefined ? true : w.includes(path);
}

/** Resolve one typed path at one target through the seam. Returns
 *  `{source:"core"}` when no active provider claims it — the caller then
 *  reads the engine. An `absent` answer comes back as a PROVIDER answer
 *  and must be rendered as a blank control, never re-read from core. */
export function useProviderProperty(
  path: PropertyPath,
  target: ShellBindingTarget | null,
): ProvidedProperty {
  const host = useBindingProviderHost();
  const tick = useProviderTick(host);
  const [state, setState] = useState<ProvidedProperty>(CORE_ANSWERS);
  const key = target ? JSON.stringify(target) : "";
  // No registry, or no target: core answers (set while rendering, as in
  // `useProvidedCollection`).
  const asks = host !== null && key !== "";
  if (!asks && state.source !== "core") setState(CORE_ANSWERS);
  useEffect(() => {
    if (!host || key === "") return;
    let cancelled = false;
    void host
      .readProperty({ path, target: JSON.parse(key) as ShellBindingTarget })
      .then((r) => {
        if (cancelled) return;
        setState(
          r.resolved
            ? { source: "provider", provider: r.provider, read: r.read }
            : { source: "core" },
        );
      })
      .catch(() => {
        if (!cancelled) setState({ source: "core" });
      });
    return () => {
      cancelled = true;
    };
  }, [host, path, key, tick]);
  return state;
}

// --------------------------------------------------------------- writes

/** What a provider-first write did. `provider` is `null` when the write
 *  went to core. */
export interface ProvidedWrite {
  applied: boolean;
  provider: string | null;
  error?: unknown;
}

/**
 * The write half of the seam: offer a mutation to the active providers,
 * and send it to the engine only if nobody claimed it.
 *
 * The mutation is CORE'S OWN VOCABULARY, unchanged — a Layers panel
 * sends `layerMove` / `layerSetVisible` whoever is listening. A provider
 * that owns the current rows intercepts and honours it in its own realm;
 * that translation is the PROVIDER's business, never the panel's. This
 * is "no branching on plugin identity" applied to writes.
 *
 * Note the two refusals are different and both are reported honestly:
 * `handled:false` means nobody claimed (→ core), while a claimed write
 * that failed comes back `applied:false` WITH the provider named. The
 * caller can tell "core rejected this" from "the owner said no".
 */
export function useProviderFirstMutate(): (
  mutation: Mutation,
  objectOps?: readonly ShellObjectOp[],
) => Promise<ProvidedWrite> {
  const host = useBindingProviderHost();
  const client = useCanvasClient();
  const model = useObjectModel();
  // eslint-disable-next-line no-restricted-syntax -- not a plain binding (ADR 229)
  return useCallback(
    async (
      mutation: Mutation,
      objectOps?: readonly ShellObjectOp[],
    ): Promise<ProvidedWrite> => {
      if (host) {
        let offered: ShellBindingWriteResult;
        try {
          offered = await host.applyMutation(mutation);
        } catch (err) {
          // A throwing provider is a bug in the provider, not a reason
          // to silently write core behind its back — it OWNED the op.
          return { applied: false, provider: null, error: err };
        }
        if (offered.handled) {
          const outcome = offered.outcome as
            { applied: boolean; error?: unknown } | undefined;
          return {
            applied: outcome?.applied === true,
            provider: offered.provider,
            error: outcome?.error,
          };
        }
      }
      // Nobody claimed it — core answers. ADR 323: when the caller names
      // the same write as object-model ops and the app wired `host.objects`,
      // it goes through the shared registry (ONE batch = one undo step),
      // exactly like a schema-driven field's commit.
      if (model && objectOps && objectOps.length > 0) {
        const r = await model.objects.batch(objectOps);
        return r.applied
          ? { applied: true, provider: null }
          : {
              applied: false,
              provider: null,
              error: `${r.code ?? "failed"}: ${r.reason ?? "refused"}`,
            };
      }
      //
      // `client.mutate` RESOLVES on a rejected mutation (the failure
      // arrives as a `mutationFailed` reply, it does not throw), so the
      // reply is INSPECTED. A bare `.catch` here would swallow exactly
      // the loud rejection an absolute-index reorder exists to give.
      try {
        const reply = await client.mutate(mutation);
        if (reply.kind === "mutationFailed") {
          return {
            applied: false,
            provider: null,
            error: reply.payload.error,
          };
        }
        return { applied: true, provider: null };
      } catch (err) {
        return { applied: false, provider: null, error: err };
      }
    },
    [host, client, model],
  );
}

// ------------------------------------------------- workspace + readouts

/** The active context's workspace and the frame it was entered on. */
export interface ContextWorkspace {
  workspace: ShellWorkspace;
  elementId: string | null;
}

/**
 * Extensions ADR 340 — the workspace of the ACTIVE edit context, or
 * `null` (no context, or one that declines): the rulers then measure the
 * page, and only the document's own guides and grid show. Re-read
 * whenever the provider stack changes or a provider invalidates.
 */
export function useContextWorkspace(): ContextWorkspace | null {
  const host = useBindingProviderHost();
  const tick = useProviderTick(host);
  const [ws, setWs] = useState<ContextWorkspace | null>(null);
  const lane = Boolean(host?.readWorkspace);
  useEffect(() => {
    if (!host?.readWorkspace) return;
    let cancelled = false;
    void host
      .readWorkspace()
      .then((r) => {
        if (cancelled) return;
        setWs(
          r.resolved
            ? { workspace: r.workspace, elementId: r.elementId }
            : null,
        );
      })
      .catch(() => {
        if (!cancelled) setWs(null);
      });
    return () => {
      cancelled = true;
    };
  }, [host, tick]);
  return lane ? ws : null;
}

const NO_SECTIONS: readonly ShellReadoutSection[] = [];

/**
 * Extensions ADR 340 — the rows the active context adds to a readout
 * surface (the Info panel), re-read on every provider change. Empty when
 * no active provider adds any.
 */
export function useProvidedReadouts(
  surface: "info",
): readonly ShellReadoutSection[] {
  const host = useBindingProviderHost();
  const tick = useProviderTick(host);
  const [sections, setSections] =
    useState<readonly ShellReadoutSection[]>(NO_SECTIONS);
  const lane = Boolean(host?.readReadouts);
  useEffect(() => {
    if (!host?.readReadouts) return;
    let cancelled = false;
    void host
      .readReadouts({ surface })
      .then((r) => {
        if (!cancelled) setSections(r.resolved ? r.sections : NO_SECTIONS);
      })
      .catch(() => {
        if (!cancelled) setSections(NO_SECTIONS);
      });
    return () => {
      cancelled = true;
    };
  }, [host, tick, surface]);
  return lane ? sections : NO_SECTIONS;
}
