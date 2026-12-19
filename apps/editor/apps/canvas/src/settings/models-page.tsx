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

// Settings ▸ Models and processing (Direct Layout PN-2, the brief's
// 22.12): the Models panel is the page's body, so the models are set where
// every other preference is, capability first, and the panel stays for a
// dock that wants it. The body is the panel's own chunk, fetched when the
// page is first shown.

import { Suspense } from "react";

import { lazyPart, registerSettingsPage } from "@paged-media/shell";

const Models = lazyPart(() =>
  import("../panels/ml/models-panel").then((m) => ({ default: m.ModelsPanel })),
);

function ModelsPage() {
  return (
    <Suspense fallback={null}>
      <div data-settings-models>
        <Models />
      </div>
    </Suspense>
  );
}

registerSettingsPage("models", ModelsPage);
