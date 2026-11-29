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

// A third-party extension as its author writes it against the PUBLISHED
// @paged-media/plugin-sdk: types from the `./api` entry only, nothing
// imported at run time (`import type` is erased), every value from the host
// `activate` receives. test/third-party-load.spec.ts copies this directory
// out of the repository and loads it the way the CLI and the editor do.

import type {
  BundleHost,
  PagedBundle,
  PluginManifest,
} from "@paged-media/plugin-sdk/api";

import manifest from "../manifest.json" with { type: "json" };

const HELLO = "com.example.hello.command.hello";

const bundle = {
  manifest: manifest as PluginManifest,
  activate(host: BundleHost) {
    const hello = async (): Promise<string> => {
      const meta = await host.document.meta();
      return `hello from com.example.hello: ${meta.pageCount} page(s)`;
    };
    // The typed command (scripts, `paged invoke`, other extensions) ...
    host.contribute.objectModel({
      kinds: [],
      commands: [
        {
          id: HELLO,
          title: "Say hello",
          args: { kind: "struct", fields: {} },
          handler: hello,
        },
      ],
    });
    // ... and the same command in the editor's command palette.
    host.contribute.command({
      id: HELLO,
      title: "Say hello",
      handler: async () => {
        const text = await hello();
        host.log.info(text);
        return text;
      },
    });
    return { dispose() {} };
  },
} satisfies PagedBundle;

export default bundle;
