# Release checks for Paged for macOS

These checks run before the first public release of `Paged-mac-universal.zip`, and again
whenever Electron's major version changes. Run them on an Apple silicon Mac and an Intel Mac. The
owner publishes the draft release only after they pass (docs/adr/PM-0024).

CI already runs part of each check on every signed build: the `verify` jobs of
`.github/workflows/desktop-macos.yml`, through `scripts/verify.mjs --signed --notarized --run`,
on `macos-latest` (arm64) and `macos-15-intel`. The rest needs a person, a clean machine or two
releases.

|     | Check                                                                                                                                                                                                                                                                                                                    | CI covers                                                                                                                                                          | By hand                                                     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| 1   | **Install.** Download the ZIP in a browser (so it is quarantined), unzip it, move `Paged.app` to Applications and open it. Gatekeeper opens it without a warning. Both executables have both architectures.                                                                                                              | The stapled ticket and Gatekeeper's verdict (`spctl`), `lipo -archs` of `Contents/MacOS/Paged` and `Contents/Helpers/paged`, the bundle id, version and signatures | The first open of a quarantined download on a clean Mac     |
| 2   | **Offline.** Disconnect the network. Open an IDML file, edit an image (the GPU path: View ▸ the renderer shows WebGPU), save as `.paged`, quit, reopen it from File ▸ Open recent and export a PDF.                                                                                                                      | The app's `--smoke`: an isolated origin, OPFS, Web Locks, the engine started, no policy violation, the WebGPU adapter recorded                                     | The editing journey without a network                       |
| 3   | **Command line.** Choose Paged ▸ Install Command Line Tools. Quit the app, then run `paged export brochure.idml -o brochure.pdf` and open the PDF. With npm's `paged` already in `/usr/local/bin`, the menu leaves it alone and says so.                                                                                 | `paged new`, `export` and `render` from `Contents/Helpers/paged`                                                                                                   | The link, the administrator prompt and the conflict message |
| 4   | **Update.** Stage an update between two signed builds (below). Make an unsaved edit, choose Restart and Update, cancel at the unsaved-changes question, save, then choose Paged ▸ Restart to Update. The documents library, File ▸ Open recent, the history panel and the settings (theme, density) are all still there. | —                                                                                                                                                                  | All of it                                                   |
| 5   | **Versions.** Paged ▸ About Paged and `paged --version` both show the new version, without reinstalling the command line link. A damaged update (a ZIP truncated or re-signed by someone else) is refused, and the old app keeps working.                                                                                | Both versions equal the tag                                                                                                                                        | The About panel and the damaged update                      |

## Staging an update

update.electronjs.org serves only published, non-prerelease releases, so a staged update uses a
static feed on the tester's machine. Build two test versions whose feed is a local URL, with the
same signing identity:

```bash
bun scripts/package.mjs … --version=0.0.1 --update-feed=http://127.0.0.1:8765 --sign="Developer ID Application: …" --notarize
bun scripts/package.mjs … --version=0.0.2 --update-feed=http://127.0.0.1:8765 --sign="Developer ID Application: …" --notarize --out=out-next
```

Install 0.0.1 in Applications, then serve a directory that holds `Paged-mac-universal.zip` of
0.0.2 and a `RELEASES.json` naming it:

```json
{
  "currentRelease": "0.0.2",
  "releases": [
    {
      "version": "0.0.2",
      "updateTo": {
        "version": "0.0.2",
        "name": "0.0.2",
        "pub_date": "2026-12-14T00:00:00Z",
        "notes": "",
        "url": "http://127.0.0.1:8765/Paged-mac-universal.zip"
      }
    }
  ]
}
```

For the damaged-update check, replace the ZIP with a truncated copy, or with 0.0.2 signed ad hoc
(`--sign` left out). Squirrel.Mac refuses both, and 0.0.1 keeps running.

Release builds can never ask a local feed: only `--update-feed=public` reaches
`desktop-macos.yml`'s release path, and the feed is compiled in, not read at run time.
