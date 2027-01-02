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

// What a context of the control bar is called, over its first field and in
// Customize. A module's context goes by the name its module gives it.

import { useStrings, type Strings } from "@paged-media/strings";

import type { EditContextContribution } from "../../registries/edit-context";
import { contextLabel } from "../../state/edit-context-store";
import { useRegistryView } from "../../state/live";
import { useRegistries } from "../../state/registries-context";
import { BAR_CONTEXT, modeContext, toolContext } from "./contexts";
import { CONTROL_BAR as M } from "./messages";

type Message = (typeof M)[keyof typeof M];

const NAMES: Record<(typeof BAR_CONTEXT)[keyof typeof BAR_CONTEXT], Message> = {
  [BAR_CONTEXT.empty]: M.ctxEmpty,
  [BAR_CONTEXT.own]: M.ctxOwn,
  [BAR_CONTEXT.opening]: M.ctxOpening,
  [BAR_CONTEXT.document]: M.ctxDocument,
  [BAR_CONTEXT.object]: M.ctxObject,
  [BAR_CONTEXT.locked]: M.ctxLocked,
  [BAR_CONTEXT.text]: M.ctxText,
  [BAR_CONTEXT.cell]: M.ctxCell,
  [BAR_CONTEXT.cellRange]: M.ctxCellRange,
  [BAR_CONTEXT.loaded]: M.ctxLoaded,
  [BAR_CONTEXT.rotated]: M.ctxRotated,
  [BAR_CONTEXT.group]: M.kindGroup,
  [BAR_CONTEXT.nested]: M.ctxNested,
  [BAR_CONTEXT.picture]: M.kindImage,
  [BAR_CONTEXT.textFrame]: M.kindTextFrame,
  [BAR_CONTEXT.overset]: M.ctxOverset,
  [BAR_CONTEXT.caret]: M.ctxCaret,
  [BAR_CONTEXT.thread]: M.ctxThread,
  [BAR_CONTEXT.field]: M.ctxField,
  [BAR_CONTEXT.newObjects]: M.ctxNewObjects,
};

const isNamed = (context: string): context is keyof typeof NAMES =>
  Object.hasOwn(NAMES, context);

const MODE = modeContext("");
const TOOL = toolContext("");

/** The name of `context`. `titles` answers for what the registries name: a
 *  workspace, and a module's context. */
export function contextName(
  strings: Pick<Strings, "t">,
  context: string,
  titles: {
    mode(id: string): string | undefined;
    module(type: string): string | undefined;
  },
): string {
  if (isNamed(context)) return strings.t(NAMES[context]);
  if (context.startsWith(MODE)) {
    const id = context.slice(MODE.length);
    return strings.t(M.ctxMode, { mode: titles.mode(id) ?? id });
  }
  if (context.startsWith(TOOL)) return strings.t(M.ctxTool);
  return titles.module(context) ?? strings.t(M.ctxOwn);
}

/** `contextName` over this editor's workspaces and modules. */
export function useContextName(): (context: string) => string {
  const strings = useStrings();
  const registries = useRegistries();
  const modes = useRegistryView(registries.modes);
  const contexts = useRegistryView(registries.editContexts);
  const label = (c: EditContextContribution | undefined) =>
    c ? contextLabel(c) : undefined;
  return (context) =>
    contextName(strings, context, {
      mode: (id) => modes.list().find((m) => m.id === id)?.title,
      module: (type) => label(contexts.get(type)),
    });
}
