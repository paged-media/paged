/*
 * This file is part of paged (https://paged.media).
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

// paged.web's OBJECT MODEL (ADR 323): what scripts, the Node CLI, data
// bindings and schema-driven panel fields reach through `host.objects`.
//
//   plugin:media.paged.web/webFrame/<frame id>          the source of a web frame
//   plugin:media.paged.web/templateVar/doc.<key>        a bound value — doc.title,
//   plugin:media.paged.web/templateVar/data.<field>     doc.pages, the document
//                                                       value map, a provider field
//   plugin:media.paged.web/cssVar/<frame id>/--<name>   a CSS custom property of a
//                                                       frame's css lane
//
// What a property holds, what a batch of writes changes and what a command
// does is Rust (web-render's `objects`, web ADR 420), the same for a command
// line and a job. This module reads what a question needs of the document
// (`facts`), and carries out the answer with the host's doors: no DOM, no
// selection, no edit context. The rows are the manifest's
// (`contributes.objectModel`), the one declaration every host reads.
//
// Persistence follows the source rules (source-part.ts): a web frame's
// source is its LABEL (inline, or a pointer to a content-addressed part), so
// a write is the label-hash pattern — the parts the label needs plus the
// label, committed by the registry inside ONE engine batch (one undo step;
// undo reverts the label, which names the previous source). Document values
// live in the document label (designmap) — one more mutation in the same
// batch.

import type {
  Address,
  BundleHost,
  ElementId,
  MutationInput,
  ObjectKindContribution,
  ObjectModelContribution,
  ObjectModelHandle,
  ObjectOp,
  ObjectValue,
  ObjectWrite,
  PartChange,
  PropertySchema,
  TypedCommandContribution,
} from "@paged-media/plugin-api";
import {
  escapeLabelValue,
  fromElementId,
  parseAddress,
} from "@paged-media/plugin-sdk";
import { labelKey } from "@paged-media/helpers";
import { defineMessages, t } from "@paged-media/strings";

import manifest from "../manifest.json";
import type {
  FrameTarget,
  TemplateVars,
  WebFrameSource,
} from "../../web-model/src";
import { ask } from "../../web-model/src/rust";
import { discoverWebFrames, parseLabel } from "./auto-render";
import { bakeWebFrame, bakeWebFlows } from "./bake";
import {
  bakeWebFlowToDocument,
  bakeWebFrameToDocument,
} from "./bake-to-document";
import { resolveBindings, resolveDocumentVars } from "./bindings";
import { loadWebEngine } from "./engine-loader";
import { webFrameInsertion } from "./insert";
import { hostHere, onScreen } from "./open-document";
import {
  documentValuesMutation,
  loadWebSource,
  planSourceWrite,
  readDocumentValues,
  writeWebSource,
} from "./source-part";
import { webTemplateFields } from "./template-fields";

/** The object kinds as a user names them. */
const KIND_TITLE = defineMessages("web.objects", {
  webFrame: "Web frame",
  templateVar: "Template value",
  cssVar: "CSS variable",
});

export const PLUGIN_ID = manifest.id;
const LABEL_KEY = labelKey(PLUGIN_ID);

type KindName = "webFrame" | "templateVar" | "cssVar";

/** The schema rows the manifest declares for `kind`. */
export function schemaOf(kind: KindName): readonly PropertySchema[] {
  const k = manifest.contributes.objectModel.kinds.find((x) => x.kind === kind);
  if (!k)
    throw new Error(
      `paged.web: the manifest declares no object kind "${kind}"`,
    );
  return k.schema as unknown as readonly PropertySchema[];
}

const decl = (id: string) => {
  const c = manifest.contributes.objectModel.commands.find((x) => x.id === id);
  if (!c)
    throw new Error(
      `paged.web: the manifest declares no typed command "${id}"`,
    );
  return c as unknown as Pick<
    TypedCommandContribution,
    "id" | "title" | "args" | "result"
  >;
};

/** The address of a plugin object of this bundle. */
export const webAddress = (kind: KindName, id: string): Address =>
  `plugin:${PLUGIN_ID}/${kind}/${id}`;

/** The schema-driven panel fields (ADR 323 / Wave 4): the paths the web
 *  frame panel edits, in panel order, for the host's shared `PropertyField`.
 *  Every entry is a writable row of its kind (a spec holds it to that). */
