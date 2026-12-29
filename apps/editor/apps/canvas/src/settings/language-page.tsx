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

// Interface language in Settings (the brief's 12.08): the language the
// editor shows, where it came from (the launch link, the host, your
// choice, the browser's languages), and the choice itself, kept under
// `paged.locale`. The language is chosen as the editor starts
// (../app/locale.ts), so a new choice applies the next time it opens: the
// page says so and never reloads the open document. A text's language is
// the typography's, never this.

import {
  hostProvided,
  liveSetting,
  registerSettingsPage,
  SettingRow,
  SettingsChoices,
  useEditorScope,
  useHostSettingsPolicy,
  useSetting,
} from "@paged-media/shell";
import {
  defineMessages,
  shippedLocales,
  useStrings,
} from "@paged-media/strings";

import { chooseLocale, LOCALE_SETTING } from "../app/locale";

/** The choice, live per editor (and bound for the Settings directory). */
export const LOCALE_CHOICE = liveSetting(LOCALE_SETTING);

const M = defineMessages("app.settings.language", {
  browser: "As the browser",
  english: "English",
  german: "Deutsch",
  showing: "Showing {language}",
  fromUrl: "From the launch link",
  fromChoice: "Your choice",
  fromBrowser: "The browser's languages",
  fromDefault: "The default",
  fromHost: "Provided by the host",
  nextLaunch:
    "{language} applies the next time the editor opens. The open document stays as it is.",
  urlOverrides:
    "The launch link sets the language of this session; your choice applies when the editor opens without it.",
  textLanguage:
    "The language of a text, for hyphenation and spelling, is set with its typography.",
});

const NAMES: Record<string, string> = { en: M.english, de: M.german };

/** The shipped languages (English is built in), their catalogues loaded
 *  or not: a choice applies the next time the editor opens, which loads
 *  the catalogue before its first paint (../app/locale.ts). */
const SHIPPED = shippedLocales();

/** The languages to choose from, English first. */
const CHOICES = ["en", ...SHIPPED.filter((tag) => !/^en(-|$)/i.test(tag))];

export function LanguagePage() {
  const strings = useStrings();
  const t = strings.t;
  const scope = useEditorScope();
  useHostSettingsPolicy();
  const [stored] = useSetting<string>("paged.locale");
  const choice = stored ?? "";
  const host = hostProvided(scope, "paged.locale");
  const languages =
    typeof navigator === "undefined"
      ? []
      : (navigator.languages ?? [navigator.language]);
  // What the editor would start in now, with the choice as it stands.
  const now = chooseLocale({
    search: typeof location === "undefined" ? "" : location.search,
    storage: null,
    languages,
    shipped: SHIPPED,
  });
  const from = host
    ? "host"
    : now.from === "url"
      ? "url"
      : choice
        ? "choice"
        : now.from;
  const effective = from === "choice" ? choice : now.locale;
  const nameOf = (tag: string) => {
    const base = tag.toLowerCase().split("-")[0]!;
    return NAMES[base] ? t(NAMES[base]) : tag;
  };
  const running = strings.locale.toLowerCase().split("-")[0];
  const pending =
    from !== "url" &&
    from !== "host" &&
    effective.toLowerCase().split("-")[0] !== running;
  return (
    <>
      <SettingRow
        id="paged.locale"
        detail={
          <>
            <span data-locale-source={from}>
              {t(M.showing, { language: nameOf(strings.locale) })} ·{" "}
              {t(
                from === "url"
                  ? M.fromUrl
                  : from === "host"
                    ? M.fromHost
                    : from === "choice"
                      ? M.fromChoice
                      : from === "browser"
                        ? M.fromBrowser
                        : M.fromDefault,
              )}
            </span>
            {pending && (
              <div data-locale-next-launch="">
                {t(M.nextLaunch, { language: nameOf(effective) })}
              </div>
            )}
            {from === "url" && choice && <div>{t(M.urlOverrides)}</div>}
          </>
        }
      >
        <SettingsChoices
          id="paged.locale"
          label={t("settings.label.paged.locale")}
          value={choice}
          options={[
            ["", t(M.browser)],
            ...CHOICES.map((tag) => [tag, nameOf(tag)] as const),
          ]}
          onChoose={(tag) =>
            tag ? LOCALE_CHOICE.set(scope, tag) : LOCALE_CHOICE.reset(scope)
          }
        />
      </SettingRow>
      <p
        style={{
          fontSize: "var(--dock-text-2)",
          color: "var(--pg-text-secondary)",
        }}
      >
        {t(M.textLanguage)}
      </p>
    </>
  );
}

registerSettingsPage("language", LanguagePage);
