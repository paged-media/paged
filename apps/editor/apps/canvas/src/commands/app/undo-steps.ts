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

// Edit ▸ Undo and Redo name the document's step (the Direct Layout brief's
// 08.02: "Undo names the affected operation"): the engine's named undo
// timeline (engine ADR 1030), its last undo step and its next redo step,
// read again after every change the client reports. One reader per engine
// client (a WeakMap, like the History panel's store), started by the first
// menu that asks, and kept current from then on, so the label is ready by
// the time a person opens Edit after an edit. The read asks for one step
// of each list, and a change that lands while a read is under way asks
// once more after it, so a burst of typing costs one read at a time.
//
// While an edit context owns undo (paged.image's pixel journal) the menu
// names the context's step instead (edit.ts); leaving it hands Undo back
// to the document, and the label names the document's step again.

import type { UndoLogEntryWire, WorkerToMain } from "@paged-media/client";
import { changesTheDocument } from "@paged-media/client";

/** The client doors the reader needs (a `CanvasClient` has them). */
export interface UndoStepClient {
  subscribe(listener: (msg: WorkerToMain) => void): () => void;
  undoLog(limit?: number): Promise<{
    undo: readonly UndoLogEntryWire[];
    redo: readonly UndoLogEntryWire[];
  }>;
}

/** The document's next undo and redo steps; null where there is none. */
export interface DocumentSteps {
  undo: Pick<UndoLogEntryWire, "label" | "key"> | null;
  redo: Pick<UndoLogEntryWire, "label" | "key"> | null;
}

const NONE: DocumentSteps = { undo: null, redo: null };

/** Whether `msg` says that the document has no step at all: the answer to
 *  `startHistory`, which changes nothing in the document and is therefore
 *  no change a reader of the steps would hear about. */
export function saysNoSteps(
  msg: WorkerToMain,
): msg is Extract<WorkerToMain, { kind: "undoLog" }> {
  return msg.kind === "undoLog" && !msg.payload.undoLen && !msg.payload.redoLen;
}

interface Reader {
  steps: DocumentSteps;
  /** Whether `steps` was read: before the first read, and after one that
   *  failed, "no step" is not known to be so. */
  known: boolean;
  readonly listeners: Set<() => void>;
  reading: boolean;
  again: boolean;
}

const readers = new WeakMap<UndoStepClient, Reader>();

function read(client: UndoStepClient, reader: Reader): void {
  if (reader.reading) {
    reader.again = true;
    return;
  }
  reader.reading = true;
  reader.again = false;
  client
    .undoLog(1)
    .then(
      (log) => {
        const undo = log.undo.at(-1) ?? null;
        settle(reader, { undo, redo: log.redo[0] ?? null }, true);
      },
      () => settle(reader, NONE, false),
    )
    .then(() => {
      reader.reading = false;
      if (reader.again) read(client, reader);
    });
}

/** Takes in what was read, and tells the listeners when there is something
 *  to undo or redo where there was nothing, or the other way round. */
function settle(reader: Reader, steps: DocumentSteps, known: boolean): void {
  const before = availability(reader);
  reader.steps = steps;
  reader.known = known;
  if (availability(reader) === before) return;
  for (const l of [...reader.listeners]) l();
}

const availability = ({ known, steps }: Reader) =>
  `${known}/${steps.undo !== null}/${steps.redo !== null}`;

/** `client`'s document steps as last read; the first call starts reading. */
export function documentSteps(client: UndoStepClient): DocumentSteps {
  return readerOf(client).steps;
}

/** Whether the document is known to have no step to undo (or redo). */
export function nothingTo(
  client: UndoStepClient,
  which: "undo" | "redo",
): boolean {
  const { known, steps } = readerOf(client);
  return known && steps[which] === null;
}

/** Calls `listener` when there is something to undo or redo where there was
 *  nothing, or the other way round. Returns its end. */
export function onDocumentStepsChange(
  client: UndoStepClient,
  listener: () => void,
): () => void {
  const { listeners } = readerOf(client);
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function readerOf(client: UndoStepClient): Reader {
  let reader = readers.get(client);
  if (!reader) {
    const made: Reader = {
      steps: NONE,
      known: false,
      listeners: new Set(),
      reading: false,
      again: false,
    };
    readers.set(client, made);
    client.subscribe((msg) => {
      if (msg.kind === "documentLoaded") {
        made.steps = NONE;
        made.known = false;
      }
      // A step named after its write (`labelStep`) changes the name too.
      if (changesTheDocument(msg) || msg.kind === "stepLabeled")
        read(client, made);
      else if (saysNoSteps(msg)) settle(made, NONE, true);
    });
    read(client, made);
    reader = made;
  }
  return reader;
}
