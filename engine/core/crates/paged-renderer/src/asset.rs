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

//! Asset resolution interface (idea.md §11.1).
//!
//! Hosts pass document-relative font / image / ICC-profile lookups
//! to the renderer through this trait. The current pipeline only
//! consumes one font (passed via `PipelineOptions::font` for
//! back-compat) but the trait surface is here so the multi-font
//! refactor can land without an API rewrite.
//!
//! Today's surface is sync. The browser binding (paged-sdk) wraps
//! it with a JS Promise resolver at the language boundary; the
//! browser's `AssetResolver` interface in idea.md §11.1 stays
//! Promise-based externally.
//!
//! Returned bytes are `bytes::Bytes` so cloning is a refcount bump,
//! not a memcpy — fonts and image payloads are routinely megabytes.

use std::collections::HashMap;

use bytes::Bytes;

/// A resolved font plus whether the resolver *substituted* it — i.e.
/// the returned bytes are a stand-in (catch-all default) rather than
/// the requested `(family, style)` face. The renderer traces this flag
/// through layout so interactive builds can highlight substituted text
/// (`PipelineOptions::degraded_asset_markers`).
#[derive(Debug, Clone)]
pub struct ResolvedFont {
    pub bytes: Bytes,
    pub substituted: bool,
}

/// Resolve assets referenced by an IDML document.
///
/// Implementations should be cheap to clone or share — the pipeline
/// holds an `&dyn AssetResolver` and may call methods many times per
/// render (once per distinct font, image URI, or ICC profile name).
pub trait AssetResolver: Send + Sync {
    /// Resolve a font by family + style. `style` is IDML's
    /// `FontStyle` attribute (e.g. "Bold", "Italic", "Bold Italic")
    /// or `None` when the run carries no style.
    fn resolve_font(&self, family: &str, style: Option<&str>) -> Option<Bytes>;

    /// Like [`Self::resolve_font`], but reports whether the returned
    /// bytes substitute for the requested face. Default-implemented by
    /// delegating to `resolve_font` with `substituted = false` so
    /// existing external resolver impls stay source-compatible;
    /// resolvers with a catch-all lane (see
    /// [`BytesResolver::default_font`]) should override it.
    fn resolve_font_traced(&self, family: &str, style: Option<&str>) -> Option<ResolvedFont> {
        self.resolve_font(family, style).map(|bytes| ResolvedFont {
            bytes,
            substituted: false,
        })
    }

    /// Resolve a placed image by URI.
    fn resolve_image(&self, uri: &str) -> Option<Bytes>;

    /// Resolve an ICC profile by name. Used by `paged-color` for
    /// CMYK → linear-RGB conversion when the document specifies a
    /// non-default working space.
    fn resolve_icc(&self, name: &str) -> Option<Bytes>;
}

/// What a host serves on demand behind a resolver's own maps (engine ADR
/// 1330): the files a document links to, read where they are, and faces
/// from the host's font sources. A document's builds share one source
/// (`Arc`), so a source keeps what it read and answers the next build from
/// it; it is asked from the build's thread.
///
/// The engine itself reads no file (ADR 109): a native host implements
/// this over its disk, a browser host leaves it out.
pub trait AssetSource: Send + Sync + std::fmt::Debug {
    /// The bytes of the file the link `uri` (a `LinkResourceURI`) names,
    /// or `None` when the source finds no such file.
    fn link(&self, uri: &str) -> Option<Bytes> {
        let _ = uri;
        None
    }

    /// A face of `family` for `style` (IDML's `FontStyle`; `None` is
    /// Regular) from the host's font sources: the face of that style, else
    /// the family's nearest. `None` when no source has the family.
    fn font(&self, family: &str, style: Option<&str>) -> Option<Bytes> {
        let _ = (family, style);
        None
    }

    /// The CMYK profile installed under `name` (`Coated FOGRA39 (ISO
    /// 12647-2:2004)`), as ICC bytes. `None` when the host has none.
    fn cmyk_profile(&self, name: &str) -> Option<Bytes> {
        let _ = name;
        None
    }
}

/// The weight a `FontStyle` asks for (100 Thin … 400 Regular … 900
/// Black), as the renderer reads it off the style name: what a host's font
/// source matches a style against.
pub fn style_weight(style: Option<&str>) -> f32 {
    crate::pipeline::wght_for_font_style(style)
}

