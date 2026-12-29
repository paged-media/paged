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

// What a print PDF's colours can go to: the document's output intent, and
// the profiles the engine holds, as they are registered.

import { useSyncExternalStore } from "react";
import { useCanvasClient } from "../../state/canvas-client-context";
import { useDocumentMeta } from "../../catalog/use-collection";
import { printOutputFacts } from "../../lib/print-output";
import type { OutputColour } from "./presets";

/** The names of the profiles the engine holds, re-read when one is
 *  registered. */
export function useColorProfileNames(): readonly string[] {
  const client = useCanvasClient();
  const names = useSyncExternalStore(
    (changed) =>
      client.subscribe((msg) => {
        if (msg.kind === "colorProfileRegistered") changed();
      }),
    // A string: the same names are the same snapshot.
    () => client.colorProfileNames().join("\n"),
  );
  return names === "" ? [] : names.split("\n");
}

/** The open document's output intent and the engine's profiles. */
export function useOutputColour(): OutputColour {
  return {
    print: printOutputFacts(useDocumentMeta()),
    profiles: useColorProfileNames(),
  };
}
