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

// The words of the app's own menus and dialogs, in the two languages the
// editor speaks (it follows the system's language, as these do). Sentence
// case and no emoji, like the editor's (the brand's content rules).

const en = {
  about: "About Paged",
  checkForUpdates: "Check for Updates…",
  restartToUpdate: "Restart to Update Paged {version}",
  installCli: "Install Command Line Tools…",
  services: "Services",
  hide: "Hide Paged",
  hideOthers: "Hide Others",
  showAll: "Show All",
  quit: "Quit Paged",
  edit: "Edit",
  cut: "Cut",
  copy: "Copy",
  paste: "Paste",
  selectAll: "Select All",
  view: "View",
  reload: "Reload",
  devTools: "Developer Tools",
  window: "Window",
  minimize: "Minimize",
  zoom: "Zoom",
  front: "Bring All to Front",
  help: "Help",
  documentation: "Paged Documentation",
  ok: "OK",
  cancel: "Cancel",
  unsavedTitle: "Discard unsaved changes?",
  unsavedDetail:
    "The document has changes that are not saved. If Paged closes now, they are lost.",
  discard: "Discard Changes",
  cliInstalled: "The paged command is installed.",
  cliInstalledDetail: "Run paged --help in Terminal. {link} links to {target}.",
  cliAlready: "The paged command is already installed.",
  cliConflict: "{link} is already in use.",
  cliConflictDetail:
    "Another program installed a command named paged there, and Paged leaves it as it is. To use this app's command, remove it and choose Install Command Line Tools again, or run {target} directly.",
  cliMoveApp: "Move Paged to the Applications folder first.",
  cliMoveAppDetail:
    "The command links into the app, so the app has to stay where it is. Paged can move itself to Applications and start again from there.",
  moveToApplications: "Move to Applications",
  cliFailed: "The paged command could not be installed.",
  updateReady: "Paged {version} is ready.",
  updateReadyDetail:
    "Restart Paged to use it. Unsaved changes are kept until you decide what to do with them.",
  restartAndUpdate: "Restart and Update",
  later: "Later",
  updateNone: "Paged is up to date.",
  updateNoneDetail: "You are running Paged {version}.",
  updateChecking:
    "Paged is checking for updates. A new version downloads in the background.",
  updateUnavailable: "Updates are not available for this copy of Paged.",
  updateUnavailableDetail:
    "Only the signed app from the Paged releases updates itself.",
};

export type Strings = typeof en;

const de: Strings = {
  about: "Über Paged",
  checkForUpdates: "Nach Updates suchen …",
  restartToUpdate: "Neu starten, um auf Paged {version} zu aktualisieren",
  installCli: "Befehlszeilenwerkzeug installieren …",
  services: "Dienste",
  hide: "Paged ausblenden",
  hideOthers: "Andere ausblenden",
  showAll: "Alle einblenden",
  quit: "Paged beenden",
  edit: "Bearbeiten",
  cut: "Ausschneiden",
  copy: "Kopieren",
  paste: "Einsetzen",
  selectAll: "Alles auswählen",
  view: "Darstellung",
  reload: "Neu laden",
  devTools: "Entwicklerwerkzeuge",
  window: "Fenster",
  minimize: "Im Dock ablegen",
  zoom: "Zoomen",
  front: "Alle nach vorne bringen",
  help: "Hilfe",
  documentation: "Paged-Dokumentation",
  ok: "OK",
  cancel: "Abbrechen",
  unsavedTitle: "Ungesicherte Änderungen verwerfen?",
  unsavedDetail:
    "Das Dokument hat Änderungen, die nicht gesichert sind. Wenn Paged jetzt geschlossen wird, gehen sie verloren.",
  discard: "Änderungen verwerfen",
  cliInstalled: "Der Befehl paged ist installiert.",
  cliInstalledDetail:
    "Führen Sie paged --help im Terminal aus. {link} verweist auf {target}.",
  cliAlready: "Der Befehl paged ist bereits installiert.",
  cliConflict: "{link} ist bereits belegt.",
  cliConflictDetail:
    "Ein anderes Programm hat dort einen Befehl namens paged installiert, und Paged lässt ihn unverändert. Um den Befehl dieser App zu verwenden, entfernen Sie ihn und wählen Sie erneut „Befehlszeilenwerkzeug installieren“, oder führen Sie {target} direkt aus.",
  cliMoveApp: "Verschieben Sie Paged zuerst in den Ordner „Programme“.",
  cliMoveAppDetail:
    "Der Befehl verweist in die App, daher muss die App an ihrem Ort bleiben. Paged kann sich selbst in „Programme“ verschieben und von dort neu starten.",
  moveToApplications: "In „Programme“ verschieben",
  cliFailed: "Der Befehl paged konnte nicht installiert werden.",
  updateReady: "Paged {version} ist bereit.",
  updateReadyDetail:
    "Starten Sie Paged neu, um die neue Version zu verwenden. Ungesicherte Änderungen bleiben erhalten, bis Sie über sie entscheiden.",
  restartAndUpdate: "Neu starten und aktualisieren",
  later: "Später",
  updateNone: "Paged ist auf dem neuesten Stand.",
  updateNoneDetail: "Sie verwenden Paged {version}.",
  updateChecking:
    "Paged sucht nach Updates. Eine neue Version wird im Hintergrund geladen.",
  updateUnavailable: "Für diese Kopie von Paged gibt es keine Updates.",
  updateUnavailableDetail:
    "Nur die signierte App aus den Paged-Releases aktualisiert sich selbst.",
};

/** The strings for the first preferred language the app speaks. */
export function stringsFor(languages: readonly string[]): Strings {
  for (const tag of languages) {
    const lang = tag.toLowerCase().split(/[-_]/)[0];
    if (lang === "de") return de;
    if (lang === "en") return en;
  }
  return en;
}

/** `{name}` placeholders filled from `values`. */
export function format(text: string, values: Record<string, string>): string {
  return text.replace(
    /\{(\w+)\}/g,
    (whole, name: string) => values[name] ?? whole,
  );
}
