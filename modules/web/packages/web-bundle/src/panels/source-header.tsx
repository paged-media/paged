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

// The Web source panel's pinned header (Direct Layout 27.01): which frame
// is open (its name and page), whether the panel holds an unsaved draft of
// it, and the two ways out of a draft: Revert to the saved version, or Save
// to document. A refused save says why and keeps the draft; a save that
// went through offers the publication rendering in Check.

import { useEffect, useEffectEvent, useState, type ReactElement } from "react";

import type { BundleHost, ElementId } from "@paged-media/plugin-api";
import { font, radius, space } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import {
  mutedNote,
  primaryButton,
  quietButton,
  rowNote,
} from "./source-styles";
import { SOURCE_TEXT as S } from "./source-text";

/** The frame's name as its content gives it: the text of its first heading,
 *  else of its `<title>`; null when it has neither. */
export function frameNameOf(html: string): string | null {
  const m =
    /<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]\s*>/i.exec(html) ??
    /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(html);
  if (!m) return null;
  const text = m[1]!
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
  return text === "" ? null : text;
}

interface PageRow {
  selfId?: string;
  index?: number;
  name?: string;
}

/** The folio of the page frame `id` sits on (null on the pasteboard, or
 *  when the host answers no geometry); re-read when the document changes. */
export function useFramePage(host: BundleHost, id: ElementId): string | null {
  const [page, setPage] = useState<string | null>(null);
  const frameId = (id as { id?: unknown }).id;
  // Read for the id of the latest render: the effect follows the frame
  // (`frameId`), not a new id object naming it.
  const where = useEffectEvent(() =>
    Promise.all([
      host.document.elementGeometry([id]).catch(() => []),
      host.document.collection<PageRow>("pages").catch(() => []),
    ]),
  );
  useEffect(() => {
    let stale = false;
    const read = (): void => {
      void where().then(([[g], pages]) => {
        if (stale) return;
        const at = g?.pageId
          ? pages.findIndex((p) => p.selfId === g.pageId)
          : -1;
        const row = at >= 0 ? pages[at]! : null;
        setPage(row ? row.name || String(row.index ?? at + 1) : null);
      });
    };
    read();
    const sub = host.document.onDidChange((e) => {
      if (
        e.kind === "mutationApplied" ||
        e.kind === "undoApplied" ||
        e.kind === "redoApplied"
      )
        read();
    });
    return () => {
      stale = true;
      sub.dispose();
    };
  }, [host, frameId]);
  return page;
}

export interface SourceHeaderProps {
  /** The folio of the frame's page (`useFramePage`). */
  page: string | null;
  /** The saved source's markup (the frame's name comes from it). */
  savedHtml: string;
  dirty: boolean;
  /** Why the last save was refused. */
  saveError: string | null;
  /** A save just went through: offer the publication rendering. */
  saved: boolean;
  onSave(): void;
  onRevert(): void;
  /** Show the Check tab. */
  onShowRendering(): void;
}

/** The header the panel pins above its tabs. */
export function SourceHeader({
  page,
  savedHtml,
  dirty,
  saveError,
  saved,
  onSave,
  onRevert,
  onShowRendering,
}: SourceHeaderProps): ReactElement {
  const { t } = useStrings();
  const name = frameNameOf(savedHtml) ?? t(S.webFrame);
  return (
    <header
      data-web-source-header
      style={{
        position: "sticky",
        top: 0,
        zIndex: 1,
        background: "var(--pg-panel, var(--pg-bg))",
        padding: `${space[2]} 0`,
        borderBottom: "1px solid var(--pg-border)",
        margin: `0 0 ${space[2]}`,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "baseline",
          gap: space[2],
          flexWrap: "wrap",
          font: `12px ${font.sans}`,
          color: "var(--pg-fg)",
        }}
      >
        <strong data-web-frame-name>{name}</strong>
        {page !== null && (
          <span data-web-frame-page style={mutedNote}>
            {t(S.onPage, { page })}
          </span>
        )}
        <span
          data-web-draft-state={dirty ? "draft" : "saved"}
          style={{
            font: `500 10px ${font.sans}`,
            padding: "1px 6px",
            borderRadius: radius.sm,
            color: dirty
              ? "var(--pg-warning-fg, var(--pg-fg))"
              : "var(--pg-fg)",
            background: dirty
              ? "var(--pg-warning-bg, var(--pg-muted))"
              : "var(--pg-muted)",
          }}
        >
          {dirty ? t(S.unsavedDraft) : t(S.savedVersion)}
        </span>
      </div>
      {/* Persistence is EXPLICIT: one undoable metadata mutation per
          save, never a side effect of typing (the preview refreshes
          live; the document does not). */}
      <div
        data-web-commit-row
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          gap: space[2],
          margin: `${space[2]} 0 0`,
        }}
      >
        <button
          type="button"
          data-web-revert
          disabled={!dirty}
          onClick={onRevert}
          title={t(S.revertTitle)}
          style={{
            ...quietButton,
            padding: "4px 10px",
            cursor: dirty ? "pointer" : "default",
            opacity: dirty ? 1 : 0.5,
          }}
        >
          {t(S.revert)}
        </button>
        <button
          type="button"
          data-web-commit
          disabled={!dirty}
          onClick={onSave}
          title={dirty ? undefined : t(S.nothingToSave)}
          style={{
            ...primaryButton,
            padding: "4px 12px",
            cursor: dirty ? "pointer" : "default",
            opacity: dirty ? 1 : 0.5,
          }}
        >
          {t(S.saveToDocument)}
        </button>
        <span data-web-dirty={dirty ? "true" : "false"} style={mutedNote}>
          {dirty ? t(S.unsavedEdits) : t(S.savedToDocument)}
        </span>
        {saved && !dirty && (
          <button
            type="button"
            data-web-show-rendering
            onClick={onShowRendering}
            style={{ ...quietButton, padding: "2px 8px" }}
          >
            {t(S.showRendering)}
          </button>
        )}
        {saveError && (
          <span
            data-web-save-error
            role="alert"
            style={{ ...rowNote, color: "var(--status-error)" }}
          >
            {saveError}
          </span>
        )}
      </div>
    </header>
  );
}
