// The session half of ADR 558 / 559: define a property binding against a
// live target (schema read through `host.objects`), apply property bindings
// as one batch, keep the element labels in step with the recipe, and rebuild
// the recipe from the labels when the session part is gone. `session.ts`
// spreads these methods into the session (like `reviewMethods`); the state
// they touch is the session's own, passed in by reference.

import type {
  BundleHost,
  DataRecordStatus,
  ElementId,
  Mutation,
  PropertySchema,
} from "@paged-media/plugin-api";

import {
  DATA_LABEL_KEY,
  labelData,
  oidOfSelector,
  oidSelector,
  type PropertyApply,
} from "../../data-host-model/src";
import { ENGINE_NOT_BUILT, type DataEngineLike } from "./engine";
import {
  carriesRecipe,
  labelledElements,
  labelOps,
  pageJson,
  type HostFacts,
  type LabelledElement,
  type PayloadJson,
} from "./labels";
import {
  propertiesLowered,
  writeProperties,
  type PropertyLaneResult,
} from "./property-lane";
import {
  engineRecordStatus,
  ownRecords,
  recordInstances,
  toDataRecordStatus,
  withRecords,
  type PlacedRecord,
} from "./record-status";
import { textVariablesOn } from "./text-variables";
import { errText } from "./err-text";
import { labelledFrames, type Wanted } from "./variable-stories";

type Diagnostic = {
  level: "error" | "warn" | "info";
  source: "binding" | "restore" | "persist" | "refresh";
  message: string;
  binding?: string;
};

/** The session internals the property lane works on (by reference). */
export interface PropertyContext {
  host: BundleHost;
  ensureEngine(): Promise<DataEngineLike>;
  engineIfUp(): DataEngineLike | null;
  /** Load a recipe as the engine's (boots it). */
  loadRecipe(payload: PayloadJson): Promise<DataEngineLike>;
  report(d: Diagnostic): void;
  markDirty(): void;
  /** Write a pending session change now, so the next document write
   *  carries the document label naming it (doc-label.ts). */
  settleLabel(): Promise<void>;
  emit(): void;
  bindingKinds: Map<string, string>;
  bindingIds: string[];
  queries: Map<string, { id: string; sql: string }>;
  sourceNames: string[];
  visibilityTargets: Map<string, { elementId: string; kind?: string }>;
  imageTargets: Map<string, { elementId: string; fit?: string }>;
  barcodeTargets: Map<string, { elementId: string }>;
  loweredInto: Map<string, ElementId>;
  ruleTargets: Map<
    string,
    {
      query: string;
      target: { kind: string; storyId: string; [k: string]: unknown };
    }
  >;
  /** The stories each variable binding was placed into (data ADR 564): a
   *  text variable's instances are not listed by story, so its frame is
   *  found through these. */
  variableStories: Map<string, Set<string>>;
  /** The same as the document's text says it (`storiesOfVariables`): a
   *  reopened document's. */
  variableInstances(wanted: Wanted): Promise<Map<string, Set<string>>>;
  /** Property bindings carried by an element: binding → oid. */
  hostOids: Map<string, string>;
  /** …and the element (raw `Self`) while this session knows it. */
  hostElements: Map<string, ElementId>;
  /** File sources whose bytes must be imported again (restored from labels). */
  relink: string[];
  /** The bindings that keep a record key (engine ADR 1381). */
  keyed: ReadonlySet<string>;
  /** Where the property waiting for its data is kept: with its document. */
  memory(): { draft: PropertyDraft | null };
}

/** What defining a property binding needs. */
export interface PropertyBindingSpec {
  /** An address (`rectangle:u12`), a selector (`textFrame[name="Price"]`)
   *  or a plugin address. A single page item is made durable: the binding is
   *  carried by its label and targets it by its oid. */
  target: string;
  path: string;
  query: string;
  expr: string;
  coerce?: "strict" | "lenient";
  missing?: "keepLast" | "clear" | "default" | "error";
  /** The ADR 132 schema row (JSON or object); read from the target when absent. */
  schema?: PropertySchema | string;
}

