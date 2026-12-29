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

// ADR 323 (object-model design §4 "Panels") — draw's OBJECT properties as
// a schema panel of property rows. The host renders each row with its one
// schema-driven `PropertyField` over `host.objects` (the widget comes from
// the kind's schema row, a commit is one undo step, every field offers
// "Bind to data…"). The bundle declares fields, never widgets.
//
//   · element-anchored kinds (appearance, symbolInstance) follow the
//     selection: `<selected item> > <kind>`;
//   · library / recipe kinds live on the document: ONE searchable index
//     of every saved definition, filtered by type (Direct Layout 24.01),
//     picks ONE, and the rows of its kind address `{ bind }` the picked
//     one. The picked generator shows its source, "Open in …" (its own
//     options panel, on the same definition) and Update this; with the
//     automatic update off, a note says the copies wait for Update this.
//
// List and struct values (plugin-sdk 0.2.45, DESIGN.md §12.8) are rows too:
// path points (items of anchor / left / right), appearance and graphic
// style stacks (items, listed top-first), a pattern's overlap (struct
// fields), tile / spacing points and the repeat clip rectangle. The host
// edits them item by item; every edit lowers to `set` ops in one batch.
// The React recipe panels stay for the commands that rebuild the artwork.

import type {
  BundleHost,
  Disposable,
  SceneTreeNode,
  PanelSchema,
  PanelSchemaPropertyRow,
  PanelSchemaRow,
  PropertyFieldAddress,
} from "@paged-media/plugin-api";
import { commandRow, propertyRows, textRow } from "@paged-media/plugin-sdk";

import {
  recipeAutoUpdateEnabled,
  onRecipeAutoUpdateChange,
} from "../commands/recipe-auto-update";
import {
  OPEN_RECIPE_OPTIONS_COMMAND_ID,
  RECIPE_KINDS,
  recipeOfAddress,
  recipeSources,
  type RecipeKind,
} from "../commands/recipe-update";
import { BIND_RECIPE_REVISION, linkIndex } from "../link-index";
import { DRAW_ID, localIdOf } from "../object-model/shared";
import { defineMessages, t } from "@paged-media/strings";

import { tokenLabel } from "./panel-parts";

export const DRAW_PROPERTIES_PANEL_ID = "media.paged.draw.panel.properties";

const kindOf = (kind: string) => `plugin:${DRAW_ID}/${kind}`;

/** EVERY writable row each kind shows, in schema order (a spec holds this
 *  to the manifest), except the per-point item rows below. */
export const DRAW_PANEL_FIELDS = {
  path: ["points", "subpathStarts"],
  appearance: ["fills", "strokes", "graphicStyle"],
  symbolInstance: ["linked"],
  graphicStyle: [
    "name",
    "fills",
    "strokes",
    "baseFill",
    "baseFillTint",
    "baseStroke",
    "baseStrokeWeight",
    "baseOpacity",
    "baseBlendMode",
  ],
  symbol: ["name"],
  pattern: [
    "name",
    "layout",
    "tile",
    "spacing",
    "columns",
    "rows",
    "offset",
    "dim",
    "overlap",
    "fitToArtboard",
  ],
  repeat: [
    "name",
    "kind",
    "count",
    "radiusPt",
    "startDeg",
    "sweepDeg",
    "rotateInstances",
    "columns",
    "rows",
    "spacing",
    "flipColumns",
    "flipRows",
    "angleDeg",
    "offsetPt",
    "clip",
    "clipRect",
    "fitToArtboard",
  ],
  blend: [
    "name",
    "spacing",
    "steps",
    "distancePt",
    "orientation",
    "easing",
    "easingStrength",
    "colorEasing",
    "colorEasingStrength",
    "reverseSpine",
    "reverseFrontToBack",
    "fitToArtboard",
  ],
  livePaint: ["name"],
  objectsOnPath: [
    "name",
    "distribute",
    "spacingPt",
    "startOffsetPt",
    "alignToPath",
    "pivot",
    "reverseOrder",
    "order",
    "fitToArtboard",
  ],
} as const satisfies Record<string, readonly string[]>;

/**
 * Documented exception: the per-point ITEM rows of `path` (`points[3]`,
 * `points[3].anchor`, …) have no row of their own. A panel row's path is
 * static, and these rows exist for an index a script or binding names; the
 * panel reaches the same values as the items of the `points` list row
 * (anchor / left / right per item), whose edits write the point table.
 */
export const DRAW_PANEL_ITEM_ROWS: Readonly<
  Record<string, { via: string; why: string }>
