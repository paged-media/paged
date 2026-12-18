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

// The "Edit style…" review (state/style-edit-review.ts) and the Styles
// panel's face of it. The bar's shared style preview (09.20) loads with
// the bar: `@paged-media/shell/control-bar-ui`. One barrel line in the
// index keeps it below its size limit.

export {
  openStyleEditReview,
  setActiveStyleReview,
  useActiveStyleReview,
  type StyleEditReview,
  type StyleEditReviewOptions,
  type StyleEditReviewState,
  type StyleReviewHost,
} from "./state/style-edit-review";
export {
  STYLE_REVIEW,
  StyleReviewPanel,
  type StyleReviewField,
} from "./chrome/style-review/StyleReview";