/** How a definition change reaches the element labels (ADR 559).
 *  `write` (the default): one document write of its own, which also carries
 *  the document label naming the new session version, so undoing it takes
 *  the session back too. `defer`: nothing is written; the caller plans the
 *  labels (`planLabelOps`) and commits them in its own write (host.objects:
 *  the binding kind returns them as its ObjectWrite, one undo step). */
export interface LabelMode {
  labels?: "write" | "defer";
}

export interface DefineResult {
  ok: boolean;
  reason?: string;
  /** What kind of refusal it is, where a script needs to tell. */
  code?: "unknownAddress";
  /** The durable selector the binding resolves through. */
  selector?: string;
}

/** One property binding, as a reader (the editor's badge) wants it. */
export interface PropertyBindingInfo {
  binding: string;
  path: string;
  selector: string;
  /** The objects it names now. */
  addresses: string[];
  status: string | null;
}

const PAGE_ITEM = /^(textFrame|rectangle|oval|polygon|graphicLine|group):(.+)$/;

/** `rectangle:u12` → its ElementId (page items only). */
export function elementOfAddress(address: string): ElementId | null {
  const m = PAGE_ITEM.exec(address);
  return m ? ({ kind: m[1], id: m[2] } as ElementId) : null;
}

/** A selector that already names its target durably (name / label based). */
const durable = (s: string) =>
  /\[(name|label)[.=*^!]/.test(s) || s.startsWith("plugin:");

/** The oid another surface (the editor) gave an element: `x-paged:oid`. */
function sharedOid(
  meta: readonly { key: string; value: string }[] | undefined,
): string | null {
  const entry = meta?.find((m) => m.key === "x-paged:oid");
  if (!entry) return null;
  try {
    const parsed = JSON.parse(entry.value) as { data?: unknown } | string;
    const v =
      typeof parsed === "string" ? parsed : (parsed as { data?: unknown }).data;
    if (typeof v === "string" && /^[A-Za-z0-9_-]{2,64}$/.test(v)) return v;
    const nested = (v as { oid?: unknown } | null)?.oid;
    return typeof nested === "string" && /^[A-Za-z0-9_-]{2,64}$/.test(nested)
      ? nested
      : null;
  } catch {
    return /^[A-Za-z0-9_-]{2,64}$/.test(entry.value) ? entry.value : null;
  }
}

type TreeNode = {
  id?: ElementId | null;
  children?: readonly TreeNode[];
  pluginMetadata?: readonly { key: string; value: string }[];
};

function findNode(tree: readonly TreeNode[], id: string): TreeNode | null {
  for (const n of tree) {
    if (n.id && n.id.id === id) return n;
    const inner = n.children ? findNode(n.children, id) : null;
    if (inner) return inner;
  }
  return null;
}

/** A "Bind to data…" request waiting for its query and expression. */
export interface PropertyDraft {
  selector: string;
  path: string;
  schema: string;
}

export function propertyMethods(ctx: PropertyContext) {
  const { host } = ctx;

  async function tree(): Promise<TreeNode[]> {
    try {
      return (await host.document.tree()) as unknown as TreeNode[];
    } catch {
      return [];
    }
  }

  /** The text frame a story starts in. */
  async function firstFrame(storyId: string): Promise<string | null> {
    try {
      return (await host.document.frameChain(storyId))[0]?.frameId ?? null;
    } catch {
      return null;
    }
  }

  async function storyHosted(
    payload: PayloadJson,
    elements: readonly LabelledElement[],
  ): Promise<HostFacts["storyHosted"]> {
    const out = new Map<string, { frame: string; extra?: unknown }>();
    const variables = (payload.bindings ?? [])
      .filter((b) => b.kind === "variable")
      .map((b) => b.id);
    if (variables.length > 0) {
      try {
        const fields = (await host.document.placeholders()).filter(
          (p) => p.plugin === "media.paged.data",
        );
        for (const id of variables) {
          const f = fields.find((x) => x.key === id);
          const frame = f ? await firstFrame(f.storyId) : null;
          if (frame) out.set(id, { frame });
        }
      } catch {
        // no field read: the variables stay in the document label
      }
    }
    // A text variable (ADR 559): the first frame of a story it was placed
    // into that still has one.
    const left = variables.filter((id) => !out.has(id));
    const unknown = left.filter((id) => !ctx.variableStories.has(id));
    const shown =
      unknown.length > 0
        ? await ctx.variableInstances(labelledFrames(unknown, elements))
        : null;
    for (const id of left) {
      const stories = ctx.variableStories.get(id) ?? shown?.get(id) ?? [];
      for (const story of stories) {
        const frame = await firstFrame(story);
        if (frame) {
          out.set(id, { frame });
          break;
        }
      }
    }
    for (const [id, t] of ctx.ruleTargets) {
      const frame = await firstFrame(t.target.storyId);
      if (!frame) continue;
      // A table rule's cells are addressed `cell:<table>/<r>,<c>`; InDesign
      // renumbers the table's `Self`, so the label names the table by its
      // place in the story (protocol 71: `story:<id> > table`). The label
      // stays on the story's frame — never on a cell.
      const target: Record<string, unknown> = {
        ...t.target,
        storyId: "$story",
      };
      if (
        t.target.kind === "tableColumn" &&
        typeof t.target.tableId === "string"
      ) {
        const index = await tableIndexInStory(
          t.target.storyId,
          t.target.tableId,
        );
        if (index !== null)
          Object.assign(target, { tableId: "$table", tableIndex: index });
      }
      out.set(id, { frame, extra: { query: t.query, target } });
    }
    return out;
  }

  /** The place of table `tableId` among the tables of story `storyId`
   *  (protocol 71 query), or null when the host cannot say. */
  async function tableIndexInStory(
    storyId: string,
    tableId: string,
  ): Promise<number | null> {
    const objects = host.objects;
    if (!(await textVariablesOn(host))) return null;
    try {
      const i = (await objects.query(`story:${storyId} > table`)).indexOf(
        `table:${tableId}`,
      );
      return i >= 0 ? i : null;
    } catch {
      return null;
    }
  }

  /** The table at `index` in story `storyId` today, or null. */
  async function tableInStory(
    storyId: string,
    index: number,
  ): Promise<string | null> {
    const objects = host.objects;
    try {
      const t = (await objects.query(`story:${storyId} > table`))[index];
      return t ? t.slice("table:".length) : null;
    } catch {
      return null;
    }
  }

  /** The element-label ops the recipe asks for now (none when they agree). */
  async function planLabelOps(): Promise<Mutation[]> {
    const e = ctx.engineIfUp();
    if (!e) return [];
    const payload = (e.payload() ?? {}) as PayloadJson;
    const elements = labelledElements(await tree());
    const facts: HostFacts = {
      hostOids: ctx.hostOids,
      hostElements: ctx.hostElements,
      visibility: ctx.visibilityTargets,
      image: ctx.imageTargets,
      barcode: ctx.barcodeTargets,
      lowered: ctx.loweredInto,
      storyHosted: await storyHosted(payload, elements),
    };
    return labelOps(e, facts, elements);
  }

  /** Write the element labels the recipe asks for (one mutate, or none).
   *  Always a batch, so the session's label rider adds the document label
   *  naming the pending session version: the write and the session change
   *  are one undo step, and undo takes the session back (followLabel). */
  async function syncLabels(): Promise<{ written: number }> {
    const ops = await planLabelOps();
    if (ops.length === 0) return { written: 0 };
    const out = await host.document.mutate({
      op: "batch",
      args: { ops },
    } as never);
    if (!out.applied) {
      ctx.report({
        level: "warn",
        source: "persist",
        message: `the binding labels were not written: ${errText(out.error)}`,
      });
      return { written: 0 };
    }
    return { written: ops.length };
  }

  /** A definition changed: write its labels now (with the session label
   *  riding along), unless the caller commits them itself. */
  async function definitionChanged(mode: LabelMode | undefined): Promise<void> {
    ctx.markDirty();
    if (mode?.labels === "defer") return;
    await ctx.settleLabel();
    await syncLabels();
  }

  /** Rebuild the session from the labels (the part is gone). `true` when
   *  the document carried bindings. */
  async function restoreLabels(documentLabel?: unknown): Promise<boolean> {
    const elements = labelledElements(await tree());
    let recipe: PayloadJson | null = null;
    try {
      // The open already read the document label (labelledSession); read it
      // here only when it did not.
      const doc = (
        documentLabel !== undefined
          ? documentLabel
          : await host.document.getDocumentMetadata()
      ) as {
        data?: { recipe?: PayloadJson };
      } | null;
      recipe = doc?.data?.recipe ?? null;
    } catch {
      recipe = null;
    }
    const restored = carriesRecipe(elements, recipe)
      ? (await ctx.ensureEngine()).restore_from_labels?.(
          elements
            .filter((x) => x.label !== null)
            .map(({ element, label }) => ({ element, label })),
          recipe ? JSON.stringify({ v: 1, data: { recipe } }) : undefined,
        )
      : undefined;
    const bindings = restored?.payload.bindings ?? [];
    if (
      !restored ||
      (bindings.length === 0 && (restored.payload.queries ?? []).length === 0)
    ) {
      if (elements.some((x) => x.data !== null)) {
        ctx.report({
          level: "info",
          source: "restore",
          message:
            "this document carries data content but no binding recipe (its session was not saved with it): the content stays as it is, without live bindings",
        });
      }
      return false;
    }
    // Rules point into a story: today's story id of the frame they live in.
    const hosted = Object.entries(restored.facts.storyHosted);
    const rules = hosted.filter(([id]) =>
      bindings.some((b) => b.id === id && b.kind === "rule"),
    );
    // A variable's label names its frame: today's story of it is where the
    // variable is (data ADR 564 checks it for overset).
    // Placeholder fields name their stories: only text variables ask.
    const variables =
      hosted.length > 0 && (await textVariablesOn(host))
        ? hosted.filter(([id]) =>
            bindings.some((b) => b.id === id && b.kind === "variable"),
          )
        : [];
    const frameStory = new Map<string, string>();
    if (rules.length > 0 || variables.length > 0) {
      try {
        for (const s of await host.document.collection<{ selfId: string }>(
          "stories",
        )) {
          for (const link of await host.document.frameChain(s.selfId))
            frameStory.set(link.frameId, s.selfId);
        }
      } catch {
        // no story read: the rules report below
      }
    }
    await ctx.loadRecipe(restored.payload);
    for (const b of bindings) {
      ctx.bindingKinds.set(b.id, b.kind);
      if (!ctx.bindingIds.includes(b.id)) ctx.bindingIds.push(b.id);
    }
    for (const q of restored.payload.queries ?? [])
      ctx.queries.set(q.id, { id: q.id, sql: String(q.sql ?? "") });
    const { facts } = restored;
    const known = <T>(of: Record<string, T>, into: Map<string, T>) => {
      for (const [id, at] of Object.entries(of)) into.set(id, at);
    };
    known(facts.hostOids, ctx.hostOids);
    known(facts.hostElements, ctx.hostElements);
    known(facts.visibility, ctx.visibilityTargets);
    known(facts.image, ctx.imageTargets);
    known(facts.barcode, ctx.barcodeTargets);
    known(facts.lowered, ctx.loweredInto);
    for (const [id, h] of variables) {
      const story = frameStory.get(h.frame);
      if (story) ctx.variableStories.set(id, new Set([story]));
    }
    for (const [id, h] of rules) {
      const extra = h.extra as
        | {
            query?: string;
            target?: {
              kind: string;
              storyId: string;
              tableId?: string;
              tableIndex?: number;
            };
          }
        | undefined;
      const story = frameStory.get(h.frame);
      let target: {
        kind: string;
        storyId: string;
        [k: string]: unknown;
      } | null =
        extra?.target && story ? { ...extra.target, storyId: story } : null;
      if (target && extra?.target?.tableId === "$table") {
        // The table by its place in the story (its `Self` is today's).
        const tableId = await tableInStory(
          story!,
          extra.target.tableIndex ?? 0,
        );
        if (tableId) {
          const { tableIndex: _i, ...rest } = target;
          target = { ...rest, tableId };
        } else {
          target = null;
        }
      }
      if (extra?.query && target) {
        ctx.ruleTargets.set(id, { query: extra.query, target });
      } else {
        ctx.report({
          level: "warn",
          source: "restore",
          binding: id,
          message:
            "the rule's target could not be found again — pick it in the Bindings panel",
        });
      }
    }
    for (const s of restored.relink) {
      if (!ctx.sourceNames.includes(s.id)) ctx.sourceNames.push(s.id);
      if (!ctx.relink.includes(s.id)) ctx.relink.push(s.id);
      ctx.report({
        level: "warn",
        source: "restore",
        message: s.remote
          ? `re-link data source "${s.id}": the document was saved without its data — load the remote source again`
          : `re-link data source "${s.id}"${s.file ? ` (${s.file})` : ""}: the document was saved without its data (by another application) — import the file again`,
      });
    }
    ctx.report({
      level: "info",
      source: "restore",
      message: `Restored ${bindings.length} binding(s) from the document's labels (${restored.fromElements} from page items); the data itself must be re-linked.`,
    });
    // The part is the cache: write it again.
    ctx.markDirty();
    ctx.emit();
    return true;
  }

  return {
    syncLabels,
    planLabelOps,
    restoreLabels,

    async addPropertyBinding(
      id: string,
      spec: PropertyBindingSpec,
      mode?: LabelMode,
    ): Promise<DefineResult> {
      const objects = host.objects;
      let addresses: string[];
      try {
        addresses = await objects.query(spec.target);
      } catch (err) {
        return {
          ok: false,
          reason: `the target ${spec.target} is not an address or a selector (${errText(err)})`,
        };
      }
      if (addresses.length === 0)
        return {
          ok: false,
          reason: `the target ${spec.target} names nothing in this document`,
        };
      // The schema row the value coerces to.
      let row: PropertySchema | null = null;
      if (spec.schema) {
        try {
          row =
            typeof spec.schema === "string"
              ? (JSON.parse(spec.schema) as PropertySchema)
              : spec.schema;
        } catch {
          return { ok: false, reason: "the schema row is not JSON" };
        }
      } else {
        row =
          (await objects.schema(addresses[0]!)).find(
            (r) => r.path === spec.path,
          ) ?? null;
      }
      if (!row || row.path !== spec.path)
        return {
          ok: false,
          reason: `${addresses[0]} has no property "${spec.path}"`,
        };
      if (row.access === "readOnly" || row.access === "derived")
        return { ok: false, reason: `"${spec.path}" is ${row.access}` };
      // A single page item named by a raw id becomes durable: its label
      // carries the binding and its oid (shared with `x-paged:oid` when
      // another surface already gave it one).
      let selector = spec.target;
      const element =
        addresses.length === 1 ? elementOfAddress(addresses[0]!) : null;
      const givenOid = oidOfSelector(spec.target);
      if (element && (givenOid || !durable(spec.target))) {
        // A single page item by a raw id (or by its oid already) is carried
        // by its own label and targeted by its oid (shared with
        // `x-paged:oid` when another surface gave it one).
        const node = findNode(await tree(), element.id as string);
        const ours = labelData(
          node?.pluginMetadata?.find((m) => m.key === DATA_LABEL_KEY)?.value,
        );
        const oid =
          givenOid ??
          (typeof ours?.oid === "string" ? ours.oid : null) ??
          sharedOid(node?.pluginMetadata) ??
          (await ctx.ensureEngine()).oid_for?.(element.id as string, id, []);
        if (!oid) return { ok: false, reason: ENGINE_NOT_BUILT };
        selector = oidSelector(oid);
        ctx.hostOids.set(id, oid);
        ctx.hostElements.set(id, element);
      } else if (element) {
        // A durable selector (a name, a label) naming one page item: its
        // label carries the binding, the selector stays as written.
        ctx.hostOids.delete(id);
        ctx.hostElements.set(id, element);
      } else {
        // Several objects, or not a page item: the document label carries it.
        ctx.hostOids.delete(id);
        ctx.hostElements.delete(id);
      }
      const schema = {
        type: row.type,
        ...(row.nullable ? { nullable: true } : {}),
        ...(row.range
          ? {
              range: { min: row.range.min ?? null, max: row.range.max ?? null },
            }
          : {}),
        ...(row.default !== undefined ? { default: row.default } : {}),
      };
      const e = await ctx.ensureEngine();
      try {
        e.define_binding({
          id,
          kind: "property",
          target: { selector },
          path: spec.path,
          query: spec.query,
          expr: spec.expr,
          schema,
          coerce: spec.coerce ?? "strict",
          missing: spec.missing ?? "keepLast",
        });
      } catch (err) {
        return {
          ok: false,
          reason: `the engine refused the definition: ${errText(err)}`,
        };
      }
      ctx.bindingKinds.set(id, "property");
      if (!ctx.bindingIds.includes(id)) ctx.bindingIds.push(id);
      await definitionChanged(mode);
      ctx.emit();
      return { ok: true, selector };
    },

    async removeBinding(id: string, mode?: LabelMode): Promise<boolean> {
      const e = ctx.engineIfUp();
      const removed =
        e && typeof e.remove_binding === "function"
          ? e.remove_binding(id)
          : false;
      const i = ctx.bindingIds.indexOf(id);
      if (i >= 0) ctx.bindingIds.splice(i, 1);
      ctx.bindingKinds.delete(id);
      for (const m of [
        ctx.visibilityTargets,
        ctx.imageTargets,
        ctx.barcodeTargets,
        ctx.loweredInto,
        ctx.ruleTargets,
        ctx.hostOids,
        ctx.hostElements,
      ]) {
        (m as Map<string, unknown>).delete(id);
      }
      await definitionChanged(mode);
      ctx.emit();
      return removed || i >= 0;
    },

    /** Apply property bindings (all, or `ids`) over `record` as ONE
     *  `host.objects.batch`; with `withVisibility`, visibility bindings too
     *  (re-expressed as `elementVisible`). */
    async applyProperties(
      opts: {
        record?: number;
        ids?: readonly string[];
        withVisibility?: boolean;
      } = {},
    ): Promise<PropertyLaneResult> {
      const e = await ctx.ensureEngine();
      if (typeof e.resolve_properties_at !== "function") {
        return {
          applied: 0,
          undoSteps: 0,
          skipped: {},
          written: {},
          calls: 0,
        };
      }
      const withVisibility = opts.withVisibility ?? false;
      // Without a record, a binding that keeps a record key resolves at the
      // record with that key (engine ADR 1381), the others at the first; one
      // whose key is gone or held twice is not written, and says why. Still
      // one batch.
      const unresolved: Record<string, string> = {};
      const ids =
        opts.record === undefined &&
        ctx.keyed.size > 0 &&
        typeof e.kept_placement === "function"
          ? (opts.ids ??
            (((e.payload() ?? {}) as PayloadJson).bindings ?? [])
              .filter(
                (b) =>
                  b.kind === "property" ||
                  (withVisibility && b.kind === "visibility"),
              )
              .map((b) => b.id))
          : [];
      let applies: PropertyApply[];
      if (ids.some((id) => ctx.keyed.has(id))) {
        const byRecord = new Map<number, string[]>();
        for (const id of ids) {
          const at = ctx.keyed.has(id) ? e.kept_placement!(id) : null;
          if (at?.kind === "unresolved") {
            unresolved[id] = at.reason;
            continue;
          }
          const record = at?.record ?? 0;
          byRecord.set(record, [...(byRecord.get(record) ?? []), id]);
        }
        applies = [];
        for (const [record, group] of byRecord)
          applies.push(
            ...((e.resolve_properties_at(record, withVisibility, group) ??
              []) as PropertyApply[]),
          );
      } else {
        applies = (e.resolve_properties_at(
          opts.record ?? 0,
          withVisibility,
          opts.ids ? [...opts.ids] : undefined,
        ) ?? []) as PropertyApply[];
      }
      const result = await writeProperties(
        host,
        applies,
        Object.fromEntries(ctx.hostOids),
      );
      for (const [binding, reason] of Object.entries(unresolved)) {
        result.skipped[binding] = reason;
        ctx.report({
          level: "error",
          source: "binding",
          binding,
          message: reason,
        });
      }
      for (const [binding, reason] of Object.entries(result.skipped)) {
        const failed =
          applies.find((a) => a.binding === binding)?.property.outcome
            .outcome === "fail";
        ctx.report({
          level: failed ? "error" : "info",
          source: "binding",
          binding,
          message: reason,
        });
      }
      return result;
    },

    /** The property and visibility writes of `record` as the engine's
     *  writer takes them (nothing is written), or null when nothing is bound
     *  that way. */
    async propertiesAt(record: number) {
      const e = await ctx.ensureEngine();
      const applies = (e.read_properties_at?.(record, true) ??
        []) as PropertyApply[];
      return applies.length === 0
        ? null
        : propertiesLowered(applies, Object.fromEntries(ctx.hostOids));
    },

    /** The property bindings on `address` (and `path`), for a badge. */
    async propertyBindings(
      filter: { address?: string; path?: string } = {},
    ): Promise<PropertyBindingInfo[]> {
      const e = ctx.engineIfUp();
      if (!e) return [];
      const objects = host.objects;
      const payload = (e.payload() ?? {}) as PayloadJson;
      const out: PropertyBindingInfo[] = [];
      for (const b of payload.bindings ?? []) {
        if (b.kind !== "property") continue;
        const path = String(b.path ?? "");
        if (filter.path && filter.path !== path) continue;
        const selector =
          (b.target as { selector?: string } | null)?.selector ?? "";
        let addresses: string[] = [];
        if (selector) {
          try {
            addresses = await objects.query(selector);
          } catch {
            addresses = [];
          }
        }
        if (filter.address && !addresses.includes(filter.address)) continue;
        let status: string | null = null;
        try {
          status = ((e.sync_state(b.id) as { status?: string } | null)
            ?.status ?? null) as string | null;
        } catch {
          status = null;
        }
        out.push({ binding: b.id, path, selector, addresses, status });
      }
      return out;
    },

    /** Redefine a binding from its whole definition (`{ id, kind, … }`).
     *  A property binding goes through `addPropertyBinding` (its target is
     *  resolved and its schema read again); any other kind replaces its
     *  engine definition and keeps its host-side target. */
    async redefineBinding(
      def: Record<string, unknown>,
      mode?: LabelMode,
    ): Promise<DefineResult> {
      const id = typeof def.id === "string" ? def.id : "";
      if (!id || typeof def.kind !== "string")
        return { ok: false, reason: "a definition needs an id and a kind" };
      if (def.kind === "property") {
        const target = (def.target as { selector?: string } | null)?.selector;
        if (!target)
          return {
            ok: false,
            reason: "a property binding needs { target: { selector } }",
          };
        return this.addPropertyBinding(
          id,
          {
            target,
            path: String(def.path ?? ""),
            query: String(def.query ?? ""),
            expr: String(def.expr ?? ""),
            ...(def.coerce ? { coerce: def.coerce as "strict" } : {}),
            ...(def.missing ? { missing: def.missing as "keepLast" } : {}),
            ...(def.schema
              ? {
                  schema: {
                    path: String(def.path ?? ""),
                    ...(def.schema as object),
                  } as PropertySchema,
                }
              : {}),
          },
          mode,
        );
      }
      if (!ctx.bindingKinds.has(id))
        return {
          ok: false,
          code: "unknownAddress",
          reason: `no ${def.kind} binding "${id}" to redefine: define it ${
            def.kind === "recordFlow"
              ? "in the Bindings panel"
              : "with media.paged.data.defineBinding"
          }`,
        };
      const e = await ctx.ensureEngine();
      try {
        e.define_binding(def);
      } catch (err) {
        return {
          ok: false,
          reason: `the engine refused the definition: ${errText(err)}`,
        };
      }
      ctx.bindingKinds.set(id, def.kind);
      await definitionChanged(mode);
      ctx.emit();
      return { ok: true };
    },

    /** One binding's definition (`{ id, kind, … }`), or null. */
    async bindingDefinition(
      id: string,
    ): Promise<Record<string, unknown> | null> {
      const e = ctx.engineIfUp();
      const def = ((e?.payload() ?? {}) as PayloadJson).bindings?.find(
        (b) => b.id === id,
      );
      return def ? { ...def } : null;
    },

    /** "Bind to data…": remember the target until the panel completes it. */
    setPropertyDraft(next: PropertyDraft | null): void {
      ctx.memory().draft = next;
      ctx.emit();
    },
    getPropertyDraft(): PropertyDraft | null {
      return ctx.memory().draft;
    },

    /** The page items each binding is placed in, by address (the data
     *  door's `placements`): the session's facts and the labels first, then
     *  a property binding's selector resolved through `host.objects`. */
    async placements(
      recordOf?: (binding: string) => number | undefined,
    ): Promise<PlacedRecord[]> {
      const e = ctx.engineIfUp();
      if (!e) return [];
      const payload = (e.payload() ?? {}) as PayloadJson;
      const elements = labelledElements(await tree());
      const facts: HostFacts = {
        hostOids: ctx.hostOids,
        hostElements: ctx.hostElements,
        visibility: ctx.visibilityTargets,
        image: ctx.imageTargets,
        barcode: ctx.barcodeTargets,
        lowered: ctx.loweredInto,
        storyHosted: await storyHosted(payload, elements),
      };
      const placed = e.placed_elements?.(pageJson(facts, elements)) ?? [];
      const out = placed.map((p) => ({
        binding: p.binding,
        address: `${p.element.kind}:${p.element.id}`,
      }));
      const objects = host.objects;
      const seen = new Set(placed.map((p) => p.binding));
      for (const b of payload.bindings ?? []) {
        if (b.kind !== "property" || seen.has(b.id)) continue;
        const sel = (b.target as { selector?: unknown } | null)?.selector;
        if (typeof sel !== "string") continue;
        try {
          for (const a of await objects.query(sel))
            if (elementOfAddress(a)) out.push({ binding: b.id, address: a });
        } catch {
          // A selector the document cannot answer now names nothing placed.
        }
      }
      // Editor ADR 291: the record each placement shows.
      return withRecords(
        out,
        payload,
        recordInstances(payload, elements),
        (query, instances, own) =>
          engineRecordStatus(e, query, instances, null, own),
        recordOf,
      );
    },

    /** Editor ADR 291: a query's records new, changed and placed since the
     *  document was written from it (the engine's `record_status`, with the
     *  page items that show one record each read from their labels). */
    async recordStatus(
      query: string,
      key: readonly string[] | null = null,
      recordOf?: (binding: string) => number | undefined,
    ): Promise<DataRecordStatus> {
      const e = ctx.engineIfUp();
      if (!e) return toDataRecordStatus(query, null);
      const payload = (e.payload() ?? {}) as PayloadJson;
      const instances = recordInstances(
        payload,
        labelledElements(await tree()),
      ).filter((i) => i.query === query);
      const own = ownRecords(payload, recordOf).filter(
        (o) => o.query === query,
      );
      return toDataRecordStatus(
        query,
        engineRecordStatus(
          e,
          query,
          [...instances.map((i) => i.record), ...own.map((o) => o.record)],
          key,
          own.map((o) => o.binding),
        ),
      );
    },

    async recipe(): Promise<PayloadJson> {
      const e = ctx.engineIfUp();
      return (e?.payload() ?? {}) as PayloadJson;
    },
  };
}

export type PropertyMethods = ReturnType<typeof propertyMethods>;
