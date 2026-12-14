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

// ADR 560 — what a catalogue's values are. The data engine (data-bind
// `resolve_catalogue`) decides every field's value per instance and refuses
// the ones the template's constraints forbid; the canvas engine writes them
// (`paged_merge::catalogue`, through `doc.dataCompose({ page, plan })`) the
// way it writes a template form (`lower_template_fields`, engine ADR 1001),
// so a field filled by data is indistinguishable from one filled by hand.
// These are the shapes the bundle reads on the way.

import type { ElementId } from "@paged-media/plugin-api";

/** A row of the engine's `templateFields` collection, as far as a catalogue
 *  reads it. */
export interface TemplateFieldRow {
  field: {
    name: string;
    kind: string;
    required?: boolean;
    constraints?: { maxLength?: number | null; fit?: string | null } | null;
  };
  targetId: string;
  elementId: ElementId | null;
  storyId: string | null;
  value:
    | { kind: "text"; text: string }
    | { kind: "image"; uri: string }
    | { kind: "visible"; visible: boolean }
    | null;
}

/** The template field kinds a catalogue fills: the engine's own kinds. */
export type CatalogueFieldKind = "text" | "image" | "visibility";

/** The catalogue kind of a template field kind, or null when a catalogue
 *  does not fill it (a module field is its module's; a choice or a text run
 *  cannot be set yet). */
export function catalogueFieldKind(kind: string): CatalogueFieldKind | null {
  return kind === "text" || kind === "image" || kind === "visibility"
    ? kind
    : null;
}

/** One field's decided value (data-bind `CatalogueValue`). */
export type CatalogueValue =
  | { outcome: "text"; text: string }
  | { outcome: "image"; uri: string }
  | { outcome: "visible"; visible: boolean }
  | { outcome: "leave" }
  | { outcome: "refused"; code: string; detail: string };

export type CatalogueFieldValue = { field: string } & CatalogueValue;

export interface CatalogueInstance {
  label: string;
  records: number[];
  values: CatalogueFieldValue[];
}

/** What the engine planned (data-bind `CataloguePlan`). */
export interface CataloguePlan {
  instances: CatalogueInstance[];
  totalRecords: number;
  unknownColumns?: string[];
}
