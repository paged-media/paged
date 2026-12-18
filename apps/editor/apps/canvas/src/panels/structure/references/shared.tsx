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

// What the References panels and Reading order share: a page named by its
// folio, the read states (loading, or the read failed with Retry), and the
// look of their small forms.

import type { ReactNode } from "react";

import type { PageSummary } from "@paged-media/client";
import type { CollectionRead } from "@paged-media/shell";
import { LoadFailed, StatusLine } from "@paged-media/panel-kit";

/** A page's folio: the number the document prints on it ("iv", "B-3"),
 *  else its position. Never its id. */
export function folioOf(page: PageSummary): string {
  return page.name ?? String(page.index);
}

/** Each page's folio and 0-based position, by page id. */
export function pageIndex(
  pages: readonly PageSummary[] | null,
): ReadonlyMap<string, { folio: string; index: number }> {
  return new Map(
    (pages ?? []).map((p, i) => [p.selfId, { folio: folioOf(p), index: i }]),
  );
}

/** The read of a panel's collection: loading, failed (the engine's words
 *  and Retry), or its content. */
export function ReadStates<T>({
  read,
  panel,
  loading,
  failed,
  children,
}: {
  read: CollectionRead<T>;
  /** The panel's `data-<panel>-panel` attribute name. */
  panel: string;
  loading: string;
  failed: string;
  children: (items: T[]) => ReactNode;
}) {
  if (read.error !== null) {
    return (
      <div {...{ [panel]: "failed" }}>
        <LoadFailed message={failed} detail={read.error} onRetry={read.retry} />
      </div>
    );
  }
  if (read.items === null) {
    return (
      <div
        className="p-3 text-xs text-muted-foreground"
        {...{ [panel]: "loading" }}
      >
        {loading}
      </div>
    );
  }
  return <>{children(read.items)}</>;
}

/** Why a control is off, in words next to it (never only a tooltip). */
export function Reason({
  children,
  attr = "data-reference-reason",
}: {
  children: ReactNode;
  attr?: string;
}) {
  return (
    <div
      className="text-[11px] leading-snug text-muted-foreground"
      {...{ [attr]: "" }}
    >
      {children}
    </div>
  );
}

/** A result line under a form (applied, refused). */
export function Outcome({ text, ok }: { text: string | null; ok: boolean }) {
  if (!text) return null;
  return (
    <div data-reference-outcome={ok ? "ok" : "refused"}>
      <StatusLine tone={ok ? "ok" : "error"}>{text}</StatusLine>
    </div>
  );
}

export const field =
  "w-full text-xs h-[26px] rounded-[6px] border bg-transparent px-2";
export const button =
  "text-xs h-[28px] px-2.5 rounded-[7px] border disabled:opacity-55";
export const line = { borderColor: "var(--chrome-divider)" } as const;
export const section = "px-3 py-2 flex flex-col gap-2 border-t";
export const heading = "text-[11px] font-semibold text-muted-foreground";
