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

// ADR 323 — the host side of `host.objects` in the panel tree.
//
// The app builds ONE shared object registry (the same instance it injects
// into every bundle host as `objects`) and publishes it here through
// `<PagedShell objectModel>`. `useObjectProperty` is what a schema-driven
// field (`PropertyField`) reads and writes through:
//
//   · its TARGETS are the selection's addresses (ADR 131), or an explicit
//     address list (a plugin object, the document);
//   · its TYPE is the target kind's schema row (ADR 132) — the field never
//     guesses a type from a path name;
//   · a commit is ONE `batch` over every target = one undo step;
//   · ADR 023's binding-provider lane still wins while a plugin's edit
//     context claims the path (that lane speaks wire values; the app
//     supplies the wire variant per path), so migrating a panel onto
//     PropertyField keeps every retarget the composition renderer had.
//
// Absent (`null`) is first-class: the field renders disabled, exactly
// like a leaf with no write path.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type PropsWithChildren,
} from "react";

import type { ElementId, PropertyPath, Value } from "@paged-media/client";

import { useCanvasClient } from "../state/canvas-client-context";
import { useSelection } from "../state/selection-context";
import { useContentSelection } from "../state/content-selection-context";
import { useStoryRange, type StoryRangeId } from "../state/story-range";
import { useDataService } from "../state/data-door";
import {
  resolveSelectionProperty,
  useBindingProviderHost,
  writeSelectionProperty,
  type SelectionResolution,
} from "./binding-providers";
import { useReportBindingSurface } from "./panel-binding-surface";
import type {
  ShellObjectModelHost,
  ShellObjectOp,
  ShellObjectValue,
  ShellObjectWriteResult,
  ShellPropertySchema,
  ShellValueEdit,
} from "./object-model-types";
import {
  applyValueEdit,
  probeBinding,
  type FieldBinding,
  reduceValues,
  setOps,
  type FieldState,
} from "./property-field-model";

const Context = createContext<ShellObjectModelHost | null>(null);

/** The schema row of a path. An INDEXED path (`rows[2].height`,
 *  `labels[x-paged:acme]`) matches its family row (`rows[i].height` /
 *  `rows[].height`, `labels[key]`). */
export function findSchemaRow<R extends { path: string }>(
  rows: readonly R[],
  path: string,
): R | null {
  const exact = rows.find((r) => r.path === path);
  if (exact || !path.includes("[")) return exact ?? null;
  const family = (p: string) => p.replace(/\[[^\]]*\]/g, "[]");
  const want = family(path);
  return (
    rows.find((r) => r.path.includes("[") && family(r.path) === want) ?? null
  );
}

export function ObjectModelProvider({
  host,
  children,
}: PropsWithChildren<{ host: ShellObjectModelHost | null }>) {
  return <Context.Provider value={host}>{children}</Context.Provider>;
}

/** The shared object model, or `null` when the app wired none. */
export function useObjectModel(): ShellObjectModelHost | null {
  return useContext(Context);
}

export interface ObjectPropertyRequest {
  path: string;
  /** `element` (default): the selected page items; `content`: the text
   *  selection as a story range. Ignored when `targets` is given. */
  scope?: "element" | "content";
  /** Explicit addresses (a plugin object, `doc`, a page). */
  targets?: readonly string[];
  /** Which kind's schema to read when nothing is targeted, so the field
   *  still knows its type (`frame` / `story` by scope otherwise). */
  schemaKind?: string;
  /** Read each target's name and lock too (`targets` of the result), for
   *  a field that previews an entry per object (Direct Layout 11.15). */
  targetRows?: boolean;
}

/** One target of a field: its address, its own value, and (asked with
 *  `targetRows`) its name and whether it is locked. */
export interface ObjectTarget {
  address: string;
  value: ShellObjectValue;
  /** The object's name; null when it has none (or was not asked). */
  name: string | null;
  /** The object is locked: an edit skips it, by name. */
  locked: boolean;
}

