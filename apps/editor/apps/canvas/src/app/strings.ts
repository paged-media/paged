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

// The editor app's own translations (plan E10): every `defineMessages` in
// `src` has its German in `locales/de.json`, registered here once, when the
// app loads (`main.tsx` imports this module first). The file loads only
// when the editor's language is German (`loadLocale`, before the first
// paint): an English editor never fetches it.

import { defineTranslationsLoader } from "@paged-media/strings";

defineTranslationsLoader(
  "de",
  () => import("../locales/de.json", { with: { type: "json" } }),
);
