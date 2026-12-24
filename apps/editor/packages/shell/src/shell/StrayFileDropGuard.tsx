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

import { useEffect } from "react";

import { editorOwnsPage } from "../state/editor-root";
import { useOwnEditorScope } from "../state/editor-scope";

/** Renderless: a file dropped where nothing takes it (a panel, the header)
 *  does nothing. The browser's own answer is to leave the page and show the
 *  file, and the editor with it.
 *
 *  Heard on the window, after every surface that takes files had its turn:
 *  one that did has prevented the default. A file field keeps the browser's
 *  drop. Only the editor that is the page does this; an embedded one leaves
 *  its host's page alone, asked at each event since the root attaches
 *  after the first effects. */
export function StrayFileDropGuard() {
  const scope = useOwnEditorScope();
  useEffect(() => {
    const refuse = (e: DragEvent) => {
      if (e.defaultPrevented || !editorOwnsPage(scope)) return;
      if (!e.dataTransfer?.types.includes("Files")) return;
      const field = e.target as Partial<HTMLInputElement> | null;
      if (field?.tagName === "INPUT" && field.type === "file") return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "none";
    };
    window.addEventListener("dragover", refuse);
    window.addEventListener("drop", refuse);
    return () => {
      window.removeEventListener("dragover", refuse);
      window.removeEventListener("drop", refuse);
    };
  }, [scope]);
  return null;
}