export interface ObjectProperty {
  row: ShellPropertySchema | null;
  state: FieldState;
  /** Each target's own read, in `addresses` order (names and locks only
   *  when the request asked for `targetRows`). */
  targets: readonly ObjectTarget[];
  /** The addresses a commit writes. */
  addresses: readonly string[];
  /** Address → the selection element it came from (for label reads). */
  elementOf(address: string): ElementId | null;
  /** `null` = nothing to write to (no target, read-only, refused).
   *  `options.coalesce` joins the write to the run of that key: a scrub's
   *  previews and release are one undo step (engine ADR 1304). */
  commit:
    | ((
        value: unknown,
        options?: { coalesce?: string },
      ) => Promise<ShellObjectWriteResult>)
    | null;
  /** §12.8 — one list / struct edit (add, remove, move, item / field set)
   *  over every target as ONE batch = one undo step: through the host's
   *  `editValue` (plugin-sdk) when it has one, else applied here to the
   *  shown value and written whole. `null` exactly when `commit` is. */
  edit: ((e: ShellValueEdit) => Promise<ShellObjectWriteResult>) | null;
  /** UXI-PNL-010 (editor ADR 1216) — a write that differs per target
   *  ("each width +5 mm"): `next` gets each target's own value and answers
   *  its new one (`undefined` leaves that target alone); all go as ONE
   *  batch, one undo step. `null` exactly when `commit` is, and for a path
   *  an edit context answers. */
  commitEach:
    | ((
        next: (current: unknown, address: string) => unknown | undefined,
      ) => Promise<ShellObjectWriteResult>)
    | null;
  /** The last refused commit, cleared by the next successful one. */
  error: string | null;
  /** A paged.data binding targets this path on (one of) the targets —
   *  asked of the data door (`data@1`) and its bindings. */
  bound: boolean;
  /** That binding: its source, record and value. */
  binding: FieldBinding | null;
  /** ADR 023 — the plugin whose edit context answered, else null. */
  provider: string | null;
  inferred: boolean;
}

const NONE: FieldState = { state: "none" };
const CORE_CLAIM: SelectionResolution = { source: "core" };
const NO_TARGETS: readonly ObjectTarget[] = [];
const NO_COLLECTIONS: readonly never[] = [];
const NO_PATHS: readonly PropertyPath[] = [];

/** The text selection's story range as an object-model target. The
 *  address grammar (ADR 131) has no cell part, so a table cell's own text
 *  is no target here (its offsets would name the story's body); a caret's
 *  paragraph does not travel either, and the engine's caret rule names it. */
function contentTarget(range: StoryRangeId | null): ElementId[] {
  return range && !range.id.cell ? [range] : [];
}

