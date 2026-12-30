// ADR 559 — bindings live in the document itself, in labels InDesign keeps.
//
// The `session` container part (persist.ts) is a CACHE: InDesign drops every
// part it does not know on open → save, and renumbers every `Self`. What it
// keeps is a page item's script label (`Properties/Label/KeyValuePair`). So
// each binding whose target is a page item is ALSO written into that item's
// label, self-contained — the binding definition with its target made
// relative ("the element carrying this label"), plus the queries it reads and
// the sources those read:
//
//   x-paged:media.paged.data = {"v":1,"data":{
//     "oid":     "pd-3f9c1a2b",            stable object id (minted once)
//     "bind":    [ <BindingDef>, … ],      targets: "host" / "$host"
//     "queries": [ <Query>, … ],
//     "sources": [ <DataSource>, … ],      descriptors only — never data, never secrets
//     "extra":   { "<binding>": {…} },     host-side facts (visibility kind, image fit, rule target)
//     …the lowered content's own keys (kind, binding, def, session) untouched
//   }}
//
// ONE key per element (the engine's caller gate allows `x-paged:<plugin id>`
// and nothing below it), merged into the element's single `<Label>` by
// core's writer. Values are ASCII (`\uXXXX`), so InDesign returns them
// byte-exact; `<?AID xxxx?>` is decoded on read anyway.
//
// Document-scope state (every source, query, template, data set, the locale)
// rides in the document label (`setDocumentMetadata`, protocol 69) next to
// the session-version pointer. On the published engine (0.69.0) that label is
// written into the container's own model part, NOT into `designmap.xml`, so
// it does not survive an InDesign save yet; the element labels do.
//
// The engine plans and reads the labels (`paged-data-session`'s `labels`, data
// ADR 573); this file hands it the page. A restore runs when the session part is missing: the
// recipe comes back from the labels (and the document label when it is
// there); only the data bytes are gone, and every file source asks to be
// re-linked.

import type { ElementId, Mutation } from "@paged-media/plugin-api";

import { DATA_LABEL_KEY, labelData } from "../../data-host-model/src";
import type { DataEngineLike, PageJson } from "./engine";

/** One binding definition as the engine payload carries it. */
export interface BindingJson {
  id: string;
  kind: string;
  query?: string;
  target?: unknown;
  [k: string]: unknown;
}

/** The engine payload (`DocumentPayload`) as JSON. */
export interface PayloadJson {
  sources?: { id: string; [k: string]: unknown }[];
  queries?: { id: string; [k: string]: unknown }[];
  templates?: unknown[];
  bindings?: BindingJson[];
  variables?: unknown;
  locales?: Record<string, unknown>;
}

/** The session facts only the host knows, by binding id. */
export interface HostFacts {
  /** Property bindings carried by an element: binding → oid. */
  hostOids: ReadonlyMap<string, string>;
  /** …and its element while the session knows it (before its label exists). */
  hostElements?: ReadonlyMap<string, ElementId>;
  visibility: ReadonlyMap<string, { elementId: string; kind?: string }>;
  image: ReadonlyMap<string, { elementId: string; fit?: string }>;
  barcode: ReadonlyMap<string, { elementId: string }>;
  /** Tables / record flows: the frame they were lowered into. */
  lowered: ReadonlyMap<string, ElementId>;
  /** Variables and rules: the text frame their story starts in. */
  storyHosted: ReadonlyMap<string, { frame: string; extra?: unknown }>;
}

/** A page item and our label on it, as written and read. */
export interface LabelledElement {
  element: ElementId;
  label: string | null;
  data: Record<string, unknown> | null;
}

type TreeNode = {
  id?: ElementId | null;
  children?: readonly TreeNode[];
  pluginMetadata?: readonly { key: string; value: string }[];
};

/** Every page item with our label decoded (one tree read). */
export function labelledElements(tree: readonly TreeNode[]): LabelledElement[] {
  const out: LabelledElement[] = [];
  const walk = (nodes: readonly TreeNode[]) => {
    for (const n of nodes) {
      if (n.id && typeof n.id.id === "string") {
        const entry = n.pluginMetadata?.find((m) => m.key === DATA_LABEL_KEY);
        const label = entry?.value ?? null;
        out.push({ element: n.id, label, data: labelData(entry?.value) });
      }
      if (n.children) walk(n.children);
    }
  };
  walk(tree);
  return out;
}

const json = <T>(m: ReadonlyMap<string, T>) => Object.fromEntries(m);

/** The page as the engine's label functions read it: the items with our
 *  label, and those the facts name. */
export function pageJson(
  facts: HostFacts,
  elements: readonly LabelledElement[],
): PageJson {
  const named = new Set<unknown>();
  for (const e of facts.hostElements?.values() ?? []) named.add(e.id);
  for (const e of facts.lowered.values()) named.add(e.id);
  for (const t of facts.visibility.values()) named.add(t.elementId);
  for (const t of facts.image.values()) named.add(t.elementId);
  for (const t of facts.barcode.values()) named.add(t.elementId);
  for (const t of facts.storyHosted.values()) named.add(t.frame);
  return {
    facts: {
      hostOids: json(facts.hostOids),
      hostElements: json(facts.hostElements ?? new Map()),
      visibility: json(facts.visibility),
      image: json(facts.image),
      barcode: json(facts.barcode),
      lowered: json(facts.lowered),
      storyHosted: json(facts.storyHosted),
    },
    elements: elements
      .filter((e) => e.label !== null || named.has(e.element.id))
      .map(({ element, label }) => ({ element, label })),
  };
}

/** The label writes that make the document carry the engine's recipe. */
export function labelOps(
  engine: DataEngineLike,
  facts: HostFacts,
  elements: readonly LabelledElement[],
): Mutation[] {
  const plan = engine.plan_labels?.(pageJson(facts, elements));
  return (plan?.writes ?? []).map(
    ({ element, value }) =>
      ({
        op: "setPluginMetadata",
        args: { elementId: element, key: DATA_LABEL_KEY, value },
      }) as Mutation,
  );
}

/** Whether the labels say anything a recipe is rebuilt from: a document
 *  without it does not start the engine. */
export function carriesRecipe(
  elements: readonly LabelledElement[],
  recipe: PayloadJson | null,
): boolean {
  return (
    (recipe?.bindings ?? []).length > 0 ||
    (recipe?.queries ?? []).length > 0 ||
    elements.some((e) => Array.isArray(e.data?.bind) && e.data.bind.length > 0)
  );
}
