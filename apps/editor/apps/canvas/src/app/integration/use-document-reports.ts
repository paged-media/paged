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

import { useEffect } from "react";
import type { CanvasClient } from "@paged-media/client";
import { documentSessionOf, onDocumentLoadLosses } from "@paged-media/shell";
import {
  recordDocumentImport,
  watchCompatibility,
} from "../../panels/review/compatibility-report-store";
import type { EditorInstance } from "../instance";

/** The document's import reports: the compatibility report and what an
 *  opened file does not carry. */
export function useDocumentReports(
  instance: EditorInstance,
  client: CanvasClient,
): void {
  // Editor ADR 1222 — the compatibility report follows the bundles' loss
  // rows and says each new report's summary once.
  useEffect(() => watchCompatibility(instance.scope), [instance.scope]);
  // Protocol 80 — what an opened file does not carry (engine ADR 1305),
  // and the links and fonts it points at and does not have (the brief's
  // 22.04).
  useEffect(
    () =>
      onDocumentLoadLosses(instance.scope, ({ name, losses, scope }) => {
        void recordDocumentImport(
          scope,
          name,
          losses,
          documentSessionOf(scope)?.client ?? client,
        );
      }),
    [instance.scope, client],
  );
}
