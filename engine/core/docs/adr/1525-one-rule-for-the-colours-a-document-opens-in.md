# ADR 1525 — One rule for the colours a document opens in, one report of what differs

- **Status:** Accepted 2026-12-29.
- **Scope:** `paged_model::ColorSettings::opening_cmyk`, `CanvasModel::load`, `paged-host`'s open,
  `paged-inspect`, the viewer (`paged-sdk`, `@paged-media/viewer`), the introspection package, the
  gate `corpus/generated/export-diff.sh`. Applies PM-0026; extends
  ADR 1330 (links and faces read by the host), 1398 (saved colour settings) and 1305 (the import
  report).

## Context

A document names the CMYK profile its colours were made for, in two places: InDesign's
`CMYKProfile` and, once saved from paged, its working space. Four surfaces chose between them, each
its own way:

- the engine's load took a given profile, then the saved name, then the declared one, but only among
  profiles registered beforehand;
- the host read the declared name out of the package before the load, looked only that one up, and
  never saw the saved name;
- `paged-inspect` had a third order, and the fidelity gate runs on it;
- the viewer had no profiles at all, ignored the saved intent and black point, and left out the
  text of every family it had no face for.

None but the host said when the profile was missing. The colours are then converted by formula,
which is visibly off.

## Decision

1. **One rule**, `ColorSettings::opening_cmyk`: the given profile, else the saved name, else the
   declared one, each as the caller can serve it. It also names the profile the document asks for
   that nothing served.
2. **The engine asks the host for a profile by name**, as it does for links and faces:
   `AssetSource::cmyk_profile`. The load asks for the names the document gives, `SetColorSettings`
   and `SetProofSetup` for the ones they are given. The host serves its installed profiles; the
   read of the package before the load is gone.
3. A given profile is a file or an installed profile's name (`--cmyk-profile`), else the file
   `PAGED_CMYK_PROFILE` names. An explicit name now wins over the variable, as an explicit file did.
4. **A missing profile is in the import report**: `idml.import.cmykProfileMissing`, where a page
   paints a process or spot ink. The report's collection moves to `paged_renderer::import_losses`,
   so the viewer has it too. The hosts keep their notice.
5. **The viewer builds what `paged render` builds**: the rule above over the profiles registered
   with `registerColorProfile`, the saved intent and black point, no nonprinting items, and the
   bundled face (`paged_renderer::BUNDLED_FONT`, Inter) for text no registered face serves.
6. **The viewer says what it draws otherwise.** It carries the GPU lane alone: layer effects that run
   per pixel are missing, and blurs, Photoshop's own blend modes, overprinting ink and groups that
   see their backdrop are approximated. `load` lists each with its pages, beside the import report
   and the frames that hold HTML.
7. **One build without a host**, `paged_renderer::open_build`: the viewer and the introspection
   package (`Inspector`) lay documents out through it. The package opened IDML through the parser
   alone, drew every page to answer for one, and left out text without a registered face; it now
   opens what every surface opens (`.paged` too) and draws the page asked for.
8. **The PDF gate runs the command line that ships.** `export-diff.sh` compared a private
   `paged-export` binary with `paged-inspect`; it compares `paged export` with `paged render`, and
   the binary is gone.
9. Two tests hold the viewer: `paged-host`'s `viewer` test compares the load paths natively, page digest by
   page digest, and `@paged-media/viewer`'s `bundle` test compares the shipped wasm with a `paged`
   binary (`ViewerSession.pageDigests`, `paged digest`).

## Consequences

- A document saved with a working space opens in it on the command line, where it opened in the
  declared one before.
- The editor lists a missing profile among what the import changed. It still offers only the profiles
  a user has added, since a browser has no installed ones.
- The viewer's wasm grows by the face, 0.86 MB.
- The viewer no longer shows items that do not print.
- Screen and print still differ where the GPU lane does. The report names the places; it does not
  close the gap.
