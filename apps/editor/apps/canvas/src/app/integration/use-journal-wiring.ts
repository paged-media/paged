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

import { useEffect } from "react";
import { CanvasClient } from "@paged-media/client";
import { errorIdent, identOf } from "@paged-media/client";
import {
  journal,
  setJournalDrainer,
  setDocumentShapeProvider,
} from "../../document/journal-sink";
import { applyHistoryDepthPreference } from "../../panels/review/history-depth";
import type { EditorInstance } from "../instance";
import type { DocumentState, Registries } from "./types";

/** The journal's sources (the command tap, the render worker's ring, the
 *  document's shape for an export) and the worker's history depth. */
export function useJournalWiring(
  instance: EditorInstance,
  registries: Registries,
  client: CanvasClient,
  handle: DocumentState["handle"],
): void {
  // ADR 025 — THE COMMAND TAP. `commands.observe` is the one place a command
  // handler is ever called, so this single subscription sees every menu item,
  // keybinding, palette entry, tool activation, panel toggle and plugin
  // command — including ones registered after we subscribed.
  //
  // What it CANNOT see is not a mystery: `shell/src/actions/model.ts` already
  // enumerates it (canvas gestures over the SAB, typing, panel field edits,
  // selection, camera), and the journal DECLARES the same gaps in
  // KNOWN_BLIND_SPOTS rather than letting silence read as calm.
  useEffect(() => {
    const startedAt = new Map<number, number>();
    const off = registries.commands.observe((event) => {
      if (event.phase === "started") {
        startedAt.set(event.invocation.seq, performance.now());
        return;
      }
      const t0 = startedAt.get(event.invocation.seq);
      startedAt.delete(event.invocation.seq);
      journal.record({
        code: "shell.command",
        severity: event.error ? "error" : "info",
        corr: event.invocation.seq,
        durMs: t0 === undefined ? undefined : performance.now() - t0,
        data: {
          // Command ids are code-authored constants, but many are camelCase —
          // `identOf` normalises rather than widening the identifier rule
          // (which would start admitting font families).
          id: identOf(event.invocation.id) ?? "unknown",
          ok: !event.error,
          ...(event.error ? { error: errorIdent(event.error) } : {}),
        },
      });
    });
    return () => off.dispose();
  }, [registries]);
  // ADR 025 — hand the sink a way to drain the render worker's ring. The
  // worker keeps its OWN buffer (different realm); it is pulled on demand
  // rather than streamed, so the render loop pays one array push instead of
  // a structured clone per frame.
  useEffect(() => {
    return setJournalDrainer(() => client.drainJournal());
  }, [client]);
  // Editor ADR 285 — the history-depth preference reaches the worker, which
  // keeps it across document loads; a depth kept for the next documents
  // goes there when one loads.
  useEffect(
    () => applyHistoryDepthPreference(instance.scope, client),
    [instance.scope, client],
  );
  // ADR 025 — the opt-in `documentShape` export section. The engine's
  // `DocumentStats` is already pure counts, so this carries structure and no
  // content. A PROVIDER, not a snapshot: the dialog must show the document
  // open at EXPORT time, not whatever was open when the panel mounted.
  useEffect(() => {
    return setDocumentShapeProvider(() => {
      const stats = handle?.stats;
      if (!stats) return undefined;
      return {
        spreads: stats.spreads,
        pages: stats.pages,
        frames: stats.frames,
        stories: stats.stories,
        paragraphs: stats.paragraphs,
        lines: stats.lines,
        glyphs: stats.glyphs,
        oversetStories: stats.overset_stories,
      };
    });
  }, [handle]);
}
