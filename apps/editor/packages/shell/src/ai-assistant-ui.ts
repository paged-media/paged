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

// The AI Assistant panel (paged.ai-assistant, editor ADR 221) and its
// consent card, a subpath of their own: the barrel (`@paged-media/shell`)
// is in the editor's first load, and a module it re-exports is loaded with
// it whether or not the first paint draws it (control-bar-ui.ts). Only
// modules that load on demand import this: the editor app's lazy-panels.tsx
// and its Script panel (Direct Layout BUD-2).

export {
  AIAssistant,
  type AssistantKind,
} from "./components/cockpit/ai-assistant";
// Editor ADR 1241 amendment — the one consent card, also the Script panel's.
export { ConsentCard } from "./components/cockpit/ai-proposals";
