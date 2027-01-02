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
// `host.shell`'s doors to files and paper: what the host app wired, or the
// honest answer that nothing happened. None of them throws for a host that
// has no such door: that is a result a bundle can act on, and in a click
// handler a rejection would be nobody's.

import type { ShellFiles } from "@paged-media/plugin-api";

/** The doors of a host app; those it does not have are absent. */
type WiredFiles = Pick<ShellFiles, "pickFile"> & Partial<ShellFiles>;

export function shellFiles(
  wired: WiredFiles | undefined,
  log: { warn(message: string): void },
): ShellFiles {
  const without = (door: string, what: string) =>
    log.warn(
      `shell.${door} ignored — the host app wired no ${what} ` +
        `(probe with supports("shell.${door}@1"))`,
    );
  return {
    async pickFile(options) {
      if (wired) return wired.pickFile(options);
      without("pickFile", "file picker");
      return [];
    },
    async saveFile(options) {
      if (wired?.saveFile) return wired.saveFile(options);
      without("saveFile", "file saver");
      return false;
    },
    async printPdf(options) {
      if (wired?.printPdf) return wired.printPdf(options);
      without("printPdf", "print dialog");
      return "refused";
    },
  };
}
