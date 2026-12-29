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

// Fonts → Declared (the brief's 17.07): the fonts the document declares,
// InDesign's font list of the IDML it was opened from (the `declaredFonts`
// lookup, engine ADR 1500), whether or not its text uses them. Each font
// with its style, its PostScript name, the status InDesign recorded when
// the file was saved, and whether this editor has the family now. A
// document from anywhere else declares none, and says so.

import type { RefObject } from "react";

import type { DeclaredFont } from "@paged-media/client";
import { LoadFailed, NoResults } from "@paged-media/panel-kit";
import { useDocument } from "@paged-media/shell";
import { defineMessages, useStrings } from "@paged-media/strings";

import { useLookup } from "../../document/use-engine-read";

const M = defineMessages("app.declaredFonts", {
  loading: "Reading the fonts the document declares…",
  failed: "The document's font list could not be read.",
  none: "This document declares no fonts. An IDML lists the fonts it declares; a document from elsewhere has no such list.",
  noMatch: "No declared font matches “{query}”.",
  saved: "When saved: {status}",
  here: "Available in this editor",
  notHere: "Not available in this editor",
  noPostScript: "No PostScript name",
  installed: "Installed",
  notAvailable: "Not available",
  fauxed: "Fauxed",
  substituted: "Substituted",
  unknown: "Unknown",
});

const STATUS: Record<string, string> = {
  Installed: M.installed,
  NotAvailable: M.notAvailable,
  Fauxed: M.fauxed,
  Substituted: M.substituted,
  Unknown: M.unknown,
};

const nameOf = (f: DeclaredFont) =>
  [f.family, f.style].filter(Boolean).join(" ");

/** The Declared tab's list, filtered by `query`. */
export function DeclaredFonts({
  query,
  search,
  onClear,
}: {
  query: string;
  search: RefObject<HTMLInputElement | null>;
  onClear: () => void;
}) {
  const strings = useStrings();
  const { handle } = useDocument();
  const read = useLookup(handle ? { kind: "declaredFonts" } : null);
  if (read.error !== null)
    return (
      <div data-fonts-declared="failed">
        <LoadFailed
          message={strings.t(M.failed)}
          detail={read.error}
          onRetry={read.retry}
        />
      </div>
    );
  const fonts = read.value;
  if (handle && fonts === null)
    return (
      <div
        className="p-3 text-note text-muted-foreground"
        data-fonts-declared="loading"
      >
        {strings.t(M.loading)}
      </div>
    );
  const all = fonts ?? [];
  if (all.length === 0)
    return (
      <div
        className="p-3 text-note text-muted-foreground"
        data-fonts-declared="none"
      >
        {strings.t(M.none)}
      </div>
    );
  const needle = query.trim().toLowerCase();
  const shown = needle
    ? all.filter((f) =>
        [nameOf(f), f.postScriptName ?? ""].some((s) =>
          s.toLowerCase().includes(needle),
        ),
      )
    : all;
  if (shown.length === 0)
    return (
      <NoResults
        attr="data-font-no-match"
        message={strings.t(M.noMatch, { query: query.trim() })}
        filters={[]}
        search={search}
        onClear={onClear}
      />
    );
  return (
    <div className="flex flex-col px-3 py-2" data-fonts-declared="ready">
      {shown.map((f, i) => (
        <div
          key={`${nameOf(f)}\u0000${f.postScriptName ?? i}`}
          className="flex flex-col gap-0.5 py-1.5 text-ui"
          data-font-declared={nameOf(f)}
          data-font-declared-available={String(f.available)}
        >
          <div className="flex items-baseline gap-2">
            <span
              aria-hidden
              className="inline-block h-[7px] w-[7px] shrink-0 rounded-full"
              style={{
                background: f.available
                  ? "var(--status-ok, var(--pg-primary))"
                  : "var(--pg-muted-fg)",
              }}
            />
            <span className="flex-1 font-semibold">{nameOf(f)}</span>
            <span
              className="pg-value text-muted-foreground"
              data-font-declared-ps=""
            >
              {f.postScriptName ?? strings.t(M.noPostScript)}
            </span>
          </div>
          <div
            className="pl-[15px] text-muted-foreground"
            data-font-declared-status={f.status ?? ""}
          >
            {f.status
              ? strings.t(M.saved, {
                  status: STATUS[f.status]
                    ? strings.t(STATUS[f.status]!)
                    : f.status,
                })
              : null}
            {f.status ? " · " : null}
            {strings.t(f.available ? M.here : M.notHere)}
          </div>
        </div>
      ))}
    </div>
  );
}
