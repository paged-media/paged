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

// paged's object model for plug-ins (`host.model`, extensions ADR 1112):
// the objects a `paged.*` script holds (engine ADR 1322), reached from the
// plug-in's realm. Every member is answered by the engine's own object
// model: a call is one `paged.*` script run, so a read, a write and a
// method mean exactly what they mean in a script, and every answer is a
// Promise. The kinds, their properties, collections and methods are
// GENERATED from the engine's `docs/reference/object-model.json`
// (`model.generated.ts`); this file holds what every kind shares.

import type {
  ModelDocument,
  ModelKindMap,
  ModelKindName,
  ModelObject,
  ModelOrigin,
  ModelUnits,
} from "./model.generated.js";

/** An object's JSON (its `toJSON()`), the form a reference keeps outside
 *  a run: a document's handle and an address (a document itself has
 *  none). `host.model.object` and the engine's `paged.object` make it the
 *  object again. */
export interface ModelReference {
  document: number;
  address?: string;
  /** The model's kind, where the address alone does not say it. */
  kind?: string;
}

/** A call's own units and origin, over `host.model`'s (engine ADR 1322
 *  §5): lengths in `units` (`px` at `dpi`), positions relative to the
 *  item's page or spread. */
export interface ModelValueOptions {
  units?: ModelUnits;
  origin?: ModelOrigin;
  dpi?: number;
}

/** `[top, left, bottom, right]`, in the model's units and origin. */
export type ModelBounds = readonly [number, number, number, number];

/** An argument that names an object: the object, or its address. */
export type ModelObjectArgument =
  ModelObjectBase<ModelKindName> | string | null | undefined;

/** A path with an index (`labels[x-paged:acme]`, `points[0].anchor`): a
 *  row of the catalog read for one key or item. */
export type ModelIndexedPath = `${string}[${string}`;

/**
 * A transform's change (`frame.transform`, engine ADR 1341): its linear
 * parts (applied matrix, scale, shear, rotate, reflect, in that order)
 * about the reference point, then its moves; lengths in the call's units,
 * `moveTo` in its units and origin. Angles in degrees, counter-clockwise.
 */
export interface ModelChange {
  matrix?: readonly [number, number, number, number, number, number];
  scale?: readonly [number, number];
  shear?: number;
  rotate?: number;
  reflect?: "horizontal" | "vertical" | "both";
  translate?: readonly [number, number];
  moveTo?: readonly [number, number];
}

/**
 * The point a transform turns about: an `AnchorPoint` name of the item's
 * bounding box (`"CenterAnchor"`), a point `[x, y]` in the call's units and
 * origin, or an anchor of the item's own (turned) box, grown by its stroke
 * with `stroke`.
 */
export type ModelAbout =
  | string
  | readonly [number, number]
  | { anchor?: string; own: true; stroke?: boolean };

type PropsOf<K extends ModelKindName> = ModelKindMap[K]["properties"];
type WritesOf<K extends ModelKindName> = ModelKindMap[K]["writes"];
type MethodsOf<K extends ModelKindName> = ModelKindMap[K]["methods"];
type ObjectOf<K extends ModelKindName> = ModelKindMap[K]["object"];

/**
 * What every object of the model has (engine ADR 1322 §2): a document and
 * an address, resolved on every access, so a deleted item or a closed
 * document reads nothing and `isValid` says so. Properties are the
 * catalog's rows of the kind, read and written by their paths.
 */
export interface ModelObjectBase<K extends ModelKindName = ModelKindName> {
  readonly kind: K;
  /** `textFrame:u12`, `page:u7`, …; a document's is `doc`. */
  readonly address: string;
  readonly document: ModelDocument;
  /** The document open and the address answering. */
  readonly isValid: Promise<boolean>;
  /** Every row of the object, read (heavy rows and indexed rows left out). */
  readonly properties: Promise<Partial<PropsOf<K>>>;
  /** One row, in the model's units and origin (or the call's). */
  get<P extends keyof PropsOf<K> & string>(
    path: P,
    options?: ModelValueOptions,
  ): Promise<PropsOf<K>[P]>;
  get(path: ModelIndexedPath, options?: ModelValueOptions): Promise<unknown>;
  /** Write one row (one undo step). A read-only row, or a value outside
   *  the row, rejects with the engine's error. */
  set<P extends keyof WritesOf<K> & string>(
    path: P,
    value: WritesOf<K>[P],
    options?: ModelValueOptions,
  ): Promise<void>;
  set(
    path: ModelIndexedPath,
    value: unknown,
    options?: ModelValueOptions,
  ): Promise<void>;
  /** Write several rows as one `paged.batch`: all or nothing, one undo
   *  step (a script's `object.properties = values`). */
  setProperties(values: Partial<WritesOf<K>>): Promise<void>;
  /** The same document and address. */
  equals(other: ModelObjectBase<ModelKindName> | null | undefined): boolean;
  toJSON(): ModelReference;
}

