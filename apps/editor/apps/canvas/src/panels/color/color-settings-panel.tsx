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

// Concept 2 — Document Colour Settings: the working-space / intent /
// BPC surface (InDesign's Color Settings) plus the soft-proof setup,
// also the Color section of Publication setup. Every write is one
// object-model set on `doc` (`cmykProfile`, `renderingIntent`,
// `blackPointCompensation`, `proofProfile`, `proofSimulatePaperWhite`),
// which core resolves to `setColorSettings` / `setProofSetup` with the
// other settings as the document has them (Direct Layout 19.04).
// Switching the CMYK working space visibly changes the canvas (AC-3);
// the proof toggles the output-condition simulation.
//
// Profiles are ASSETS registered over the wire (never baked into
// the wasm): "Add profile…" registers a user-picked .icc under its
// filename; the document's designmap-declared working space
// auto-activates when a matching name is registered before load.
// No CMYK profiles ship bundled yet (licence-verified ECI artefacts
// pending — see NOTICE).

import { useCallback, useEffect, useState } from "react";

import { changesTheDocument } from "@paged-media/client";
import {
  chooseFiles,
  useCanvasClient,
  useObjectModel,
} from "@paged-media/shell";
import { defineMessages, useStrings } from "@paged-media/strings";
import { FieldSelect } from "@paged-media/panel-kit";

const M = defineMessages("app.colorSettingsPanel", {
  intentPerceptual: "Perceptual",
  intentRelativeColorimetric: "Relative Colorimetric",
  intentSaturation: "Saturation",
  intentAbsoluteColorimetric: "Absolute Colorimetric",
  notIcc: "{file} is not an ICC color profile.",
  workingSpaces: "Working spaces",
  cmyk: "CMYK",
  documentDefault: "(document default / naive)",
  intent: "Intent",
  bpc: "Black-point compensation",
  addProfile: "Add profile (.icc)…",
  proofColours: "Proof colors",
  chooseDeviceFirst: "Choose a proof device first",
  simulateOutput: "Simulate output condition",
  device: "Device",
  chooseProfile: "(choose a registered profile)",
  simulateOutputFirst: "Simulate the output condition first",
  simulatePaperWhite: "Simulate paper white",
});

/** An ICC profile's header: at least the 128-byte header, the `acsp`
 *  signature at byte 36, and a declared size no larger than the file
 *  (ICC.1 section 7.2). */
export function isIccProfile(bytes: Uint8Array): boolean {
  if (bytes.length < 128) return false;
  const signature = String.fromCharCode(
    bytes[36]!,
    bytes[37]!,
    bytes[38]!,
    bytes[39]!,
  );
  if (signature !== "acsp") return false;
  const size =
    ((bytes[0]! << 24) | (bytes[1]! << 16) | (bytes[2]! << 8) | bytes[3]!) >>>
    0;
  return size >= 128 && size <= bytes.length;
}

/** The rendering intents (their wire values), with their words. */
const INTENTS = [
  ["Perceptual", M.intentPerceptual],
  ["RelativeColorimetric", M.intentRelativeColorimetric],
  ["Saturation", M.intentSaturation],
  ["AbsoluteColorimetric", M.intentAbsoluteColorimetric],
] as const;