export const PANEL_FIELDS: ReadonlyArray<{
  kind: KindName;
  path: string;
  group: string;
}> = [
  // html / css / vars / flow stay addressable (scripts, CLI, bindings) but
  // have no panel row: the Web source panel is their one editor.
  { kind: "webFrame", path: "media", group: "Render" },
  { kind: "webFrame", path: "overflow", group: "Render" },
  { kind: "templateVar", path: "value", group: "Document values" },
  { kind: "cssVar", path: "value", group: "CSS variables" },
];

// ------------------------------------------------------------ the document

/** A web frame as the rules are told of it: what a question does not need is
 *  left out; a `source` that is null is one whose part is missing. */
interface FrameFacts extends FrameTarget {
  source?: WebFrameSource | null;
  part?: boolean;
  page?: number | null;
  bound?: TemplateVars;
}

/** What one question needs of the document (web-render's `Snapshot`). */
interface Facts {
  frames: FrameFacts[];
  items?: FrameTarget[];
  /** Page references → ids; `""` for the page a new frame goes on. */
  pages?: Record<string, string | null>;
  values?: TemplateVars;
  own?: TemplateVars;
}

/** The page items of a document and the web frames among them, by id. */
interface Frames {
  items: Map<string, ElementId>;
  frames: Map<string, { id: ElementId; label: string }>;
}

const rawId = (e: ElementId): string => (e as { id: string }).id;
const targetOf = (e: ElementId): FrameTarget => ({
  kind: e.kind,
  id: rawId(e),
});

/** One tree read. */
async function webFrames(host: BundleHost): Promise<Frames> {
  const { items, found } = await discoverWebFrames(host);
  return {
    items: new Map(items.map((e) => [rawId(e), e])),
    frames: new Map(found.map((f) => [rawId(f.id), f])),
  };
}

/** The id one of this bundle's addresses, or a page item's, ends in. */
function idIn(reference: string): string | null {
  const a = parseAddress(reference);
  if (!a) return null;
  return a.kind === "item" || a.kind === "frame" || a.kind === "plugin"
    ? a.id
    : null;
}

/** The page items among `references`, as the rules look them up. */
const itemsNamed = (
  { items }: Frames,
  references: Iterable<string>,
): FrameTarget[] =>
  [...new Set(references)].flatMap((r) => {
    const e = items.get(idIn(r) ?? "");
    return e ? [targetOf(e)] : [];
  });

/** The pages `references` name (`""`: where a new frame goes). */
async function pagesNamed(
  host: BundleHost,
  references: Iterable<string>,
): Promise<Record<string, string | null>> {
  const wanted = [...new Set(references)];
  if (wanted.length === 0) return {};
  const pages = await host.document.collection<{ selfId: string }>("pages");
  const out: Record<string, string | null> = {};
  for (const r of wanted) {
    const a = r ? parseAddress(r) : null;
    out[r] =
      a?.kind === "page"
        ? (pages.find((p) => p.selfId === a.id)?.selfId ?? null)
        : a?.kind === "pageIndex"
          ? (pages[a.index - 1]?.selfId ?? null)
          : r
            ? null
            : ((await host.document.meta()).activePage ??
              pages[0]?.selfId ??
              null);
  }
  return out;
}

/** The web frames with what `read` adds to each. */
const factsOf = async (
  { frames }: Frames,
  read?: (
    id: ElementId,
    label: string,
  ) => Promise<Partial<FrameFacts> | null> | null,
): Promise<FrameFacts[]> => {
  const out: FrameFacts[] = [];
  for (const { id, label } of frames.values())
    out.push({ ...targetOf(id), ...(await read?.(id, label)) });
  return out;
};

/** The sources of the web frames, or of those in `only`. */
const sourcesOf = (host: BundleHost, found: Frames, only?: Set<string>) =>
  factsOf(found, async (id) =>
    only && !only.has(rawId(id))
      ? null
      : { source: await loadWebSource(host, id) },
  );

/** What a set of label writes commits as: the label-hash pattern for one
 *  frame (`state`), `both` when the batch carries more. */
function writeOf(
  labels: ReadonlyArray<{ id: ElementId; labelValue: string }>,
  parts: readonly PartChange[],
  extra: readonly MutationInput[],
): ObjectWrite {
  if (labels.length === 0) return { kind: "mutations", mutations: [...extra] };
  const [first, ...rest] = labels;
  const host = fromElementId(first!.id);
  if (rest.length === 0 && extra.length === 0) {
    return {
      kind: "state",
      parts: [...parts],
      host,
      labelKey: LABEL_KEY,
      labelValue: first!.labelValue,
    };
  }
  return {
    kind: "both",
    mutations: [
      ...extra,
      ...rest.map((l) => labelMutation(l.id, l.labelValue)),
    ],
    parts: [...parts],
    host,
    labelKey: LABEL_KEY,
    labelValue: first!.labelValue,
  };
}

