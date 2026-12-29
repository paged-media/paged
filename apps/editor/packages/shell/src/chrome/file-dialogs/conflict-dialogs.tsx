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

// The two questions of a save that met another one (editor ADRs 1203 and
// 1250): the file changed on disk, the library has a newer version. Both are
// rare, so their dialogs load after the editor's first paint, once it is
// idle. A dialog that did not come gives its safe answer: nothing is
// written, and the document stays as edited as it was.

import { useEffect, useSyncExternalStore } from "react";

import { useEditorScope } from "../../state/editor-scope";
import { LIBRARY_MOVED_QUESTION } from "../../state/library-moved";
import {
  closeFileConflict,
  currentFileConflict,
  subscribeSaveDialogs,
} from "../../state/save-dialogs";
import { Deferred } from "../ContainedError";
import { lazyPart, useWarm } from "../lazy-part";

const loadConflict = () => import("./FileConflictQuestion");
const FileConflictQuestion = lazyPart(loadConflict);

export function FileConflictDialog() {
  const scope = useEditorScope();
  const subscribe = (l: () => void) => subscribeSaveDialogs(scope, l);
  const read = () => currentFileConflict(scope);
  const conflict = useSyncExternalStore(subscribe, read, read);
  useWarm(loadConflict);
  return conflict ? (
    <Deferred onFailed={() => closeFileConflict(scope)}>
      <FileConflictQuestion scope={scope} conflict={conflict} />
    </Deferred>
  ) : null;
}

const loadMoved = () => import("./LibraryMovedQuestion");
const LibraryMovedQuestion = lazyPart(loadMoved);

export function LibraryMovedDialog() {
  const scope = useEditorScope();
  useEffect(() => LIBRARY_MOVED_QUESTION.attach(scope), [scope]);
  const subscribe = (l: () => void) =>
    LIBRARY_MOVED_QUESTION.subscribe(scope, l);
  const read = () => LIBRARY_MOVED_QUESTION.current(scope);
  const pending = useSyncExternalStore(subscribe, read, read);
  useWarm(loadMoved);
  return pending ? (
    <Deferred onFailed={() => pending.answer("cancel")}>
      <LibraryMovedQuestion pending={pending} />
    </Deferred>
  ) : null;
}