/**
 * A collection (engine ADR 1322 §3): its items read afresh on every
 * access. A selector filter is the engine's; a predicate runs here, on
 * the items the engine lists, and the call that follows acts on the
 * items it accepted.
 */
export interface ModelCollection<
  K extends ModelKindName = ModelKindName,
> extends AsyncIterable<ObjectOf<K>> {
  readonly length: Promise<number>;
  /** `collection[2]`: the item at an index, or null. */
  readonly [index: number]: Promise<ObjectOf<K> | null>;
  /** By index, or by name. */
  item(key: number | string): Promise<ObjectOf<K> | null>;
  itemByName(name: string): Promise<ObjectOf<K> | null>;
  /** By `Self` id (the address without its kind). */
  itemById(id: string): Promise<ObjectOf<K> | null>;
  /** The items a selector matches, or a predicate accepts. */
  where(
    filter:
      | string
      | ((item: ObjectOf<K>, index: number) => boolean | Promise<boolean>),
  ): ModelCollection<K>;
  /**
   * The items from one to another, both included: each an index (from the
   * end when negative), a name or an object (engine ADR 1340).
   */
  itemByRange(
    from: number | string | ModelObjectArgument,
    to: number | string | ModelObjectArgument,
  ): ModelCollection<K>;
  /**
   * A new item, made with properties, where the collection makes items
   * (page items, groups of items, layers, swatches, styles, pages,
   * masters; engine ADR 1340); a group's collection takes the items to
   * group. Refused by a collection that makes none.
   */
  add(
    properties?:
      Readonly<Record<string, unknown>> | ReadonlyArray<ModelObjectArgument>,
  ): Promise<ObjectOf<K>>;
  /** Every item at once. */
  everyItem(): ModelEveryItem<K>;
  toArray(): Promise<Array<ObjectOf<K>>>;
  /** The callbacks run here, one item after the other. */
  map<U>(f: (item: ObjectOf<K>, index: number) => U | Promise<U>): Promise<U[]>;
  forEach(f: (item: ObjectOf<K>, index: number) => unknown): Promise<void>;
  filter(
    f: (item: ObjectOf<K>, index: number) => boolean | Promise<boolean>,
  ): Promise<Array<ObjectOf<K>>>;
}

/**
 * Every item of a collection at once (engine ADR 1322 §4): a read answers
 * an array, a write sets every item as one `paged.batch` (all or nothing,
 * one undo step), a method call answers an array.
 */
export interface ModelEveryItem<K extends ModelKindName = ModelKindName> {
  readonly length: Promise<number>;
  readonly properties: Promise<Array<Partial<PropsOf<K>>>>;
  get<P extends keyof PropsOf<K> & string>(
    path: P,
    options?: ModelValueOptions,
  ): Promise<Array<PropsOf<K>[P]>>;
  get(path: ModelIndexedPath, options?: ModelValueOptions): Promise<unknown[]>;
  set<P extends keyof WritesOf<K> & string>(
    path: P,
    value: WritesOf<K>[P],
    options?: ModelValueOptions,
  ): Promise<void>;
  set(
    path: ModelIndexedPath,
    value: unknown,
    options?: ModelValueOptions,
  ): Promise<void>;
  setProperties(values: Partial<WritesOf<K>>): Promise<void>;
  /** A method of every item; answers each item's answer. */
  call<M extends MethodsOf<K> & keyof ObjectOf<K>>(
    method: M,
    ...args: ObjectOf<K>[M] extends (...a: infer A) => unknown ? A : never
  ): Promise<
    Array<
      ObjectOf<K>[M] extends (...a: never[]) => infer R ? Awaited<R> : never
    >
  >;
  toArray(): Promise<Array<ObjectOf<K>>>;
}

/** paged's `OpenOptions` (engine ADR 1323): `copy`, `fonts`, `fontFamily`,
 *  `font`, `noDefaultFont`, `cmykProfile`; an unknown key is refused. */
export type ModelOpenOptions = Readonly<Record<string, unknown>>;
/** paged's `NewDocument`: `size` (a name or `WxH` in pt, else `widthPt`
 *  and `heightPt`), `pages`, `facing`. */