> = {
  "path.points[]": {
    via: "path.points",
    why: "one point = one item of the points list row",
  },
  "path.points[].anchor": {
    via: "path.points",
    why: "the item field anchor of the points list row",
  },
  "path.points[].left": {
    via: "path.points",
    why: "the item field left of the points list row",
  },
  "path.points[].right": {
    via: "path.points",
    why: "the item field right of the points list row",
  },
};

const M = defineMessages("draw.properties", {
  across: "Across",
  down: "Down",
  smoothColor: "Smooth color",
  specifiedSteps: "Specified steps",
  specifiedDistance: "Specified distance",
  countEvenly: "Count (evenly)",
  graphicStyle: "Graphic style",
  fills: "Fills",
  strokes: "Strokes",
  linked: "Linked to symbol",
  subpathStarts: "Contour starts",
  clipRect: "Clip rectangle",
  order: "Object order",
  repeat: "Repeat",
  blend: "Blend",
  pattern: "Pattern",
  objectsOnPath: "Objects on path",
  symbol: "Symbol",
  livePaint: "Live paint",
  intro:
    "Edit the saved settings of the selected vector object and of every repeat, blend, pattern, objects-on-path set, graphic style, symbol and live paint group in the document, in place. To make new ones or rebuild their artwork, use the panel for each feature.",
  title: "Draw settings",
  selectedObject: "Selected object",
  path: "Path",
  savedDefinitions: "Saved definitions",
  findDefinition: "Find a definition",
  type: "Type",
  all: "All",
  repeats: "Repeats",
  blends: "Blends",
  patterns: "Patterns",
  graphicStyles: "Graphic styles",
  symbols: "Symbols",
  sourceOnPage: "Source · {name} on page {page}",
  sourceOne: "Source · {name}",
  sourceMany: "Source · {count, plural, one {# object} other {# objects}}",
  openRepeat: "Open in Repeat options",
  openBlend: "Open in Blend options",
  openPattern: "Open in Pattern options",
  openObjectsOnPath: "Open in Objects on path",
  openLivePaint: "Open in Live paint",
  updateThis: "Update this",
  autoUpdateOff:
    "Automatic updates are off for all five Draw generators: the copies change only when you choose Update this.",
});

/** Enum rows show human labels ("easeIn" → "Ease in"), never the token;
 *  `labels` are message keys. Read in the locale when the panel is built. */
const choices = (
  values: readonly string[],
  labels: Record<string, string> = {},
) =>
  values.map((value) => ({
    value,
    label: labels[value] ? t(labels[value]) : tokenLabel(value),
  }));
const EASES = () => choices(["linear", "easeIn", "easeOut", "easeInOut"]);
const PIVOTS = () =>
  choices([
    "topLeft",
    "top",
    "topRight",
    "left",
    "center",
    "right",
    "bottomLeft",
    "bottom",
    "bottomRight",
  ]);

/** List / struct presentation per (kind.path). */
const STACK = { reversed: true, itemLabel: "color" } as const;
const rowOptions = (): Readonly<
  Record<string, Omit<PanelSchemaPropertyRow, "field" | "path" | "address">>
> => ({
  "path.points": {
    items: {
      fields: ["anchor", "left", "right"],
      newItem: { anchor: [0, 0], left: [0, 0], right: [0, 0] },
    },
  },
  "appearance.fills": { items: STACK },
  "appearance.strokes": { items: STACK },
  "graphicStyle.fills": { items: STACK },
  "graphicStyle.strokes": { items: STACK },
  "pattern.overlap": {
    fields: [
      {
        field: "horizontal",
        label: t(M.across),
        style: "segments",
        options: choices(["rightInFront", "leftInFront"]),
      },
      {
        field: "vertical",
        label: t(M.down),
        style: "segments",
        options: choices(["bottomInFront", "topInFront"]),
      },
    ],
  },
  "pattern.layout": { options: choices(["grid", "brick", "hex"]) },
  "repeat.kind": { options: choices(["radial", "grid", "mirror"]) },
  "blend.spacing": {
    options: choices(["smoothColor", "steps", "distance"], {
      smoothColor: M.smoothColor,
      steps: M.specifiedSteps,
      distance: M.specifiedDistance,
    }),
  },
  "blend.orientation": { options: choices(["page", "path"]) },
  "blend.easing": { options: EASES() },
  "blend.colorEasing": { options: EASES() },
  "objectsOnPath.distribute": {
    options: choices(["count", "spacing"], { count: M.countEvenly }),
  },
  "objectsOnPath.pivot": { options: PIVOTS() },
});

