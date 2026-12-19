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

// ADR 323 — THE object registry. ONE per editor (plan task E1: kept in the
// editor's scope), for the same two reasons `dataProviders` and
// `bindingProviders` are shared: routing is CROSS-BUNDLE (a `plugin:<id>/…`
// address goes to whichever bundle registered that kind), and the panels
// need the SAME instance the bundle hosts were built with.
//
// It is handed to THREE places and they must be the same object:
//   · every `createBundleHost` (`objects` in the shared host options) —
//     `contribute.objectModel` registers into it and `host.objects`
//     reads it; `supports("objects.shared@1")` turns true;
//   · `<PagedShell objectModel>` — `PropertyField` reads/writes through it;
//   · `__canvas.objects` (dev) — `editor.*` automation and the specs.
//
// Core addresses route through the SDK's core seam over the live engine
// (`createCoreObjects`), which reads the editor lazily: the registry can
// exist before the shell has mounted an editor, and answers `failed`
// until one is set.

import { aiObjectModel, complete } from "@paged-media/ai";
import {
  answerHostObjectsRound,
  CORE_PATHS,
  createCoreObjects,
  createObjectRegistry,
  editValue,
  formatAddress,
  fromElementId,
  parseAddress,
  toElementId,
  type CoreObjects,
  type ObjectRegistry,
} from "@paged-media/plugin-sdk";
import type { PagedEditor } from "@paged-media/plugin-api";
import { PROTOCOL_VERSION, type ElementId } from "@paged-media/client";
import {
  editorAiTransport,
  scoped,
  useScoped,
  type EditorScope,
  type ShellObjectModelHost,
  type ShellObjectsSurface,
  type ShellPropertySchema,
} from "@paged-media/shell";

/** One editor's object model: its registry, the live editor its core seam
 *  reads, and the helpers the shell's fields need. */
export interface EditorObjects {
  readonly registry: ObjectRegistry;
  /** The live `PagedEditor` the core seam reads (set by `PluginBundles`,
   *  the same handle every bundle host's `getEditor()` returns). */
  setEditor(editor: PagedEditor | null): void;
  /** Where the editor may hold several documents (editor ADR 1250): the
   *  handle of the one on screen, from the moment it is. */
  followShown(editor: (() => PagedEditor | null) | null): void;
  /** The live editor the registry reads (null before the shell mounts) —
   *  the typed-command dialog prefills its arguments from its selection
   *  and caret. */
  editor(): PagedEditor | null;
  /** The ADR 131 address of an element, remembering a table's story. */
  addressOfElement(id: ElementId): string;
  /** What `<PagedShell objectModel>` takes. */
  readonly model: ShellObjectModelHost;
}

/** This editor's object model (created with the editor's scope). */
export const EDITOR_OBJECTS = scoped("editorObjects", () =>
  createEditorObjects(),
);

/** `scope`'s object model. */
export function editorObjectsOf(scope: EditorScope): EditorObjects {
  return scope.get(EDITOR_OBJECTS);
}

/** The object model of the editor this component is mounted in. */
export function useEditorObjects(): EditorObjects {
  return useScoped(EDITOR_OBJECTS);
}

/** The ADR 131 address of an element in this component's editor. */
export function useAddressOfElement(): (id: ElementId) => string {
  return useEditorObjects().addressOfElement;
}

