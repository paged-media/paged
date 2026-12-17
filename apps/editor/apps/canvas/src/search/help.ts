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

// THE HELP SEARCH FINDS (Direct Layout MN-2; the strategy's §5.7, "How
// do I …" finds the relevant help): the Help menu's documentation links
// and the help topics, each found by its own words and opened by its
// command. A result stands for its command: the host that does not offer
// the command does not offer the help either.

import type {
  CommandRegistry,
  SearchProviderContribution,
} from "@paged-media/shell";

import { M } from "./messages";

export const HELP_SEARCH_PROVIDER = "paged.search.help";

/** The help a search finds: the Help commands, About aside. */
const isHelp = (id: string) =>
  id.startsWith("paged.help.") && id !== "paged.help.version";

export function helpSearchProvider(
  commands: CommandRegistry,
): SearchProviderContribution {
  return {
    id: HELP_SEARCH_PROVIDER,
    order: 50,
    heading: (strings) => strings.t(M.help),
    results: ({ strings }) =>
      commands
        .list()
        .filter((c) => isHelp(c.id))
        .map((c) => ({
          id: c.id,
          title: c.title,
          keywords: [c.title, ...(c.keywords ? [c.keywords] : [])],
          icon: "ui-doc",
          command: c.id,
          primary: {
            id: "open",
            label: strings.t(M.openHelp),
            run: () => commands.invoke(c.id),
          },
        })),
  };
}
