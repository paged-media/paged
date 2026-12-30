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

// LIVE TRACES — a trace made with `live: true` follows its picture: when an
// edit changes the picture in the frame, or where it sits there, it is traced
// again with the settings it was made with, INSIDE the edit's undo step.
//
// It rides the recipe auto-update's machinery (engine ADR 1004, the step
// amend: `recipe-auto-update.ts`'s `runInStep`), so the same rules hold:
//   · one undo reverts the edit AND the trace; an undo or redo is never
//     followed by a trace (the step already restored both);
//   · its own commits never start another;
//   · when the edit is no longer the last step by the time the tracing is
//     done, the engine refuses the join, nothing is written, and the log says
//     to run Re-trace by hand;
//   · a trace edited by hand is not replaced (draw ADR 377): the person is
//     told and chooses in the panel;
//   · it is off with the recipe auto-update (`recipes.autoUpdate`), and
//     absent on a host without `document.mutate.amend@1`.
//
// Which live traces are behind is the engine's to say (the lookup
// `imageTraces` with `changed`, engine ADR 1560): the picture as it is now
// has a name there, and a trace is run again once for each name.

import type {
  BundleHost,
  Disposable,
  DocumentChangeEvent,
} from "@paged-media/plugin-api";

import { perDocument } from "@paged-media/helpers";
import { applyRetraceImage } from "./image-trace";
import { recipeAutoUpdateEnabled, runInStep } from "./recipe-auto-update";
import { hostHere } from "../open-document";

export interface LiveRetrace extends Disposable {
  /** Resolves once every change reported so far has been handled. */
  idle(): Promise<void>;
  /** The frames the last automatic re-trace rebuilt (element ids). */
  lastRetraced(): readonly string[];
}

const handles = new WeakMap<object, LiveRetrace>();

/** The live re-trace running for `host` (a test awaits its `idle`). */
export function liveRetraceOf(host: BundleHost): LiveRetrace | undefined {
  return handles.get(host);
}

// Each open document has a re-trace of its own (extensions ADR 1117), worked
// on through the host kept on that document. A trace takes seconds, so a
// switch does not wait for one: it lands in the edit's step of the document
// it belongs to, behind.
export function contributeLiveRetrace(host: BundleHost): LiveRetrace {
  const traces = perDocument(
    host,
    () => documentRetrace(hostHere(host)),
    (trace) => trace.stop(),
  );
  const sub = host.document.onDidChange((change) =>
    traces.current.changed(change),
  );
  // What is behind when a document opens stays so until its picture changes.
  const opened = host.document.onDidOpen(() => traces.current.look());
  traces.current.look();

  const live: LiveRetrace = {
    dispose() {
      handles.delete(host);
      sub.dispose();
      opened.dispose();
      traces.dispose();
    },
    idle: () => traces.current.idle(),
    lastRetraced: () => traces.current.lastRetraced(),
  };
  handles.set(host, live);
  return live;
}

/** The live re-trace of one document. */
interface DocumentRetrace {
  changed(change: DocumentChangeEvent): void;
  /** Take note of the live traces that are behind already. */
  look(): void;
  idle(): Promise<void>;
  lastRetraced(): readonly string[];
  /** The document closed: nothing more is begun. */
  stop(): void;
}

/** The live re-trace of the document `host` is kept on. */
function documentRetrace(host: BundleHost): DocumentRetrace {
  let retraced: readonly string[] = [];
  /** The live traces behind their picture, and the picture each was behind
   *  when it was last seen. */
  let behind = new Map<string, string>();
  const own = new Set<number>();
  let running: Promise<void> = Promise.resolve();
  let stopped = false;

  const outdated = async () => {
    const answer = await host.document.lookup({
      kind: "imageTraces",
      changed: true,
    });
    const traces = answer.kind === "imageTraces" ? answer.answer : [];
    const names = traces.map((t) => [String(t.item.id), t.of ?? ""] as const);
    return { traces, names: new Map(names) };
  };

  const handle = async (change: DocumentChangeEvent): Promise<void> => {
    const { traces, names } = await outdated();
    const before = behind;
    behind = names;
    const undone =
      change.kind === "undoApplied" || change.kind === "redoApplied";
    const seq = undone ? undefined : change.appliedSeq;
    if (typeof seq !== "number" || !recipeAutoUpdateEnabled(host)) return;
    const next = traces.filter(({ item }) => {
      const id = String(item.id);
      return before.get(id) !== names.get(id);
    });
    if (next.length === 0) return;
    const done: string[] = [];
    let step = seq;
    for (const { item } of next) {
      const run = await runInStep(
        host,
        step,
        (view) => applyRetraceImage(view, { sourceId: item }),
        own,
      );
      step = run.appliedSeq;
      if (run.refused !== null) {
        host.log.info(
          "image trace: the edit is no longer the last step, so the live " +
            "trace was not re-run with it — run Re-trace",
        );
        break;
      }
      if (run.result.length > 0) done.push(String(item.id));
    }
    retraced = done;
    behind = (await outdated()).names;
  };

  /** Run `work` after what is under way. */
  const queue = (work: () => Promise<void>): void => {
    running = running.then(async () => {
      if (stopped) return;
      await work().catch((e) =>
        host.log.debug(`image trace: live re-trace skipped (${String(e)})`),
      );
    });
  };

  return {
    changed(change) {
      if (typeof change.appliedSeq === "number" && own.has(change.appliedSeq)) {
        return;
      }
      queue(async () => {
        // After the commit's own reply has resolved.
        await new Promise((resolve) => setTimeout(resolve, 0));
        await handle(change);
      });
    },
    look: () =>
      queue(async () => {
        behind = new Map([...(await outdated()).names, ...behind]);
      }),
    idle: () => running,
    lastRetraced: () => retraced,
    stop() {
      stopped = true;
    },
  };
}
