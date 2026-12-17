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
// is the full editor with every panel and the role "editor".

import {
  resolveProfile,
  unresolvedPreset,
  type EditorProfile,
  type ProfileProblem,
} from "@paged-media/shell";

import { unknownProfile } from "../embed/errors";
import { PRESETS } from "./presets";

/** Refuse a profile whose `extends` chain names no preset or returns to
 *  itself, with an `EditorError` of code `unknownProfile`. */
export function assertProfileResolves(profile: EditorProfile): void {
  refuseUnresolved(resolveProfile(profile, PRESETS).problems);
}

/** Refuse when `problems` (a resolution's) leave the profile unresolved. */
export function refuseUnresolved(problems: readonly ProfileProblem[]): void {
  const problem = unresolvedPreset(problems);
  if (problem) throw unknownProfile(problem, Object.keys(PRESETS));
}