const labels = (): Readonly<Record<string, string>> => ({
  graphicStyle: t(M.graphicStyle),
  fills: t(M.fills),
  strokes: t(M.strokes),
  linked: t(M.linked),
  subpathStarts: t(M.subpathStarts),
  clipRect: t(M.clipRect),
  order: t(M.order),
});

const rowsOf = (
  kind: keyof typeof DRAW_PANEL_FIELDS,
  address: PropertyFieldAddress,
) => {
  const options = rowOptions();
  return propertyRows(kindOf(kind), DRAW_PANEL_FIELDS[kind], address, {
    labels: labels(),
    row: (p) => options[`${kind}.${p}`] ?? {},
  });
};

type DocKind =
  | "graphicStyle"
  | "symbol"
  | "pattern"
  | "repeat"
  | "blend"
  | "livePaint"
  | "objectsOnPath";

/** Each kind's section title and filter label (message keys). */
const DOC_KINDS: ReadonlyArray<{
  kind: DocKind;
  title: string;
  plural: string;
}> = [
  { kind: "repeat", title: M.repeat, plural: M.repeats },
  { kind: "blend", title: M.blend, plural: M.blends },
  { kind: "pattern", title: M.pattern, plural: M.patterns },
  { kind: "objectsOnPath", title: M.objectsOnPath, plural: M.objectsOnPath },
  { kind: "graphicStyle", title: M.graphicStyle, plural: M.graphicStyles },
  { kind: "symbol", title: M.symbol, plural: M.symbols },
  { kind: "livePaint", title: M.livePaint, plural: M.livePaint },
];

/** Each generator's "Open in …" label and its update command (the one the
 *  generator's own panel runs for Update this), with the payload member
 *  that names the recipe. */
const GENERATORS: Readonly<
  Record<RecipeKind, { open: string; update: string; idField: string }>
> = {
  repeat: {
    open: M.openRepeat,
    update: "media.paged.draw.command.updateRepeat",
    idField: "repeatId",
  },
  blend: {
    open: M.openBlend,
    update: "media.paged.draw.command.updateBlend",
    idField: "blendId",
  },
  pattern: {
    open: M.openPattern,
    update: "media.paged.draw.command.editPatternField",
    idField: "patternId",
  },
  objectsOnPath: {
    open: M.openObjectsOnPath,
    update: "media.paged.draw.command.updateObjectsOnPath",
    idField: "onPathId",
  },
  livePaint: {
    open: M.openLivePaint,
    update: "media.paged.draw.command.regenerateLivePaint",
    idField: "groupId",
  },
};

/** Published bindings of the one index of saved definitions (Direct
 *  Layout 24.01) and of the definition picked in it. */
export const DEFINITIONS = {
  /** The index's rows: `{ selfId, name, secondary, type, source }`. */
  rows: "media.paged.draw.properties.definitions",
  /** The picked definition's address. */
  pick: "media.paged.draw.properties.definition",
  /** Its source line ("Source · Fold mark on page 7"). */
  source: "media.paged.draw.properties.definition.source",
  /** It is a generator (it has copies to update and an options panel). */
  generator: "media.paged.draw.properties.definition.generator",
  /** The open command's payload (`{ recipe }`). */
  openPayload: "media.paged.draw.properties.definition.open",
  /** Its generator's update payload (`{ repeatId }`, `{ blendId }`, …). */
  updatePayload: "media.paged.draw.properties.definition.update",
  /** A generator is picked and the automatic update is off. */
  autoUpdateOff: "media.paged.draw.properties.autoUpdateOff",
} as const;

/** The pick of one kind: what that kind's rows address; set only while a
 *  definition of that kind is the picked one. */
export const pickBinding = (kind: DocKind) =>
  `media.paged.draw.properties.${kind}`;
/** A definition of `kind` is the picked one (its section shows). */
export const pickedKindBinding = (kind: DocKind) =>
  `media.paged.draw.properties.is.${kind}`;

const definitionIndex = (): PanelSchemaRow => ({
  widget: "paged.list",
  list: {
    items: { kind: "binding", bind: DEFINITIONS.rows },
    labelField: "name",
    secondaryField: "secondary",
    selectionBinding: DEFINITIONS.pick,
    search: { placeholder: t(M.findDefinition), fields: ["source"] },
    filter: {
      field: "type",
      label: t(M.type),
      all: t(M.all),
      options: DOC_KINDS.map(({ kind, plural }) => ({
        value: kind,
        label: t(plural),
      })),
    },
  },
});

/** The intro line: how this panel differs from the feature panels (a
 *  message key). */
export const DRAW_PROPERTIES_INTRO = M.intro;

/** The panel's schema, in the editor's locale (built when the bundle
 *  activates). */
