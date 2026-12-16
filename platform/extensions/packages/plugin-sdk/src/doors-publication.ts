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

// The PUBLICATION door (`publication.signOff@1`, extensions ADR 1114). The
// SDK owns the capability gate and names the plug-in that asks (from its
// manifest, never from its arguments); the host owns the rest: it asks the
// person, signs through the engine's rule and makes the release.

import type {
  PublicationSurface,
  SignOffRequest,
  SignOffResult,
} from "@paged-media/plugin-api";

import type { RequireDeclared } from "./doors-data-actions.js";

/** The host's half. `signOff` asks the person, naming `requester`, and never
 *  signs without their answer. */
export interface PublicationBackend {
  signOff(
    request: SignOffRequest,
    requester: { id: string; name: string },
  ): Promise<SignOffResult>;
}

const text = (v: unknown, max: number): string | undefined =>
  typeof v === "string" && v.trim() !== "" ? v.trim().slice(0, max) : undefined;

/** The door for one bundle. */
export function createPublicationSurface(
  backend: PublicationBackend | undefined,
  manifest: {
    id: string;
    name: string;
    capabilities?: { publication?: { signOff?: boolean } };
  },
  requireDeclared: RequireDeclared,
): PublicationSurface {
  return {
    async signOff(request) {
      requireDeclared(
        manifest.capabilities?.publication?.signOff === true,
        "publication.signOff",
        "capabilities.publication.signOff must be declared",
      );
      if (!backend)
        throw new Error(
          "host.publication.signOff: the host wired no publication backend " +
            '(supports("publication.signOff@1") is false)',
        );
      const release = text(request?.release, 120);
      const note = text(request?.note, 500);
      const n = request?.dataErrors;
      const asked: SignOffRequest = {
        ...(release ? { release } : {}),
        ...(note ? { note } : {}),
        ...(typeof n === "number" && Number.isInteger(n) && n >= 0
          ? { dataErrors: n }
          : {}),
      };
      return backend.signOff(asked, { id: manifest.id, name: manifest.name });
    },
  };
}
