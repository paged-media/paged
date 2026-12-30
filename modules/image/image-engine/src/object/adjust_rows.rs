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

//! An adjustment layer's parameters as object-model paths: one row per
//! settable value of [`AdjustParams`], with its place in the block a layer
//! is stored as (`AdjustParams::to_wire`), the kernel field it feeds and its
//! default. `tests/it/object_schema.rs` holds the rows to the kernels'
//! `ParamsLayout` and to the wire block in both directions, and writes
//! `glue/src/object-model/generated/image-schema.json` from them.

use std::sync::LazyLock;

use serde_json::Value;

use crate::ingest::AdjustParams;

/// How a row's value is typed on the object model.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum AdjustTy {
    Number,
    /// A 0 | 1 slot: a stage gate or a boolean kernel field.
    Bool,
    /// `tables` 256-entry tone tables behind a gate slot (CPU curves; no
    /// kernel).
    Lut {
        tables: usize,
        gate: usize,
    },
}

/// One row: object-model path ← wire slot(s) → kernel field component.
#[derive(Debug, Clone)]
pub struct AdjustRow {
    /// The stage, then the kernel field in camelCase (vector components
    /// indexed), so a path names its kernel field mechanically.
    pub path: String,
    /// The kernel the value feeds (`None` = the CPU curves pass).
    pub kernel: Option<&'static str>,
    /// The kernel field (`None` = a stage gate, which decides whether the
    /// kernel runs at all rather than feeding one of its fields).
    pub field: Option<&'static str>,
    /// Component of a vector field.
    pub component: Option<usize>,
    pub offset: usize,
    pub ty: AdjustTy,
    /// A value stored only while this gate slot is 1 (`posterize`,
    /// `threshold` are `Option`s on the engine side: off drops the value).
    pub gate: Option<usize>,
}

/// Offset of the extended block in the wire (16 head values + the curve LUT).
const E: usize = 16 + 256;

/// camelCase of a kernel field (`in_black` → `inBlack`).
pub fn camel(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut up = false;
    for ch in s.chars() {
        if ch == '_' {
            up = true;
        } else if up {
            out.extend(ch.to_uppercase());
            up = false;
        } else {
            out.push(ch);
        }
    }
    out
}

struct Rows(Vec<AdjustRow>);

