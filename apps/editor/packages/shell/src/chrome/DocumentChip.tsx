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

// The document chip that opens the document row's breadcrumb: what is open,
// the load's stage while a document opens (UXI-PRF-003), and the engine's
// state while it is busy or failed. The browser tab reads "<document> —
// Paged." when the editor is the page (UX audit F-24).

import { useEffect } from "react";
import { useStrings } from "@paged-media/strings";

import { useDocumentMeta } from "../catalog/use-collection";
import { loadingWords } from "../cockpit/canvas-frame/LoadingStatus";
import { useDocument } from "../state/document-context";
import {
  useKindDocument,
  useModuleDocument,
} from "../state/documents/document-kind";
import { editorOwnsPage } from "../state/editor-root";
import { useEditorScope } from "../state/editor-scope";
import { HEADER } from "./messages";

/** The engine's status string, read for the chip: work in progress ends
 *  with an ellipsis ("loading Annual.idml…", "snapshotting…"), a failure
 *  says so; everything else ("loaded 4 pages", "imported Annual.idml",
 *  "worker ready") is a settled engine (UX audit F-07: the dot read every
 *  settled message as unsaved work). */
export function engineStatusOf(
  status: string | undefined,
): "settled" | "busy" | "failed" {
  if (!status) return "settled";
  if (/failed/i.test(status)) return "failed";
  return /(…|\.\.\.)$/.test(status.trim()) ? "busy" : "settled";
}

/** What is open, and the engine's state while it is busy or failed. The
 *  save state is `SaveStatus`'s, beside it. */
export function DocumentChip({ status }: { status?: string }) {
  const strings = useStrings();
  const { handle, sourceName, loading } = useDocument();
  const meta = useDocumentMeta();
  const engine = engineStatusOf(status);
  const ready = engine === "settled";
  // An application's own document has no pages in the engine (ADR 1266).
  const own = useModuleDocument();
  const kind = useKindDocument();
  const open = own !== null || handle !== null;
  const name = open
    ? (own ? null : meta?.documentName) ||
      sourceName ||
      strings.t(kind ? HEADER.untitledFile : HEADER.untitled)
    : loading
      ? loading.name || strings.t(HEADER.untitled)
      : strings.t(HEADER.noDocument);
  usePageTitle(open ? name : null);
  // UXI-PRF-003 — while a document opens, its stage in words.
  const stage = loading ? loadingWords(strings, loading, "long") : null;
  return (
    <span
      data-document-chip
      title={
        stage ? `${name} — ${stage}` : ready ? name : `${name} — ${status}`
      }
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 7,
        minWidth: 0,
        maxWidth: "clamp(160px, 14vw, 220px)",
        color: open ? "var(--pg-fg)" : "var(--pg-muted-fg)",
        fontSize: "var(--dock-text-2)",
      }}
    >
      <span
        style={{
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {name}
      </span>
      {loading && (
        <span
          data-header-loading-stage={loading.stage ?? "recognized"}
          aria-label={stage ?? undefined}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 5,
            flexShrink: 0,
            color: "var(--pg-muted-fg)",
            fontSize: "var(--dock-text-2)",
            whiteSpace: "nowrap",
          }}
        >
          <span className="pg-loading-dot" aria-hidden />
          {loadingWords(strings, loading, "short")}
        </span>
      )}
      {!ready && !loading && (
        <span
          // The hook the suite and scripts read for the worker state.
          data-shell-status={status}
          aria-label={status}
          style={{
            width: 7,
            height: 7,
            borderRadius: "50%",
            flexShrink: 0,
            background:
              engine === "failed"
                ? "var(--status-error)"
                : "var(--status-progress)",
          }}
        />
      )}
    </span>
  );
}

/** The browser tab says what is open — "<document> — Paged." — when the
 *  editor is the page (never an embedding host's tab, F-24); the page's
 *  own title comes back when the document closes. */
function usePageTitle(name: string | null) {
  const strings = useStrings();
  const scope = useEditorScope();
  const title = name ? strings.t(HEADER.pageTitle, { name }) : null;
  useEffect(() => {
    if (!title || typeof document === "undefined") return;
    if (!editorOwnsPage(scope)) return;
    const before = document.title;
    document.title = title;
    return () => {
      document.title = before;
    };
  }, [scope, title]);
}
