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

// Undo and redo of an application's own document (editor ADR 1266), wherever
// the focus is: on a tab, on a button of the control bar, on nothing. The
// document's own surface takes the keys first; a field with typed text keeps
// them for its text, a dialog and an open menu for themselves.

import { useEffect, useEffectEvent } from "react";

import {
  holdsTypedText,
  isComposingKey,
  KEY_OWNING_CONTAINERS,
} from "../../focus/key-ownership";
import { useEditorKeys } from "../editor-root";
import { useRegistries } from "../registries-context";
import { undoChordOf } from "../undo-chord";
import { useModuleDocument } from "./document-kind";

export function KindHistoryKeys() {
  const keys = useEditorKeys();
  const { commands } = useRegistries();
  const open = useModuleDocument() !== null;

  const onKey = useEffectEvent((e: KeyboardEvent) => {
    const chord = undoChordOf(e);
    if (!chord || e.defaultPrevented || isComposingKey(e)) return;
    const at = e.target instanceof Element ? e.target : null;
    if (holdsTypedText(at) || at?.closest(KEY_OWNING_CONTAINERS)) return;
    e.preventDefault();
    void commands.invoke(`paged.editor.${chord}`);
  });

  useEffect(() => {
    if (!open) return;
    return keys.listen("keydown", (e) => onKey(e));
  }, [keys, open]);

  return null;
}