/// In-memory `AssetResolver` backed by `HashMap`s. Useful for tests,
/// for embedding fonts in the binary, and as a building block for
/// hosts that want to pre-load assets before rendering.
#[derive(Debug, Default)]
pub struct BytesResolver {
    pub fonts: HashMap<String, Bytes>,
    pub images: HashMap<String, Bytes>,
    pub icc: HashMap<String, Bytes>,
    /// Returned when a font lookup misses both the styled and bare
    /// family entries. Useful for rendering documents whose fonts
    /// the host can't ship (Adobe-licensed Minion / Caslon / etc.) —
    /// callers register a permissively-licensed substitute and every
    /// run shapes through that. `None` ⇒ unresolved fonts return
    /// `None` and the renderer falls back to its `font` option.
    pub default_font: Option<Bytes>,
    /// Filesystem fallback for linked images. When the in-memory
    /// `images` HashMap doesn't carry an entry for a URI, the
    /// resolver tries the basename of the URI under each of these
    /// directories. Lets templates that ship with a `Links/`
    /// folder (the customer-template convention) resolve photos
    /// without manually pre-loading every URI.
    pub link_dirs: Vec<std::path::PathBuf>,
    /// The host's source of links and faces (engine ADR 1330), asked after
    /// the maps above: a link the `images` map does not hold, a family no
    /// registered face serves.
    pub source: Option<std::sync::Arc<dyn AssetSource>>,
}

impl BytesResolver {
    pub fn new() -> Self {
        Self::default()
    }

    /// Register a font under its family name. `style` is concatenated
    /// to the family with a single space when looking up: this
    /// matches IDML's "Helvetica Neue" + "Bold" → "Helvetica Neue Bold"
    /// convention used by AppliedFont without spaces between the
    /// two halves.
    pub fn add_font(&mut self, family: &str, style: Option<&str>, bytes: impl Into<Bytes>) {
        self.fonts.insert(font_key(family, style), bytes.into());
    }

    /// Set the catch-all font returned when a `(family, style)` lookup
    /// misses every registered entry. Builder-style for chaining.
    pub fn with_default_font(mut self, bytes: impl Into<Bytes>) -> Self {
        self.default_font = Some(bytes.into());
        self
    }

    pub fn add_image(&mut self, uri: impl Into<String>, bytes: impl Into<Bytes>) {
        self.images.insert(uri.into(), bytes.into());
    }

    pub fn add_icc(&mut self, name: impl Into<String>, bytes: impl Into<Bytes>) {
        self.icc.insert(name.into(), bytes.into());
    }
}

impl BytesResolver {
    /// A face of `family` from the host's source (engine ADR 1330), unless
    /// the default face is of that family: the host's own face serves its
    /// family before a face the machine happens to have installed, so a
    /// document set in it draws alike on every machine.
    fn sourced(&self, family: &str, style: Option<&str>) -> Option<Bytes> {
        let source = self.source.as_ref()?;
        if self
            .default_font
            .as_ref()
            .is_some_and(|d| face_is_family(d, family))
        {
            return None;
        }
        source.font(family, style)
    }

    /// The family's italic face for a style that asks for one by weight
    /// ("Medium Italic", "Bold Oblique"): a variable italic registered as
    /// the family's `Italic` serves every weight (the weight comes from
    /// the style name), so a weighted italic must not fall through to the
    /// upright face.
    fn italic_face(&self, family: &str, style: Option<&str>) -> Option<&Bytes> {
        let s = style?.to_ascii_lowercase();
        if !(s.contains("italic") || s.contains("oblique")) {
            return None;
        }
        ["Italic", "Oblique"]
            .iter()
            .find_map(|st| self.fonts.get(&font_key(family, Some(st))))
    }
}

impl BytesResolver {
    /// A face of `family` itself, registered or the host's.
    fn own_face(&self, family: &str, style: Option<&str>) -> Option<Bytes> {
        self.fonts
            .get(&font_key(family, style))
            // A weighted italic: the family's italic face.
            .or_else(|| self.italic_face(family, style))
            // Fall through to the bare-family entry when the styled
            // variant isn't registered.
            .or_else(|| self.fonts.get(family))
            .cloned()
            // …then to the host's font sources (engine ADR 1330).
            .or_else(|| self.sourced(family, style))
    }