export const drawPropertiesPanel = (): PanelSchema => ({
  id: DRAW_PROPERTIES_PANEL_ID,
  // "Draw settings", not "properties": the host has a Properties panel,
  // and the recipe panels (Blend options, Repeat options…) edit the same
  // settings one feature at a time.
  title: t(M.title),
  // Its own glyph: `panel-stroke` belongs to the host Stroke panel.
  icon: "tool-pen",
  defaultDock: "right",
  defaultGroup: "draw",
  sections: [
    {
      title: t(M.selectedObject),
      rows: [
        { widget: "paged.label", props: { text: t(DRAW_PROPERTIES_INTRO) } },
        ...rowsOf("appearance", "selection"),
        ...rowsOf("symbolInstance", "selection"),
      ],
    },
    {
      title: t(M.path),
      collapsible: true,
      rows: rowsOf("path", "selection"),
    },
    // Direct Layout 24.01: ONE searchable index of the document's saved
    // definitions, filtered by type; the picked one's source, the way
    // into its own options panel, and Update this.
    {
      id: "definitions",
      title: t(M.savedDefinitions),
      rows: [
        definitionIndex(),
        textRow({ bind: DEFINITIONS.source }),
        ...RECIPE_KINDS.map((kind) =>
          commandRow(
            {
              command: OPEN_RECIPE_OPTIONS_COMMAND_ID,
              label: t(GENERATORS[kind].open),
              payloadBind: DEFINITIONS.openPayload,
              primary: true,
            },
            { visible: { bind: pickedKindBinding(kind) } },
          ),
        ),
        ...RECIPE_KINDS.map((kind) =>
          commandRow(
            {
              command: GENERATORS[kind].update,
              label: t(M.updateThis),
              payloadBind: DEFINITIONS.updatePayload,
            },
            { visible: { bind: pickedKindBinding(kind) } },
          ),
        ),
        textRow(t(M.autoUpdateOff), {
          visible: { bind: DEFINITIONS.autoUpdateOff },
        }),
      ],
    },
    ...DOC_KINDS.map(({ kind, title }) => ({
      id: `definition.${kind}`,
      title: t(title),
      visible: { bind: pickedKindBinding(kind) },
      rows: rowsOf(kind, { bind: pickBinding(kind) }),
    })),
  ],
});

/** The lists re-read on object-model changes. A batch announces several
 *  changes and seven lists follow it, so the lists see ONE coalesced
 *  change per burst, after the writer's own reads (`ms` later), never in
 *  the middle of a batch.
 *
 *  A RECIPE WRITE IS A CHANGE TOO. The document kinds are read out of the
 *  recipe parts, and a command saves its recipe AFTER its batch, through
 *  a `.paged` part write that `objects.onDidChange` never reports. In the
 *  editor every door is a worker round trip, so the read the batch's
 *  change started could run before the write landed, and nothing re-read
 *  afterwards: a repeat made from the menu was missing from its list. The
 *  write's announcement (`announceRecipeChange`) is the missing event. */
function coalescedChanges(host: BundleHost, ms = 50): BundleHost & Disposable {
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const changed = () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      for (const l of [...listeners]) l();
    }, ms);
  };
  const subs: Disposable[] = [host.objects.onDidChange(changed)];
  try {
    subs.push(
      host.bindings.onDidChange((name) => {
        if (name === BIND_RECIPE_REVISION) changed();
      }),
    );
  } catch {
    /* no binding store: a recipe write reaches the lists only through
       the next document or selection change */
  }
  const objects = Object.create(host.objects) as BundleHost["objects"];
  objects.onDidChange = (listener) => {
    const l = () => listener({ addresses: [], origin: "core" });
    listeners.add(l);
    return { dispose: () => void listeners.delete(l) };
  };
  return Object.assign(Object.create(host) as BundleHost, {
    objects,
    dispose() {
      if (timer) clearTimeout(timer);
      for (const s of subs) s.dispose();
      listeners.clear();
    },
  });
}

/** One row of the index. */
interface DefinitionRow {
  selfId: string;
  name: string;
  /** The kind, as the filter labels it ("Repeat"). */
  secondary: string;
  /** The kind (the filter's field). */
  type: DocKind;
  /** The source line, for a generator whose sources are on the page. */
  source?: string;
}

/** A recipe's source line: its one source's name and page, or how many
 *  objects it is built from; null when none is on the page. */
