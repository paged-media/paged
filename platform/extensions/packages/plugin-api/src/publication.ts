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

// The PUBLICATION door (`publication.signOff@1`, extensions ADR 1114): a
// plug-in asks its host to sign the open document's publication off. A
// person signs, never the plug-in: the host shows who asks, what would be
// signed and what stands in the way, and the person gives the name, or
// declines. Signing runs the engine's one rule (engine ADR 1388) and, where
// the document is kept in a library, makes a release of it.

/** What a plug-in may suggest; the person decides in the host's dialog. */
export interface SignOffRequest {
  /** The release's name as suggested (absent: the host's suggestion). */
  release?: string;
  /** What to say about it, as suggested. */
  note?: string;
  /** The issues the plug-in's last data run found, when it made one: a
   *  contract that asks for complete data is blocked by any. Absent, the
   *  answer's `unchecked` says the data was not checked. */
  dataErrors?: number;
}

/** What became of a sign-off. */
export type SignOffResult =
  | {
      signedOff: true;
      /** `awaitingSecond`: the contract asks for a second person, and one
       *  name has signed these pages. */
      status: "approved" | "awaitingSecond";
      /** Who signed, as typed (not proven). */
      by: string;
      /** The release that holds the approved document, or null: not approved
       *  yet, or the document is kept in no library. */
      release: { name: string; commit: string } | null;
      /** What the contract asks for and the check could not see. */
      unchecked: readonly string[];
      /** Errors the contract says nothing about; they did not block. */
      otherErrors: readonly string[];
    }
  | {
      signedOff: false;
      /** `declined`: the person said no. `noContract`: the document has no
       *  publication contract. `blocked`: an error of the contract's check
       *  stands in the way (`reasons`). */
      reason: "declined" | "noContract" | "blocked";
      reasons: readonly string[];
    };

export interface PublicationSurface {
  /** Ask the person to sign the open document's publication off. Needs
   *  `capabilities.publication.signOff`. Rejects when no document is open or
   *  the host has no way to ask (`supports("publication.signOff@1")`). */
  signOff(request?: SignOffRequest): Promise<SignOffResult>;
}

/** The `BundleHost` member of this door. */
export interface PublicationDoor {
  /** Sign the open document's publication off, the person signing. Always
   *  present; `supports("publication.signOff@1")` says the host can ask. */
  readonly publication: PublicationSurface;
}

/** `capabilities.publication`. Closed object vocabulary. */
export interface PublicationCapability {
  /** Grant `host.publication.signOff` (the host asks the person). */
  signOff?: boolean;
}
