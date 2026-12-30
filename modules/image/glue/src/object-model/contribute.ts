// Registers paged.image's object model and its TYPED commands
// (`contribute.objectModel`, ADR 323).
//
// Every untyped command keeps working; each gets a typed twin with the
// same id, which takes it off the shrink-only untyped baseline. Most of
// them act on the image open in the edit context (the selection, the
// active layer) and take no arguments. Four become headless and name
// their target instead — `addLayer`, `addLayerMask`,
// `addLayerMaskHideAll`, `convertLayerToSmart` — and some are new
// (`replaceLayerPixels`, `cropImage`, `canvasSize`, `applyAdjustment`,
// `filterRegion`). Those run through `host.objects` like any other
// caller, so each is one undo step.

import type {
  BundleHost,
  ObjectModelHandle,
  ObjectOp,
  ObjectWriteResult,
  ObjectsSurface,
  TypedCommandContribution,
  ValueType,
} from "@paged-media/plugin-api";

import { base64ToBytes } from "@paged-media/helpers";

import { bootEngine } from "../engine";
import type { ObjectEngine } from "../object-engine";
import {
  createImageObjects,
  type ImageObjects,
  type SelectionFollow,
  type SelectionSource,
} from "./image-objects";
import {
  ANCHORS,
  FILTER_FIELDS,
  KIND_CONTENT,
  KIND_PREFIX,
  KIND_ROWS,
  KIND_TITLES,
  QUARTER_TURNS,
  type ImageKind,
} from "./kinds";
import { IMAGE_TEMPLATE_FIELDS, imageTemplateFields } from "./template-fields";

/** Interactive twins that work with no image open (they open one). */
const STARTS_A_SESSION = new Set(["media.paged.image.command.openImage"]);

/** One untyped command as `activate` registers it. */
export interface UntypedCommand {
  id: string;
  title: string;
  handler: (paged: unknown, payload?: unknown) => unknown;
}

const NO_ARGS: ValueType = { kind: "struct", fields: {} };
const LAYER_REF: ValueType = { kind: "ref", to: `${KIND_PREFIX}layer` };
const IMAGE_REF: ValueType = { kind: "ref", to: `${KIND_PREFIX}image` };
const q = (kind: ImageKind) => `${KIND_PREFIX}${kind}`;

/** The typed twins whose arguments differ from "none", and the new ones. */
export const TYPED_ARGS: Record<string, { args: ValueType; title?: string }> = {
  "media.paged.image.command.addLayer": {
    args: {
      kind: "struct",
      fields: {
        image: { kind: "ref", to: q("image") },
        name: { kind: "text" },
      },
    },
  },
  "media.paged.image.command.addLayerMask": {
    args: { kind: "struct", fields: { layer: LAYER_REF } },
  },
  "media.paged.image.command.addLayerMaskHideAll": {
    args: { kind: "struct", fields: { layer: LAYER_REF } },
  },
  "media.paged.image.command.convertLayerToSmart": {
    args: { kind: "struct", fields: { layer: LAYER_REF } },
  },
  ...Object.fromEntries(
    QUARTER_TURNS.map((suffix) => [
      `media.paged.image.command.${suffix}`,
      {
        args: {
          kind: "struct",
          fields: { image: { ...IMAGE_REF, optional: true } },
        } as ValueType,
      },
    ]),
  ),
  "media.paged.image.command.cropImage": {
    title: "Crop image",
    args: {
      kind: "struct",
      fields: { image: IMAGE_REF, bounds: { kind: "bounds" } },
    },
  },
  "media.paged.image.command.canvasSize": {
    title: "Canvas size",
    args: {
      kind: "struct",
      fields: {
        image: IMAGE_REF,
        width: { kind: "number", integer: true },
        height: { kind: "number", integer: true },
        anchor: { kind: "enum", members: ANCHORS, default: "center" },
      },
    },
  },
  "media.paged.image.command.applyAdjustment": {
    title: "Apply adjustment",
    args: {
      kind: "struct",
      fields: {
        image: IMAGE_REF,
        name: { kind: "text", optional: true },
        params: { kind: "struct", fields: {}, open: true },
      },
    },
  },
  "media.paged.image.command.filterRegion": {
    title: "Filter a region",
    args: {
      kind: "struct",
      fields: { layer: LAYER_REF, ...FILTER_FIELDS },
    },
  },
  "media.paged.image.command.replaceLayerPixels": {
    title: "Replace layer pixels",
    args: {
      kind: "struct",
      fields: { layer: LAYER_REF, source: { kind: "asset" } },
    },
  },
};

const fail = (r: ObjectWriteResult) => {
  if (!r.applied)
    throw new Error(`${r.code ?? "failed"}: ${r.reason ?? "not applied"}`);
  return r;
};

/** What the engine says of a command's arguments, a refusal under its code. */
const said = <T>(ask: () => T): T => {
  try {
    return ask();
  } catch (e) {
    throw new Error(`invalidValue: ${(e as Error).message}`);
  }
};