function createEditorObjects(): EditorObjects {
  let currentEditor: PagedEditor | null = null;
  let shown: (() => PagedEditor | null) | null = null;

  function setObjectModelEditor(editor: PagedEditor | null): void {
    currentEditor = editor;
    // ADR 323 — Boa scripts reach plugin objects: the engine client answers
    // a suspended script's `plugin:` calls through THIS registry (the same
    // one the panels and every bundle host use), and reports the writes it
    // committed answering them so they fold into the script's undo step.
    const client = editor?.client as unknown as
      | {
          setHostObjects?: (
            answer: ((calls: never[]) => Promise<unknown>) | null,
          ) => void;
        }
      | undefined;
    client?.setHostObjects?.(async (calls) => {
      // The bundles hold the document on screen (editor ADR 1250): a script
      // still running in another one is told so, never answered from this.
      if (shown && shown()?.client !== editor?.client)
        throw new Error("the script's document is no longer on screen");
      return answerHostObjectsRound(objectRegistry, calls);
    });
  }

  const getEditor = (): PagedEditor => {
    const editor = shown?.() ?? currentEditor;
    if (!editor) throw new Error("the editor has not mounted yet");
    return editor;
  };

  type CoreRow = {
    scope?: string;
    wire?: string;
    inferred?: true;
    readOnly?: true;
  };
  const coreRow = (path: string): CoreRow | null =>
    ((CORE_PATHS as Record<string, CoreRow | { op: true }>)[path] as
      CoreRow | undefined) ?? null;

  // ------------------------------------------------------------------
  // Table seam — an EDITOR-SIDE extension of the SDK's core seam, until it
  // lands there (reported to the SDK track; core's `Set` on om/schema
  // subsumes it).
  //
  // The protocol-69 core seam lists `table` and `cell` kinds with schema
  // rows but answers `unmapped` for every get and set on them, and its
  // `cell:<table>/<r>,<c>` address drops the STORY the wire's
  // `ElementId::TableCell` needs. The Table panel used to write cells
  // through `setElementProperty` directly; routing it through
  // `host.objects` must not lose that. So, for these two kinds only:
  //   · reads go through `requestElementProperties` on the cell / table;
  //   · writes plan the same `setElementProperty` the panel sent, so the
  //     registry still commits ONE batch = one undo step;
  //   · the story comes from the table → story map `addressOf` fills
  //     whenever the editor names a table element (the selection, the
  //     Table panel's targets).
  // (The SDK's 0.2.43 rows already type `cellInset*` as lengths; nothing
  // is re-typed here.)
  // ------------------------------------------------------------------

  const tableStories = new Map<string, string>();

  /** Remember which story a table lives in (the cell address drops it). */
  function noteTableStory(tableId: string, storyId: string): void {
    tableStories.set(tableId, storyId);
  }

  const wireOfPath = (path: string): string | null =>
    coreRow(path)?.wire ?? null;

  type Parsed = NonNullable<ReturnType<typeof parseAddress>>;

  function tableElementId(a: Parsed): ElementId | null {
    if (a.kind === "cell") {
      const story = tableStories.get(a.table);
      return story
        ? {
            kind: "tableCell",
            id: { story_id: story, table_id: a.table, row: a.row, col: a.col },
          }
        : null;
    }
    if (a.kind === "table") {
      const story = tableStories.get(a.id);
      return story
        ? { kind: "table", id: { story_id: story, table_id: a.id } }
        : null;
    }
    return null;
  }

  type Read = Awaited<ReturnType<CoreObjects["get"]>>;

  /**
   * Protocol 71 (final) — core's `Get` answers a range whose runs disagree
   * with `mixed: true` (the SDK reads it as `{ kind: "mixed" }`) and keeps
   * `noSuchPath` for an element that carries no such entry (a text frame
   * has no end cap → the em-dash). So a `unknownPath` refusal of a core
   * path on an element address is `absent`; anything else keeps the
   * refusal. (No second `requestElementProperties` read any more.)
   */
  function notCarried(a: Parsed, path: string, refusal: Read): Read {
    if (!coreRow(path)) return refusal;
    return toElementId(a) ? { kind: "absent" } : refusal;
  }

  function withTableSeam(core: CoreObjects): CoreObjects {
    const isTable = (a: Parsed) => a.kind === "cell" || a.kind === "table";
    const refuse = (
      code: "unknownAddress" | "unknownPath" | "readOnly",
      reason: string,
    ) => ({ kind: "refused", code, reason }) as const;
    return {
      ...core,
      async get(a, path) {
        if (!isTable(a)) {
          const read = await core.get(a, path);
          return read.kind === "refused" && read.code === "unknownPath"
            ? notCarried(a, path, read)
            : read;
        }
        // Protocol 71: the SDK seam reaches cells and tables through core's
        // `Get` — use it, and fall back only while it answers `unmapped`.
        const viaCore = await core.get(a, path);
        if (viaCore.kind !== "refused" || viaCore.code !== "unmapped")
          return viaCore;
        const scope = a.kind;
        const row = coreRow(path);
        if (!row || row.scope !== scope)
          return refuse("unknownPath", `${scope} has no path "${path}"`);
        const id = tableElementId(a);
        if (!id)
          return refuse(
            "unknownAddress",
            `no ${scope} ${JSON.stringify(a)} (its story is unknown)`,
          );
        const reply = (await getEditor()
          .client.send({
            kind: "requestElementProperties",
            payload: { id },
          })
          .catch(() => null)) as {
          kind: string;
          payload?: {
            result?: { entries: { path: string; value: unknown }[] } | null;
          };
        } | null;
        const props =
          reply?.kind === "elementProperties" ? reply.payload?.result : null;
        if (!props)
          return refuse("unknownAddress", `no ${scope} ${JSON.stringify(a)}`);
        const e = props.entries.find((x) => x.path === path);
        if (!e) return { kind: "absent" };
        return e.value == null
          ? { kind: "mixed" }
          : { kind: "value", value: (e.value as { value: unknown }).value };
      },
      async planSet(a, path, value, ...rest) {
        // A null on a nullable row clears it: the final protocol-71 `Set`
        // takes `{ type, value: null }` itself (no "" spelling needed).
        if (!isTable(a)) return core.planSet(a, path, value, ...rest);
        const viaCore = await core.planSet(a, path, value, ...rest);
        if (viaCore.ok || viaCore.code !== "unmapped") return viaCore;
        const scope = a.kind;
        const row = coreRow(path);
        if (!row || row.scope !== scope)
          return {
            ok: false,
            code: "unknownPath",
            reason: `${scope} has no path "${path}"`,
          };
        if (row.readOnly)
          return {
            ok: false,
            code: "readOnly",
            reason: `${path} is read-only`,
          };
        const id = tableElementId(a);
        if (!id)
          return {
            ok: false,
            code: "unknownAddress",
            reason: `no ${scope} ${JSON.stringify(a)} (its story is unknown)`,
          };
        return {
          ok: true,
          mutations: [
            {
              op: "setElementProperty",
              args: {
                elementId: id,
                path,
                value: { type: wireOfPath(path) ?? "text", value },
              },
            } as never,
          ],
        };
      },
      async elementIdOf(a) {
        if (isTable(a)) return tableElementId(a);
        return core.elementIdOf(a);
      },
    };
  }

  const sdkRegistry: ObjectRegistry = createObjectRegistry({
    // The editor's own engine is built with this wire, so the seam is told
    // the protocol. Its probe answers the pre-71 table for good when the
    // first reader comes before the editor has mounted, as a chrome that
    // draws at once does (ADR 1232, amendment of 2026-12-19).
    core: withTableSeam(
      createCoreObjects(getEditor, { protocol: PROTOCOL_VERSION }),
    ),
  });
  // Sheet ADR 534, amendment 2 — every write through the registry the
  // editor hands out holds the client's history while it runs.
  const objectRegistry = historyOrdered(sdkRegistry, () => currentEditor);

  // ADR 221 — scripts may ask Claude through the host bridge:
  // `JSON.parse(await paged.invoke("paged.ai.complete", { prompt }))`,
  // answered by the same-origin proxy. Registered as the editor's own.
  objectRegistry.register({
    plugin: "paged.ai",
    model: aiObjectModel((prompt) => complete(editorAiTransport(), prompt)),
  });

  /** The ADR 131 address of an element, remembering a table's story. */
  function addressOfElement(id: ElementId): string {
    if (id.kind === "tableCell" || id.kind === "table") {
      noteTableStory(id.id.table_id, id.id.story_id);
    }
    return fromElementId(id);
  }

  // The structural assertion: the SDK registry IS the shell's mirror. A
  // contract change fails the editor's typecheck here, at the seam.
  const objects: ShellObjectsSurface = objectRegistry;

  const editorObjectModel: ShellObjectModelHost = {
    objects,
    addressOf: (id) => addressOfElement(id),
    isInferred: (row: ShellPropertySchema) =>
      !(row.addressKind ?? "").startsWith("plugin:") &&
      coreRow(row.path)?.inferred === true,
    wireOf: (path) => wireOfPath(path),
    // §12.8 — a list / struct edit lowered by the SDK (read, apply,
    // validate, `set`) and committed as ONE batch = one undo step.
    editValue: (addresses, path, edit, opts) =>
      editValue(objectRegistry, addresses, path, edit as never, opts) as never,
    elementIdOf: (address) => {
      const a = parseAddress(address);
      if (!a) return null;
      return (tableElementId(a) ?? toElementId(a)) as ElementId | null;
    },
  };

  return {
    registry: objectRegistry,
    followShown(editor) {
      shown = editor;
    },
    setEditor: setObjectModelEditor,
    editor: () => currentEditor,
    addressOfElement,
    model: editorObjectModel,
  };
}

