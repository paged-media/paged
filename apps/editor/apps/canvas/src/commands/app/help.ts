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

// Help menu: the documentation links, the help topics (Help ▸ Guides) and
// support (./help-support.tsx).

import {
  placed,
  type CommandContribution,
  type RouteContribution,
} from "@paged-media/shell";
import { t } from "@paged-media/strings";
import { M } from "./messages";
import type { AppCommandHandlers } from "./handlers";
import { HELP_SUPPORT_COMMANDS, HELP_SUPPORT_MENU_ITEMS } from "./help-support";

/** Help — the places the app sends you to learn it. Their rows sit where
 *  the Help placement table puts them (shell `chrome/menu/placement`). */
const HELP_LINKS = [
  {
    id: "paged.help.docs",
    label: M.docs,
    url: "https://docs.paged.media/",
  },
  {
    id: "paged.help.idmlReference",
    label: M.idmlReference,
    url: "https://idml.paged.media/",
  },
] as const;

/** ADR 1218 — "Help: …" entries the palette finds by their words (the
 *  strategy's §5.7: "How do I …" → the relevant help). Each opens its
 *  page of the documentation, or a panel of the editor's own. */
const HELP_TOPICS = [
  {
    id: "paged.help.topic.scripting",
    label: M.helpScripting,
    words: M.helpScriptingWords,
    url: "https://docs.paged.media/scripting/",
  },
  {
    id: "paged.help.topic.templates",
    label: M.helpTemplates,
    words: M.helpTemplatesWords,
    url: "https://docs.paged.media/templates/",
  },
  {
    id: "paged.help.topic.plugins",
    label: M.helpPlugins,
    words: M.helpPluginsWords,
    url: "https://docs.paged.media/plugins/",
  },
] as const;

const openExternal = (url: string) => {
  window.open(url, "_blank", "noopener,noreferrer");
};

/** Help: the documentation links and the help topics. */
export function helpCommands(
  handlers: AppCommandHandlers,
): CommandContribution[] {
  return [
    ...HELP_LINKS.map((l) => ({
      id: l.id,
      title: t(l.label),
      category: "Help",
      handler: () => openExternal(l.url),
    })),
    ...HELP_TOPICS.map((h) => ({
      id: h.id,
      title: t(h.label),
      category: "Help",
      keywords: t(h.words),
      handler: () => openExternal(h.url),
    })),
    ...HELP_SUPPORT_COMMANDS,
    {
      id: "paged.help.topic.shortcuts",
      title: t(M.helpShortcuts),
      category: "Help",
      keywords: t(M.helpShortcutsWords),
      handler: () => handlers.showPanel?.("paged.keyboard-shortcuts"),
    },
  ];
}

/** Help's rows: the documentation (another site, ↗), the guides, then
 *  support (./help-support.tsx: Report an issue…, Copy version details,
 *  About Paged…). */
export const HELP_MENU_ITEMS: RouteContribution[] = [
  ...HELP_LINKS.map((l) => placed(l.id)),
  ...HELP_TOPICS.map((h) => placed(h.id)),
  ...HELP_SUPPORT_MENU_ITEMS,
];