/** Run a typed command that names what it changes: the engine says which
 *  object operations it is (ADR 497). Null when it names nothing, and acts
 *  on the image open in the editor. */
async function runTargeted(
  engine: () => Promise<ObjectEngine>,
  objects: ObjectsSurface,
  id: string,
  args: unknown,
): Promise<unknown> {
  const e = await engine();
  const facts = { width: 0, height: 0, nextLayerId: 0 };
  const image = said(() => e.commandAsks(id, args));
  if (image !== null)
    for (const path of ["width", "height", "nextLayerId"] as const) {
      const got = await objects.get(image, path);
      if (got.kind !== "value") throw new Error(`unknownAddress: ${image}`);
      facts[path] = got.value as number;
    }
  const ops = said(() => e.commandOps(id, args, facts));
  if (!ops) return null;
  // The registry takes a kind's `content` as bytes.
  for (const op of ops)
    if (op.path === "content" && typeof op.value === "string")
      op.value = base64ToBytes(op.value);
  const done = fail(await objects.batch(ops as unknown as ObjectOp[]));
  // The engine's outcome is the caller's business only in this process.
  const { applied, created, undoSteps } = done;
  return { applied, ...(created ? { created } : {}), undoSteps };
}

/** The typed commands: one twin per untyped command, plus the new ones. */
export function typedCommands(
  untyped: readonly UntypedCommand[],
  engine: () => Promise<ObjectEngine>,
  /** Whether an image is open in the editor's session (the interactive
   *  twins act on it). Headless, nothing is: they refuse. */
  live: () => boolean = () => true,
): TypedCommandContribution[] {
  const out: TypedCommandContribution[] = untyped.map((c) => {
    // The interactive twin: the same action on the image in the edit
    // context. It returns nothing; its effect is the session's. With no
    // image open it refuses rather than doing nothing.
    const interactive = () => {
      if (!STARTS_A_SESSION.has(c.id) && !live())
        throw new Error(
          `unmapped: ${c.id}: it acts on the image open in the editor, and none is open` +
            (TARGETED.has(c.id) ? "; name the image to run it here" : ""),
        );
      c.handler(null, undefined);
      return null;
    };
    return {
      id: c.id,
      title: c.title,
      args: TYPED_ARGS[c.id]?.args ?? NO_ARGS,
      handler: TYPED_ARGS[c.id]
        ? async ({ objects }, args) =>
            (await runTargeted(engine, objects, c.id, args)) ?? interactive()
        : interactive,
    };
  });
  for (const [id, spec] of Object.entries(TYPED_ARGS)) {
    if (out.some((c) => c.id === id)) continue;
    out.push({
      id,
      title: spec.title ?? id,
      args: spec.args,
      handler: ({ objects }, args) => runTargeted(engine, objects, id, args),
    });
  }
  return out;
}

/** The interactive twins that also take a target and then run headless. */
const TARGETED = new Set(
  QUARTER_TURNS.map((op) => `media.paged.image.command.${op}`),
);

/** `contributes.objectModel` as the manifest declares it (the kinds'
 *  rows live in `object-model/<kind>.json`, generated from KIND_ROWS). */
export function manifestObjectModel(
  commands: readonly TypedCommandContribution[],
) {
  return {
    kinds: (Object.keys(KIND_ROWS) as ImageKind[]).map((kind) => ({
      kind,
      title: KIND_TITLES[kind],
      schema: `object-model/${kind}.json`,
    })),
    commands: commands.map((c) => ({ id: c.id, title: c.title, args: c.args })),
    templateFields: IMAGE_TEMPLATE_FIELDS.map((f) => ({ ...f })),
  };
}

/** The rows a kind's schema file holds (the registry adds `content`). */
export function schemaFileRows(kind: ImageKind) {
  return KIND_ROWS[kind];
}

export { KIND_CONTENT };

/**
 * Register the object model.
 * `selection` reads the editor session's live selection for
 * `filterRegion`'s `selection: true` (absent headless, where it refuses);
 * `selectionFollow` carries the selections the session kept along the
 * canvas operations committed here.
 */
export function contributeImageObjectModel(
  host: BundleHost,
  untyped: readonly UntypedCommand[],
  engine: () => Promise<ObjectEngine> = bootEngine,
  live?: () => boolean,
  selection?: SelectionSource,
  selectionFollow?: SelectionFollow,
): { handle: ObjectModelHandle; objects: ImageObjects } {
  const objects = createImageObjects(host, engine, selection, selectionFollow);
  const handle = host.contribute.objectModel({
    kinds: objects.kinds,
    batch: objects.batch,
    commands: typedCommands(untyped, engine, live),
    templateFields: imageTemplateFields(),
  });
  return {
    handle,
    objects,
  };
}

export type { ObjectsSurface };
