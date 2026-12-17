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

// The questions a plug-in's request puts to the person, mounted once beside
// the shell: network consent (D-03), a stored credential (D-11) and the
// sign-off of a publication (extensions ADR 1114).

import type { ComponentProps } from "react";

import { ConsentDialog } from "./ConsentDialog";
import { SignOffDialog } from "../contract/sign-off-dialog";
import { SecretPromptDialog } from "./SecretPromptDialog";

export function HostPrompts({
  services,
}: {
  services: {
    consent: ComponentProps<typeof ConsentDialog>;
    secrets: ComponentProps<typeof SecretPromptDialog>;
  };
}) {
  return (
    <>
      <ConsentDialog controller={services.consent.controller} />
      <SecretPromptDialog controller={services.secrets.controller} />
      <SignOffDialog />
    </>
  );
}