export function useObjectProperty(req: ObjectPropertyRequest): ObjectProperty {
  const model = useObjectModel();
  const providerHost = useBindingProviderHost();
  const { elementSelection } = useSelection();
  const { contentSelection } = useContentSelection();
  const scope = req.scope ?? "element";
  // The text selection in story characters (`state/story-range.tsx`).
  const rangeKey = JSON.stringify(
    useStoryRange(
      scope === "content" && !req.targets ? contentSelection : null,
    ),
  );

  // ------------------------------------------------------- targets
  // eslint-disable-next-line no-restricted-syntax -- a computed block, not a single expression (ADR 229)
  const targetIds = useMemo((): ElementId[] => {
    if (req.targets) return [];
    if (scope === "content")
      return contentTarget(JSON.parse(rangeKey) as StoryRangeId | null);
    return elementSelection;
  }, [req.targets, scope, rangeKey, elementSelection]);
  // eslint-disable-next-line no-restricted-syntax -- a computed block, not a single expression (ADR 229)
  const addresses = useMemo((): string[] => {
    if (req.targets) return [...req.targets];
    if (!model) return [];
    return targetIds.map((id) => model.addressOf(id));
  }, [req.targets, model, targetIds]);
  const addressesKey = JSON.stringify(addresses);
  // eslint-disable-next-line no-restricted-syntax -- a hook's result: callers may compare it (ADR 229)
  const elementOf = useCallback(
    (address: string): ElementId | null => {
      const i = addresses.indexOf(address);
      const fromSelection = i >= 0 ? (targetIds[i] ?? null) : null;
      // Explicit targets (a cell, a layer) carry no selection element;
      // the app maps the address back when it can.
      return fromSelection ?? model?.elementIdOf?.(address) ?? null;
    },
    [addresses, targetIds, model],
  );

  // ADR 023 — report the selection-bound PATH exactly like `useBindings`
  // does, so entering an edit context still knows which panels it would
  // displace. Explicit targets are not selection-bound.
  useReportBindingSurface(
    NO_COLLECTIONS,
    req.targets ? NO_PATHS : [req.path as PropertyPath],
  );

  // ---------------------------------------------- change ticks
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!model) return;
    const d = model.objects.onDidChange(() => setTick((n) => n + 1));
    return () => d.dispose();
  }, [model]);
  const [providerTick, setProviderTick] = useState(0);
  useEffect(() => {
    if (!providerHost) return;
    const d = providerHost.onDidChange(() => setProviderTick((n) => n + 1));
    return () => d.dispose();
  }, [providerHost]);

  // --------------------------------------------------------- schema
  const schemaKey =
    addresses[0] ?? req.schemaKind ?? (scope === "content" ? "story" : "frame");
  const [row, setRow] = useState<ShellPropertySchema | null>(null);
  // No model: no row. What only an absent model or target makes so is
  // set while rendering (React's "storing information from previous
  // renders"), here and below; the reads stay in the effects.
  if (!model && row !== null) setRow(null);
  useEffect(() => {
    if (!model) return;
    let cancelled = false;
    void model.objects
      .schema(schemaKey)
      .then((rows) => {
        if (!cancelled) setRow(findSchemaRow(rows, req.path));
      })
      .catch(() => {
        if (!cancelled) setRow(null);
      });
    return () => {
      cancelled = true;
    };
  }, [model, schemaKey, req.path]);

  // --------------------------------------------------------- values
  const [state, setState] = useState<FieldState>(NONE);
  const [targets, setTargets] = useState<readonly ObjectTarget[]>(NO_TARGETS);
  const targetRows = req.targetRows === true;
  // Nothing to read: no value, no target, not bound.
  const nothingToRead = !model || addresses.length === 0;
  if (nothingToRead && state !== NONE) setState(NONE);
  if (nothingToRead && targets !== NO_TARGETS) setTargets(NO_TARGETS);
  useEffect(() => {
    const list = JSON.parse(addressesKey) as string[];
    if (!model || list.length === 0) return;
    let cancelled = false;
    // A name or lock that cannot be read is no name and no lock: the field
    // still works, its preview names the object by its place.
    const rowOf = async (address: string) => {
      if (!targetRows || list.length < 2) return { name: null, locked: false };
      const [name, locked] = await Promise.all([
        model.objects.get(address, "itemName").catch(() => null),
        model.objects.get(address, "elementLocked").catch(() => null),
      ]);
      return {
        name:
          name?.kind === "value" &&
          typeof name.value === "string" &&
          name.value !== ""
            ? name.value
            : null,
        locked: locked?.kind === "value" && locked.value === true,
      };
    };
    void Promise.all([
      Promise.all(list.map((a) => model.objects.get(a, req.path))),
      Promise.all(list.map(rowOf)),
    ]).then(
      ([values, rows]) => {
        if (cancelled) return;
        setState(reduceValues(values));
        setTargets(
          list.map((address, i) => ({
            address,
            value: values[i]!,
            name: rows[i]!.name,
            locked: rows[i]!.locked,
          })),
        );
      },
      (err: unknown) => {
        if (cancelled) return;
        setState({ state: "refused", code: "failed", reason: String(err) });
        setTargets(NO_TARGETS);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [model, addressesKey, req.path, tick, targetRows]);

  // ------------------------------------- ADR 023 provider claim
  const wire = model?.wireOf?.(req.path) ?? null;
  const [claim, setClaim] = useState<SelectionResolution>(CORE_CLAIM);
  // No provider lane: core answers.
  const noClaimLane = !providerHost || !wire || !!req.targets;
  if (noClaimLane && claim.source !== "core") setClaim(CORE_CLAIM);
  useEffect(() => {
    if (!providerHost || !wire || req.targets) return;
    let cancelled = false;
    void resolveSelectionProperty(
      providerHost,
      req.path as PropertyPath,
      scope,
    ).then((r) => {
      if (!cancelled) setClaim(r);
    });
    return () => {
      cancelled = true;
    };
  }, [
    providerHost,
    wire,
    req.targets,
    req.path,
    scope,
    providerTick,
    tick,
    addressesKey,
  ]);

  // ---------------------------------------------------------- bound
  // Direct Layout ch32, Bound: the binding's source, record and value.
  const dataService = useDataService();
  const [binding, setBinding] = useState<FieldBinding | null>(null);
  if (nothingToRead && binding !== null) setBinding(null);
  useEffect(() => {
    const list = JSON.parse(addressesKey) as string[];
    if (!model || list.length === 0) return;
    let cancelled = false;
    void probeBinding(dataService, model.objects, list, req.path).then(
      (hit) => {
        if (!cancelled) setBinding(hit);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [model, addressesKey, req.path, tick, dataService]);
  const bound = binding !== null;

  // --------------------------------------------------------- commit
  const [error, setError] = useState<string | null>(null);
  // A refusal is about the targets and the path it was made on: other
  // targets, or another path, start without one.
  const errorFor = `${addressesKey} ${req.path}`;
  const [errorAt, setErrorAt] = useState(errorFor);
  if (errorAt !== errorFor) {
    setErrorAt(errorFor);
    setError(null);
  }

  const claimed = claim.source === "provider" ? claim : null;
  const readOnly = row?.access === "readOnly" || row?.access === "derived";
  // Not applicable (R2, ADR 249): core answers `absent` when the object's
  // kind carries no such entry (an oval has no join, a rectangle no
  // arrowheads or columns, a text frame no fitting). With every target
  // answering so, the field reads as not applicable and sends nothing,
  // rather than offering a write the engine refuses. A list row is the
  // exception: there `absent` reads as the empty list, which can grow.
  const notApplicable =
    !claimed && state.state === "absent" && row?.type.kind !== "list";

  // eslint-disable-next-line no-restricted-syntax -- a computed block, not a single expression (ADR 229)
  const commit = useMemo(() => {
    if (claimed) {
      if (!claimed.writable || !providerHost || !wire) return null;
      return async (value: unknown): Promise<ShellObjectWriteResult> => {
        const handled = await writeSelectionProperty(
          providerHost,
          req.path as PropertyPath,
          scope,
          { type: wire, value } as unknown as Value,
        );
        return handled
          ? { applied: true, undoSteps: 1 }
          : {
              applied: false,
              undoSteps: 0,
              code: "failed",
              reason: "the edit context did not take the write",
            };
      };
    }
    if (!model || addresses.length === 0 || readOnly || notApplicable)
      return null;
    return async (
      value: unknown,
      options?: { coalesce?: string },
    ): Promise<ShellObjectWriteResult> => {
      const ops = setOps(addresses, req.path, value);
      const write = {
        label: req.path,
        ...(options?.coalesce !== undefined
          ? { coalesce: options.coalesce }
          : {}),
      };
      const r =
        ops.length === 1
          ? await model.objects.set(addresses[0], req.path, value, write)
          : await model.objects.batch(ops, write);
      setError(
        r.applied ? null : `${r.code ?? "failed"}: ${r.reason ?? "refused"}`,
      );
      return r;
    };
  }, [
    claimed,
    providerHost,
    wire,
    model,
    addresses,
    readOnly,
    notApplicable,
    req.path,
    scope,
  ]);

  const commitEach =
    commit && !claimed && model
      ? async (
          next: (current: unknown, address: string) => unknown | undefined,
        ): Promise<ShellObjectWriteResult> => {
          const values = await Promise.all(
            addresses.map((a) => model.objects.get(a, req.path)),
          );
          const ops: ShellObjectOp[] = [];
          addresses.forEach((address, i) => {
            const v = values[i];
            const out = next(v?.kind === "value" ? v.value : null, address);
            if (out !== undefined)
              ops.push(...setOps([address], req.path, out));
          });
          if (ops.length === 0) return { applied: true, undoSteps: 0 };
          const r = await model.objects.batch(ops, { label: req.path });
          setError(
            r.applied
              ? null
              : `${r.code ?? "failed"}: ${r.reason ?? "refused"}`,
          );
          return r;
        }
      : null;

  // eslint-disable-next-line no-restricted-syntax -- a computed block, not a single expression (ADR 229)
  const edit = useMemo(() => {
    if (!commit || !row) return null;
    const type = row.type;
    return async (e: ShellValueEdit): Promise<ShellObjectWriteResult> => {
      if (!claimed && model?.editValue) {
        const r = await model.editValue(addresses, req.path, e, {
          label: req.path,
        });
        setError(
          r.applied ? null : `${r.code ?? "failed"}: ${r.reason ?? "refused"}`,
        );
        return r;
      }
      // No editValue door (or an edit-context provider answers the
      // path): apply to the one shown value and write it whole.
      if (state.state !== "value" && state.state !== "absent") {
        const reason =
          state.state === "mixed"
            ? "the targets differ (mixed)"
            : "nothing to edit";
        setError(`invalidValue: ${reason}`);
        return { applied: false, undoSteps: 0, code: "invalidValue", reason };
      }
      const current =
        state.state === "value" ? state.value : (row.default ?? null);
      const next = applyValueEdit(current, e, type);
      if (!next.ok) {
        setError(`invalidValue: ${next.reason}`);
        return {
          applied: false,
          undoSteps: 0,
          code: "invalidValue",
          reason: next.reason,
        };
      }
      return commit(next.value);
    };
  }, [commit, row, claimed, model, addresses, req.path, state]);

  const shown: FieldState = claimed
    ? claimed.read.kind === "value"
      ? rawColourForSwatchField(wire, claimed.read.value)
        ? // WP4.10 — an edit context whose colour is not a swatch (an
          // image's foreground) answers a colour path with a RAW colour
          // (`swatchColor`). A swatch field cannot show one, so it reads
          // as not a swatch ("—") and still writes: picking a swatch
          // hands the owner a `colorRef` it resolves itself.
          { state: "absent" }
        : {
            state: "value",
            value: (claimed.read.value as { value?: unknown }).value ?? null,
          }
      : claimed.read.kind === "mixed"
        ? { state: "mixed" }
        : { state: "absent" }
    : state;

  return {
    row,
    state: shown,
    targets: claimed ? NO_TARGETS : targets,
    addresses,
    elementOf,
    commit,
    commitEach,
    edit,
    error,
    bound,
    binding,
    provider: claimed ? claimed.provider : null,
    inferred: !!(row && model?.isInferred?.(row)),
  };
}

/** Is `value` a raw colour answered for a path whose field is a swatch
 *  reference? (See `shown` in `useObjectProperty`.) */
function rawColourForSwatchField(wire: string | null, value: unknown): boolean {
  return (
    wire === "colorRef" &&
    (value as { type?: string } | null)?.type === "swatchColor"
  );
}

/** Read the element's IDML name and existing `x-paged:oid` label — the
 *  inputs of the durable bind target. */
export function useElementLabels() {
  const client = useCanvasClient();
  // eslint-disable-next-line no-restricted-syntax -- not a plain binding (ADR 229)
  return useCallback(
    async (id: ElementId | null) => {
      if (!id)
        return { name: null as string | null, oid: null as string | null };
      const props = await client.elementProperties(id).catch(() => null);
      const meta = props?.entries.find(
        (e) =>
          e.value?.type === "pluginMetadata" &&
          (e.value.value as { key?: string }).key === "x-paged:oid",
      );
      const raw = meta?.value as
        { value?: { value?: string | null } } | undefined;
      return {
        name: props?.name ?? null,
        oid: raw?.value?.value ?? null,
      };
    },
    [client],
  );
}
