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

// The registered panels of the Pages module, each the module opened where
// its id points: `paged.pages` at Thumbnails, `paged.artboards` and
// `paged.variants` at their views, `paged.section-options` at the List
// (a section starts from its page's row), `paged.master-pages` at the
// Masters and `paged.master-options` at a master's Definition.

import { lazyPart, useRegistries, useRegistryView } from "@paged-media/shell";
import { Suspense } from "react";

import { ArtboardsPanel } from "../../lazy-panels";
import { PagesModule } from "./PagesModule";

// The Masters tab sits behind the Pages tab in the default dock: it loads
// the first time it is shown.
const MastersModule = lazyPart(() =>
  import("./MastersModule").then((m) => ({ default: m.MastersModule })),
);

export function PagesPanel() {
  return <PagesModule initialView="thumbnails" />;
}

/** Where the editor has no Pages panel the artboards are all there is: no
 *  view of pages to turn to. */
export function PagesArtboardsPanel() {
  const panels = useRegistryView(useRegistries().panels);
  return panels.get("paged.pages") ? (
    <PagesModule initialView="artboards" />
  ) : (
    <div className="pg-panel">
      <Suspense fallback={<div data-panel-loading="" aria-busy="true" />}>
        <ArtboardsPanel />
      </Suspense>
    </div>
  );
}

export function PagesVariantsPanel() {
  return <PagesModule initialView="variants" />;
}

export function PagesSectionsPanel() {
  return <PagesModule initialView="list" />;
}

export function MastersPanel() {
  return (
    <Suspense fallback={<div data-panel-loading="" aria-busy="true" />}>
      <MastersModule />
    </Suspense>
  );
}

export function MasterDefinitionPanel() {
  return (
    <Suspense fallback={<div data-panel-loading="" aria-busy="true" />}>
      <MastersModule details />
    </Suspense>
  );
}