async function sourceLineOf(
  host: BundleHost,
  recipe: { kind: RecipeKind; id: string },
): Promise<string | null> {
  const sources = await recipeSources(host, recipe);
  if (sources.length === 0) return null;
  if (sources.length > 1) return t(M.sourceMany, { count: sources.length });
  const want = sources[0]!.id;
  let found: { label: string; page: string | null } | null = null;
  const walk = (nodes: readonly SceneTreeNode[], page: string | null) => {
    for (const n of nodes) {
      if (found) return;
      const here = n.kind.toLowerCase() === "page" ? n.label : page;
      if (n.id && n.id.id === want) found = { label: n.label, page: here };
      else if (n.children) walk(n.children, here);
    }
  };
  walk(await linkIndex(host).tree(), null);
  const at = found as { label: string; page: string | null } | null;
  if (!at) return null;
  return at.page !== null
    ? t(M.sourceOnPage, { name: at.label, page: at.page })
    : t(M.sourceOne, { name: at.label });
}

/** The document's saved definitions, every kind in one list, in the
 *  index's order (by kind, then as the document stores them). */
async function readDefinitions(host: BundleHost): Promise<DefinitionRow[]> {
  const perKind = await Promise.all(
    DOC_KINDS.map(async ({ kind, title }) => {
      const addresses = await host.objects
        .query(kindOf(kind))
        .catch(() => [] as string[]);
      return Promise.all(
        addresses.map(async (selfId): Promise<DefinitionRow> => {
          const v = await host.objects
            .get(selfId, "name")
            .catch(() => ({ kind: "absent" as const }));
          const name =
            v.kind === "value" && v.value !== null && v.value !== undefined
              ? String(v.value)
              : (localIdOf(selfId) ?? selfId);
          const recipe = recipeOfAddress(selfId);
          const source = recipe ? await sourceLineOf(host, recipe) : null;
          return {
            selfId,
            name,
            secondary: t(title),
            type: kind,
            ...(source !== null ? { source } : {}),
          };
        }),
      );
    }),
  );
  return perKind.flat();
}

/** Keep the index live, and publish what the picked definition gates:
 *  its kind's pick (the rows below address it), its source line, the
 *  payloads of Open in … and Update this, and the automatic-update note. */
export function publishDrawPropertyLists(host: BundleHost): Disposable {
  const shared = coalescedChanges(host);
  let disposed = false;
  let generation = 0;
  let rows: DefinitionRow[] = [];

  const publishPick = () => {
    const chosen = host.bindings.get(DEFINITIONS.pick);
    const row = rows.find((r) => r.selfId === chosen) ?? null;
    for (const { kind } of DOC_KINDS) {
      const on = row?.type === kind;
      host.bindings.publish(pickedKindBinding(kind), on);
      if (on) host.bindings.publish(pickBinding(kind), row!.selfId);
      else host.bindings.delete(pickBinding(kind));
    }
    const recipe = row ? recipeOfAddress(row.selfId) : null;
    if (row?.source) host.bindings.publish(DEFINITIONS.source, row.source);
    else host.bindings.delete(DEFINITIONS.source);
    host.bindings.publish(DEFINITIONS.generator, recipe !== null);
    if (recipe) {
      host.bindings.publish(DEFINITIONS.openPayload, { recipe: row!.selfId });
      host.bindings.publish(DEFINITIONS.updatePayload, {
        [GENERATORS[recipe.kind].idField]: recipe.id,
      });
    } else {
      host.bindings.delete(DEFINITIONS.openPayload);
      host.bindings.delete(DEFINITIONS.updatePayload);
    }
    host.bindings.publish(
      DEFINITIONS.autoUpdateOff,
      recipe !== null && !recipeAutoUpdateEnabled(host),
    );
  };

  const refresh = async () => {
    const mine = ++generation;
    const next = await readDefinitions(host).catch(() => [] as DefinitionRow[]);
    if (disposed || mine !== generation) return;
    rows = next;
    host.bindings.publish(DEFINITIONS.rows, rows);
    // The pick stays valid: it falls back to the first row when its
    // definition is gone.
    const chosen = host.bindings.get(DEFINITIONS.pick);
    if (!rows.some((r) => r.selfId === chosen)) {
      if (rows[0]) host.bindings.publish(DEFINITIONS.pick, rows[0].selfId);
      else host.bindings.delete(DEFINITIONS.pick);
    }
    publishPick();
  };

  const subs: Disposable[] = [
    shared.objects.onDidChange(() => void refresh()),
    host.bindings.onDidChange((name) => {
      if (name === DEFINITIONS.pick) publishPick();
    }),
    onRecipeAutoUpdateChange(() => publishPick()),
  ];
  void refresh();
  return {
    dispose: () => {
      disposed = true;
      generation++;
      subs.forEach((s) => s.dispose());
      shared.dispose();
    },
  };
}
