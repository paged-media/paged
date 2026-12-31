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

const box = paged.insertTextFrame(pid, [100, 100, 150, 300]);
const [story] = JSON.parse(paged.stories()).map((s) => s.selfId);
paged.insertText(story, 0, "Along");
const way = line([100, 300], [300, 300]);
say(
  await run("createOutlines", { targets: [box] }),
  (await all("path")).length,
);
say(
  await run("attachTextToPath", {
    targets: [way],
    story,
    pathTypeAlignment: "CenterPathType",
    flipPathEffect: "Flipped",
  }),
);
say(await run("detachTextFromPath", { targets: [way] }));
say(await no("createOutlines", { targets: [way] }));
