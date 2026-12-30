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

// Which tools the session's role can use (engine ADRs 1000 and 1001). Who
// fills a template in may type and replace pictures in its fields; a Pen or
// a Rectangle in their rail draws nothing, because the engine refuses it.
// So a tool says what it takes (`ToolContribution.needs`), and one the
// session may not do is not offered at any door: not on the rail, not in
// All tools, search or on its key (editor ADR 274, amendment of
// 2026-12-30). A template whose author opens more to everybody who fills it
// in (the document's defaults: "add objects") gets those tools back.

import { useEffect, useLayoutEffect, useState } from "react";

import {
  onDocumentChange,
  type Permission,
  type Role,
} from "@paged-media/client";

import { useObjectModel } from "../catalog/object-model";
import type { ToolContribution, ToolSectionId } from "../registries/tool";
import { useOptionalCanvasClient } from "./canvas-client-context";
import { useChromeRegions } from "./chrome-regions";
import { TOOL_ACTIVATE_COMMAND_PREFIX } from "./commands/tool-commands";
import type { FeatureRule } from "./features";
import { useRegistries } from "./registries-context";
import { useSessionRole } from "./session-role";
import { startToolOf, useTool } from "./tool-context";

/** What a template's fields open to who fills them in. */
const FIELD_GRANTS: readonly Permission[] = [
  "select",
  "text.edit",
  "image.replace",
  "image.crop",
];

/** What a bundle's tool takes: the contract does not say, so it is what the
 *  tools of its section do. */
const SECTION_NEEDS: Readonly<Record<ToolSectionId, Permission | null>> = {
  selection: "item.resize",
  drawType: "document.add-item",
  transform: "item.resize",
  modNav: null,
};

/** Whether `role` can use `tool`. `opened` is what the template's author
 *  opened to every filler; `claimed`, that a module's edit context has the
 *  tool among its own: it works on a field's content, which that module and
 *  the engine decide on. */
export function roleUsesTool(
  role: Role,
  tool: Pick<ToolContribution, "needs" | "section">,
  opened: readonly string[],
  { host, claimed }: { host: boolean; claimed: boolean },
): boolean {
  if (role !== "filler" && role !== "viewer") return true;
  if (!host && claimed) return true;
  const needs = tool.needs ?? (host ? null : SECTION_NEEDS[tool.section]);
  if (needs === null) return true;
  return role === "filler" && [...FIELD_GRANTS, ...opened].includes(needs);
}

/** The permissions a document's `x-paged:template` label gives everybody
 *  who fills it in. */
export function openedByTemplate(labels: unknown): readonly string[] {
  if (typeof labels !== "object" || labels === null) return [];
  const raw = (labels as Record<string, unknown>)["x-paged:template"];
  if (typeof raw !== "string") return [];
  try {
    const { data } = JSON.parse(raw) as { data?: { defaults?: unknown } };
    return Array.isArray(data?.defaults)
      ? data.defaults.filter((p) => typeof p === "string")
      : [];
  } catch {
    // A label nobody can read opens nothing, in the engine as here.
    return [];
  }
}

/** The document's defaults, read while a filler works on it. */
function useOpenedByTemplate(bound: boolean): readonly string[] {
  const client = useOptionalCanvasClient();
  const objects = useObjectModel()?.objects;
  const [opened, setOpened] = useState<readonly string[]>([]);
  useEffect(() => {
    if (!bound || !client || !objects) return;
    let live = true;
    const read = () => {
      void objects.get("doc", "labels").then(
        (v) => {
          if (!live) return;
          const next = openedByTemplate(v.kind === "value" ? v.value : null);
          setOpened((now) => (now.join() === next.join() ? now : next));
        },
        () => {},
      );
    };
    read();
    const off = onDocumentChange(client, read);
    return () => {
      live = false;
      off();
    };
  }, [bound, client, objects]);
  return opened;
}

// Patterns of this rule's own (a second `*` matches nothing more), so its
// reset takes this rule away and never a profile's or a host's.
const TOOLS = "tool:**" as const;
const ACTIVATIONS = `command:${TOOL_ACTIVATE_COMMAND_PREFIX}**` as const;

/** Withholds the tools the session's role cannot use, by a feature rule
 *  every door asks. It narrows what the rules before it allow. A session
 *  that takes the role up with such a tool in hand puts it down. */
export function useRoleTools(hostToolIds: ReadonlySet<string>): void {
  const { features, tools, editContexts } = useRegistries();
  const { offersTool } = useChromeRegions();
  const { toolStateRef, setBaseTool } = useTool();
  const role = useSessionRole();
  const opened = useOpenedByTemplate(role === "filler").join("\n");
  const hostIds = [...hostToolIds].sort().join("\n");
  useLayoutEffect(() => {
    if (role !== "filler" && role !== "viewer") return;
    const host = new Set(hostIds.split("\n"));
    const grants = opened.split("\n");
    const offers = (toolId: string) => {
      const tool = tools.get(toolId);
      return (
        !tool ||
        roleUsesTool(role, tool, grants, {
          host: host.has(toolId),
          claimed: editContexts.list().some((c) => c.toolIds?.includes(toolId)),
        })
      );
    };
    const rule =
      (prefix: string): FeatureRule =>
      ({ id, previous }) =>
        previous && offers(id.slice(prefix.length));
    features.set(TOOLS, rule("tool:"));
    features.set(ACTIVATIONS, rule(`command:${TOOL_ACTIVATE_COMMAND_PREFIX}`));
    if (!features.allows("tool", toolStateRef.current.base))
      setBaseTool(startToolOf(offersTool));
    return () => {
      features.reset(TOOLS);
      features.reset(ACTIVATIONS);
    };
  }, [
    features,
    tools,
    editContexts,
    role,
    opened,
    hostIds,
    offersTool,
    toolStateRef,
    setBaseTool,
  ]);
}
