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

// The names a host's profile may use (editor ADR 274, amendment of
// 2026-12-30): `feature-ids.json`, the generated list of every command,
// panel, tool, menu and chrome part, read against what a profile places in
// its regions and switches in its features. A name in neither is reported
// with the closest one; before, a misspelt id was silence: a region one
// button poorer, or an export switched off under a name nothing has.
//
// The list is large and only a profile that names something needs it, so
// it loads then. A preset's own names are checked in CI
// (scripts/profile-presets-guard.mjs).

import { closestName } from "@paged-media/helpers";
import {
  BUNDLES_ENTRY,
  globMatches,
  type EditorProfile,
  type RegionId,
  type RegionItem,
} from "@paged-media/shell";

import { diagnostic, type Diagnostic } from "./diagnostics";

type Kind = "chrome" | "command" | "keybinding" | "menu" | "panel" | "tool";

/** The registry a region draws on; one not listed takes any of them. */
const REGION_KIND: Partial<Record<RegionId, Kind>> = {
  header: "command",
  "actions-bar": "command",
  menubar: "menu",
  "tool-rail": "tool",
  "panel-rail": "panel",
  left: "panel",
  right: "panel",
  form: "panel",
};
const PLACED: readonly Kind[] = ["command", "panel", "tool", "menu"];

interface Names {
  /** Every id, by kind; a menu by its top-level label. */
  readonly byKind: ReadonlyMap<Kind, ReadonlySet<string>>;
  /** `kind:id`, as a feature pattern is written, the old ids too. */
  readonly features: readonly string[];
}

let names: Promise<Names> | null = null;

function loadNames(): Promise<Names> {
  names ??= import("../../feature-ids.json", { with: { type: "json" } }).then(
    ({ default: list }) => {
      const features = [
        ...list.features.map((f) => f.id),
        // An old id is read as its replacement and reported apart.
        ...list.deprecated.map((f) => f.id),
      ];
      const byKind = new Map<Kind, Set<string>>();
      for (const feature of features) {
        const at = feature.indexOf(":");
        const kind = feature.slice(0, at) as Kind;
        const id = feature.slice(at + 1);
        const of = byKind.get(kind) ?? new Set<string>();
        of.add(id);
        if (kind === "menu") of.add(id.split("/")[0]!);
        byKind.set(kind, of);
      }
      return { byKind, features };
    },
  );
  return names;
}

const report = (option: string, what: string, suggestion: string | null) =>
  diagnostic(
    "unknownOption",
    `${what}: ignored.${suggestion ? ` Did you mean "${suggestion}"?` : ""}`,
    { option, ...(suggestion ? { suggestion } : {}) },
  );

/** The ids `items` name, groups opened. */
function idsOf(items: readonly RegionItem[]): string[] {
  return items.flatMap((item) =>
    typeof item === "string"
      ? [item]
      : item.kind === "group"
        ? idsOf(item.items)
        : [],
  );
}

/** Every id `profile` itself places: where, of which kinds, and the id. */
function placed(
  profile: EditorProfile,
): { option: string; kinds: readonly Kind[]; id: string }[] {
  const out: { option: string; kinds: readonly Kind[]; id: string }[] = [];
  const add = (
    option: string,
    kinds: readonly Kind[],
    ids: Iterable<string>,
  ) => {
    for (const id of ids) out.push({ option, kinds, id });
  };
  const kindsOf = (region: RegionId): readonly Kind[] => {
    const kind = REGION_KIND[region];
    return kind ? [kind] : PLACED;
  };
  if (Array.isArray(profile.panels))
    add("profile.panels", ["panel"], profile.panels);
  if (Array.isArray(profile.modes))
    (profile.modes as Exclude<typeof profile.modes, "all">).forEach(
      (mode, i) => {
        const { left, tabs = [], inspector } = mode.slots ?? {};
        add(
          `profile.modes[${i}].slots`,
          ["panel"],
          // An empty name is an empty slot.
          [left, ...tabs, inspector].filter((id): id is string => !!id),
        );
        add(
          `profile.modes[${i}].paletteSuggestions`,
          ["command"],
          mode.paletteSuggestions ?? [],
        );
      },
    );
  for (const [region, spec] of Object.entries(profile.regions ?? {}))
    if (spec && spec.items !== "all")
      add(
        `profile.regions.${region}`,
        kindsOf(region as RegionId),
        idsOf(spec.items),
      );
  (profile.adjust ?? []).forEach((edit, i) => {
    const matchers =
      edit.op === "remove"
        ? [edit.match]
        : edit.op === "insert"
          ? [edit.before, edit.after]
          : [];
    add(`profile.adjust[${i}]`, kindsOf(edit.region), [
      ...matchers.filter(
        (m): m is string =>
          typeof m === "string" && m !== "first" && m !== "last",
      ),
      ...(edit.op === "remove" ? [] : idsOf(edit.items)),
    ]);
  });
  return out;
}

/** The feature patterns that match nothing the editor has. */
export async function unknownFeatures(
  patterns: readonly string[],
  option = "features",
): Promise<Diagnostic[]> {
  if (patterns.length === 0) return [];
  const { features } = await loadNames();
  // A tool's activation command follows the tool and is not listed itself.
  const activates = "command:paged.tool.activate.";
  const listed = (p: string) =>
    p.startsWith(activates) ? `tool:${p.slice(activates.length)}` : p;
  return (
    patterns
      .filter((p) => !features.some((id) => globMatches(listed(p), id)))
      // The list holds no overlay (ADR 275) and no control of the bar: one
      // cannot be told a mistake.
      .filter((p) => !/^(overlay|control):/.test(p))
      .map((p) =>
        report(
          option,
          `No feature is "${p}"`,
          p.includes("*") ? null : closestName(p, features),
        ),
      )
  );
}

/** The design tokens the editor does not paint with
 *  (`docs/theme-tokens.json`): set all the same, for a host's own CSS may
 *  read them, and told. */
export async function unknownTokens(
  names: readonly string[],
): Promise<Diagnostic[]> {
  if (names.length === 0) return [];
  const { default: list } = await import("../../../../docs/theme-tokens.json", {
    with: { type: "json" },
  });
  const known = Object.keys(list.tokens);
  return names
    .filter((n) => !known.includes(n))
    .map((n) => {
      const suggestion = closestName(n, known);
      return diagnostic(
        "unknownOption",
        `setTheme names "${n}", which is no token of the editor.${suggestion ? ` Did you mean "${suggestion}"?` : ""}`,
        {
          option: `setTheme.tokens.${n}`,
          ...(suggestion ? { suggestion } : {}),
        },
      );
    });
}

/** What `profile` names that the editor does not have. */
export async function unknownNames(
  profile: EditorProfile,
): Promise<Diagnostic[]> {
  const ids = placed(profile).filter(({ id }) => id !== BUNDLES_ENTRY);
  const patterns = Object.keys(profile.features ?? {});
  if (ids.length === 0 && patterns.length === 0) return [];
  const { byKind } = await loadNames();
  const out: Diagnostic[] = [];
  for (const { option, kinds, id } of ids) {
    const known = kinds.flatMap((kind) => [...(byKind.get(kind) ?? [])]);
    if (known.some((k) => globMatches(id, k))) continue;
    out.push(
      report(
        option,
        `${option} names "${id}", which is no ${kinds.length === 1 ? kinds[0] : "command, panel, tool or menu"} of the editor`,
        id.includes("*") ? null : closestName(id, known),
      ),
    );
  }
  return [...out, ...(await unknownFeatures(patterns, "profile.features"))];
}