    /// A face of the family that stands in for `family` (engine ADR 1585).
    fn stand_in_face(&self, family: &str, style: Option<&str>) -> Option<Bytes> {
        self.own_face(crate::stand_in::stand_in(family)?, style)
    }
}

impl AssetResolver for BytesResolver {
    fn resolve_font(&self, family: &str, style: Option<&str>) -> Option<Bytes> {
        self.resolve_font_traced(family, style).map(|f| f.bytes)
    }

    fn resolve_font_traced(&self, family: &str, style: Option<&str>) -> Option<ResolvedFont> {
        // Styled or bare-family registration is the asked-for face;
        // the `default_font` catch-all is a substitution unless it is
        // the asked-for face itself: of the family, with the style.
        // A face of the family from the host's sources is the family, as
        // a registered bare-family face is.
        if let Some(bytes) = self.own_face(family, style) {
            return Some(ResolvedFont {
                bytes,
                substituted: false,
            });
        }
        let default = self.default_font.as_ref();
        if default.is_none_or(|d| !face_is_family(d, family)) {
            if let Some(bytes) = self.stand_in_face(family, style) {
                return Some(ResolvedFont {
                    bytes,
                    substituted: true,
                });
            }
        }
        default.map(|bytes| ResolvedFont {
            substituted: !face_supplies(bytes, family, style),
            bytes: bytes.clone(),
        })
    }

    fn resolve_image(&self, uri: &str) -> Option<Bytes> {
        if let Some(b) = self.images.get(uri).cloned() {
            return Some(b);
        }
        // The host reads the link where it is (engine ADR 1330).
        if let Some(b) = self.source.as_ref().and_then(|s| s.link(uri)) {
            return Some(b);
        }
        // Real-world URIs are messy: `file:///abs/path`, `file:C:/...`
        // (the Windows shape InDesign emits with no double slash),
        // bare relative paths, or URL-encoded basenames. Strip the
        // scheme and split into a plain path + basename so we can
        // probe the image map both ways.
        let path = uri
            .strip_prefix("file://")
            .or_else(|| uri.strip_prefix("file:"))
            .map(|p| p.strip_prefix('/').unwrap_or(p))
            .unwrap_or(uri);
        if let Some(b) = self.images.get(path).cloned() {
            return Some(b);
        }
        let basename = std::path::Path::new(path)
            .file_name()
            .map(|s| s.to_string_lossy().into_owned());
        if let Some(name) = basename.as_deref() {
            if let Some(b) = self.images.get(name).cloned() {
                return Some(b);
            }
            // Some IDMLs URL-encode spaces / unicode in URIs (e.g.
            // "Pagination.com%20-%20Logo.pdf") while the on-disk
            // basename is the decoded form. Try a percent-decoded
            // pass too.
            let decoded = percent_decode(name);
            if decoded != name {
                if let Some(b) = self.images.get(&decoded).cloned() {
                    return Some(b);
                }
            }
        }
        for dir in &self.link_dirs {
            if let Some(name) = basename.as_deref() {
                let candidate = dir.join(name);
                if let Ok(bytes) = std::fs::read(&candidate) {
                    return Some(Bytes::from(bytes));
                }
                let decoded = percent_decode(name);
                if decoded != name {
                    let candidate = dir.join(&decoded);
                    if let Ok(bytes) = std::fs::read(&candidate) {
                        return Some(Bytes::from(bytes));
                    }
                }
            }
        }
        None
    }

    fn resolve_icc(&self, name: &str) -> Option<Bytes> {
        self.icc.get(name).cloned()
    }
}

/// The family names a face claims for itself: its typographic family
/// (`name` ID 16) and its family (ID 1), each once. Empty when the bytes
/// do not parse as a font.
pub fn face_family_names(bytes: &[u8]) -> Vec<String> {
    face_family_names_at(bytes, 0)
}

