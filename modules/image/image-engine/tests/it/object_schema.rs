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

//! The object model's generated schema (ADR 323): every settable
//! parameter of an ADJUSTMENT LAYER, and the blend modes a layer can take,
//! emitted as `glue/src/object-model/generated/image-schema.json` from the
//! two places the engine already defines them:
//!
//!   * the kernels' `ParamsLayout` (`image_kernels::lookup`) — which
//!     kernel, which field, how many components;
//!   * `AdjustParams::to_wire` — where each value lives in the block an
//!     adjustment layer is stored as, and its default.
//!
//! The one thing written by hand is the BINDING between the two (which
//! wire slot feeds which kernel field: `image_engine::object::adjust_rows`),
//! and it is checked against both sides, in both directions:
//!
//!   1. every bound kernel and field exists in the registry, with the
//!      component count its WGSL type has;
//!   2. every field of every bound kernel is bound, or named internal
//!      (the engine sets it; a user never does);
//!   3. every wire slot is covered exactly once;
//!   4. every slot is LIVE: perturbing it round-trips through
//!      `from_wire`/`to_wire`, so a slot the decoder ignores fails here.
//!
//! The emitted file is compared with the committed one; regenerate with
//! `UPDATE_IMAGE_SCHEMA=1 cargo test -p image-engine --test it object_schema`.

// Test names carry the cockpit feature link (`__feat__<id>`).
#![allow(non_snake_case)]

use std::collections::{BTreeMap, BTreeSet};

use image_engine::ingest::AdjustParams;
use image_engine::object::adjust_rows::{camel, rows, AdjustTy as Ty};

/// Fields the ENGINE sets, never a user: an ABI pad, the transfer
/// encoding exposure is told, the vibrance kernel's own saturation term
/// (kept 0 so the global saturation stays one control), the unsharp
/// threshold (fixed 0), the Gaussian radius (derived from σ) and the
/// hue/saturation vectors' fourth lane.
const INTERNAL: &[(&str, &str)] = &[
    ("adjust.exposure", "encoding"),
    ("adjust.vibrance", "saturation"),
    ("conv.unsharp", "threshold"),
    ("conv.gaussian_h", "radius"),
];

/// Components a WGSL field type carries (`f32` 1, `vec4<f32>` 4,
/// `array<vec4<f32>, 6>` 24).
fn components(wgsl: &str) -> usize {
    let lanes = |t: &str| {
        if t.starts_with("vec2") {
            2
        } else if t.starts_with("vec3") {
            3
        } else if t.starts_with("vec4") {
            4
        } else {
            1
        }
    };
    match wgsl.strip_prefix("array<") {
        Some(rest) => {
            let (inner, n) = rest
                .trim_end_matches('>')
                .rsplit_once(',')
                .expect("array<T, N>");
            lanes(inner.trim()) * n.trim().parse::<usize>().expect("array length")
        }
        None => lanes(wgsl),
    }
}

/// The f32's shortest round-trip spelling (`1`, `0.4`) — valid JSON.
fn json_num(v: f32) -> String {
    format!("{v}")
}

fn wire_len() -> usize {
    AdjustParams::default().to_wire().len()
}

#[test]
fn every_binding_names_a_registered_kernel_field__feat__image_object_model() {
    for b in rows() {
        let Some(kid) = b.kernel else { continue };
        let def = image_kernels::lookup(kid)
            .unwrap_or_else(|| panic!("{}: kernel {kid} is not registered", b.path));
        let Some(field) = b.field else { continue };
        let pf = def
            .params
            .fields
            .iter()
            .find(|p| p.name == field)
            .unwrap_or_else(|| panic!("{}: {kid} has no field {field}", b.path));
        let n = components(pf.wgsl_ty);
        match b.component {
            Some(c) => assert!(c < n, "{}: component {c} of a {n}-lane field", b.path),
            None => assert_eq!(
                n, 1,
                "{}: {kid}.{field} is a {n}-lane field; bind a component",
                b.path
            ),
        }
        // The path names its field mechanically.
        let tail = b.path.rsplit_once('.').unwrap().1;
        let bare = tail.split('[').next().unwrap();
        assert_eq!(
            bare,
            camel(field),
            "{}: the path must end in the field's camelCase",
            b.path
        );
    }
}

#[test]
fn every_field_of_every_bound_kernel_is_bound_or_internal__feat__image_object_model() {
    let binds = rows();
    let kernels: BTreeSet<&str> = binds.iter().filter_map(|b| b.kernel).collect();
    for kid in kernels {
        let def = image_kernels::lookup(kid).unwrap();
        for pf in def.params.fields {
            if pf.name.starts_with('_') || INTERNAL.contains(&(kid, pf.name)) {
                continue;
            }
            let bound: BTreeSet<usize> = binds
                .iter()
                .filter(|b| b.kernel == Some(kid) && b.field == Some(pf.name))
                .map(|b| b.component.unwrap_or(0))
                .collect();
            assert!(
                !bound.is_empty(),
                "{kid}.{} is neither bound nor internal",
                pf.name
            );
            let n = components(pf.wgsl_ty);
            if n > 1 {
                // Vector fields: every lane bound except the documented
                // fourth (pad) lane of the hue/saturation vectors.
                for c in 0..n {
                    let pad = kid == "adjust.hue_saturation" && pf.name != "colorize" && c % 4 == 3;
                    assert!(
                        pad || bound.contains(&c),
                        "{kid}.{}[{c}] is unbound",
                        pf.name
                    );
                }
            }
        }
    }
}