// ------------------------------------------------------------- kinds

/** The kind and id of one of this bundle's addresses. */
function objectOf(address: Address): { kind: string; id: string } {
  const a = parseAddress(address);
  return a?.kind === "plugin"
    ? { kind: a.objectKind, id: a.id }
    : { kind: "", id: address };
}

/** The ids of `kind`'s objects as addresses. */
const listed = (kind: KindName, facts: Facts, within?: string): Address[] =>
  ask<string[]>("objectList", facts, kind, within ?? null).map((id) =>
    webAddress(kind, id),
  );

/** What `path` of the object at `address` holds. */
const held = (address: Address, path: string, facts: Facts): ObjectValue => {
  const { kind, id } = objectOf(address);
  return ask("objectGet", facts, kind, id, path);
};

/** The 1-based number of the page `id` is on (`{{frame.page}}`), or null. */
async function framePage(
  host: BundleHost,
  id: ElementId,
): Promise<number | null> {
  const [geo] = await host.document.elementGeometry([id]);
  if (!geo?.pageId) return null;
  const pages = await host.document.collection<{
    selfId: string;
    index: number;
  }>("pages");
  return pages.find((p) => p.selfId === geo.pageId)?.index ?? null;
}

function webFrameKind(host: BundleHost): ObjectKindContribution {
  return {
    kind: "webFrame",
    title: t(KIND_TITLE.webFrame),
    schema: schemaOf("webFrame"),
    content: { kind: "html", mime: ["text/html"] },
    hostOf: (address) => `frame:${objectOf(address).id}`,
    // The registry asks for the frames of a page itself (`hostOf`).
    list: async ({ within }) =>
      listed(
        "webFrame",
        { frames: await factsOf(await webFrames(host)) },
        within,
      ),
    async get(address, path) {
      const wanted = objectOf(address).id;
      const read = async (
        id: ElementId,
        label: string,
      ): Promise<Partial<FrameFacts> | null> => {
        if (rawId(id) !== wanted) return null;
        if (path === "frame") return {};
        if (path === "storage")
          return { part: ask("ref", parseLabel(label)) !== null };
        if (path === "page") return { page: await framePage(host, id) };
        const source = await loadWebSource(host, id);
        return path === "diagnostics" && source
          ? { source, bound: (await resolveBindings(host, id, source)).vars }
          : { source };
      };
      const frames = await factsOf(await webFrames(host), read);
      return held(address, path, { frames });
    },
  };
}

function templateVarKind(host: BundleHost): ObjectKindContribution {
  const values = async () => (await resolveDocumentVars(host)).vars;
  const frames = async () => sourcesOf(host, await webFrames(host));
  return {
    kind: "templateVar",
    title: t(KIND_TITLE.templateVar),
    schema: schemaOf("templateVar"),
    hostOf: () => "doc",
    list: async () =>
      listed("templateVar", {
        values: await values(),
        frames: await frames(),
      }),
    get: async (address, path) =>
      held(address, path, {
        ...(path === "value" ? { values: await values() } : {}),
        frames: path === "usedBy" ? await frames() : [],
      }),
  };
}

function cssVarKind(host: BundleHost): ObjectKindContribution {
  /** The frame of a `<frame id>/--<name>`. */
  const frameOf = (address: Address) => {
    const { id } = objectOf(address);
    return id.slice(0, Math.max(0, id.lastIndexOf("/")));
  };
  return {
    kind: "cssVar",
    title: t(KIND_TITLE.cssVar),
    schema: schemaOf("cssVar"),
    hostOf: (address) => {
      const frame = frameOf(address);
      return frame ? `frame:${frame}` : null;
    },
    async list(query) {
      const only = query.within ? idIn(query.within) : null;
      const found = await webFrames(host);
      const frames = await sourcesOf(
        host,
        found,
        only === null ? undefined : new Set([only]),
      );
      return listed(
        "cssVar",
        { frames },
        only === null ? undefined : query.within,
      );
    },
    async get(address, path) {
      const found = await webFrames(host);
      const named = path === "name" || path === "frame";
      const only = new Set(named ? [] : [frameOf(address)]);
      return held(address, path, {
        frames: await sourcesOf(host, found, only),
      });
    },
  };
}

// ------------------------------------------------------- the planner

/** What the writes of a batch come to (web-render's `Plan`). */
type Planned =
  | { rejected: string }
  | {
      frames: (
        | { page: string; bounds: number[]; source: WebFrameSource }
        | { gone: FrameTarget }
      )[];
      values: TemplateVars | null;
      sources: { item: FrameTarget; source: WebFrameSource }[];
    };

