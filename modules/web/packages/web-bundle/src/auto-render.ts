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

// The AUTO RENDERER — the canvas follows the document without a command.
//
// One reconcile pass: find every web frame (one `tree()` read; on an engine
// that reports plugin metadata on tree rows that is the whole discovery,
// otherwise one `getMetadata` per page item), resolve each source's flow
// groups to the frames that still exist, read their sizes (one
// `elementGeometry`), and re-render a source only when its KEY changed —
// the label text (which names the source, inline or by content hash) plus
// the content-box sizes of every frame it renders into. A move changes no
// size (core applies the frame transform to the layer), so it renders
// nothing. Then every frame that holds a layer from this bundle but should
// not — it left a flow, was deleted, or held an ad-hoc flow render — is
// cleared, and the `@font-face` faces no remaining source uses are given
// back to the host (engine-inputs.ts).
//
// When it runs:
//   · on activation, and when another document opens
//     (`document.onDidOpen` — document-opened.ts);
//   · after every committed document change (`document.onDidChange`: a
//     mutation, an undo/redo, a canvas gesture's commit — a frame resized by
//     its handles — and a script run), debounced, so a save, an undo/redo of
//     one, a resize, a thread/unthread or a delete shows on the canvas.
//
// Several documents may be open. What a pass found and drew is kept for each,
// and so are its layers, so a document come back to renders only what is new.
// A pass belongs to the document it began in and stops when that one is
// left; what it had still to do is owed to the return.
//
// grow (overflow.ts) resizes a frame; it is allowed only when a pass was
// caused by an edit (not an undo/redo, not an open) and the frame's source
// or width changed since it last grew — so undoing a grow sticks.

import { perDocument } from "@paged-media/helpers";
import type {
  BundleHost,
  ElementId,
  SceneTreeNode,
} from "@paged-media/plugin-api";
import {
  asFrameTarget,
  flowGroups,
  isWebFrameEnvelope,
  referencesBoundData,
  type FrameTarget,
  type WebFrameSource,
  type WebSourceEnvelope,
} from "../../web-model/src";

import {
  bakeWebFlows,
  bakeWebFrame,
  framesWithLayers,
  persistentSceneSurface,
} from "./bake";
import { resolveBindings, watchProviders } from "./bindings";
import { onDocumentOpened } from "./document-opened";
import { retainSceneFaces } from "./engine-inputs";
import { loadWebEngine, type WebEngine } from "./engine-loader";
import { hostHere } from "./open-document";
import {
  forgetPublicationResult,
  recordPublicationResult,
} from "./publication-result";
import { loadWebSource, readWebLabel } from "./source-part";

/** Why a pass runs. Only `change` may grow a frame. */
export type ReconcileReason = "open" | "change" | "undo";

export interface AutoRenderer {
  /** Run a pass now (after any pass in flight). */
  reconcile(reason: ReconcileReason): Promise<void>;
  /** Draw every web frame of the document on screen anew, whatever it
   *  changed. */
  redraw(): Promise<void>;
  /** Resolves once no pass is scheduled or running. */
  idle(): Promise<void>;
  /** The labels of every web frame the last pass found, by frame id. */
  labels(): ReadonlyMap<string, string>;
  dispose(): void;
}

export interface AutoRenderOptions {
  /** Debounce for document-change bursts, ms. */
  debounceMs?: number;
  /** The engine (tests inject one); defaults to the bundle's loader. */
  engine?: () => Promise<WebEngine | null>;
}

const METADATA_KEY = "x-paged:media.paged.web";
const DEFAULT_DEBOUNCE_MS = 120;

const renderers = new WeakMap<BundleHost, AutoRenderer>();

/** The auto renderer started for `host` (by `activate`), if any. */
export function autoRendererFor(host: BundleHost): AutoRenderer | undefined {
  return renderers.get(host);
}

/** One web frame found by discovery. */
export interface Found {
  id: ElementId;
  label: string;
}

/** Walk the scene tree: every string-id page item, and its plugin label
 *  when the engine reports labels on tree rows (`null` = not reported). */
function pageItems(roots: readonly SceneTreeNode[]): {
  items: ElementId[];
  labels: Map<string, string> | null;
} {
  const items: ElementId[] = [];
  let labels: Map<string, string> | null = null;
  const walk = (nodes: readonly SceneTreeNode[] | undefined) => {
    for (const n of nodes ?? []) {
      if (n.id && typeof (n.id as { id?: unknown }).id === "string") {
        items.push(n.id);
        if (Array.isArray(n.pluginMetadata)) {
          labels ??= new Map();
          const entry = n.pluginMetadata.find((e) => e.key === METADATA_KEY);
          if (entry) labels.set((n.id as { id: string }).id, entry.value);
        }
      }
      walk(n.children ?? undefined);
    }
  };
  walk(roots);
  return { items, labels };
}

