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

// A third-party extension whose manifest names a plugin API revision no
// host implements yet (`"^0.2.99999"`): every host refuses it before
// `activate` runs, and says which side has to move
// (test/third-party-load.spec.ts).

import type {
  BundleHost,
  PagedBundle,
  PluginManifest,
} from "@paged-media/plugin-sdk/api";

import manifest from "../manifest.json" with { type: "json" };

const bundle = {
  manifest: manifest as PluginManifest,
  activate(host: BundleHost) {
    host.contribute.command({
      id: "com.example.later.command.hello",
      title: "Say hello",
      handler: () => "hello",
    });
    return { dispose() {} };
  },
} satisfies PagedBundle;

export default bundle;
