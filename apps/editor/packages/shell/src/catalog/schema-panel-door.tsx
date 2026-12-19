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

// The schema panel renderer's door: the renderer itself loads with the
// first schema panel. Schema panels are module and plugin panels, and none
// is on the editor's first paint, so the renderer (its sections, header,
// arrangement and lists' arrangement) stays out of the first load.

import { Suspense } from "react";

import { lazyPart } from "../chrome/lazy-part";
import type { BindingsSurface, PanelSchema } from "./schema-panel-types";

const Renderer = lazyPart(() =>
  import("./schema-panel-renderer").then((m) => ({
    default: m.SchemaPanelRenderer,
  })),
);

/**
 * Render a plugin's declarative schema panel (`schema-panel-renderer.tsx`),
 * loaded on demand. Injected into `createBundleHost({ schemaPanelRenderer })`.
 */
export function SchemaPanelRenderer(props: {
  schema: PanelSchema;
  bindings: BindingsSurface;
}) {
  return (
    <Suspense fallback={null}>
      <Renderer {...props} />
    </Suspense>
  );
}
