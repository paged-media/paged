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

// The stand-in faces the engine would set text in and does not have (engine
// ADR 1585), asked of the main thread: it knows where the files are, and
// keeps every face of the session.

import type { StandInsWanted } from "@paged-media/client";

export interface StandInEngine {
  /** Family and style by turns; an engine before it lacks the door. */
  standInsWanted?(): string[];
}

/** Asks for each face once, until the faces are cleared. */
export function standInAsker(post: (message: StandInsWanted) => void) {
  const asked = new Set<string>();
  return {
    ask(engine: StandInEngine): void {
      const wanted = engine.standInsWanted?.() ?? [];
      const faces: StandInsWanted["faces"] = [];
      for (let i = 0; i < wanted.length; i += 2) {
        const face = { family: wanted[i]!, style: wanted[i + 1]! };
        const key = `${face.family}|${face.style}`;
        if (asked.has(key)) continue;
        asked.add(key);
        faces.push(face);
      }
      if (faces.length > 0) post({ kind: "standInsWanted", faces });
    },
    forget(): void {
      asked.clear();
    },
  };
}