export function parseLabel(text: string): WebSourceEnvelope | null {
  try {
    return JSON.parse(text) as WebSourceEnvelope;
  } catch {
    return null;
  }
}

/** Every page item of the document and the web frames among them, with
 *  their labels: one `tree()` read where the engine reports plugin labels
 *  on tree rows, else one label read per page item. */
export async function discoverWebFrames(
  host: BundleHost,
): Promise<{ items: ElementId[]; found: Found[] }> {
  const roots = await host.document.tree();
  const { items, labels } = pageItems(roots);
  const found: Found[] = [];
  if (labels) {
    for (const id of items) {
      const text = labels.get((id as { id: string }).id);
      if (text !== undefined && isWebFrameEnvelope(parseLabel(text)))
        found.push({ id, label: text });
    }
    return { items, found };
  }
  for (const id of items) {
    const text = await readWebLabel(host, id);
    if (text !== null) found.push({ id, label: text });
  }
  return { items, found };
}

/** What the passes over one document have found and drawn. */
interface Rendered {
  /** Per source frame: the key of its last render, the frames that got a
   *  layer from it, and the (label|width) it last grew for. */
  key: Map<string, string>;
  layers: Map<string, string[]>;
  grew: Map<string, string>;
  /** The labels of the web frames the last pass found. */
  labels: Map<string, string>;
  /** Parsed sources by label text (a label names one source exactly). */
  sources: Map<string, WebFrameSource | null>;
  /** Why a pass is due and has not run, or was cut short. */
  due: ReconcileReason | null;
}