export type ModelNewDocument = Readonly<Record<string, unknown>>;
/** An export's, a render's or a package's options (paged's
 *  `PdfExportOptions` with `profile`, `RenderOptions`, `PackageOptions`). */
export type ModelExportOptions = Readonly<Record<string, unknown>>;

/** A document's link (engine ADR 1330): a placed file, by its frame's
 *  address. */
export interface ModelLink {
  readonly id: string;
  readonly name: string;
  /** The link as the document spells it (`LinkResourceURI`). */
  readonly uri: string;
  /** Where it resolves now (a sandbox path); null when missing or outside
   *  the sandbox. */
  readonly path: string | null;
  readonly status: "normal" | "missing" | "outOfDate" | "embedded";
  readonly size: number | null;
  /** Milliseconds since 1970. */
  readonly modified: number | null;
  readonly format: string;
  readonly drawn: boolean;
}

/** A font a document's text is set in (engine ADR 1331). */
export interface ModelFont {
  readonly family: string;
  readonly style: string;
  readonly status: "installed" | "substituted" | "missing";
  readonly origin:
    "registered" | "document" | "folder" | "system" | "fallback" | null;
  readonly path: string | null;
  readonly postscriptName: string | null;
  readonly runs: number;
}

/** An XML tag of a document (engine ADR 1358). */
export interface ModelXmlTag {
  readonly name: string;
  /** As the document writes it: a colour's name (`Red`, …) or an RGB
   *  triple; null when it names none. */
  readonly color: string | null;
}

/** An XML element of a document's structure as read (engine ADR 1358):
 *  its id names it, its parent and its children by theirs. */
export interface ModelXmlElement {
  readonly id: string;
  readonly tag: string;
  readonly attributes: ReadonlyArray<{
    readonly name: string;
    readonly value: string;
  }>;
  /** What it tags: nothing, a story (and its first frame), a page item, or
   *  a range of a story's characters. */
  readonly placed: {
    readonly kind: "none" | "story" | "item" | "range";
  } & Readonly<Record<string, unknown>>;
  readonly text: string;
  readonly children: readonly string[];
  readonly parent: string | null;
  /** Its place among its parent's children; null for the root. */
  readonly index: number | null;
}

/**
 * A document's own members (engine ADR 1323): what the host knows about it
 * and its lifecycle. Opening, saving, exporting and closing need a host
 * with a document host (paged's command line and servers); where the
 * plug-in's host holds one document (the editor, the headless host, the
 * Node CLI) they reject with the engine's `noDocumentHost`.
 */