/** The page item references a value of `flow` holds. */
const flowFrames = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.map((r: { frame?: string }) => r?.frame ?? "")
    : [];

const labelMutation = (id: ElementId, labelValue: string): MutationInput =>
  ({
    op: "setPluginMetadata",
    args: {
      elementId: id,
      key: LABEL_KEY,
      value: escapeLabelValue(labelValue),
      caller: PLUGIN_ID,
    },
  }) as MutationInput;

/** The operations that make the web frame `made`. */
async function insertion(
  host: BundleHost,
  made: { page: string; bounds: number[]; source: WebFrameSource },
): Promise<MutationInput[]> {
  const batch = await webFrameInsertion(host, made);
  if ("refused" in batch) throw new Error(`failed: ${batch.refused}`);
  return batch.ops;
}

/**
 * The PLUGIN-level planner (ADR 323): every write op of a batch on any of
 * the three kinds, planned from ONE state per frame and answered as ONE
 * write: each touched frame's label (the label-hash pattern; the parts a
 * large source needs), the document label when a document value changed,
 * plus creates and deletes.
 */
async function planWebOps(
  host: BundleHost,
  ops: readonly ObjectOp[],
): Promise<ObjectWrite> {
  const found = await webFrames(host);
  const touched = new Set<string>();
  const references: string[] = [];
  const pages: string[] = [];
  let values = false;
  for (const op of ops) {
    if (op.op === "create") {
      pages.push(op.within ?? "");
      references.push(...flowFrames(op.props?.flow));
    } else if (op.op === "set") {
      const { kind, id } = objectOf(op.address);
      if (kind === "templateVar") values = true;
      else touched.add(kind === "cssVar" ? id.replace(/\/[^/]*$/, "") : id);
      if (op.path === "flow") references.push(...flowFrames(op.value));
    }
  }
  const facts: Facts = {
    frames: await sourcesOf(host, found, touched),
    items: itemsNamed(found, references),
    pages: await pagesNamed(host, pages),
    ...(values ? { own: await readDocumentValues(host) } : {}),
  };
  const planned = ask<Planned>("objectPlan", facts, ops);
  if ("rejected" in planned)
    return { kind: "rejected", reason: planned.rejected };
  const extra: MutationInput[] = [];
  for (const made of planned.frames)
    extra.push(
      ...("gone" in made
        ? [
            {
              op: "deleteFrame",
              args: { frameId: made.gone.id },
            } as MutationInput,
          ]
        : await insertion(host, made)),
    );
  if (planned.values)
    extra.push(await documentValuesMutation(host, planned.values));
  // The registry commits into the document on screen.
  if (!onScreen(host))
    return {
      kind: "rejected",
      reason: "the document was left before the change was made",
    };
  const labels: Array<{ id: ElementId; labelValue: string }> = [];
  const parts: PartChange[] = [];
  for (const { item, source } of planned.sources) {
    const plan = planSourceWrite(host, source);
    labels.push({
      id: found.items.get(item.id)!,
      labelValue: plan.labelValue,
    });
    parts.push(...plan.parts);
  }
  return writeOf(labels, parts, extra);
}

// ---------------------------------------------------------- commands

const messages = (d: ReadonlyArray<{ message: string }>) =>
  d.map((x) => x.message);

/** What the object model reaches of the bundle's own state. */
export interface WebObjectModelOptions {
  /** Open Web source at a tab (`{ tab, review }`): the panel's request
   *  queue lives with the bundle's activation. */
  openSource?: (args: { tab?: string; review?: boolean }) => void;
}

/** The step a command leaves to the host (web-render's `Step`). */
type Step =
  | { do: "insert"; page: string; bounds: number[]; source: WebFrameSource }
  | { do: "hold"; item: FrameTarget; source: WebFrameSource }
  | { do: "render" | "renderFlow"; item: FrameTarget }
  | { do: "bake"; item: FrameTarget; chain: FrameTarget[] }
  | { do: "nothing" };

/** The commands the rules answer, by their short name; `openWebSource` opens
 *  a panel. */
const COMMANDS = [
  "insertWebFrame",
  "importHtml",
  "makeWebFrame",
  "renderWebFrame",
  "renderWebFlow",
  "threadWebFlow",
  "unthreadWebFlow",
  "threadWebFlowNamed",
  "bakeWebFrame",
] as const;

type CommandArgs = { frame?: string; targets?: string[]; page?: string };