impl Rows {
    /// Consecutive number slots from `at`, one per kernel field.
    fn numbers(
        &mut self,
        stage: &str,
        kernel: &'static str,
        at: usize,
        fields: &[&'static str],
    ) -> &mut Self {
        for (i, field) in fields.iter().enumerate() {
            self.0.push(AdjustRow {
                path: format!("{stage}.{}", camel(field)),
                kernel: Some(kernel),
                field: Some(field),
                component: None,
                offset: at + i,
                ty: AdjustTy::Number,
                gate: None,
            });
        }
        self
    }

    /// The slot that switches a stage on.
    fn enabled(&mut self, stage: &str, kernel: &'static str, at: usize) -> &mut Self {
        self.0.push(AdjustRow {
            path: format!("{stage}.enabled"),
            kernel: Some(kernel),
            field: None,
            component: None,
            offset: at,
            ty: AdjustTy::Bool,
            gate: None,
        });
        self
    }

    /// One component of a vector field, spelled `path`.
    fn lane(
        &mut self,
        path: String,
        kernel: &'static str,
        field: &'static str,
        component: usize,
        at: usize,
        ty: AdjustTy,
    ) -> &mut Self {
        self.0.push(AdjustRow {
            path,
            kernel: Some(kernel),
            field: Some(field),
            component: Some(component),
            offset: at,
            ty,
            gate: None,
        });
        self
    }

    fn curves(&mut self, path: &str, at: usize, tables: usize, gate: usize) -> &mut Self {
        self.0.push(AdjustRow {
            path: path.to_string(),
            kernel: None,
            field: None,
            component: None,
            offset: at,
            ty: AdjustTy::Lut { tables, gate },
            gate: None,
        });
        self
    }

    /// The last row's value is kept only while `gate` is 1.
    fn gated(&mut self, gate: usize) -> &mut Self {
        if let Some(r) = self.0.last_mut() {
            r.gate = Some(gate);
        }
        self
    }

    /// The last row holds a boolean kernel field, not a number.
    fn boolean(&mut self) -> &mut Self {
        if let Some(r) = self.0.last_mut() {
            r.ty = AdjustTy::Bool;
        }
        self
    }
}

fn build() -> Vec<AdjustRow> {
    let mut r = Rows(Vec::new());
    // ── the head block ──────────────────────────────────────────────
    r.numbers("exposure", "adjust.exposure", 0, &["ev"])
        .numbers(
            "brightnessContrast",
            "adjust.brightness_contrast",
            1,
            &["brightness", "contrast"],
        )
        .numbers("saturation", "adjust.saturation", 3, &["sat"])
        .numbers("whiteBalance", "adjust.white_balance", 4, &["temp", "tint"])
        .numbers(
            "levels",
            "adjust.levels",
            6,
            &["in_black", "in_white", "gamma", "out_black", "out_white"],
        )
        .numbers("gaussianBlur", "conv.gaussian_h", 11, &["sigma"])
        .numbers("unsharp", "conv.unsharp", 12, &["amount"])
        .numbers("hueRotate", "adjust.hue_rotate", 13, &["degrees"])
        .enabled("invert", "adjust.invert_rgb", 14)
        .curves("curves.composite", 16, 1, 15);
    // ── the extended block ──────────────────────────────────────────
    r.numbers("vibrance", "adjust.vibrance", E, &["vibrance"])
        .numbers(
            "colorBalance",
            "adjust.color_balance",
            E + 1,
            &[
                "sh_cr", "sh_mg", "sh_yb", "mid_cr", "mid_mg", "mid_yb", "hi_cr", "hi_mg", "hi_yb",
            ],
        )
        .enabled("blackWhite", "adjust.black_white", E + 10)
        .numbers(
            "blackWhite",
            "adjust.black_white",
            E + 11,
            &["reds", "yellows", "greens", "cyans", "blues", "magentas"],
        )
        .enabled("posterize", "adjust.posterize", E + 17)
        .numbers("posterize", "adjust.posterize", E + 18, &["levels"])
        .gated(E + 17)
        .enabled("threshold", "adjust.threshold", E + 19)
        .numbers("threshold", "adjust.threshold", E + 20, &["threshold"])
        .gated(E + 19)
        .numbers(
            "photoFilter",
            "adjust.photo_filter",
            E + 21,
            &["density", "fr", "fg", "fb", "preserve"],
        )
        .boolean()
        .numbers(
            "channelMixer",
            "adjust.channel_mixer",
            E + 26,
            &[
                "rr", "rg", "rb", "rc", "gr", "gg", "gb", "gc", "br", "bg", "bb", "bc",
            ],
        )
        .numbers(
            "levelsRgb",
            "adjust.levels_rgb",
            E + 38,
            &[
                "r_in_black",
                "r_in_white",
                "r_gamma",
                "g_in_black",
                "g_in_white",
                "g_gamma",
                "b_in_black",
                "b_in_white",
                "b_gamma",
            ],
        );
    const HS: &str = "adjust.hue_saturation";
    for c in 0..3 {
        r.lane(
            format!("hueSaturation.master[{c}]"),
            HS,
            "master",
            c,
            E + 47 + c,
            AdjustTy::Number,
        );
    }
    for range in 0..6 {
        for c in 0..3 {
            r.lane(
                format!("hueSaturation.ranges[{range}][{c}]"),
                HS,
                "ranges",
                range * 4 + c,
                E + 50 + range * 3 + c,
                AdjustTy::Number,
            );
        }
    }
    for c in 0..4 {
        let ty = if c == 0 {
            AdjustTy::Bool
        } else {
            AdjustTy::Number
        };
        r.lane(
            format!("hueSaturation.colorize[{c}]"),
            HS,
            "colorize",
            c,
            E + 68 + c,
            ty,
        );
    }
    // ── version 3: the per-channel curves ───────────────────────────
    r.curves("curves.channels", E + 73, 3, E + 72);
    r.0
}

static ROWS: LazyLock<Vec<AdjustRow>> = LazyLock::new(build);

/// Every settable parameter of an adjustment layer, in the wire's order.
pub fn rows() -> &'static [AdjustRow] {
    &ROWS
}

fn row(path: &str) -> Option<&'static AdjustRow> {
    ROWS.iter().find(|r| r.path == path)
}

/// The block of an adjustment that changes nothing.
pub fn identity() -> Vec<f32> {
    AdjustParams::default().to_wire()
}

/// `block` at the current wire length: a short stored block keeps its
/// values, the new slots take their defaults.
pub fn widen(block: &[f32]) -> Vec<f32> {
    let mut out = identity();
    let n = block.len().min(out.len());
    out[..n].copy_from_slice(&block[..n]);
    out
}

/// One path's value in a stored block (a short block reads its missing slots
/// as their defaults, as the engine does); `None` for a path it has none of.
pub fn read(block: &[f32], path: &str) -> Option<Value> {
    let r = row(path)?;
    let block = widen(block);
    Some(match r.ty {
        AdjustTy::Bool => Value::Bool(block[r.offset] != 0.0),
        AdjustTy::Number => number(block[r.offset]),
        AdjustTy::Lut { gate, .. } if block[gate] == 0.0 => Value::Null,
        AdjustTy::Lut { tables, .. } => {
            let table = |t: usize| {
                Value::Array(
                    block[r.offset + t * 256..r.offset + (t + 1) * 256]
                        .iter()
                        .map(|v| number(*v))
                        .collect(),
                )
            };
            if tables == 1 {
                table(0)
            } else {
                Value::Array((0..tables).map(table).collect())
            }
        }
    })
}