export interface ModelDocumentLifecycle {
  readonly handle: number;
  readonly name: Promise<string>;
  /** Its sandbox path; null while untitled. */
  readonly path: Promise<string | null>;
  readonly modified: Promise<boolean>;
  readonly pageCount: Promise<number>;
  /** The document's links as its host reports them now (engine ADR 1330):
   *  each placed file, where it resolves and its status. Where the
   *  plug-in's host holds one document, the model's own (no paths). */
  readonly links: Promise<readonly ModelLink[]>;
  /** The fonts the document's text is set in and what serves each (engine
   *  ADR 1331): the missing-font report. */
  readonly fonts: Promise<readonly ModelFont[]>;
  /** The document's XML tags (engine ADR 1358). */
  readonly xmlTags: Promise<readonly ModelXmlTag[]>;
  /** The root of the document's XML structure as read; null when it has
   *  none. */
  readonly xmlRoot: Promise<ModelXmlElement | null>;
  /** The root as the one element at the top of the structure. */
  readonly xmlElements: Promise<readonly ModelXmlElement[]>;
  /** Import XML, a sandbox path or the XML itself when it starts with `<`,
   *  into the structure (`paged xml import`; needs a document host);
   *  answers what it imported. */
  importXml(source: string, options?: unknown): Promise<unknown>;
  /** Export the structure as XML through the host (`paged xml export`). */
  exportXml(path: string, options?: unknown): Promise<unknown>;
  /** XPath over the structure (needs a document host), in document order:
   *  an element as read, an attribute as its value, a text as itself. */
  evaluateXPath(
    expression: string,
  ): Promise<ReadonlyArray<ModelXmlElement | string>>;
  /** Save in place, or to `path`; answers the sandbox path. */
  save(path?: string): Promise<string>;
  /** Save a copy; the document keeps its path and its unsaved state. */
  saveCopy(path: string): Promise<string>;
  close(options?: { save?: boolean }): Promise<void>;
  export(path: string, options?: ModelExportOptions): Promise<unknown>;
  render(path: string, options?: ModelExportOptions): Promise<unknown>;
  package(folder: string, options?: ModelExportOptions): Promise<unknown>;
  /** Fill the template's fields as a filler (`paged template fill`). */
  fillTemplate(values: unknown): Promise<unknown>;
  /** Data merge (engine ADR 1350, `paged data merge`): the record template
   *  filled once per record, one undo step. `input` is a data source's
   *  sandbox path (needs a document host) or `{ records }` (a paged.data
   *  record set or `{ fields, rows }`); answers the merge's report. */
  dataMerge(
    input: string | { records: unknown },
    options?: unknown,
  ): Promise<unknown>;
  /** The data bindings the document's labels carry (`paged data bindings`;
   *  needs a document host). */
  dataBindings(): Promise<unknown>;
  /** Apply the data bindings at one record (`paged data apply`; needs a
   *  document host). */
  dataApply(options?: unknown): Promise<unknown>;
  /** What `dataApply` with the same options would make, made on a copy of
   *  the document (engine ADR 1382, `paged data candidate`): the report, the
   *  copy's pages, overset stories, preflight and digest; the document is
   *  untouched. */
  dataCandidate(options?: unknown): Promise<unknown>;
  /** The production run (engine ADR 1386, `paged data publish`): the
   *  candidate checked and, with `proof`, compared with the approved proof;
   *  released, applied to the document (the caller saves it); withheld,
   *  nothing changes and the report says why. */
  dataPublish(options?: unknown): Promise<unknown>;
  /** Keep a binding's text instead of the data's, or stop keeping it
   *  (engine ADR 1387, `paged data override`), saved in the recipe. */
  dataOverride(options: unknown): Promise<unknown>;
  /** Repeat a group once per record of a query (engine ADR 1385, `paged
   *  data compose`): each copy filled, measured and set in columns and rows
   *  onto the pages it takes; a previous run's copies replaced. */
  dataCompose(options: unknown): Promise<unknown>;
  /** Preflight against a profile (engine ADR 1352, `paged preflight`). */
  preflight(options?: { profile?: string }): Promise<unknown>;
  /** Page items as an IDML snippet (engine ADR 1351): its text, or with
   *  `path` the `.idms` written through the host. */
  exportSnippet(items: readonly unknown[], path?: string): Promise<unknown>;
  /** Place an IDML snippet (a sandbox path, or `{ snippet }`): the placed
   *  items. */
  placeSnippet(
    source: string | { snippet: string },
    options?: { page?: string; at?: readonly [number, number] },
  ): Promise<unknown>;
  /** Make it the active document. */
  activate(): Promise<ModelDocument>;
  /** The object at an address of this document (canonical), or null. */
  object(address: string): Promise<ModelObject | null>;
}

/** The `BundleHost` member of this door. */
export interface ModelDoor {
  /** paged's object model (extensions ADR 1112, engine ADR 1322): the
   *  documents, references, collections, every-item operations, properties
   *  and units a `paged.*` script holds, answered by the engine's own model
   *  (every call is one script run). Always present; `supports("model@1")`. */
  readonly model: ModelSurface;
}

/**
 * `host.model` (extensions ADR 1112): paged's object model, as a `paged.*`
 * script holds it. The settings are this plug-in's, sent with every call.
 * Reads need `capabilities.document.read`, writes and methods that write
 * `capabilities.document.write`, the lifecycle `capabilities.documents`.
 * Probe `supports("model@1")`.
 */
export interface ModelSurface {
  /** The unit lengths are read and written in (default `pt`). */
  units: ModelUnits;
  /** What positions are relative to: the item's `page` (default) or its
   *  `spread`. */
  origin: ModelOrigin;
  /** The resolution `px` is measured at (default 72). */
  dpi: number;
  /** The document calls act on when no object names another. */
  activeDocument(): Promise<ModelDocument | null>;
  /** The open documents, in the order they were opened. */
  documents(): Promise<ModelDocument[]>;
  /** Open a document at a sandbox path (needs a document host). */
  open(path: string, options?: ModelOpenOptions): Promise<ModelDocument>;
  /** Create an untitled document (needs a document host). */
  create(options?: ModelNewDocument): Promise<ModelDocument>;
  /** The object a reference's JSON names, resolved on every access. */
  object(reference: ModelReference): ModelObject;
}
