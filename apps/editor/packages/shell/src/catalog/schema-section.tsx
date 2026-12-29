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

  // Its words for a target none of whose rows resolved (globals.css
  // `[data-schema-rows]:empty`).
  const none = strings.t(SCHEMA.nothingToEdit);
  if (section.title === undefined) {
    return (
      <div className="pg-fields" hidden={hidden} {...facts}>
        {body}
      </div>
    );
  }
  const detailNode = detail ? (
    <span className="pg-section-detail" data-section-detail="">
      {detail}
    </span>
  ) : null;

  if (!section.collapsible) {
    return (
      <div className="pg-section" hidden={hidden} {...facts}>
        <div className="pg-section-heading pg-section-line">
          <span className="pg-section-title">{section.title}</span>
          {detailNode}
        </div>
        <div className="pg-section-body pg-fields" data-schema-rows={none}>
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
    <div className="pg-section" hidden={hidden} {...facts}>
      <button
        type="button"
        className="pg-section-toggle"
        data-section-toggle=""
        aria-expanded={open}
        aria-controls={open ? disclosure.region.id : undefined}
        onClick={() => disclosure.setOpen(!open)}
      >
        <Icon
          name={open ? "ui-chevron-down" : "ui-chevron-right"}
          size={14}
          className="pg-section-chevron"
        />
        <span className="pg-section-title">{section.title}</span>
        {detailNode}
        <span
          hidden={told === ""}
          data-section-summary=""
          className="pg-section-summary"
        >
          {told}
        </span>
      </button>
      <div
        id={disclosure.region.id}
        hidden={!open}
        className="pg-section-body pg-fields"
        data-schema-rows={none}
      >
        {body}
      </div>
    </div>
  );
}