/** An editor client that holds its history (`CanvasClient.holdHistory`). */
interface HistoryHolder {
  holdHistory?<T>(work: () => Promise<T>): Promise<T>;
}

/**
 * Sheet ADR 534, amendment 2 — `registry` with each write (`set`, `batch`)
 * run while it holds the live editor client's history. A write can be read
 * once its planner applied it (a plugin's own model changes at once) but is
 * an undo step only once the registry has written its parts, committed it
 * and run its follow-ups into that step; an undo sent meanwhile took back the
 * step before it. Held, the undo waits and takes the write back, page and
 * all. Not held: a typed command, whose handler may move the history itself
 * (draw's knife withdraws its probe with an undo: an undo waiting for it
 * would wait for itself), and the script bridge's tracked view, whose writes
 * fold into the script's own step.
 */
export function historyOrdered(
  registry: ObjectRegistry,
  editor: () => PagedEditor | null,
): ObjectRegistry {
  const held = <T>(work: () => Promise<T>): Promise<T> => {
    const client = editor()?.client as unknown as HistoryHolder | undefined;
    return client?.holdHistory ? client.holdHistory(work) : work();
  };
  return {
    ...registry,
    set: (address, path, value, opts) =>
      held(() => registry.set(address, path, value, opts)),
    batch: (ops, opts) => held(() => registry.batch(ops, opts)),
  };
}

/** `layer:<id>` with the id escaped as the grammar requires (a self id
 *  like `Layer/u0` carries a slash). */
export function layerAddress(id: string): string {
  return formatAddress({ kind: "layer", id });
}
