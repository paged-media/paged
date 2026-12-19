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

// The package's public types against the editor's own (plan E8): every
// value the published declarations promise is what the embedding API's
// sources give, and every config a host may pass is one they take. A
// change to the API that the contract in src/types.ts does not follow
// fails this typecheck (`bun run typecheck`), never a host's build.

import type * as Impl from "../../../apps/canvas/src/embed/index";
import type * as ImplErrors from "../../../apps/canvas/src/embed/errors";
import type * as Connect from "../../../apps/canvas/src/embed/connect";
import type { PRESETS as ImplPresets } from "../../../apps/canvas/src/profiles/presets";
import type { RegionId as ImplRegionId } from "../../shell/src/profile/types";
import type {
  HostManaged as ImplHostManaged,
  HostProvidedSetting as ImplHostProvided,
  HostSettingsPolicy as ImplHostPolicy,
} from "../../shell/src/settings/host-policy";
import type * as Public from "../src/types";

type Assignable<From, To> = [From] extends [To] ? true : false;
const ok = <T extends true>(): T => true as T;

// What the host passes: the public form fits the implementation's.
ok<Assignable<Public.EditorConfig, Impl.EditorConfig>>();
ok<Assignable<Public.HostActions, Impl.HostActions>>();
ok<Assignable<Public.ConnectConfig, Connect.ConnectConfig>>();

// What the host gets: the implementation's form fits the public one.
ok<Assignable<Impl.EditorHandle, Public.EditorHandle>>();
ok<Assignable<Impl.EditorEvent, Public.EditorEvent>>();
ok<Assignable<Impl.OpenDocument, Public.OpenDocument>>();
ok<Assignable<Impl.FieldValue, Public.FieldValue>>();
ok<Assignable<Impl.EditorError, Public.EditorError>>();
ok<Assignable<Public.EditorErrorCode, Impl.EditorErrorCode>>();
ok<Assignable<Impl.EditorErrorCode, Public.EditorErrorCode>>();
ok<Assignable<Connect.RemoteEditorHandle, Public.RemoteEditorHandle>>();
ok<
  Assignable<typeof ImplPresets, Readonly<Record<string, Public.EditorProfile>>>
>();
ok<Assignable<(typeof Impl.BRIDGED_METHODS)[number], Public.BridgedMethod>>();
// The region ids, both ways (the Direct Layout `shelf` and `document-row`
// joined them; editor ADR 274, amendment of 2026-12-17).
ok<Assignable<Public.RegionId, ImplRegionId>>();
ok<Assignable<ImplRegionId, Public.RegionId>>();
ok<Assignable<Public.BridgedMethod, (typeof Impl.BRIDGED_METHODS)[number]>>();

// The job model (editor ADR 1253): what a host passes fits, both ways where
// it is data the host and the editor exchange.
ok<Assignable<Public.JobRequest, Impl.JobRequest>>();
ok<Assignable<Public.HostQuote, Impl.HostQuote>>();
ok<Assignable<Public.SubmitAck, Impl.SubmitAck>>();
ok<Assignable<Public.SubmitStatus, Impl.SubmitStatus>>();
ok<Assignable<Impl.SubmitRequest, Public.SubmitRequest>>();
ok<Assignable<Impl.JobTag, Public.JobTag>>();
ok<Assignable<Impl.JobToken, Public.JobToken>>();
ok<Assignable<Impl.JobVerification, Public.JobVerification>>();
ok<Assignable<Impl.Gate, Public.Gate>>();
ok<Assignable<Impl.GateName, Public.GateName>>();
ok<Assignable<Public.GateName, Impl.GateName>>();
ok<Assignable<Impl.SubmissionPause, Public.SubmissionPause>>();
ok<Assignable<Public.SubmissionPause, Impl.SubmissionPause>>();
ok<Assignable<Impl.ReviewState, Public.ReviewState>>();
ok<Assignable<Impl.ProofCheck, Public.ProofCheck>>();
ok<Assignable<Impl.Submission, Public.Submission>>();
ok<Assignable<Impl.Diagnostic, Public.Diagnostic>>();
ok<Assignable<Impl.DiagnosticCode, Public.DiagnosticCode>>();
ok<Assignable<Public.DiagnosticCode, Impl.DiagnosticCode>>();
ok<Assignable<Impl.IntegrationReport, Public.IntegrationReport>>();
// The host's permissions, both ways.
ok<Assignable<Public.EditorPermissions, Impl.EditorPermissions>>();
ok<Assignable<Impl.EditorPermissions, Public.EditorPermissions>>();
ok<Assignable<Public.MountOptions, Impl.MountOptions>>();
// The host's settings (the brief's 12.31): the shell's host policy, both
// ways.
ok<Assignable<Public.HostSettings, Impl.HostSettings>>();
ok<Assignable<Impl.HostSettings, Public.HostSettings>>();
ok<Assignable<Public.HostSettings, ImplHostPolicy>>();
ok<Assignable<ImplHostPolicy, Public.HostSettings>>();
ok<Assignable<Public.HostProvidedSetting, ImplHostProvided>>();
ok<Assignable<ImplHostProvided, Public.HostProvidedSetting>>();
ok<Assignable<Public.HostManaged, ImplHostManaged>>();
ok<Assignable<ImplHostManaged, Public.HostManaged>>();

// The functions the build's virtual modules stand for (src/virtual.d.ts).
type Runtime = typeof import("virtual:paged-editor/runtime");
type Iframe = typeof import("virtual:paged-editor/iframe");
ok<Assignable<typeof Impl.createEditor, Runtime["createEditor"]>>();
ok<Assignable<typeof Impl.mountEditor, Runtime["mountEditor"]>>();
ok<Assignable<typeof Impl.setDefaultFontUrls, Runtime["setDefaultFontUrls"]>>();
ok<Assignable<typeof Connect.connectEditor, Iframe["connectEditor"]>>();
type Errors = typeof import("virtual:paged-editor/errors");
ok<Assignable<typeof Impl.isEditorError, Errors["isEditorError"]>>();
ok<
  Assignable<typeof ImplErrors.assertEmbeddable, Errors["assertEmbeddable"]>
>();
