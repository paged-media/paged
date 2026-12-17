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

// Help menu: the documentation links, the help topics and About.

import { ENGINE_VERSION } from "@paged-media/client";
import type {
  CommandContribution,
  MenuItemContribution,
} from "@paged-media/shell";
import { t } from "@paged-media/strings";
import { M } from "./messages";
import type { AppCommandHandlers } from "./handlers";

/** Help — the places the app sends you to learn it. */
const HELP_LINKS = [
  {
    id: "paged.help.docs",
    title: "Documentation",
    label: M.docs,
    url: "https://docs.paged.media/",
    icon: "ui-doc",
    order: 10,
  },
  {
    id: "paged.help.idmlReference",
    title: "IDML format reference",
    label: M.idmlReference,
    url: "https://idml.paged.media/",
    icon: "ui-component",
    order: 11,
  },
  {
    id: "paged.help.reportIssue",
    title: "Report an issue…",
    label: M.reportIssue,
    url: "https://github.com/paged-media/paged/issues/new",
    icon: "ui-warn",
    order: 30,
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
    {
      id: "paged.help.topic.shortcuts",
      title: t(M.helpShortcuts),
      category: "Help",
      keywords: t(M.helpShortcutsWords),
      handler: () => handlers.showPanel?.("paged.keyboard-shortcuts"),
    },
  ];
}

export const HELP_MENU_ITEMS: MenuItemContribution[] = [
  ...HELP_LINKS.map((l) => ({
    path: `Help/${l.title}`,
    command: l.id,
    order: l.order,
    group: l.order < 20 ? "learn" : "feedback",
    icon: l.icon,
  })),
  {
    path: "Help/About",
    command: "paged.help.version",
    order: 90,
    group: "about",
    kind: "label",
    labelFor: () => t(M.about, { version: ENGINE_VERSION }),
  },
];
