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

// Profile resolution: expand the `extends` chain from the base outwards,
// layer by layer. A layer's fields replace its parent's; its regions
// replace the parent's region by region (absent inherits, null removes);
// its edits then apply to the result. The base is the editor as it is
// today: every region keeps everything, except the two regions only the
// template shapes use.

import { applyRegionEdit } from "./adjust";
import {
  REGION_IDS,
  type EditorProfile,
  type ProfileProblem,
  type RegionId,
  type RegionSpec,
  type ResolvedProfile,
  type ResolvedRegion,
} from "./types";

const ALL: ResolvedRegion = { kind: "all", exclude: [], append: [] };

/** Regions that do not exist in the full editor. */
const ABSENT_BY_DEFAULT: ReadonlySet<RegionId> = new Set([
  "form",
  "actions-bar",
]);

function baseRegions(): Record<RegionId, ResolvedRegion | null> {
  const regions = {} as Record<RegionId, ResolvedRegion | null>;
  for (const id of REGION_IDS) {
    regions[id] = ABSENT_BY_DEFAULT.has(id) ? null : ALL;
  }
  return regions;
}

/** The profile every chain starts from: the full editor. */
export function baseProfile(): ResolvedProfile {
  return {
    chain: [],
    title: null,
    blurb: null,
    bundles: "all",
    panels: "all",
    modes: "all",
    regions: baseRegions(),
    canvas: { titleBar: true, rulers: true, thumbnails: true, preview: false },
    documentSizePt: null,
    storageScope: "",
    features: {},
    role: "editor",
    compact: null,
  };
}

function resolveSpec(spec: RegionSpec | null): ResolvedRegion | null {
  if (spec === null) return null;
  if (spec.items === "all") return ALL;
  return { kind: "list", items: [...spec.items] };
}

function applyLayer(
  into: ResolvedProfile,
  layer: EditorProfile,
  name: string,
  problems: ProfileProblem[],
): ResolvedProfile {
  const regions = { ...into.regions };
  if (layer.regions) {
    for (const id of REGION_IDS) {
      if (!(id in layer.regions)) continue;
      const spec = layer.regions[id];
      if (spec !== undefined) regions[id] = resolveSpec(spec);
    }
  }
  (layer.adjust ?? []).forEach((edit, i) => {
    const result = applyRegionEdit(
      regions[edit.region],
      edit,
      `${name}.adjust[${i}]`,
    );
    regions[edit.region] = result.region;
    problems.push(...result.problems);
  });
  return {
    chain: into.chain,
    title: layer.title ?? into.title,
    blurb: layer.blurb ?? into.blurb,
    bundles: layer.bundles ?? into.bundles,
    panels: layer.panels ?? into.panels,
    modes: layer.modes ?? into.modes,
    regions,
    canvas: { ...into.canvas, ...layer.canvas },
    documentSizePt: layer.documentSizePt ?? into.documentSizePt,
    storageScope: layer.storageScope ?? into.storageScope,
    features: { ...into.features, ...layer.features },
    role: layer.role ?? into.role,
    compact: layer.compact === undefined ? into.compact : layer.compact,
  };
}

/** Edit distance (Levenshtein, with a swap of two neighbours as one
 *  edit): how far a misspelt preset id is from a real one. */
function distance(a: string, b: string): number {
  const rows: number[][] = [];
  for (let i = 0; i <= a.length; i++) {
    rows.push([i]);
    for (let j = 1; j <= b.length; j++) {
      if (i === 0) {
        rows[0]!.push(j);
        continue;
      }
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let d = Math.min(
        rows[i - 1]![j]! + 1,
        rows[i]![j - 1]! + 1,
        rows[i - 1]![j - 1]! + cost,
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d = Math.min(d, rows[i - 2]![j - 2]! + 1);
      }
      rows[i]!.push(d);
    }
  }
  return rows[a.length]![b.length]!;
}

/**
 * The preset id closest to `name` by edit distance, when it is close
 * enough to be a misspelling (at most a third of the name's length, and
 * never more than three edits); null otherwise.
 */
export function closestPreset(
  name: string,
  presets: Iterable<string>,
): string | null {
  const limit = Math.min(3, Math.max(1, Math.floor(name.length / 3)));
  let best: string | null = null;
  let bestDistance = Infinity;
  for (const id of presets) {
    const d = distance(name.toLowerCase(), id.toLowerCase());
    if (d < bestDistance) {
      best = id;
      bestDistance = d;
    }
  }
  return bestDistance <= limit ? best : null;
}

/** The problem that leaves the profile unresolved: an unknown preset or a
 *  cycle in the chain (ADR 274, amendment of 2026-12-17). */
export function unresolvedPreset(
  problems: readonly ProfileProblem[],
): ProfileProblem | null {
  return (
    problems.find(
      (p) => p.code === "unknownPreset" || p.code === "presetCycle",
    ) ?? null
  );
}

/**
 * Resolves a profile against a table of presets. An unknown preset or a
 * cycle is reported, with its `code`, and ends the chain where it was
 * found; the profile still resolves to what the chain gave so far (the
 * base, the full editor, when the first `extends` is unknown). The app's
 * development URLs keep that leniency and say so; an embed refuses such a
 * profile before it mounts (`unresolvedPreset`; ADR 274, amendment of
 * 2026-12-17).
 */
export function resolveProfile(
  profile: EditorProfile,
  presets: Readonly<Record<string, EditorProfile>>,
): { profile: ResolvedProfile; problems: ProfileProblem[] } {
  const problems: ProfileProblem[] = [];

  // Walk the chain outwards: profile, its preset, that preset's preset…
  const layers: { name: string; layer: EditorProfile }[] = [
    { name: "profile", layer: profile },
  ];
  const seen = new Set<string>();
  let next = profile.extends;
  while (next !== undefined) {
    if (seen.has(next)) {
      problems.push({
        path: "extends",
        message: `preset "${next}" extends itself through its chain; stopped there`,
        code: "presetCycle",
        preset: next,
      });
      break;
    }
    seen.add(next);
    const preset = Object.hasOwn(presets, next) ? presets[next] : undefined;
    if (!preset) {
      const suggestion = closestPreset(next, Object.keys(presets));
      problems.push({
        path: "extends",
        message:
          `unknown preset "${next}"` +
          (suggestion ? `; did you mean "${suggestion}"?` : ""),
        code: "unknownPreset",
        preset: next,
        suggestion,
      });
      break;
    }
    layers.push({ name: `preset:${next}`, layer: preset });
    next = preset.extends;
  }

  let resolved = baseProfile();
  for (let i = layers.length - 1; i >= 0; i--) {
    const { name, layer } = layers[i]!;
    resolved = applyLayer(resolved, layer, name, problems);
  }
  const chain = layers
    .slice(1)
    .map((l) => l.name.slice("preset:".length))
    .reverse();
  return { profile: { ...resolved, chain }, problems };
}
