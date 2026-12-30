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

import { t } from "@paged-media/strings";
import { useEffect, useEffectEvent, useRef } from "react";
import { identOf, journal, type WorkerToMain } from "@paged-media/client";
import { useCanvasClient } from "../../state/canvas-client-context";
import { useContentSelection } from "../../state/content-selection-context";
import { useDocument } from "../../state/document-context";
import { useInstrumentation } from "../../state/instrumentation-context";
import { caretAfterStep, selectionInText } from "../../state/history-caret";
import { FEEDBACK_ACTIONS } from "../../state/messages";
import { useOperationFeedback } from "../../state/operation-feedback";

/** Consolidated worker-message subscribe. Routes the discrete events into
 *  the right contexts; bulk traffic (camera, gestures) bypasses this path
 *  via SAB / direct method calls. Says hello to the worker and reports its
 *  answer through `setStatus`. */
export function useWorkerMessages(setStatus: (s: string) => void): void {
  const client = useCanvasClient();
  const { handle, setHandle, setResolution } = useDocument();
  const {
    setCaret,
    setSelectionRects,
    contentSelectionRef,
    setContentSelection,
  } = useContentSelection();
  const { setGpuActive, setLayoutCacheStats } = useInstrumentation();
  const feedback = useOperationFeedback();

  // Editor-ops — the subscriber below needs the live document handle (to
  // refresh the page grid on page-structure mutations) without
  // re-subscribing per handle change.
  const currentHandle = useEffectEvent(() => handle);
  const refreshingPagesRef = useRef(false);

  useEffect(() => {
    // Re-read the page list and rebuild the handle when it differs — for
    // the changes whose reply does not carry the list: a script, and a
    // BATCH (the engine flags only a top-level page op, so a batch that
    // inserts, removes or MOVES pages is answered without the list). A
    // collection read, not a `paged.pages()` script: a script run reads as
    // a document change to every listener. Runs that arrive while one is
    // in flight are one more read, not one each.
    let rereadAgain = false;
    const rereadPages = () => {
      if (!currentHandle()) return;
      if (refreshingPagesRef.current) {
        rereadAgain = true;
        return;
      }
      refreshingPagesRef.current = true;
      void client
        .collection<{
          selfId: string;
          sizePt: [number, number];
          canvasOriginPt?: [number, number] | null;
        }>("pages")
        .then((pages) => {
          const now = currentHandle();
          if (!now) return;
          // Engine ADR 1011 — where each page sits on the canvas (an older
          // worker sends none; the canvas then stacks the pages).
          const origins = pages.every((p) => p.canvasOriginPt)
            ? pages.map((p) => p.canvasOriginPt as [number, number])
            : undefined;
          const same =
            pages.length === now.pageIds.length &&
            pages.every(
              (p, i) =>
                p.selfId === now.pageIds[i] &&
                p.sizePt[0] === now.pageSizesPt?.[i]?.[0] &&
                p.sizePt[1] === now.pageSizesPt?.[i]?.[1] &&
                (!origins ||
                  (origins[i][0] === now.pageOriginsPt?.[i]?.[0] &&
                    origins[i][1] === now.pageOriginsPt?.[i]?.[1])),
            );
          if (same) return;
          setHandle({
            ...now,
            pageCount: pages.length,
            pageIds: pages.map((p) => p.selfId) as typeof now.pageIds,
            pageSizesPt: pages.map((p) => p.sizePt) as typeof now.pageSizesPt,
            pageOriginsPt: (origins ?? []) as typeof now.pageOriginsPt,
          });
        })
        .catch(() => undefined)
        .finally(() => {
          refreshingPagesRef.current = false;
          if (rereadAgain) {
            rereadAgain = false;
            rereadPages();
          }
        });
    };
    const off = client.subscribe((msg: WorkerToMain) => {
      if (msg.kind === "warning") {
        // ADR 025 — the worker ALREADY structures every failure it has
        // (dispatchError, initFailed, protocolMismatch, SAB drift) into this
        // envelope, with a `kind` discriminator. Flattening it straight to a
        // string threw that structure away at the last possible moment. Record
        // the structured form first; the human list below is unchanged.
        //
        // `details` deliberately does NOT cross: it is free text and carries
        // font names, ids and message fragments. The `kind` is the signal.
        journal.record({
          code:
            WORKER_WARNING_CODES[msg.payload.kind] ?? "worker.dispatch.error",
          severity: "error",
          data: { kind: identOf(msg.payload.kind) ?? "unknown" },
        });
        // One toast per kind (a chatty worker updates its count), the
        // engine's own words behind Details (UXI-ASY-010, UXI-ASY-011).
        feedback.report({
          action: t(FEEDBACK_ACTIONS.engine),
          outcome: "recoverable-failure",
          reason: t(FEEDBACK_ACTIONS.engineReason),
          detail: `${msg.payload.kind}: ${msg.payload.details}`,
          key: `paged.worker|${msg.payload.kind}`,
          source: "paged.worker",
        });
      } else if (msg.kind === "attachReady") {
        setGpuActive(msg.payload.gpuActive);
      } else if (msg.kind === "resolutionDone") {
        setResolution(msg.payload);
      } else if (
        msg.kind === "mutationApplied" ||
        msg.kind === "undoApplied" ||
        msg.kind === "redoApplied"
      ) {
        const sel = contentSelectionRef.current;
        // A step of the history takes the caret to the text it changed; one
        // that only shortened that text brings the caret back inside it.
        const moved =
          sel && msg.kind !== "mutationApplied"
            ? caretAfterStep(sel, msg.payload.textSelection)
            : null;
        if (moved) {
          setContentSelection(moved);
        } else if (sel) {
          if (msg.kind !== "mutationApplied")
            void selectionInText(client, sel)
              .then((kept) => {
                if (kept !== sel && contentSelectionRef.current === sel)
                  setContentSelection(kept);
              })
              .catch(() => undefined);
          void client
            .caretGeometry(sel)
            .then(setCaret)
            .catch(() => setCaret(null));
          if (sel.start !== sel.end) {
            void client
              .selectionGeometry(sel)
              .then(setSelectionRects)
              .catch(() => setSelectionRects([]));
          }
        }
        setLayoutCacheStats(msg.payload.cacheStats);
        // Editor-ops — page-structure mutations (insert / delete /
        // resize page, and their undo/redo) carry the refreshed page
        // list + sizes; rebuild the document handle so the page grid
        // follows without a reload. `pageIds` on these replies is the
        // full post-mutation page list, ordered like `pageSizesPt`.
        const prev = currentHandle();
        if (msg.payload.pageStructureChanged && msg.payload.pageSizesPt) {
          if (prev) {
            setHandle({
              ...prev,
              pageCount: msg.payload.pageIds.length,
              pageIds: msg.payload.pageIds,
              pageSizesPt: msg.payload.pageSizesPt,
              // Engine ADR 1011 — the page grid's places on the canvas (an
              // older worker sends none: the canvas stacks the pages).
              pageOriginsPt: msg.payload.pageOriginsPt ?? [],
            });
          }
        } else if (prev) {
          // A BATCH that inserts, removes or reorders pages (Data Merge,
          // a plugin's new slide) is answered unflagged: the reply names
          // the pages it changed but carries no page list, and a move
          // names no page the handle has not seen. Re-read the list; the
          // handle changes only when it differs.
          rereadPages();
        }
      } else if (msg.kind === "compositionProgress" && msg.payload.done) {
        // v84 (engine ADR 1314) — the whole document's build replaced the
        // provisional pages; it may have added pages (a growing story). An
        // update, not a value: the step can arrive before the handle the
        // loader set has rendered, and it is that handle that turns final
        // (the loader folds a step that came earlier still).
        setHandle((prev) => (prev ? client.composedHandle(prev) : prev));
      } else if (msg.kind === "scriptResult") {
        // A script (the Script panel, Claude) can add or resize pages
        // without the mutationApplied that carries the page list, so the
        // page grid, map and navigator re-read it.
        rereadPages();
      }
    });
    // The last step can also come between the two: after the loader set the
    // handle and before this subscription, for a small document in a new
    // tab. The client keeps what it said.
    setHandle((prev) => (prev ? client.composedHandle(prev) : prev));
    client
      .send({ kind: "hello" })
      .then((reply) => {
        if (reply.kind === "ready") {
          setStatus(`worker ready (protocol v${reply.payload.protocol})`);
        } else {
          setStatus(`worker replied with unexpected: ${reply.kind}`);
        }
      })
      .catch((err) => setStatus(`hello failed: ${String(err)}`));
    return () => {
      off();
    };
  }, [
    client,
    contentSelectionRef,
    setContentSelection,
    feedback,
    setCaret,
    setGpuActive,
    setHandle,
    setLayoutCacheStats,
    setResolution,
    setSelectionRects,
    setStatus,
  ]);
}

/** The worker's `warning` envelope carries a `kind` discriminator; map it onto
 *  the journal's registered codes so a bundle reader gets a stable id rather
 *  than a stringly-typed one. Unknown kinds fall back to dispatch-error rather
 *  than being dropped — an unrecognised failure is still a failure. */
const WORKER_WARNING_CODES: Readonly<Record<string, string>> = {
  initFailed: "worker.init.failed",
  protocolMismatch: "worker.protocol.mismatch",
  sabDrift: "worker.sab.drift",
  dispatchError: "worker.dispatch.error",
  protocol: "worker.dispatch.error",
};
