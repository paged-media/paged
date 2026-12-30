#!/usr/bin/env node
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

// The `paged` bin of @paged-media/paged (docs/adr/PM-0021): it runs the
// native `paged` npm installed for this platform (native.js beside it finds
// it) with this process's arguments, standard streams and exit status. It
// does nothing else: every command is the native program's.
//
// The Node CLI ships beside it as `paged-node` (dist/paged-node.js): the one
// that hosts JavaScript plugin bundles (--plugins), and the verbs that need
// Node (ai, ml, run, …). A command only it has fails here as a usage error,
// and this says where it lives.

import { runNative } from "./native.js";

/** paged-node's verbs the native `paged` does not have (apps/cli's
 *  npm-bundle spec holds this list to its verb table and cli.json). */
const NODE_ONLY = [
  "ai",
  "apply",
  "batch",
  "commands",
  "create",
  "delete",
  "generate",
  "merge",
  "ml",
  "plugins",
  "run",
  "schema",
];

const args = process.argv.slice(2);
try {
  const code = await runNative(args);
  const verb = args.find((a) => !a.startsWith("-"));
  const plugins = args.some(
    (a) => a === "--plugins" || a.startsWith("--plugins="),
  );
  if (code === 2 && (plugins || NODE_ONLY.includes(verb ?? ""))) {
    process.stderr.write(
      `paged: ${plugins ? "--plugins" : `\`${verb}\``} is the Node command line's: run the same arguments with \`paged-node\`, from the same package (\`paged-node --help\` lists its verbs)\n`,
    );
  }
  process.exitCode = code;
} catch (error) {
  process.stderr.write(`paged: ${error.message}\n`);
  process.exitCode = 2;
}
