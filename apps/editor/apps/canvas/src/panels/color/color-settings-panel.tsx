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

// Publication setup ▸ Color (Direct Layout 19.04): three related but
// distinct choices, one shown at a time with the other two's values under
// it.
//
//   · Working spaces — the document's profiles: the CMYK one resolved to
//     its name and source, the RGB one as the file declares it, the
//     rendering intent and black point compensation;
//   · Proof — the output condition simulated on screen. A view: it acts at
//     once, keeps its device, intent and paper white while it is off, and
//     is never written to output;
//   · Output — the document's own output intent, written to print PDFs
//     and left alone by the other two.
//
// The settings of Working spaces and Output are staged and written by
// Apply settings, as sets on `doc` in one batch: only what was changed is
// written, so the rest stays as the document has it.
//
// Profiles are ASSETS registered over the wire (never baked into
// the wasm): "Add profile…" registers a user-picked .icc under its
// filename; the document's designmap-declared working space
// auto-activates when a matching name is registered before load.
// No CMYK profiles ship bundled yet (licence-verified ECI artefacts
// pending — see NOTICE).

import { useEffect, useId, useState, type ReactNode } from "react";

import {
  chooseFiles,
  CockpitBtn,
  CockpitPanelHeader,
  useCanvasClient,
  useDocument,
  useDocumentMeta,
  useObjectModel,
  useObjectProperty,
} from "@paged-media/shell";
import { defineMessages, useStrings } from "@paged-media/strings";
import {
  FieldSelect,
  Refusal,
  refusalText,
  Tab,
  TabList,
} from "@paged-media/panel-kit";
import { Icon, KitCheckbox } from "@paged-media/ui";

import { useDraftObjects } from "../../app/publication-setup/draft-objects";

