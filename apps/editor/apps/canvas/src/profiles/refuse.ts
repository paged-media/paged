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

// A host's profile must name presets that exist (editor ADR 274, amendment
// of 2026-12-17). Resolution stays total, so a development URL with a
// misspelt `?profile=` still opens (as the full editor, saying so); a
// profile a host passes to `createEditor` or `mountEditor` is refused
// before anything mounts, because the base profile it would fall back to
// is the full editor with every panel and the role "editor". For the same
// reason (amendment of 2026-12-30) a profile object must say which preset
// it extends, and a role that is none is refused: `{ extend: "viewer" }`
// and `{ role: "Filler" }` would both hand over more than was asked.

import { closestName } from "@paged-media/helpers";
import {
  resolveProfile,
  unresolvedPreset,
  validateProfile,
  type EditorProfile,
  type ProfileProblem,
} from "@paged-media/shell";

import { unknownProfile, unknownRole } from "../embed/errors";
import { PRESETS } from "./presets";

/** Refuse when `problems` (a validation's or a resolution's) leave the
 *  profile unresolved, or its role unknown. */
export function refuseUnresolved(problems: readonly ProfileProblem[]): void {
  const problem = unresolvedPreset(problems);
  if (problem) throw unknownProfile(problem, Object.keys(PRESETS));
  const role = problems.find((p) => p.code === "unknownRole");
  if (role) throw unknownRole(undefined, role.suggestion ?? null);
}

/**
 * The profile a host passed, as `createEditor` and `mountEditor` read it:
 * its fields of the right shape, and what was dropped. Refuses, with an
 * `EditorError`, one that is no preset's name and no object, that names no
 * preset to start from (`unknownProfile`), or whose role is none
 * (`unknownRole`).
 */
export function hostProfile(input: unknown): {
  profile: EditorProfile;
  problems: ProfileProblem[];
} {
  if (typeof input === "string") {
    const profile = { extends: input };
    refuseUnresolved(resolveProfile(profile, PRESETS).problems);
    return { profile, problems: [] };
  }
  const { profile, problems } = validateProfile(input);
  if (profile.extends === undefined) {
    const keys =
      typeof input === "object" && input !== null && !Array.isArray(input)
        ? Object.keys(input)
        : [];
    throw unknownProfile(
      {
        code: "noPreset",
        // `{ extend: "viewer" }`: the key is there, misspelt.
        misspelt: keys.includes("extends")
          ? null
          : (keys.find((k) => closestName(k, ["extends"])) ?? null),
      },
      Object.keys(PRESETS),
    );
  }
  refuseUnresolved(problems);
  refuseUnresolved(resolveProfile(profile, PRESETS).problems);
  return { profile, problems };
}
