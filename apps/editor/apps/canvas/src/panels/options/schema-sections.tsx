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

// ADR 323 — the shared body of every schema-driven options panel (style
// options, document setup, margins and columns, swatch / text variable /
// section / guide options): sections of `PropertyField`s over explicit
// object addresses.
//
//   · the LAYOUT (which path sits in which section, its label, which
//     document collection a ref picks from) is the panel's; the TYPE,
//     range, access and widget of every field come from the target's
//     schema row (`host.objects.schema(address)`), never from the path
//     name;
//   · each field writes through `host.objects`: one target = one `set`,
//     several targets (all pages, …) = ONE `batch` = one undo step;
//   · every field offers "Bind to data…" and the binding badge (the
//     shared `ObjectFieldFrame`);
//   · rows the schema names for the target that no section lays out are
//     still rendered, under "More", so a new catalog row is never
//     invisible. A style row counts only when its `appliesTo` names the
//     family (a seam that publishes no `appliesTo` adds nothing there).
//   · a path the engine's seam refuses renders disabled with the refusal
//     as its title — never a guessed write.

import { useEffect, useState } from "react";

import {
  CockpitSection,
  PropertyField,
  useObjectModel,
  type FieldPresentation,
  type ShellPropertySchema,
} from "@paged-media/shell";
import type { CollectionName } from "@paged-media/client";
import { defineMessages, useStrings } from "@paged-media/strings";

const M = defineMessages("app.schemaSections", {
  more: "More",
});

export interface FieldSpec {
  /** Half a line wide: two of them stand side by side. */
  short?: boolean;
  path: string;
  label: string;
  /** A ref / colour picked from a document collection. */
  collection?: CollectionName;
  /** §12.8 — a struct path's fields / a list path's item presentation. */
  fields?: FieldPresentation["fields"];
  items?: FieldPresentation["items"];
  /** A path laid out ahead of the engine: shown only once the target's
   *  schema and the running engine both report it. */
  hideUnreported?: boolean;
}

export interface SectionSpec {
  /** Opened by the user: the panel shows the same values another way. */
  closed?: boolean;
  title: string;
  fields: readonly FieldSpec[];
}

/** The schema rows of an address (empty while loading or without a model). */
export function useSchemaRows(
  address: string | null,
): readonly ShellPropertySchema[] {
  const model = useObjectModel();
  const [rows, setRows] = useState<readonly ShellPropertySchema[]>([]);
  // No model or no address, no rows (set while rendering, not from the
  // effect).
  if ((!model || !address) && rows.length > 0) setRows([]);
  useEffect(() => {
    if (!model || !address) return;
    let cancelled = false;
    void model.objects
      .schema(address)
      .then((r) => {
        if (!cancelled) setRows(r);
      })
      .catch(() => {
        if (!cancelled) setRows([]);
      });
    return () => {
      cancelled = true;
    };
  }, [model, address]);
  return rows;
}

const LABEL_SKIP = new Set(["labels", "labels[key]"]);

/** Writable rows of the target no section lays out. */
export function unlaidRows(
  rows: readonly ShellPropertySchema[],
  sections: readonly SectionSpec[],
  family?: string,
  elsewhere: readonly string[] = [],
): ShellPropertySchema[] {
  const laid = new Set([
    ...sections.flatMap((s) => s.fields.map((f) => f.path)),
    ...elsewhere,
  ]);
  return rows.filter((r) => {
    if (laid.has(r.path) || LABEL_SKIP.has(r.path)) return false;
    if (r.access === "readOnly" || r.access === "derived") return false;
    if (family) return (r.appliesTo ?? []).includes(family);
    return true;
  });
}

function humanize(path: string): string {
  const s = path.replace(/([a-z])([A-Z])/g, "$1 $2");
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

export function SchemaSections({
  targets,
  schemaKind: kindProp,
  sections,
  family,
  more: withMore = true,
  elsewhere,
  testId,
}: {
  /** The addresses every field writes (one = `set`, several = one batch).
   *  Absent: the element selection (one batch over it). */
  targets?: readonly string[];
  /** The kind whose rows type the fields when `targets` is absent. */
  schemaKind?: string;
  sections: readonly SectionSpec[];
  /** Style family: filters the "More" rows by their `appliesTo`. */
  family?: string;
  /** List the rows no section lays out under "More" (default true; off
   *  while a search narrows the sections). */
  more?: boolean;
  /** Paths another surface lays out: never under "More". */
  elsewhere?: readonly string[];
  testId?: string;
}) {
  const strings = useStrings();
  const schemaKind = targets?.[0] ?? kindProp;
  const rows = useSchemaRows(schemaKind ?? null);
  const more =
    targets && withMore ? unlaidRows(rows, sections, family, elsewhere) : [];
  return (
    <div
      data-schema-sections={testId ?? ""}
      data-target={targets?.join(" ") ?? "selection"}
    >
      {sections.map((section) => (
        <CockpitSection
          key={section.title}
          title={section.title}
          defaultOpen={!section.closed}
        >
          <div className="pg-fields" data-options-section={section.title}>
            {section.fields.map((f) => (
              <div key={f.path} data-short={f.short ? "" : undefined}>
                <PropertyField
                  path={f.path}
                  label={f.label}
                  targets={targets}
                  schemaKind={schemaKind}
                  style={f.collection ? "collection" : undefined}
                  collection={f.collection}
                  fields={f.fields}
                  items={f.items}
                  hideUnreported={f.hideUnreported}
                />
              </div>
            ))}
          </div>
        </CockpitSection>
      ))}
      {more.length > 0 && (
        <CockpitSection title={strings.t(M.more)} defaultOpen={false}>
          <div className="pg-fields" data-options-section="More">
            {more.map((r) => (
              <PropertyField
                key={r.path}
                path={r.path}
                label={r.title ?? humanize(r.path)}
                targets={targets}
                schemaKind={schemaKind}
              />
            ))}
          </div>
        </CockpitSection>
      )}
    </div>
  );
}
