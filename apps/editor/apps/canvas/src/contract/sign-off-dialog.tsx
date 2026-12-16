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

// Where the sign-off question appears (editor ADR 1246), mounted once beside
// the shell. The question brings its own form (`sign-off-form.tsx`), which
// loads with the sign-off, so the editor's start holds only this.

import { useEffect, useSyncExternalStore } from "react";
import { useEditorScope } from "@paged-media/shell";

import {
  attachSignOffSurface,
  pendingSignOff,
  subscribeSignOff,
} from "./sign-off-state";

export function SignOffDialog() {
  const scope = useEditorScope();
  useEffect(() => attachSignOffSurface(scope), [scope]);
  const pending = useSyncExternalStore(
    (listener) => subscribeSignOff(scope, listener),
    () => pendingSignOff(scope),
    () => null,
  );
  return pending ? <pending.Form key={pending.id} pending={pending} /> : null;
}