export function ColorSettingsPanel() {
  const strings = useStrings();
  const client = useCanvasClient();
  // Seeded from every profile registered so far, then followed.
  // (A test double of the client may not keep the list.)
  const [profiles, setProfiles] = useState<string[]>(() => [
    ...(client.colorProfileNames?.() ?? []),
  ]);
  const [cmykProfile, setCmykProfile] = useState<string>("");
  const [intent, setIntent] = useState<string>("RelativeColorimetric");
  const [bpc, setBpc] = useState(true);
  const [proofOn, setProofOn] = useState(false);
  const [proofProfile, setProofProfile] = useState<string>("");
  const [paperWhite, setPaperWhite] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const refresh = useCallback(() => {
    void client
      .documentMeta()
      .then((m) => {
        setCmykProfile(m.cmykProfileName ?? "");
        setIntent(m.renderingIntent ?? "RelativeColorimetric");
        setBpc(m.blackPointCompensation ?? true);
        setProofOn(m.proofProfileName != null);
        // The device chosen here stays chosen while simulation is off (the
        // engine stores no proof setup then).
        if (m.proofProfileName != null) setProofProfile(m.proofProfileName);
        setPaperWhite(m.proofSimulatePaperWhite ?? false);
      })
      .catch(() => {});
  }, [client]);

  useEffect(() => {
    refresh();
    const off = client.subscribe((msg) => {
      if (changesTheDocument(msg)) refresh();
      if (msg.kind === "colorProfileRegistered") {
        setProfiles((prev) =>
          prev.includes(msg.payload.name) ? prev : [...prev, msg.payload.name],
        );
      }
    });
    return off;
  }, [client, refresh]);

  // Direct Layout 19.04: each setting is its own set on `doc`, which core
  // resolves against the settings the document has, so a change to one
  // keeps the others (the RGB policy, the proof's intent). A whole-state
  // op built here sent them as null and dropped them.
  const model = useObjectModel();
  const setDoc = (path: string, value: unknown) =>
    void model?.objects.set("doc", path, value).catch(() => {});

  const writeSettings = (next: {
    cmykProfile?: string;
    intent?: string;
    bpc?: boolean;
  }) => {
    if (next.cmykProfile !== undefined)
      setDoc("cmykProfile", next.cmykProfile || null);
    if (next.intent !== undefined) setDoc("renderingIntent", next.intent);
    if (next.bpc !== undefined) setDoc("blackPointCompensation", next.bpc);
  };

  const writeProof = (next: {
    on?: boolean;
    profile?: string;
    paperWhite?: boolean;
  }) => {
    if (next.on !== undefined || next.profile !== undefined) {
      const on = next.on ?? proofOn;
      const profile = next.profile ?? proofProfile;
      setDoc("proofProfile", on && profile ? profile : null);
    }
    if (next.paperWhite !== undefined)
      setDoc("proofSimulatePaperWhite", next.paperWhite);
  };

  const addProfile = () => {
    void chooseFiles({ accept: [".icc", ".icm"] }).then(async ([file]) => {
      if (!file) return;
      const name = file.name.replace(/\.(icc|icm)$/i, "");
      const bytes = new Uint8Array(await file.arrayBuffer());
      // PN-159: only an ICC profile becomes a working space.
      if (!isIccProfile(bytes)) {
        setProfileError(strings.t(M.notIcc, { file: file.name }));
        return;
      }
      setProfileError(null);
      await client.registerColorProfile(name, bytes);
    });
  };

  return (
    <div
      className="p-3 text-sm flex flex-col gap-3"
      data-color-settings="ready"
    >
      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
        {strings.t(M.workingSpaces)}
      </div>
      <label className="flex items-center gap-2 text-xs">
        <span className="w-12 text-muted-foreground">{strings.t(M.cmyk)}</span>
        <FieldSelect
          className="flex-1 border border-input rounded"
          data-setting="cmyk-profile"
          value={cmykProfile}
          onChange={(e) => {
            setCmykProfile(e.target.value);
            writeSettings({ cmykProfile: e.target.value });
          }}
        >
          <option value="">{strings.t(M.documentDefault)}</option>
          {/* The designmap-declared name surfaces even when its
              bytes aren't registered yet. */}
          {cmykProfile && !profiles.includes(cmykProfile) && (
            <option value={cmykProfile}>{cmykProfile}</option>
          )}
          {profiles.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </FieldSelect>
      </label>
      <label className="flex items-center gap-2 text-xs">
        <span className="w-12 text-muted-foreground">
          {strings.t(M.intent)}
        </span>
        <FieldSelect
          className="flex-1 border border-input rounded"
          data-setting="intent"
          value={intent}
          onChange={(e) => {
            setIntent(e.target.value);
            writeSettings({ intent: e.target.value });
          }}
        >
          {INTENTS.map(([value, label]) => (
            <option key={value} value={value}>
              {strings.t(label)}
            </option>
          ))}
        </FieldSelect>
      </label>
      <label className="flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          data-setting="bpc"
          checked={bpc}
          onChange={(e) => {
            setBpc(e.target.checked);
            writeSettings({ bpc: e.target.checked });
          }}
        />
        {strings.t(M.bpc)}
      </label>
      <button
        type="button"
        className="text-xs border border-input rounded px-2 py-1 self-start"
        data-action="add-profile"
        onClick={addProfile}
      >
        {strings.t(M.addProfile)}
      </button>
      {profileError && (
        <div
          role="alert"
          className="text-xs"
          data-profile-error
          style={{ color: "var(--status-error)" }}
        >
          {profileError}
        </div>
      )}

      <div className="text-[10px] uppercase tracking-wide text-muted-foreground border-t border-input pt-2">
        {strings.t(M.proofColours)}
      </div>
      <label className="flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          data-setting="proof-on"
          checked={proofOn}
          disabled={!proofProfile}
          title={proofProfile ? undefined : strings.t(M.chooseDeviceFirst)}
          onChange={(e) => {
            setProofOn(e.target.checked);
            writeProof({ on: e.target.checked });
          }}
        />
        {strings.t(M.simulateOutput)}
      </label>
      <label className="flex items-center gap-2 text-xs">
        <span className="w-12 text-muted-foreground">
          {strings.t(M.device)}
        </span>
        <FieldSelect
          className="flex-1 border border-input rounded"
          data-setting="proof-profile"
          value={proofProfile}
          onChange={(e) => {
            setProofProfile(e.target.value);
            writeProof({ profile: e.target.value, on: true });
          }}
        >
          <option value="">{strings.t(M.chooseProfile)}</option>
          {profiles.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </FieldSelect>
      </label>
      <label className="flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          data-setting="paper-white"
          checked={paperWhite}
          disabled={!proofProfile || !proofOn}
          title={
            !proofProfile
              ? strings.t(M.chooseDeviceFirst)
              : !proofOn
                ? strings.t(M.simulateOutputFirst)
                : undefined
          }
          onChange={(e) => {
            setPaperWhite(e.target.checked);
            writeProof({ paperWhite: e.target.checked });
          }}
        />
        {strings.t(M.simulatePaperWhite)}
      </label>
    </div>
  );
}