/// [`face_family_names`] of face `index` of a font collection.
pub fn face_family_names_at(bytes: &[u8], index: u32) -> Vec<String> {
    let Ok(face) = ttf_parser::Face::parse(bytes, index) else {
        return Vec::new();
    };
    let mut out: Vec<String> = Vec::new();
    for id in [
        ttf_parser::name_id::TYPOGRAPHIC_FAMILY,
        ttf_parser::name_id::FAMILY,
    ] {
        let found = face
            .names()
            .into_iter()
            .filter(|n| n.name_id == id)
            .find_map(|n| n.to_string());
        if let Some(name) = found.map(|n| n.trim().to_string()) {
            if !name.is_empty() && !out.contains(&name) {
                out.push(name);
            }
        }
    }
    out
}

/// Whether `bytes` is a face of `family` (case-insensitive): the default
/// face standing in for its OWN family is that family, not a substitute.
/// The host hands the default face over as bytes with no family name, so
/// without this a document set in the very face the host ships was
/// flagged as substituted throughout, and laid out with the substitute's
/// first-baseline heuristic instead of the face's own ascender.
pub fn face_is_family(bytes: &[u8], family: &str) -> bool {
    let family = family.trim();
    face_family_names(bytes)
        .iter()
        .any(|n| n.eq_ignore_ascii_case(family))
}

/// Whether `bytes` set `(family, style)` themselves: a face of the family
/// ([`face_is_family`]) that also has the style ([`FaceStyles::supplies`]).
/// A static Regular asked for Bold is its family but not that face, and
/// the renderer would set the run in Regular: a substitution like any
/// other.
pub fn face_supplies(bytes: &[u8], family: &str, style: Option<&str>) -> bool {
    // In a font collection, the face the ask picks (`font_collection`).
    let index = if crate::font_collection::is_collection(bytes) {
        crate::font_collection::pick_face(bytes, family, style)
    } else {
        0
    };
    let family = family.trim();
    face_family_names_at(bytes, index)
        .iter()
        .any(|n| n.eq_ignore_ascii_case(family))
        && FaceStyles::of_index(bytes, index).is_some_and(|s| s.supplies(style))
}

/// The styles one face can set, read the way the renderer uses a face:
/// it varies `wght` (when the face has the axis) and nothing else, so a
/// variable face covers every weight on its axis, a static face its one
/// weight, and either is italic only when its own bytes are.
#[derive(Debug, Clone, PartialEq)]
pub struct FaceStyles {
    /// `wght` axis range, or the static face's weight as `(w, w)`.
    weight: (f32, f32),
    italic: bool,
    /// The face's own subfamily names (`name` IDs 17 and 2): a style
    /// asked for by the face's own name is the face.
    names: Vec<String>,
}

impl FaceStyles {
    /// `None` when the bytes do not parse as a font.
    pub fn of(bytes: &[u8]) -> Option<Self> {
        Self::of_index(bytes, 0)
    }

    /// [`Self::of`] face `index` of a font collection.
    pub fn of_index(bytes: &[u8], index: u32) -> Option<Self> {
        let face = ttf_parser::Face::parse(bytes, index).ok()?;
        let wght = ttf_parser::Tag::from_bytes(b"wght");
        let weight = face
            .variation_axes()
            .into_iter()
            .find(|a| a.tag == wght)
            .map(|a| (a.min_value, a.max_value))
            .unwrap_or_else(|| {
                let w = f32::from(face.weight().to_number());
                (w, w)
            });
        let mut names: Vec<String> = Vec::new();
        for id in [
            ttf_parser::name_id::TYPOGRAPHIC_SUBFAMILY,
            ttf_parser::name_id::SUBFAMILY,
        ] {
            let found = face
                .names()
                .into_iter()
                .filter(|n| n.name_id == id)
                .find_map(|n| n.to_string());
            if let Some(name) = found.map(|n| n.trim().to_string()) {
                if !name.is_empty() && !names.contains(&name) {
                    names.push(name);
                }
            }
        }
        Some(Self {
            weight,
            italic: face.is_italic() || face.is_oblique(),
            names,
        })
    }

    /// The face's own style names (its typographic subfamily, then its
    /// subfamily), nearest first: what a report calls the face (engine
    /// ADR 1389).
    pub fn names(&self) -> &[String] {
        &self.names
    }

