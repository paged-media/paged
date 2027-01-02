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

// Editor ADR 1204 — the recovery journal, as an editor uses it: part of the
// shell's index, in a file of its own.

export {
  attachRecovery,
  recoveryCloseFor,
  discardCheckpoint,
  offersCheckpoint,
  postponeCheckpoint,
  purgeCheckpoints,
  recoveryAttached,
  recoveryGap,
  recoveryOffers,
  recoveryPoint,
  recoveryUnavailable,
  restoreCheckpoint,
  savedVersionOf,
  writeCheckpoint,
  type RecoveryAttachment,
  type RecoveryClose,
  type RecoveryGap,
  type RecoveryOffers,
  type RecoveryPoint,
  type RecoveryPointView,
  type SavedVersion,
} from "./state/recovery";
export {
  EVERY_OPS as RECOVERY_EVERY_OPS,
  IDLE_MS as RECOVERY_IDLE_MS,
  MIN_INTERVAL_MS as RECOVERY_MIN_INTERVAL_MS,
  RecoveryController,
} from "./state/recovery-controller";
export { RecoveryPrompt } from "./chrome/RecoveryPrompt";
