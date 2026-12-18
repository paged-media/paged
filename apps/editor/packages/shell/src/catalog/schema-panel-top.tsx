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

// The top of a schema panel (renderer v2, plugin-api schema v1.3): its
// sticky IDENTITY header — what every control below edits ("Costs ·
// D2–D25 · 24 cells", "Presentation details · Entire presentation") —
// and the arrangement's controls: the Changed / All switch and the panel
// search. They stay above the sections while those scroll.

import { Segment } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import { Input } from "../components/ui/input";
import { SCHEMA } from "./messages";
import { resolveGate } from "./schema-gate";
import { resolveText } from "./schema-arrange";
import type { SchemaView } from "./schema-section";
import type { BindingsSurface, PanelSchema } from "./schema-panel-types";

/** Whether a schema draws a top at all. */
export function hasSchemaTop(schema: PanelSchema): boolean {
  return (
    schema.header !== undefined ||
    schema.arrange?.views !== undefined ||
    schema.arrange?.search !== undefined
  );
}

export function SchemaPanelTop({
  schema,
  bindings,
  view,
  onView,
  query,
  onQuery,
}: {
  schema: PanelSchema;
  bindings: BindingsSurface;
  view: SchemaView;
  onView: (view: SchemaView) => void;
  query: string;
  onQuery: (query: string) => void;
}) {
  const strings = useStrings();
  const get = (name: string) => bindings.get(name);
  const header = schema.header;
  const showHeader = header !== undefined && resolveGate(header.visible, get);
  const title = showHeader ? resolveText(header.title, get) : "";
  const detail = showHeader ? resolveText(header.detail, get) : "";
  const scope = showHeader ? resolveText(header.scope, get) : "";
  const views = schema.arrange?.views;
  const search = schema.arrange?.search;
  return (
    <div
      className="sticky top-0 z-[2] -mx-3 -mt-3 flex flex-col gap-[6px] border-b border-input px-3 pt-3 pb-2"
      style={{ background: "var(--pg-bg)" }}
      data-schema-top=""
    >
      {showHeader && (
        <div className="flex min-w-0 flex-col" data-schema-header="">
          <div className="flex min-w-0 items-baseline gap-2">
            <span
              className="min-w-0 truncate text-[13px] font-semibold"
              style={{ color: "var(--pg-fg)", fontFamily: "var(--font-sans)" }}
              data-schema-header-title=""
            >
              {title}
            </span>
            {scope ? (
              <span
                className="ml-auto shrink-0 rounded-[5px] border px-[5px] text-[10.5px]"
                style={{
                  borderColor: "var(--pg-border)",
                  color: "var(--pg-muted-fg)",
                  fontFamily: "var(--font-sans)",
                }}
                data-schema-header-scope=""
              >
                {scope}
              </span>
            ) : null}
          </div>
          {detail ? (
            <span
              className="min-w-0 truncate text-[11px]"
              style={{
                color: "var(--pg-muted-fg)",
                fontFamily: "var(--font-sans)",
              }}
              data-schema-header-detail=""
            >
              {detail}
            </span>
          ) : null}
        </div>
      )}
      {views && (
        <div
          role="group"
          aria-label={strings.t(SCHEMA.views)}
          className="flex gap-[4px]"
          data-schema-views=""
        >
          {(["changed", "all"] as const).map((v) => (
            <Segment
              key={v}
              pressed={view === v}
              data-schema-view={v}
              className="cursor-pointer rounded-[6px] border px-[8px] text-[11px] leading-[22px]"
              style={{
                fontFamily: "var(--font-sans)",
                borderColor: "var(--pg-border)",
                background: view === v ? "var(--selected-bg)" : "var(--pg-bg)",
                color: "var(--pg-fg)",
              }}
              onClick={() => onView(v)}
            >
              {v === "changed" ? views.changed : views.all}
            </Segment>
          ))}
        </div>
      )}
      {search && (
        <Input
          type="search"
          value={query}
          placeholder={search.placeholder}
          aria-label={search.placeholder}
          data-schema-search=""
          className="h-[26px] text-[12px]"
          onChange={(e) => onQuery(e.target.value)}
        />
      )}
    </div>
  );
}