const M = defineMessages("app.colorSettingsPanel", {
  title: "Color settings",
  place: "{name} · Publication setup",
  views: "Color settings view",
  workingSpaces: "Working spaces",
  proof: "Proof",
  output: "Output",
  intentPerceptual: "Perceptual",
  intentRelativeColorimetric: "Relative colorimetric",
  intentSaturation: "Saturation",
  intentAbsoluteColorimetric: "Absolute colorimetric",
  notIcc: "{file} is not an ICC color profile.",
  documentProfiles: "Document profiles",
  rgb: "RGB",
  rgbAssumed: "The file declares no RGB profile. RGB is read as sRGB.",
  rgbOther: "RGB colors are calculated as sRGB here.",
  cmyk: "CMYK",
  useDocument: "Use document profile · {name}",
  noProfile: "No profile · approximate preview",
  none: "No profile",
  notLoaded: "{name} · not loaded",
  source: "Profile source",
  sourceDocument: "Document",
  sourceChosen: "Chosen here",
  sourceNone: "None",
  approximate:
    "CMYK colors are approximate on screen. Add the press profile to see and export them as printed.",
  approximateNamed:
    "CMYK colors are approximate on screen until {name} is added.",
  intent: "Rendering intent",
  bpc: "Black point compensation",
  proofSimulation: "Proof simulation",
  off: "Off",
  proofHint: "A preview on screen. It is never written to output.",
  chooseDeviceFirst: "Choose a proof device first",
  simulateOutput: "Simulate output condition",
  device: "Device",
  chooseProfile: "Choose a profile",
  simulateOutputFirst: "Simulate the output condition first",
  simulatePaperWhite: "Simulate paper white",
  outputIntent: "Output intent",
  sameAsWorking: "Same as working CMYK · {name}",
  outputHint: "Written to print PDFs. An export can still choose another.",
  previewNote: "Changing the preview leaves the output intent in place.",
  addProfile: "Add profile…",
  cancel: "Cancel",
  apply: "Apply settings",
  step: "Color settings",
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

/** What the engine reads an RGB value as. */
const SRGB = "sRGB IEC61966-2.1";

const VIEWS = ["spaces", "proof", "output"] as const;
type View = (typeof VIEWS)[number];
const VIEW_LABEL = {
  spaces: M.workingSpaces,
  proof: M.proof,
  output: M.output,
} as const;
const SECTION_LABEL = {
  spaces: M.documentProfiles,
  proof: M.proofSimulation,
  output: M.outputIntent,
} as const;

const DOC = ["doc"] as const;

/** Every profile registered, followed while the panel is open. */
function useProfiles(): readonly string[] {
  const client = useCanvasClient();
  // (A test double of the client may not keep the list.)
  const [profiles, setProfiles] = useState<readonly string[]>(() => [
    ...(client.colorProfileNames?.() ?? []),
  ]);
  useEffect(
    () =>
      client.subscribe((msg) => {
        if (msg.kind !== "colorProfileRegistered") return;
        const { name } = msg.payload;
        setProfiles((prev) => (prev.includes(name) ? prev : [...prev, name]));
      }),
    [client],
  );
  return profiles;
}

export function ColorSettingsPanel() {
  const strings = useStrings();
  const client = useCanvasClient();
  const model = useObjectModel();
  const meta = useDocumentMeta();
  const { sourceName } = useDocument();
  const profiles = useProfiles();
  const { draft, staged } = useDraftObjects();
  const proofIntent = useObjectProperty({ path: "proofIntent", targets: DOC });
  const [view, setView] = useState<View>("spaces");
  const [device, setDevice] = useState("");
  const [error, setError] = useState<string | null>(null);

  // ------------------------------------------------- as the document has it
  const declared = meta?.documentCmykProfileName ?? null;
  const proofOn = meta?.proofProfileName != null;
  // The engine keeps the device while the proof is off; one chosen here
  // before any proof is this panel's.
  const proofDevice = meta?.proofDeviceName ?? device;

  // ------------------------------------------------- with what is staged
  // (A draft holds one value per path.)
  const value = <T,>(path: string, own: T): T => {
    const s = staged.find((v) => v.path === path);
    return s ? (s.value as T) : own;
  };
  const stagedCmyk = staged.some((v) => v.path === "cmykProfile");
  const cmyk =
    value("cmykProfile", meta?.cmykProfileName ?? null) ?? declared ?? null;
  const cmykLoaded = stagedCmyk
    ? cmyk !== null && profiles.includes(cmyk)
    : (meta?.cmykProfileActive ?? false);
  const named = (name: string) =>
    profiles.includes(name) ? name : strings.t(M.notLoaded, { name });
  const cmykWords =
    cmyk === null
      ? strings.t(M.none)
      : cmykLoaded
        ? cmyk
        : strings.t(M.notLoaded, { name: cmyk });
  const outputIntent = value(
    "outputIntentProfile",
    meta?.outputIntentProfileName ?? null,
  );
  const rgb = meta?.rgbProfileName ?? null;

  const stage = (path: string, next: unknown) => {
    setError(null);
    void draft?.host.objects.set("doc", path, next);
  };
  const apply = async () => {
    if (!draft) return;
    const r = await draft.apply(strings.t(M.step));
    setError(r.applied ? null : refusalText(r.reason ?? r.code));
  };
  // The proof is a view: each of its controls acts at once.
  const setProof = (path: string, next: unknown) =>
    void model?.objects.set("doc", path, next).catch(() => {});

  const addProfile = () => {
    void chooseFiles({ accept: [".icc", ".icm"] }).then(async ([file]) => {
      if (!file) return;
      const name = file.name.replace(/\.(icc|icm)$/i, "");
      const bytes = new Uint8Array(await file.arrayBuffer());
      // PN-159: only an ICC profile becomes a working space.
      if (!isIccProfile(bytes)) {
        setError(strings.t(M.notIcc, { file: file.name }));
        return;
      }
      setError(null);
      await client.registerColorProfile(name, bytes);
      // The profile the document was missing: Apply settings uses it.
      if (name === cmyk && !cmykLoaded) stage("cmykProfile", name);
    });
  };

  const sectionValue: Record<View, string> = {
    spaces: cmykWords,
    proof: proofOn ? proofDevice : strings.t(M.off),
    output: outputIntent === null ? cmykWords : named(outputIntent),
  };

  const section = (id: View, children: ReactNode) => (
    <Section
      key={id}
      id={id}
      title={strings.t(SECTION_LABEL[id])}
      value={sectionValue[id]}
      open={view === id}
      onOpen={() => setView(id)}
    >
      {children}
    </Section>
  );

  return (
    <div data-color-settings="ready" data-staged={staged.length}>
      <CockpitPanelHeader title={strings.t(M.title)} />
      <div
        className="flex items-center gap-2 px-3.5 pb-2.5 text-[12px]"
        style={MUTED}
        data-color-settings-publication=""
      >
        <Icon name="ui-ink" size={14} />
        {strings.t(M.place, {
          name: meta?.documentName || sourceName || "",
        })}
      </div>
      <div
        className="px-3.5 py-2.5"
        style={{ borderTop: "1px solid var(--pg-border)" }}
      >
        <TabList
          label={strings.t(M.views)}
          className="flex rounded-[8px] border border-input p-[2px]"
          style={{ background: "var(--pg-muted)" }}
        >
          {VIEWS.map((id) => (
            <Tab
              key={id}
              selected={view === id}
              aria-controls={`color-settings-${id}`}
              data-color-settings-view={id}
              onClick={() => setView(id)}
              className="h-[26px] flex-1 cursor-pointer rounded-[6px] border-0 px-2 text-[12px]"
              style={{
                background: view === id ? "var(--pg-bg)" : "transparent",
                color: "var(--pg-fg)",
                fontWeight: view === id ? 600 : 400,
                boxShadow: view === id ? "0 0 0 1px var(--pg-border)" : "none",
              }}
            >
              {strings.t(VIEW_LABEL[id])}
            </Tab>
          ))}
        </TabList>
      </div>

      {section(
        "spaces",
        <>
          <Field label={strings.t(M.rgb)}>
            {(id) => (
              <>
                <output
                  aria-labelledby={id}
                  data-setting="rgb-profile"
                  className={`${FIELD} flex items-center`}
                  style={{ background: "var(--pg-muted)" }}
                >
                  {rgb ?? SRGB}
                </output>
                {rgb === null ? (
                  <Hint>{strings.t(M.rgbAssumed)}</Hint>
                ) : /srgb/i.test(rgb) ? null : (
                  <Hint>{strings.t(M.rgbOther)}</Hint>
                )}
              </>
            )}
          </Field>
          <Field label={strings.t(M.cmyk)}>
            {(id) => (
              <FieldSelect
                className={FIELD}
                aria-labelledby={id}
                data-setting="cmyk-profile"
                value={cmyk === null || cmyk === declared ? "" : cmyk}
                onChange={(e) => {
                  const next = e.target.value;
                  // The document's own by name once it is loaded: null
                  // is the profile the document was opened with.
                  stage(
                    "cmykProfile",
                    next ||
                      (declared !== null && profiles.includes(declared)
                        ? declared
                        : null),
                  );
                }}
              >
                <option value="">
                  {declared !== null
                    ? strings.t(M.useDocument, { name: declared })
                    : strings.t(M.noProfile)}
                </option>
                {cmyk !== null &&
                  cmyk !== declared &&
                  !profiles.includes(cmyk) && (
                    <option value={cmyk}>{named(cmyk)}</option>
                  )}
                {profiles
                  .filter((p) => p !== declared)
                  .map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
              </FieldSelect>
            )}
          </Field>
          <div className="flex items-center gap-2 text-[12px]">
            <span style={MUTED}>
              <Icon name="ui-doc" size={14} />
            </span>
            <span className="flex-1">{strings.t(M.source)}</span>
            <span style={MUTED} data-profile-source="">
              {strings.t(
                cmyk === null
                  ? M.sourceNone
                  : cmyk === declared
                    ? M.sourceDocument
                    : M.sourceChosen,
              )}
            </span>
          </div>
          {!cmykLoaded && meta && (
            <div data-profile-approximate="">
              <Hint>
                {cmyk === null
                  ? strings.t(M.approximate)
                  : strings.t(M.approximateNamed, { name: cmyk })}
              </Hint>
            </div>
          )}
          <Field label={strings.t(M.intent)}>
            {(id) => (
              <IntentSelect
                labelledBy={id}
                setting="intent"
                value={value(
                  "renderingIntent",
                  meta?.renderingIntent ?? "RelativeColorimetric",
                )}
                onChange={(next) => stage("renderingIntent", next)}
              />
            )}
          </Field>
          <KitCheckbox
            className="flex items-center gap-2 text-[12px]"
            data-setting="bpc"
            checked={value(
              "blackPointCompensation",
              meta?.blackPointCompensation ?? true,
            )}
            onChange={(e) => stage("blackPointCompensation", e.target.checked)}
          >
            {strings.t(M.bpc)}
          </KitCheckbox>
        </>,
      )}

      {section(
        "proof",
        <>
          <KitCheckbox
            className="flex items-center gap-2 text-[12px]"
            data-setting="proof-on"
            checked={proofOn}
            disabled={!proofDevice}
            title={proofDevice ? undefined : strings.t(M.chooseDeviceFirst)}
            onChange={(e) =>
              setProof("proofProfile", e.target.checked ? proofDevice : null)
            }
          >
            {strings.t(M.simulateOutput)}
          </KitCheckbox>
          <Field label={strings.t(M.device)}>
            {(id) => (
              <FieldSelect
                className={FIELD}
                aria-labelledby={id}
                data-setting="proof-profile"
                value={proofDevice}
                onChange={(e) => {
                  setDevice(e.target.value);
                  setProof("proofProfile", e.target.value || null);
                }}
              >
                {!proofDevice && (
                  <option value="">{strings.t(M.chooseProfile)}</option>
                )}
                {profiles.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </FieldSelect>
            )}
          </Field>
          <Field label={strings.t(M.intent)}>
            {(id) => (
              <IntentSelect
                labelledBy={id}
                setting="proof-intent"
                value={
                  "value" in proofIntent.state &&
                  typeof proofIntent.state.value === "string"
                    ? proofIntent.state.value
                    : "RelativeColorimetric"
                }
                disabled={!proofOn}
                title={proofOn ? undefined : strings.t(M.simulateOutputFirst)}
                onChange={(next) => setProof("proofIntent", next)}
              />
            )}
          </Field>
          <KitCheckbox
            className="flex items-center gap-2 text-[12px]"
            data-setting="paper-white"
            checked={meta?.proofSimulatePaperWhite ?? false}
            disabled={!proofOn}
            title={
              proofOn
                ? undefined
                : strings.t(
                    proofDevice ? M.simulateOutputFirst : M.chooseDeviceFirst,
                  )
            }
            onChange={(e) =>
              setProof("proofSimulatePaperWhite", e.target.checked)
            }
          >
            {strings.t(M.simulatePaperWhite)}
          </KitCheckbox>
          <Hint>{strings.t(M.proofHint)}</Hint>
        </>,
      )}

      {section(
        "output",
        <Field label={strings.t(M.outputIntent)}>
          {(id) => (
            <>
              <FieldSelect
                className={FIELD}
                aria-labelledby={id}
                data-setting="output-intent"
                value={outputIntent ?? ""}
                onChange={(e) =>
                  stage("outputIntentProfile", e.target.value || null)
                }
              >
                <option value="">
                  {strings.t(M.sameAsWorking, { name: cmykWords })}
                </option>
                {outputIntent !== null && !profiles.includes(outputIntent) && (
                  <option value={outputIntent}>{named(outputIntent)}</option>
                )}
                {profiles.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </FieldSelect>
              <Hint>{strings.t(M.outputHint)}</Hint>
            </>
          )}
        </Field>,
      )}
      <div className="px-3.5 pb-3">
        <div
          className="flex items-start gap-2 rounded-[6px] px-2 py-1.5 text-[11.5px]"
          style={{ ...MUTED, background: "var(--pg-muted)" }}
          data-color-settings-note=""
        >
          <span className="mt-[1px] shrink-0">
            <Icon name="ui-info" size={13} />
          </span>
          {strings.t(M.previewNote)}
        </div>
      </div>

      <Refusal text={error} attr="data-profile-error" />
      <div
        className="flex items-center justify-end gap-2 px-3.5 py-2.5"
        style={{ borderTop: "1px solid var(--pg-border)" }}
      >
        {staged.length > 0 && (
          <button
            type="button"
            data-action="cancel-staged"
            className="mr-auto text-[12px]"
            onClick={() => {
              setError(null);
              draft?.clear();
            }}
          >
            {strings.t(M.cancel)}
          </button>
        )}
        <CockpitBtn sm testId="add-profile" onClick={addProfile}>
          {strings.t(M.addProfile)}
        </CockpitBtn>
        <CockpitBtn
          sm
          primary
          testId="apply-color-settings"
          disabled={staged.length === 0}
          onClick={() => void apply()}
        >
          {strings.t(M.apply)}
        </CockpitBtn>
      </div>
    </div>
  );
}

const MUTED = { color: "var(--pg-muted-fg)", lineHeight: 1.45 } as const;

const FIELD =
  "h-[28px] w-full rounded-[6px] border border-input bg-background px-2 text-[12px] text-foreground";

/** One of the three choices: its name and value, unfolded when its tab is
 *  the one shown. */
function Section({
  id,
  title,
  value,
  open,
  onOpen,
  children,
}: {
  id: View;
  title: string;
  value: string;
  open: boolean;
  onOpen: () => void;
  children: ReactNode;
}) {
  const region = `color-settings-${id}`;
  return (
    <div
      data-color-settings-section={id}
      style={{ borderTop: "1px solid var(--pg-border)" }}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={region}
        onClick={onOpen}
        className="flex w-full cursor-pointer items-center gap-2 border-0 bg-transparent px-3.5 py-2.5 text-left text-[12.5px]"
        style={{ color: "var(--pg-fg)" }}
      >
        <Icon name={open ? "ui-chevron-down" : "ui-chevron-right"} size={13} />
        <span className="flex-1 font-semibold">{title}</span>
        {!open && (
          <span
            className="truncate text-[12px]"
            style={MUTED}
            data-color-settings-value=""
          >
            {value}
          </span>
        )}
      </button>
      <div
        id={region}
        role="tabpanel"
        aria-label={title}
        hidden={!open}
        className={open ? "flex flex-col gap-2.5 px-3.5 pb-3" : undefined}
      >
        {children}
      </div>
    </div>
  );
}

/** A caption over its control, which it names. */
function Field({
  label,
  children,
}: {
  label: string;
  children: (labelId: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <span id={id} className="text-[11.5px]" style={MUTED}>
        {label}
      </span>
      {children(id)}
    </div>
  );
}

function Hint({ children }: { children: ReactNode }) {
  return (
    <p className="m-0 text-[11.5px]" style={MUTED}>
      {children}
    </p>
  );
}

function IntentSelect({
  labelledBy,
  setting,
  value,
  disabled,
  title,
  onChange,
}: {
  labelledBy: string;
  setting: string;
  value: string;
  disabled?: boolean;
  title?: string;
  onChange: (next: string) => void;
}) {
  const strings = useStrings();
  return (
    <FieldSelect
      className={FIELD}
      aria-labelledby={labelledBy}
      data-setting={setting}
      value={value}
      disabled={disabled}
      title={title}
      onChange={(e) => onChange(e.target.value)}
    >
      {INTENTS.map(([wire, label]) => (
        <option key={wire} value={wire}>
          {strings.t(label)}
        </option>
      ))}
    </FieldSelect>
  );
}