async function runCommand(
  host: BundleHost,
  name: (typeof COMMANDS)[number],
  args: CommandArgs,
): Promise<unknown> {
  const found = await webFrames(host);
  const named = args.frame ? [args.frame] : [];
  const facts: Facts = {
    frames: await sourcesOf(
      host,
      found,
      new Set(named.map((r) => idIn(r) ?? "")),
    ),
    items: itemsNamed(found, [...named, ...(args.targets ?? [])]),
    pages: await pagesNamed(host, args.page === undefined ? [] : [args.page]),
  };
  const run = ask<
    | { step: Step; answer: Record<string, unknown> }
    | { kind: "refused"; code: string; reason: string }
  >("objectCommand", facts, name, args);
  if ("kind" in run) throw new Error(`${run.code}: ${run.reason}`);
  return { ...(await carryOut(host, found, run.step)), ...run.answer };
}

/** Take `step`, and answer what only that shows. */
async function carryOut(
  host: BundleHost,
  { items }: Frames,
  step: Step,
): Promise<Record<string, unknown>> {
  const element = (t: FrameTarget) =>
    items.get(t.id) ?? (t as unknown as ElementId);
  switch (step.do) {
    case "nothing":
      return {};
    case "insert": {
      const outcome = await host.document.mutate({
        op: "batch",
        args: { ops: await insertion(host, step) },
      } as never);
      if (!outcome.applied || !outcome.createdId)
        throw new Error("failed: the document created no frame");
      return {
        webFrame: webAddress("webFrame", rawId(outcome.createdId)),
        frame: fromElementId(outcome.createdId),
      };
    }
    case "hold": {
      const out = await writeWebSource(host, element(step.item), step.source);
      if (!out.applied)
        throw new Error(
          `failed: ${out.reason ?? "the document refused the change"}`,
        );
      return {};
    }
    case "render": {
      const engine = await loadWebEngine(host);
      const out = await bakeWebFrame(host, element(step.item), engine);
      return {
        rendered: out.rendered,
        submitted: out.submitted,
        diagnostics: messages(out.diagnostics),
      };
    }
    case "renderFlow": {
      const engine = await loadWebEngine(host);
      const out = await bakeWebFlows(host, element(step.item), engine);
      return {
        rendered: out.rendered,
        submitted: out.submittedCount,
        overset: out.overset,
        diagnostics: messages(out.diagnostics),
      };
    }
    case "bake": {
      const frames = [step.item, ...step.chain].map(element);
      const out =
        frames.length > 1
          ? await bakeWebFlowToDocument(host, frames)
          : await bakeWebFrameToDocument(host, frames[0]!);
      return {
        baked: out.baked,
        created: out.createdCount,
        diagnostics: messages(out.diagnostics),
      };
    }
  }
}

function typedCommands(
  host: BundleHost,
  options: WebObjectModelOptions = {},
): TypedCommandContribution[] {
  // A command is kept on the document it began in.
  const answered = COMMANDS.map((name): TypedCommandContribution => ({
    ...decl(`${PLUGIN_ID}.command.${name}`),
    handler: (_ctx, args) =>
      runCommand(hostHere(host), name, args as CommandArgs),
  }));
  return [
    ...answered,
    // Open Web source at a tab, reviewing the selected frame's draft with
    // `review` (Direct Layout 27.02).
    {
      ...decl(`${PLUGIN_ID}.command.openWebSource`),
      handler: async (_ctx, args) => {
        options.openSource?.((args ?? {}) as { tab?: string });
        return null;
      },
    },
  ];
}

// ------------------------------------------------------------ entry

/** A kind whose reads stay in the document they began in. */
function heldKind(
  host: BundleHost,
  kind: (host: BundleHost) => ObjectKindContribution,
): ObjectKindContribution {
  return {
    ...kind(host),
    list: (query) => kind(hostHere(host)).list(query),
    get: (address, path) => kind(hostHere(host)).get(address, path),
  };
}

/** The bundle's object model, over `host` (headless). */
export function createWebObjectModel(
  host: BundleHost,
  options: WebObjectModelOptions = {},
): ObjectModelContribution {
  return {
    kinds: [webFrameKind, templateVarKind, cssVarKind].map((kind) =>
      heldKind(host, kind),
    ),
    commands: typedCommands(host, options),
    templateFields: webTemplateFields(host),
    batch: (ops) => planWebOps(hostHere(host), ops),
  };
}

/** Register the object model with the host. */
export function contributeObjectModel(
  host: BundleHost,
  options: WebObjectModelOptions = {},
): ObjectModelHandle {
  return host.contribute.objectModel(createWebObjectModel(host, options));
}