    /// Whether a run asking for `style` (IDML's `FontStyle`; `None` is
    /// Regular) is set in this face as asked: the face's own style name,
    /// or a weight it covers with the slant it has.
    pub fn supplies(&self, style: Option<&str>) -> bool {
        let style = style.map(str::trim).filter(|s| !s.is_empty());
        if let Some(s) = style {
            if self.names.iter().any(|n| n.eq_ignore_ascii_case(s)) {
                return true;
            }
        }
        let wants_italic = style.is_some_and(|s| {
            let lower = s.to_ascii_lowercase();
            lower.contains("italic") || lower.contains("oblique")
        });
        let w = crate::pipeline::wght_for_font_style(style);
        let (min, max) = self.weight;
        wants_italic == self.italic && w >= min - 0.5 && w <= max + 0.5
    }
}

fn font_key(family: &str, style: Option<&str>) -> String {
    match style {
        Some(s) if !s.is_empty() && s != "Regular" => format!("{family} {s}"),
        _ => family.to_string(),
    }
}

/// Decode `%XX` percent-escapes. Only ASCII hex pairs decode; anything
/// else passes through untouched. Used by the image resolver because
/// IDML LinkResourceURIs URL-encode spaces and unicode but on-disk
/// basenames are usually the decoded form.
fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hi = (bytes[i + 1] as char).to_digit(16);
            let lo = (bytes[i + 2] as char).to_digit(16);
            if let (Some(h), Some(l)) = (hi, lo) {
                out.push((h * 16 + l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8(out).unwrap_or_else(|_| s.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn corpus_font(name: &str) -> Vec<u8> {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../corpus/fonts")
            .join(name);
        std::fs::read(&path).unwrap_or_else(|e| panic!("read {}: {e}", path.display()))
    }

    #[test]
    fn a_static_face_supplies_its_one_style() {
        let regular = FaceStyles::of(&corpus_font("Roboto-Regular.ttf")).unwrap();
        assert!(regular.supplies(None));
        assert!(regular.supplies(Some("Regular")));
        assert!(!regular.supplies(Some("Bold")));
        assert!(!regular.supplies(Some("Light")));
        assert!(!regular.supplies(Some("Italic")));
        let bold = FaceStyles::of(&corpus_font("Roboto-Bold.ttf")).unwrap();
        assert!(bold.supplies(Some("Bold")));
        assert!(!bold.supplies(None));
        assert!(!bold.supplies(Some("Bold Italic")));
        let italic = FaceStyles::of(&corpus_font("Roboto-Italic.ttf")).unwrap();
        assert!(italic.supplies(Some("Italic")));
        assert!(!italic.supplies(None));
    }

    #[test]
    fn a_variable_face_supplies_every_weight_on_its_axis_and_no_slant() {
        let inter = FaceStyles::of(&corpus_font("Inter.ttf")).unwrap();
        for style in [
            None,
            Some("Thin"),
            Some("Light"),
            Some("Medium"),
            Some("Bold"),
            Some("Black"),
        ] {
            assert!(inter.supplies(style), "{style:?}");
        }
        // The renderer varies `wght` only: an upright face sets an
        // italic run upright.
        assert!(!inter.supplies(Some("Italic")));
        assert!(!inter.supplies(Some("Bold Italic")));
    }

    #[test]
    fn a_static_default_face_is_substituted_for_a_weight_it_lacks() {
        let r = BytesResolver::new().with_default_font(corpus_font("Roboto-Regular.ttf"));
        let regular = r.resolve_font_traced("Roboto", None).unwrap();
        assert!(!regular.substituted, "Roboto Regular is the face itself");
        let bold = r.resolve_font_traced("Roboto", Some("Bold")).unwrap();
        assert!(bold.substituted, "a Regular face sets Bold runs in Regular");
        assert!(r.resolve_font_traced("Lora", None).unwrap().substituted);
    }

    #[test]
    fn a_variable_default_face_is_its_own_family_at_every_weight() {
        let r = BytesResolver::new().with_default_font(corpus_font("Inter.ttf"));
        for style in [None, Some("Bold"), Some("Light"), Some("Black")] {
            let rf = r.resolve_font_traced("Inter", style).unwrap();
            assert!(!rf.substituted, "{style:?}");
        }
    }

    #[test]
    fn registered_font_round_trips() {
        let mut r = BytesResolver::new();
        r.add_font("Helvetica Neue", Some("Bold"), b"FONTBYTES".to_vec());
        let bytes = r.resolve_font("Helvetica Neue", Some("Bold")).unwrap();
        assert_eq!(&bytes[..], b"FONTBYTES");
    }

    #[test]
    fn missing_style_falls_back_to_bare_family() {
        let mut r = BytesResolver::new();
        r.add_font("Minion Pro", None, b"REG".to_vec());
        let bytes = r.resolve_font("Minion Pro", Some("Bold")).unwrap();
        assert_eq!(&bytes[..], b"REG");
    }

    #[test]
    fn regular_style_uses_bare_family_key() {
        let mut r = BytesResolver::new();
        r.add_font("Caslon", Some("Regular"), b"REG".to_vec());
        // "Regular" maps to the bare key; explicit Bold still falls back.
        assert!(r.resolve_font("Caslon", None).is_some());
        assert!(r.resolve_font("Caslon", Some("Bold")).is_some());
    }

    #[test]
    fn unknown_asset_returns_none() {
        let r = BytesResolver::new();
        assert!(r.resolve_font("Nope", None).is_none());
        assert!(r.resolve_image("missing.png").is_none());
        assert!(r.resolve_icc("nope").is_none());
    }

    #[test]
    fn default_font_serves_unknown_families() {
        let r = BytesResolver::new().with_default_font(b"FALLBACK".to_vec());
        let bytes = r.resolve_font("Minion Pro", Some("Bold")).unwrap();
        assert_eq!(&bytes[..], b"FALLBACK");
    }

    #[test]
    fn registered_family_wins_over_default_font() {
        let mut r = BytesResolver::new().with_default_font(b"DEFAULT".to_vec());
        r.add_font("Inter", None, b"INTER".to_vec());
        assert_eq!(&r.resolve_font("Inter", None).unwrap()[..], b"INTER");
        assert_eq!(&r.resolve_font("Other", None).unwrap()[..], b"DEFAULT");
    }

    #[test]
    fn traced_styled_hit_is_not_substituted() {
        let mut r = BytesResolver::new().with_default_font(b"DEFAULT".to_vec());
        r.add_font("Inter", Some("Bold"), b"INTER-B".to_vec());
        let rf = r.resolve_font_traced("Inter", Some("Bold")).unwrap();
        assert_eq!(&rf.bytes[..], b"INTER-B");
        assert!(!rf.substituted);
    }

    #[test]
    fn traced_bare_family_hit_is_not_substituted() {
        let mut r = BytesResolver::new().with_default_font(b"DEFAULT".to_vec());
        r.add_font("Minion Pro", None, b"REG".to_vec());
        let rf = r.resolve_font_traced("Minion Pro", Some("Bold")).unwrap();
        assert_eq!(&rf.bytes[..], b"REG");
        assert!(
            !rf.substituted,
            "bare-family fall-through is a hit, not a substitution"
        );
    }

    #[test]
    fn traced_default_font_fall_through_is_substituted() {
        let r = BytesResolver::new().with_default_font(b"DEFAULT".to_vec());
        let rf = r.resolve_font_traced("Nope", None).unwrap();
        assert_eq!(&rf.bytes[..], b"DEFAULT");
        assert!(rf.substituted, "catch-all default font = substitution");
        assert!(r.resolve_font_traced("Nope", Some("Bold")).is_some());
    }

    #[test]
    fn a_stand_in_serves_its_family_before_the_default_and_is_named_one() {
        let mut r = BytesResolver::new().with_default_font(b"DEFAULT".to_vec());
        let set_in = |r: &BytesResolver, family: &str, style| {
            let f = r.resolve_font_traced(family, style).unwrap();
            (f.bytes, f.substituted)
        };
        assert_eq!(
            set_in(&r, "Calibri", None),
            (Bytes::from_static(b"DEFAULT"), true)
        );
        r.add_font("Carlito", None, b"STAND-IN".to_vec());
        r.add_font("Carlito", Some("Bold"), b"STAND-IN-B".to_vec());
        assert_eq!(
            set_in(&r, "Calibri", None),
            (Bytes::from_static(b"STAND-IN"), true)
        );
        assert_eq!(
            set_in(&r, "Calibri", Some("Bold")),
            (Bytes::from_static(b"STAND-IN-B"), true)
        );
        r.add_font("Calibri", None, b"OWN".to_vec());
        assert_eq!(
            set_in(&r, "Calibri", None),
            (Bytes::from_static(b"OWN"), false)
        );
    }

    #[test]
    fn traced_miss_with_no_default_returns_none() {
        let r = BytesResolver::new();
        assert!(r.resolve_font_traced("Nope", None).is_none());
    }

    #[test]
    fn traced_default_trait_impl_never_reports_substitution() {
        // External resolvers that only implement `resolve_font` keep
        // compiling AND report `substituted = false` for every hit.
        struct Plain;
        impl AssetResolver for Plain {
            fn resolve_font(&self, family: &str, _style: Option<&str>) -> Option<Bytes> {
                (family == "Known").then(|| Bytes::from_static(b"K"))
            }
            fn resolve_image(&self, _uri: &str) -> Option<Bytes> {
                None
            }
            fn resolve_icc(&self, _name: &str) -> Option<Bytes> {
                None
            }
        }
        let rf = Plain.resolve_font_traced("Known", None).unwrap();
        assert!(!rf.substituted);
        assert!(Plain.resolve_font_traced("Unknown", None).is_none());
    }
}

#[cfg(test)]
mod source {
    use super::*;

    #[derive(Debug)]
    struct Host;
    impl AssetSource for Host {
        fn link(&self, uri: &str) -> Option<Bytes> {
            (uri == "file:/links/a.png").then(|| Bytes::from_static(b"PNG"))
        }
        fn font(&self, family: &str, _style: Option<&str>) -> Option<Bytes> {
            (family == "Host Sans").then(|| Bytes::from_static(b"HOST"))
        }
    }

    /// The host's source answers after the maps and before the default
    /// face, and a face it serves is the family, not a substitute.
    #[test]
    fn the_source_answers_after_the_maps_and_before_the_default() {
        let mut r = BytesResolver::new().with_default_font(b"DEFAULT".to_vec());
        r.source = Some(std::sync::Arc::new(Host));
        r.add_font("Inter", None, b"INTER".to_vec());
        assert_eq!(&r.resolve_font("Inter", None).unwrap()[..], b"INTER");
        let host = r.resolve_font_traced("Host Sans", Some("Bold")).unwrap();
        assert_eq!(&host.bytes[..], b"HOST");
        assert!(!host.substituted);
        let other = r.resolve_font_traced("Other", None).unwrap();
        assert_eq!(&other.bytes[..], b"DEFAULT");
        assert!(other.substituted);
        assert_eq!(&r.resolve_image("file:/links/a.png").unwrap()[..], b"PNG");
        r.add_image("file:/links/a.png", b"MAP".to_vec());
        assert_eq!(&r.resolve_image("file:/links/a.png").unwrap()[..], b"MAP");
        assert!(r.resolve_image("file:/links/b.png").is_none());
        assert_eq!(style_weight(Some("Semibold Italic")), 600.0);
    }
}

#[cfg(test)]
mod weighted_italic {
    use super::*;

    /// A variable italic registered as the family's `Italic` serves a
    /// weighted italic ("Medium Italic"); an upright weight stays upright.
    #[test]
    fn a_weighted_italic_resolves_to_the_italic_face() {
        let mut r = BytesResolver::new();
        r.add_font("Serif", None, Bytes::from_static(b"upright"));
        r.add_font("Serif", Some("Italic"), Bytes::from_static(b"italic"));
        assert_eq!(
            &r.resolve_font("Serif", Some("Medium Italic")).unwrap()[..],
            b"italic"
        );
        assert_eq!(
            &r.resolve_font("Serif", Some("Bold Oblique")).unwrap()[..],
            b"italic"
        );
        assert_eq!(
            &r.resolve_font("Serif", Some("Medium")).unwrap()[..],
            b"upright"
        );
        let traced = r
            .resolve_font_traced("Serif", Some("ExtraBold Italic"))
            .unwrap();
        assert_eq!(&traced.bytes[..], b"italic");
        assert!(!traced.substituted);
    }
}
