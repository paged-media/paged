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

// The script of oauth-callback.html, a file of its own so the page's
// `script-src 'self'` admits it (an inline script would need a hash or
// 'unsafe-inline'). It hands the sign-in code to the editor over a
// same-origin BroadcastChannel and closes the window.
const q = new URLSearchParams(location.search);
const channel = new BroadcastChannel("paged-oauth");
channel.postMessage({
  state: q.get("state"),
  code: q.get("code"),
  error: q.get("error"),
});
channel.close();
document.getElementById("msg").textContent = q.get("code")
  ? "Signed in. You can close this window."
  : "Sign-in was not completed.";
setTimeout(() => window.close(), 300);