/// A stored single as JSON writes the double it widens to, a whole number
/// without a fraction.
pub(crate) fn number(v: f32) -> Value {
    let v = f64::from(v);
    if v.fract() == 0.0 && v.abs() < 9e15 {
        Value::from(v as i64)
    } else {
        Value::from(v)
    }
}

/// A JSON number that is a whole one from 0 to 255.
fn byte(v: &Value) -> Option<f32> {
    let n = v.as_f64()?;
    (n.fract() == 0.0 && (0.0..=255.0).contains(&n)).then_some(n as f32)
}

/// Write one path into a full-length block ([`widen`]); the reason when the
/// value does not fit the row.
pub fn write(block: &mut [f32], path: &str, value: &Value) -> Result<(), String> {
    let r = row(path).ok_or_else(|| format!("no adjustment parameter \"{path}\""))?;
    match r.ty {
        AdjustTy::Bool => {
            let on = value
                .as_bool()
                .ok_or_else(|| format!("{path} must be a boolean"))?;
            block[r.offset] = f32::from(u8::from(on));
        }
        AdjustTy::Number => {
            block[r.offset] = value
                .as_f64()
                .ok_or_else(|| format!("{path} must be a number"))?
                as f32;
        }
        AdjustTy::Lut { tables, gate } => {
            if value.is_null() {
                block[gate] = 0.0;
                block[r.offset..r.offset + 256 * tables].fill(0.0);
                return Ok(());
            }
            let one = [value.clone()];
            let given: &[Value] = if tables == 1 {
                &one
            } else {
                value.as_array().map_or(&[], Vec::as_slice)
            };
            if given.len() != tables {
                return Err(format!("{path} takes {tables} table(s)"));
            }
            for (t, table) in given.iter().enumerate() {
                let table = table
                    .as_array()
                    .filter(|a| a.len() == 256)
                    .ok_or_else(|| format!("{path}: each table has 256 entries"))?;
                for (i, v) in table.iter().enumerate() {
                    block[r.offset + t * 256 + i] =
                        byte(v).ok_or_else(|| format!("{path}[{t}][{i}] must be 0–255"))?;
                }
            }
            block[gate] = 1.0;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_path_reads_what_was_written_and_a_wrong_value_says_why() {
        let mut b = identity();
        assert_eq!(read(&b, "levels.inWhite"), Some(json!(1)));
        assert_eq!(read(&b, "blackWhite.enabled"), Some(json!(false)));
        assert_eq!(read(&b, "curves.composite"), Some(Value::Null));
        assert_eq!(read(&b, "levels.none"), None);
        write(&mut b, "exposure.ev", &json!(0.5)).unwrap();
        write(&mut b, "blackWhite.enabled", &json!(true)).unwrap();
        let table: Vec<u32> = (0..256).rev().collect();
        write(&mut b, "curves.composite", &json!(table)).unwrap();
        assert_eq!(read(&b, "exposure.ev"), Some(json!(0.5)));
        assert_eq!(read(&b, "blackWhite.enabled"), Some(json!(true)));
        assert_eq!(read(&b, "curves.composite"), Some(json!(table)));
        write(&mut b, "curves.composite", &Value::Null).unwrap();
        assert_eq!(read(&b, "curves.composite"), Some(Value::Null));
        let mut no = |path: &str, v: Value| write(&mut b, path, &v).unwrap_err();
        assert_eq!(
            no("exposure.sv", json!(1)),
            "no adjustment parameter \"exposure.sv\""
        );
        assert_eq!(
            no("exposure.ev", json!("1")),
            "exposure.ev must be a number"
        );
        assert_eq!(
            no("invert.enabled", json!(1)),
            "invert.enabled must be a boolean"
        );
        assert_eq!(
            no("curves.channels", json!([table])),
            "curves.channels takes 3 table(s)"
        );
        assert_eq!(
            no("curves.composite", json!([1, 2])),
            "curves.composite: each table has 256 entries"
        );
        let mut bad = vec![json!(0); 256];
        bad[3] = json!(1.5);
        assert_eq!(
            no("curves.composite", json!(bad)),
            "curves.composite[0][3] must be 0–255"
        );
    }

    #[test]
    fn a_short_stored_block_reads_its_missing_slots_as_their_defaults() {
        let short = &identity()[..272];
        assert_eq!(read(short, "channelMixer.rr"), Some(json!(1)));
        assert_eq!(widen(short), identity());
    }
}
