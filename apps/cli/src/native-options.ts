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

// The options of the native commands paged-node hands a document to
// (src/native.ts), read from the native command line's own catalogue
// (engine/core/crates/paged-cli/cli.json). Imported as a macro, so the bundle
// carries this small table and not the catalogue.

import surface from "../../../engine/core/crates/paged-cli/cli.json";

import type { OptionSpec } from "./args";

/** The native commands that write, check or report on a document this
 *  program made. */
export type NativeCommand = "export" | "package" | "preflight" | "fonts";

const COMMANDS: readonly NativeCommand[] = [
  "export",
  "package",
  "preflight",
  "fonts",
];

/** Each command's options, as paged-node's parser takes them: passed on
 *  unread (`native`). */
export function readNativeOptions(): Record<NativeCommand, OptionSpec[]> {
  return Object.fromEntries(
    COMMANDS.map((name) => {
      const command = surface.commands.find((c) => c.name === name);
      if (!command) throw new Error(`cli.json has no \`paged ${name}\``);
      return [
        name,
        command.args.flatMap((a) =>
          a.long === null
            ? []
            : [
                {
                  name: a.long,
                  ...(a.short === null ? {} : { short: a.short }),
                  ...(a.takesValues
                    ? { value: a.valueNames[0] ?? "value" }
                    : {}),
                  help: "",
                  native: true as const,
                },
              ],
        ),
      ];
    }),
  ) as Record<NativeCommand, OptionSpec[]>;
}