export function startAutoRender(
  host: BundleHost,
  opts: AutoRenderOptions = {},
): AutoRenderer {
  const debounceMs = opts.debounceMs ?? DEFAULT_DEBOUNCE_MS;
  const engineOf = opts.engine ?? (() => loadWebEngine(host));

  const docs = perDocument(host, (): Rendered => {
    // A document not seen before holds no layer of this bundle.
    framesWithLayers(host).clear();
    return {
      key: new Map(),
      layers: new Map(),
      grew: new Map(),
      labels: new Map(),
      sources: new Map(),
      due: null,
    };
  });

  let timer: ReturnType<typeof setTimeout> | null = null;
  let running: Promise<void> | null = null;
  let disposed = false;

  const merge = (
    a: ReconcileReason | null,
    b: ReconcileReason,
  ): ReconcileReason => {
    // An undo anywhere in a burst withholds grow for the whole pass.
    if (a === "undo" || b === "undo") return "undo";
    if (a === "open" || b === "open") return "open";
    return "change";
  };

  /** One pass over `doc`, the document `here` is kept on. False when it was
   *  left before the end. */
  async function pass(
    here: BundleHost,
    doc: Rendered,
    reason: ReconcileReason,
  ): Promise<boolean> {
    const left = () => docs.current !== doc;
    const surface = persistentSceneSurface(here);
    if (!surface) return true; // no scene channel: nothing can show
    const { found } = await discoverWebFrames(here);
    if (left()) return false;
    doc.labels = new Map(
      found.map((f) => [(f.id as { id: string }).id, f.label]),
    );
    const engine = await engineOf();

    // Resolve every source's frames; one geometry read for all of them.
    const plans: { f: Found; source: WebFrameSource; frames: FrameTarget[] }[] =
      [];
    const wanted = new Map<string, ElementId>();
    for (const f of found) {
      if (!doc.sources.has(f.label))
        doc.sources.set(f.label, await loadWebSource(here, f.id));
      const source = doc.sources.get(f.label) ?? null;
      const target = asFrameTarget(f.id);
      if (!source || !target) continue;
      const frames = flowGroups(source, target).flatMap((g) => g.frames);
      plans.push({ f, source, frames });
      for (const fr of frames) wanted.set(fr.id, fr as unknown as ElementId);
    }
    if (left()) return false;
    const geos =
      wanted.size > 0
        ? await here.document.elementGeometry([...wanted.values()])
        : [];
    const size = new Map<string, string>();
    for (const g of geos) {
      const b = g.bounds;
      const id = (g.id as { id?: unknown }).id;
      if (typeof id === "string" && b)
        size.set(id, `${(b[3] - b[1]).toFixed(2)}x${(b[2] - b[0]).toFixed(2)}`);
    }

    const keep = new Set<string>();
    const live = new Set<string>();
    for (const { f, source, frames } of plans) {
      if (left()) return false;
      const sid = (f.id as { id: string }).id;
      live.add(sid);
      const present = frames.filter((fr) => size.has(fr.id));
      // A source that names bound data (bindings.ts) also re-renders when
      // a bound value changes: the document's name or value map, the page
      // the frame is on, a data provider's revision.
      const bound = referencesBoundData(source)
        ? (await resolveBindings(here, f.id, source)).key
        : "";
      const key =
        f.label +
        "|" +
        present.map((fr) => `${fr.id}:${size.get(fr.id)}`).join(",") +
        (bound ? `|${bound}` : "");
      if (engine && doc.key.get(sid) !== key) {
        const threaded = (source.flow?.recipients.length ?? 0) > 0;
        if (threaded) {
          const out = await bakeWebFlows(here, f.id, engine);
          const got = present
            .filter((_, i) => out.layers[i] != null)
            .map((fr) => fr.id);
          if (out.submittedCount < got.length && left()) return false;
          doc.layers.set(sid, got);
          recordPublicationResult(here, sid, {
            rendered: out.rendered,
            frames: out.submittedCount,
            overset: out.overset,
            fontFallbacks: out.fontFallbacks,
            messages: out.diagnostics.map((d) => d.message),
          });
        } else {
          const width = size.get(sid)?.split("x")[0] ?? "";
          const growKey = `${f.label}|${width}`;
          const grew = doc.grew.get(sid);
          const allowGrow = reason === "change" && grew !== growKey;
          doc.grew.set(sid, growKey);
          const out = await bakeWebFrame(here, f.id, engine, { allowGrow });
          if (!out.submitted && left()) {
            // Not drawn: the return draws it, and may still grow it.
            doc.grew.set(sid, grew ?? "");
            return false;
          }
          doc.layers.set(sid, out.submitted ? [sid] : []);
          // What the Check tab offers after a save (Direct Layout 27.01).
          recordPublicationResult(here, sid, {
            rendered: out.rendered,
            frames: out.submitted ? 1 : 0,
            overset: out.overset,
            fontFallbacks: out.fontFallbacks,
            messages: out.diagnostics.map((d) => d.message),
          });
        }
        // A grow resizes the frame: its key is recomputed on the pass the
        // resize triggers.
        doc.key.set(sid, key);
      }
      for (const id of doc.layers.get(sid) ?? []) keep.add(id);
    }
    if (left()) return false;

    // Forget sources that are gone, then clear every layer nobody keeps.
    for (const sid of [...doc.key.keys()]) {
      if (!live.has(sid)) {
        doc.key.delete(sid);
        doc.layers.delete(sid);
        doc.grew.delete(sid);
        forgetPublicationResult(here, sid);
      }
    }
    if (engine) {
      for (const id of [...framesWithLayers(here)]) {
        if (keep.has(id)) continue;
        if (left()) return false;
        await surface.clear(id);
      }
      // `@font-face` faces no live source used at its last render go back.
      await retainSceneFaces(here, live);
    }
    if (doc.sources.size > 256) doc.sources.clear();
    providers.refresh();
    return true;
  }

  function run(reason: ReconcileReason): Promise<void> {
    const here = hostHere(host);
    const doc = docs.current;
    const prev = running ?? Promise.resolve();
    const next = prev
      .then(async () => {
        if (disposed) return;
        const done = docs.current === doc && (await pass(here, doc, reason));
        if (!done) doc.due = merge(doc.due, reason);
      })
      .catch((err: unknown) => {
        if (docs.current !== doc) {
          doc.due = merge(doc.due, reason); // left, or closed, meanwhile
          return;
        }
        host.log.warn(
          `auto render: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
    running = next;
    void next.then(() => {
      if (running === next) running = null;
    });
    return next;
  }

  function schedule(reason: ReconcileReason, delay = debounceMs): void {
    if (disposed) return;
    const doc = docs.current;
    doc.due = merge(doc.due, reason);
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      if (docs.current !== doc) return; // left: it stays due there
      const r = doc.due ?? "change";
      doc.due = null;
      void run(r);
    }, delay);
  }

  // A data provider's new revision re-runs the pass (sources that name its
  // values re-render; the rest keep their key).
  const providers = watchProviders(host, () => schedule("change"));

  // Every change but an undo or redo is an edit: a gesture's commit (a
  // resize by the handles may grow the frame again) and a script run too.
  const docSub = host.document.onDidChange((e) => {
    schedule(
      e.kind === "undoApplied" || e.kind === "redoApplied" ? "undo" : "change",
    );
  });

  // Another document is on screen. One opened now has nothing drawn yet; one
  // come back to gets a pass over what it is owed, and draws what changed.
  const offLoaded = onDocumentOpened(host, () =>
    schedule(docs.current.due ?? "open", 0),
  );

  schedule("open", 0);

  const renderer: AutoRenderer = {
    reconcile: (reason) => run(reason),
    redraw() {
      docs.current.key.clear();
      return run("open");
    },
    async idle() {
      for (;;) {
        if (timer) {
          await new Promise((r) => setTimeout(r, debounceMs + 5));
          continue;
        }
        if (running) {
          await running;
          continue;
        }
        return;
      }
    },
    labels: () => docs.current.labels,
    dispose() {
      disposed = true;
      if (timer) clearTimeout(timer);
      docSub.dispose();
      providers.dispose();
      offLoaded();
      docs.dispose();
      renderers.delete(host);
    },
  };
  renderers.set(host, renderer);
  return renderer;
}
