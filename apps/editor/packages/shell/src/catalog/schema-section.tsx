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

// A schema panel's SECTION (renderer v2, plugin-api schema v1.3):
//
//   · a collapsible section is a disclosure (it was drawn open and fixed):
//     its heading says, while closed, the values its fields hold
//     (DL-11.02) and how many are bound to data ("Tone · 1 bound value"),
//     and its `detail` (the layer it edits) sits beside the title;
//   · its fields stay mounted while it is closed or hidden by the view or
//     the search, so a draft survives and the counts are the current ones;
//   · the panel's search hides a section with no match and opens a closed
//     one that has one; the Changed view hides a section that is neither
//     active, changed nor bound.

import { useState, useSyncExternalStore, type ReactNode } from "react";

import {
  SectionValuesScope,
  useDisclosure,
  useSectionSummary,
  useSectionValues,
} from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import { Icon } from "../icons";
import { BoundCount, BoundCountContext } from "./bound-count";
import { SCHEMA } from "./messages";
import { resolveGate } from "./schema-gate";
import {
  resolveText,
  sectionMatches,
  shownInChangedView,
} from "./schema-arrange";
import type { BindingsSurface, PanelSchemaSection } from "./schema-panel-types";

export type SchemaView = "changed" | "all";

export function SchemaSectionFrame({
  section,
  bindings,
  query,
  view,
  children,
}: {
  section: PanelSchemaSection;
  bindings: BindingsSurface;
  /** The panel's search ("" = none). */
  query: string;
  view: SchemaView;
  children: ReactNode;
}) {
  const strings = useStrings();
  const get = (name: string) => bindings.get(name);
  const [counter] = useState(() => new BoundCount());
  const bound = useSyncExternalStore(
    counter.subscribe,
    counter.count,
    counter.count,
  );
  const values = useSectionValues();
  const summary = useSectionSummary(values);
  const disclosure = useDisclosure(section.defaultOpen !== false);

  const searching = query.trim() !== "";
  const match = searching && sectionMatches(section, query, get);
  const hidden =
    (searching && !match) ||
    (view === "changed" && !shownInChangedView(section, get, bound));
  const detail = resolveText(section.detail, get);
  const facts = {
    "data-schema-section": section.title ?? "",
    "data-section-bound": String(bound),
    "data-section-changed":
      section.changed !== undefined
        ? String(resolveGate(section.changed, get))
        : undefined,
    "data-section-active":
      section.active !== undefined
        ? String(resolveGate(section.active, get))
        : undefined,
    "data-search-match": match ? "" : undefined,
  };
  const body = (
    <BoundCountContext value={counter}>
      <SectionValuesScope values={values}>{children}</SectionValuesScope>
    </BoundCountContext>
  );

  if (section.title === undefined) {
    return (
      <div className="flex flex-col gap-[9px]" hidden={hidden} {...facts}>
        {body}
      </div>
    );
  }
  const detailNode = detail ? (
    <span
      className="min-w-0 truncate text-[11px]"
      style={{ color: "var(--pg-muted-fg)", fontFamily: "var(--font-sans)" }}
      data-section-detail=""
    >
      {detail}
    </span>
  ) : null;

  if (!section.collapsible) {
    return (
      <div
        className="-mx-3 border-t border-input px-3 pt-2"
        hidden={hidden}
        {...facts}
      >
        <div className="mb-2 flex items-baseline gap-2">
          <span className="pg-label">{section.title}</span>
          {detailNode}
        </div>
        {/* `data-schema-rows` + :empty (globals.css) says its words when
            every row resolved to no target. */}
        <div
          className="flex flex-col gap-[9px]"
          data-schema-rows={strings.t(SCHEMA.nothingToEdit)}
        >
          {body}
        </div>
      </div>
    );
  }

  const open = disclosure.open || match;
  const told = [
    !open && summary !== "" ? summary : null,
    !open && bound > 0 ? strings.t(SCHEMA.boundValues, { count: bound }) : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div
      className="-mx-3 border-t border-input px-3"
      hidden={hidden}
      {...facts}
    >
      <button
        type="button"
        className="flex w-full cursor-pointer items-center gap-2 border-0 bg-transparent py-[9px] text-left"
        data-section-toggle=""
        aria-expanded={open}
        aria-controls={open ? disclosure.region.id : undefined}
        onClick={() => disclosure.setOpen(!open)}
      >
        <span
          className="whitespace-nowrap text-[12.5px] font-semibold"
          style={{ color: "var(--pg-fg)", fontFamily: "var(--font-sans)" }}
        >
          {section.title}
        </span>
        {detailNode}
        <span
          hidden={told === ""}
          data-section-summary=""
          className="min-w-0 flex-1 truncate text-right text-[11px]"
          style={{
            color: "var(--pg-muted-fg)",
            fontFamily: "var(--font-sans)",
          }}
        >
          {told}
        </span>
        <Icon
          name={open ? "ui-chevron-down" : "ui-chevron-right"}
          size={14}
          className="ml-auto shrink-0"
          style={{ color: "var(--pg-muted-fg)" }}
        />
      </button>
      <div
        id={disclosure.region.id}
        hidden={!open}
        className={open ? "flex flex-col gap-[9px] pb-3" : undefined}
        data-schema-rows={strings.t(SCHEMA.nothingToEdit)}
      >
        {body}
      </div>
    </div>
  );
}