#[test]
fn every_wire_slot_is_covered_exactly_once__feat__image_object_model() {
    let mut owner: BTreeMap<usize, &str> = BTreeMap::new();
    let mut claim = |slot: usize, path: &'static str| {
        if let Some(prev) = owner.insert(slot, path) {
            panic!("wire slot {slot} is claimed by {prev} and {path}");
        }
    };
    for b in rows() {
        match b.ty {
            Ty::Lut { tables, gate } => {
                claim(gate, &b.path);
                for s in b.offset..b.offset + 256 * tables {
                    claim(s, &b.path);
                }
            }
            _ => claim(b.offset, &b.path),
        }
    }
    let n = wire_len();
    let missing: Vec<usize> = (0..n).filter(|s| !owner.contains_key(s)).collect();
    assert!(missing.is_empty(), "unbound wire slots: {missing:?}");
    assert_eq!(owner.len(), n);
}

#[test]
fn every_wire_slot_is_live__feat__image_object_model() {
    let base = AdjustParams::default().to_wire();
    for b in rows() {
        // A gated value is only stored while its gate is open.
        let mut base = base.clone();
        if let Some(g) = b.gate {
            base[g] = 1.0;
        }
        let mut w = base.clone();
        match b.ty {
            Ty::Number => w[b.offset] += 0.25,
            Ty::Bool => w[b.offset] = if w[b.offset] == 0.0 { 1.0 } else { 0.0 },
            Ty::Lut { tables, gate } => {
                w[gate] = 1.0;
                for i in 0..256 * tables {
                    w[b.offset + i] = (255 - (i % 256)) as f32;
                }
            }
        }
        let back = AdjustParams::from_wire(&w).unwrap().to_wire();
        assert_eq!(back, w, "{}: slot {} does not round-trip", b.path, b.offset);
        assert_ne!(
            back, base,
            "{}: perturbing slot {} changed nothing",
            b.path, b.offset
        );
    }
}

/// The JSON the glue reads. Hand-written (no serde in this crate) and
/// deterministic, so the committed file is a stable diff.
fn emit() -> String {
    let base = AdjustParams::default().to_wire();
    let mut out = Vec::new();
    for b in rows() {
        let mut o = vec![format!("\"path\":\"{}\"", b.path)];
        o.push(match b.kernel {
            Some(k) => format!("\"kernel\":\"{k}\""),
            None => "\"kernel\":null".into(),
        });
        o.push(match b.field {
            Some(f) => format!("\"field\":\"{f}\""),
            None => "\"field\":null".into(),
        });
        if let Some(c) = b.component {
            o.push(format!("\"component\":{c}"));
        }
        o.push(format!("\"offset\":{}", b.offset));
        if let Some(g) = b.gate {
            o.push(format!("\"gatedBy\":{g}"));
        }
        match b.ty {
            Ty::Number => {
                o.push("\"type\":\"number\"".into());
                o.push(format!("\"default\":{}", json_num(base[b.offset])));
            }
            Ty::Bool => {
                o.push("\"type\":\"bool\"".into());
                o.push(format!("\"default\":{}", base[b.offset] != 0.0));
            }
            Ty::Lut { tables, gate } => {
                o.push("\"type\":\"lut\"".into());
                o.push(format!("\"tables\":{tables}"));
                o.push(format!("\"gate\":{gate}"));
                o.push("\"default\":null".into());
            }
        }
        out.push(format!("    {{{}}}", o.join(",")));
    }
    let blends: Vec<String> = image_engine::stroke::blend_names()
        .iter()
        .map(|b| format!("\"{b}\""))
        .collect();
    let kernels: BTreeSet<&str> = rows().iter().filter_map(|b| b.kernel).collect();
    let kernels: Vec<String> = kernels.iter().map(|k| format!("\"{k}\"")).collect();
    format!(
        "{{\n  \"generatedBy\": \"image-engine/tests/it/object_schema.rs\",\n  \"wireLength\": {},\n  \"kernels\": [{}],\n  \"blendModes\": [{}],\n  \"adjust\": [\n{}\n  ]\n}}\n",
        wire_len(),
        kernels.join(","),
        blends.join(","),
        out.join(",\n")
    )
}

#[test]
fn the_committed_schema_is_current__feat__image_object_model() {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../glue/src/object-model/generated/image-schema.json"
    );
    let fresh = emit();
    if std::env::var("UPDATE_IMAGE_SCHEMA").as_deref() == Ok("1") {
        std::fs::create_dir_all(std::path::Path::new(path).parent().unwrap()).unwrap();
        std::fs::write(path, &fresh).unwrap();
        return;
    }
    let committed = std::fs::read_to_string(path).unwrap_or_default();
    assert!(
        committed == fresh,
        "{path} is stale — regenerate with UPDATE_IMAGE_SCHEMA=1 cargo test -p image-engine --test it object_schema"
    );
}
