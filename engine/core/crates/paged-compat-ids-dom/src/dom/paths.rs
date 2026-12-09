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

//! A page item's `paths` and their `pathPoints` (engine ADR 1372): the
//! contours of paged's `framePath` (its anchors, `subpathStarts` and
//! `subpathOpen`) under InDesign's names. The door (`model.js`) maps the
//! item's own coordinates onto the document's rulers in points; this file
//! keeps InDesign's shapes: `entirePath`'s two spellings of a point, the
//! script's unit, `PathType` and a point's type read from its handles.

use boa_engine::object::builtins::JsArray;
use boa_engine::{Context, JsArgs, JsError, JsResult, JsString, JsValue};
use serde_json::{json, Value};

use super::coll::{Coll, Source};
use super::convert::{measurement, points_per, ruler_units, script_unit};
use super::doc::{host_error, reference};
use super::{class_index, dom_object, enum_arg, enum_named, received, DomRef, Target};
use crate::description::{ClassDef, MemberDef};
use crate::error::throw;
use crate::model::{self, State};

/// One point: its anchor and its two handles, in points from the rulers.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Point {
    anchor: [f64; 2],
    left: [f64; 2],
    right: [f64; 2],
}

#[derive(Debug, Clone, PartialEq)]
struct Contour {
    open: bool,
    points: Vec<Point>,
}

/// `item.paths`.
pub(crate) fn paths(ctx: &mut Context, r: &DomRef) -> JsResult<JsValue> {
    let Target::Doc { doc, address } = &r.target else {
        return Err(throw(
            ctx,
            "invalidObject",
            super::CLASSES[r.class].name,
            "paths",
            "",
        ));
    };
    super::coll::collection(
        ctx,
        Coll {
            class: class_index("Path"),
            specifier: format!("{}/path", r.specifier),
            source: Source::Paths {
                doc: *doc,
                item: address.clone(),
                path: None,
            },
        },
    )
}

fn pair(v: &Value) -> [f64; 2] {
    [
        v[0].as_f64().unwrap_or_default(),
        v[1].as_f64().unwrap_or_default(),
    ]
}

/// The item's contours now; none when it is gone.
fn contours(ctx: &mut Context, doc: u32, item: &str) -> JsResult<Vec<Contour>> {
    if model::state(ctx, doc, item)? != State::Valid {
        return Ok(Vec::new());
    }
    let v = model::call_json(ctx, "path", &[JsValue::from(doc), model::text(item)])?;
    Ok(v.as_array()
        .map(|cs| {
            cs.iter()
                .map(|c| Contour {
                    open: c["open"].as_bool().unwrap_or(false),
                    points: c["points"]
                        .as_array()
                        .map(|ps| {
                            ps.iter()
                                .map(|p| Point {
                                    anchor: pair(&p["anchor"]),
                                    left: pair(&p["left"]),
                                    right: pair(&p["right"]),
                                })
                                .collect()
                        })
                        .unwrap_or_default(),
                })
                .collect()
        })
        .unwrap_or_default())
}

fn write(
    ctx: &mut Context,
    doc: u32,
    item: &str,
    cs: &[Contour],
    class: &ClassDef,
    member: &MemberDef,
) -> JsResult<()> {
    let value: Vec<Value> = cs
        .iter()
        .map(|c| {
            json!({
                "open": c.open,
                "points": c.points.iter().map(|p| json!({
                    "anchor": p.anchor, "left": p.left, "right": p.right,
                })).collect::<Vec<_>>(),
            })
        })
        .collect();
    let value = model::json(ctx, &Value::Array(value));
    model::call(
        ctx,
        "setPath",
        &[JsValue::from(doc), model::text(item), value],
    )
    .map_err(|e| host_error(ctx, &e, class.name, member.name))?;
    Ok(())
}

/// Points per script unit across and down.
fn scale(ctx: &mut Context, doc: u32) -> JsResult<(f64, f64)> {
    Ok(match script_unit(ctx)? {
        "ruler" => {
            let (h, v) = ruler_units(ctx, doc)?;
            (points_per(h), points_per(v))
        }
        unit => (points_per(unit), points_per(unit)),
    })
}

/// The items of a path collection.
pub(crate) fn targets(
    ctx: &mut Context,
    doc: u32,
    item: &str,
    path: Option<usize>,
) -> JsResult<Vec<Target>> {
    let cs = contours(ctx, doc, item)?;
    Ok(match path {
        None => (0..cs.len())
            .map(|i| Target::Path {
                doc,
                item: item.to_string(),
                path: i,
                point: None,
            })
            .collect(),
        Some(p) => (0..cs.get(p).map_or(0, |c| c.points.len()))
            .map(|k| Target::Path {
                doc,
                item: item.to_string(),
                path: p,
                point: Some(k),
            })
            .collect(),
    })
}

/// Whether a path or a point is there.
pub(crate) fn is_valid(ctx: &mut Context, t: &Target) -> JsResult<bool> {
    let Target::Path {
        doc,
        item,
        path,
        point,
    } = t
    else {
        return Ok(false);
    };
    let cs = contours(ctx, *doc, item)?;
    Ok(match (cs.get(*path), point) {
        (Some(_), None) => true,
        (Some(c), Some(k)) => *k < c.points.len(),
        _ => false,
    })
}

/// A live path's or point's place: the document, the item, the path's
/// index, the point's, and the item's contours.
type Place = (u32, String, usize, Option<usize>, Vec<Contour>);

/// The path's or point's place, or InDesign's error for one that is gone.
fn live(ctx: &mut Context, r: &DomRef, member: &str) -> JsResult<Place> {
    let class = super::CLASSES[r.class].name;
    let Target::Path {
        doc,
        item,
        path,
        point,
    } = &r.target
    else {
        return Err(throw(ctx, "invalidObject", class, member, ""));
    };
    let state = model::state(ctx, *doc, item)?;
    if state == State::Closed {
        return Err(throw(ctx, "invalidObject", class, member, ""));
    }
    let cs = contours(ctx, *doc, item)?;
    let there = match (cs.get(*path), point) {
        (Some(_), None) => true,
        (Some(c), Some(k)) => *k < c.points.len(),
        _ => false,
    };
    if !there {
        return Err(throw(ctx, "removedObject", class, member, ""));
    }
    Ok((*doc, item.clone(), *path, *point, cs))
}

fn path_object(ctx: &mut Context, r: &DomRef, path: usize) -> JsResult<JsValue> {
    let Target::Path { doc, item, .. } = &r.target else {
        return Ok(JsValue::undefined());
    };
    let spec = r
        .specifier
        .rsplit_once("/path-point")
        .map_or(r.specifier.as_str(), |(s, _)| s);
    Ok(dom_object(
        ctx,
        DomRef {
            class: class_index("Path"),
            specifier: spec.to_string(),
            target: Target::Path {
                doc: *doc,
                item: item.clone(),
                path,
                point: None,
            },
        },
    )?
    .into())
}

/// A point as a script reads it, in its unit: `[x, y]`.
fn xy(ctx: &mut Context, p: [f64; 2], (h, v): (f64, f64)) -> JsValue {
    JsArray::from_iter([JsValue::from(p[0] / h), JsValue::from(p[1] / v)], ctx).into()
}

fn plain(p: &Point) -> bool {
    p.left == p.anchor && p.right == p.anchor
}

/// A point's type from its handles: none is PLAIN, on one line through the
/// anchor SMOOTH, at an angle CORNER.
fn point_type(p: &Point) -> &'static str {
    const EPS: f64 = 1e-6;
    let l = [p.left[0] - p.anchor[0], p.left[1] - p.anchor[1]];
    let r = [p.right[0] - p.anchor[0], p.right[1] - p.anchor[1]];
    let (ll, rl) = (l[0].hypot(l[1]), r[0].hypot(r[1]));
    if ll < EPS && rl < EPS {
        return "PLAIN";
    }
    if ll < EPS || rl < EPS {
        return "CORNER";
    }
    let cross = (l[0] * r[1] - l[1] * r[0]) / (ll * rl);
    let dot = (l[0] * r[0] + l[1] * r[1]) / (ll * rl);
    if cross.abs() < 1e-4 && dot < 0.0 {
        "SMOOTH"
    } else {
        "CORNER"
    }
}

fn entire_path(ctx: &mut Context, c: &Contour, s: (f64, f64)) -> JsValue {
    let mut out = Vec::with_capacity(c.points.len());
    for p in &c.points {
        if plain(p) {
            out.push(xy(ctx, p.anchor, s));
        } else {
            let triple = [
                xy(ctx, p.left, s),
                xy(ctx, p.anchor, s),
                xy(ctx, p.right, s),
            ];
            out.push(JsArray::from_iter(triple, ctx).into());
        }
    }
    JsArray::from_iter(out, ctx).into()
}

/// A member of a path or a point.
pub(crate) fn get(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &MemberDef,
) -> JsResult<JsValue> {
    let (doc, item, path, point, cs) = live(ctx, r, member.name)?;
    let s = scale(ctx, doc)?;
    let c = &cs[path];
    match (point, member.name) {
        (None, "entirePath") => Ok(entire_path(ctx, c, s)),
        (None, "pathType") => Ok(enum_named(
            ctx,
            "PathType",
            if c.open { "OPEN_PATH" } else { "CLOSED_PATH" },
        )
        .map_or(JsValue::undefined(), Into::into)),
        (None, "pathPoints") => super::coll::collection(
            ctx,
            Coll {
                class: class_index("PathPoint"),
                specifier: format!("{}/path-point", r.specifier),
                source: Source::Paths {
                    doc,
                    item,
                    path: Some(path),
                },
            },
        ),
        (None, "index") => Ok(JsValue::from(path as u32)),
        (None, "parent") => reference(ctx, doc, &item),
        (Some(k), name) => {
            let p = c.points[k];
            match name {
                "anchor" => Ok(xy(ctx, p.anchor, s)),
                "leftDirection" => Ok(xy(ctx, p.left, s)),
                "rightDirection" => Ok(xy(ctx, p.right, s)),
                "pointType" => Ok(enum_named(ctx, "PointType", point_type(&p))
                    .map_or(JsValue::undefined(), Into::into)),
                "index" => Ok(JsValue::from(k as u32)),
                "parent" => path_object(ctx, r, path),
                "properties" => properties(
                    ctx,
                    r,
                    class,
                    &[
                        "anchor",
                        "index",
                        "leftDirection",
                        "parent",
                        "pointType",
                        "rightDirection",
                    ],
                ),
                _ => Err(super::not_run(ctx, class, member, member.bind)),
            }
        }
        (None, "properties") => properties(
            ctx,
            r,
            class,
            &["entirePath", "index", "parent", "pathType"],
        ),
        _ => Err(super::not_run(ctx, class, member, member.bind)),
    }
}

fn properties(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    names: &[&str],
) -> JsResult<JsValue> {
    let out = boa_engine::object::ObjectInitializer::new(ctx).build();
    for name in names {
        let Some(m) = class.members.iter().find(|m| m.name == *name) else {
            continue;
        };
        let v = get(ctx, r, class, m)?;
        out.set(JsString::from(*name), v, true, ctx)?;
    }
    Ok(out.into())
}

/// A point a script wrote, in points: `[x, y]`, numbers or measurements.
fn read_xy(ctx: &mut Context, value: &JsValue, (h, v): (f64, f64)) -> JsResult<Option<[f64; 2]>> {
    let Some(obj) = value.as_object().filter(|o| o.is_array()) else {
        return Ok(None);
    };
    let a = JsArray::from_object(obj)?;
    if a.length(ctx)? != 2 {
        return Ok(None);
    }
    let mut out = [0.0; 2];
    for (i, per) in [(0usize, h), (1usize, v)] {
        let x = a.get(i as u64, ctx)?;
        out[i] = if let Some(n) = x.as_number() {
            n * per
        } else if let Some(s) = x.as_string() {
            match measurement(&s.to_std_string_escaped(), unit_of(per)) {
                Some(pt) => pt,
                None => return Ok(None),
            }
        } else {
            return Ok(None);
        };
    }
    Ok(Some(out))
}

/// The paged unit `per` points are, for a bare number in a measurement.
fn unit_of(per: f64) -> &'static str {
    paged_script::object_model::UNITS
        .iter()
        .find(|(_, pt)| (*pt - per).abs() < 1e-9)
        .map_or("pt", |(u, _)| u)
}

fn bad_value(
    ctx: &mut Context,
    class: &ClassDef,
    member: &MemberDef,
    value: &JsValue,
    wanted: &str,
) -> JsError {
    match received(ctx, value) {
        Ok(got) => throw(
            ctx,
            "invalidValue",
            class.name,
            member.name,
            &format!("{wanted}, but received {got}."),
        ),
        Err(e) => e,
    }
}

const ENTIRE: &str = "Array of Arrays of 2 Units or Arrays of 3 Arrays of 2 Units";

/// `entirePath` a script wrote: each point `[x, y]` or `[left, anchor,
/// right]`.
fn read_entire(
    ctx: &mut Context,
    value: &JsValue,
    s: (f64, f64),
    class: &ClassDef,
    member: &MemberDef,
) -> JsResult<Vec<Point>> {
    let bad = |ctx: &mut Context| bad_value(ctx, class, member, value, ENTIRE);
    let Some(obj) = value.as_object().filter(|o| o.is_array()) else {
        return Err(bad(ctx));
    };
    let list = JsArray::from_object(obj)?;
    let n = list.length(ctx)?;
    let mut out = Vec::with_capacity(n as usize);
    for i in 0..n {
        let p = list.get(i, ctx)?;
        if let Some(a) = read_xy(ctx, &p, s)? {
            out.push(Point {
                anchor: a,
                left: a,
                right: a,
            });
            continue;
        }
        let Some(o) = p.as_object().filter(|o| o.is_array()) else {
            return Err(bad(ctx));
        };
        let t = JsArray::from_object(o)?;
        if t.length(ctx)? != 3 {
            return Err(bad(ctx));
        }
        let (l, a, r) = (t.get(0, ctx)?, t.get(1, ctx)?, t.get(2, ctx)?);
        match (
            read_xy(ctx, &l, s)?,
            read_xy(ctx, &a, s)?,
            read_xy(ctx, &r, s)?,
        ) {
            (Some(left), Some(anchor), Some(right)) => out.push(Point {
                anchor,
                left,
                right,
            }),
            _ => return Err(bad(ctx)),
        }
    }
    Ok(out)
}

/// Write a member of a path or a point.
pub(crate) fn set(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &MemberDef,
    value: &JsValue,
) -> JsResult<()> {
    if member.name == "properties" {
        return set_properties(ctx, r, class, value);
    }
    let (doc, item, path, point, mut cs) = live(ctx, r, member.name)?;
    let s = scale(ctx, doc)?;
    match (point, member.name) {
        (None, "entirePath") => {
            cs[path].points = read_entire(ctx, value, s, class, member)?;
        }
        (None, "pathType") => {
            let Some(t) = enum_arg(value, "PathType") else {
                return Err(bad_value(ctx, class, member, value, "PathType enumerator"));
            };
            cs[path].open = t == "OPEN_PATH";
        }
        (Some(k), "anchor" | "leftDirection" | "rightDirection") => {
            let Some(at) = read_xy(ctx, value, s)? else {
                return Err(bad_value(ctx, class, member, value, "Array of 2 Units"));
            };
            let p = &mut cs[path].points[k];
            match member.name {
                // The handles move with their anchor.
                "anchor" => {
                    let (dx, dy) = (at[0] - p.anchor[0], at[1] - p.anchor[1]);
                    p.left = [p.left[0] + dx, p.left[1] + dy];
                    p.right = [p.right[0] + dx, p.right[1] + dy];
                    p.anchor = at;
                }
                // A smooth point stays smooth: the other handle turns to
                // stay on the line, its length kept (observed, InDesign
                // 20.0.1).
                handle => {
                    let smooth = point_type(p) == "SMOOTH";
                    let (set, other) = if handle == "leftDirection" {
                        (&mut p.left, &mut p.right)
                    } else {
                        (&mut p.right, &mut p.left)
                    };
                    *set = at;
                    let d = [at[0] - p.anchor[0], at[1] - p.anchor[1]];
                    let len = d[0].hypot(d[1]);
                    let keep = (other[0] - p.anchor[0]).hypot(other[1] - p.anchor[1]);
                    if smooth && len > 1e-9 && keep > 1e-9 {
                        *other = [
                            p.anchor[0] - d[0] / len * keep,
                            p.anchor[1] - d[1] / len * keep,
                        ];
                    }
                }
            }
        }
        (Some(k), "pointType") => {
            let Some(t) = enum_arg(value, "PointType") else {
                return Err(bad_value(ctx, class, member, value, "PointType enumerator"));
            };
            match t {
                "PLAIN" => {
                    let p = &mut cs[path].points[k];
                    p.left = p.anchor;
                    p.right = p.anchor;
                }
                "SMOOTH" => smooth(&mut cs[path], k),
                // paged reads a point's type from its handles: a corner
                // with handles of its own is drawn by setting them.
                _ => {
                    return Err(crate::es::unsupported(
                        ctx,
                        &format!("{}.{}", class.name, member.name),
                        "paged reads a point's type from its handles: set leftDirection and rightDirection",
                    ))
                }
            }
        }
        _ => return Err(throw(ctx, "readOnly", class.name, member.name, "")),
    }
    write(ctx, doc, &item, &cs, class, member)
}

/// A point made smooth: its handles along the line between its neighbours,
/// a third of the way to each (an open path's end stays as it is).
fn smooth(c: &mut Contour, k: usize) {
    let n = c.points.len();
    let prev = if k > 0 {
        Some(c.points[k - 1].anchor)
    } else if !c.open && n > 2 {
        Some(c.points[n - 1].anchor)
    } else {
        None
    };
    let next = if k + 1 < n {
        Some(c.points[k + 1].anchor)
    } else if !c.open && n > 2 {
        Some(c.points[0].anchor)
    } else {
        None
    };
    let (Some(a), Some(b)) = (prev, next) else {
        return;
    };
    let p = &mut c.points[k];
    let d = [b[0] - a[0], b[1] - a[1]];
    let len = d[0].hypot(d[1]);
    if len < 1e-9 {
        return;
    }
    let u = [d[0] / len, d[1] / len];
    let back = (p.anchor[0] - a[0]).hypot(p.anchor[1] - a[1]) / 3.0;
    let ahead = (b[0] - p.anchor[0]).hypot(b[1] - p.anchor[1]) / 3.0;
    p.left = [p.anchor[0] - u[0] * back, p.anchor[1] - u[1] * back];
    p.right = [p.anchor[0] + u[0] * ahead, p.anchor[1] + u[1] * ahead];
}

fn set_properties(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    value: &JsValue,
) -> JsResult<()> {
    let Some(obj) = value.as_object() else {
        return Ok(());
    };
    // The points first, then what reads them.
    let order: &[&str] = if matches!(r.target, Target::Path { point: None, .. }) {
        &["entirePath", "pathType"]
    } else {
        &["anchor", "leftDirection", "rightDirection", "pointType"]
    };
    for name in order {
        let key = JsString::from(*name);
        if !obj.has_property(key.clone(), ctx)? {
            continue;
        }
        let v = obj.get(key, ctx)?;
        let Some(m) = class.members.iter().find(|m| m.name == *name) else {
            continue;
        };
        set(ctx, r, class, m, &v)?;
    }
    Ok(())
}

/// `path.remove()`, `pathPoint.remove()`.
pub(crate) fn remove(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &MemberDef,
) -> JsResult<JsValue> {
    let (doc, item, path, point, mut cs) = live(ctx, r, member.name)?;
    match point {
        None => {
            cs.remove(path);
        }
        Some(k) => {
            cs[path].points.remove(k);
            if cs[path].points.is_empty() {
                cs.remove(path);
            }
        }
    }
    if cs.is_empty() {
        model::invoke(ctx, doc, &item, "delete", &[], None)
            .map_err(|e| host_error(ctx, &e, class.name, member.name))?;
        return Ok(JsValue::undefined());
    }
    write(ctx, doc, &item, &cs, class, member)?;
    Ok(JsValue::undefined())
}

/// `paths.add(properties)`, `pathPoints.add(properties)`: a contour or a
/// point at the end, its properties written after.
pub(crate) fn add(ctx: &mut Context, c: &Coll, args: &[JsValue]) -> JsResult<JsValue> {
    let Source::Paths { doc, item, path } = &c.source else {
        return Ok(JsValue::undefined());
    };
    let (doc, item, path) = (*doc, item.clone(), *path);
    let class = &super::CLASSES[c.class];
    let member = class
        .members
        .iter()
        .find(|m| m.name == "properties")
        .expect("paths and points have properties");
    if model::state(ctx, doc, &item)? != State::Valid {
        return Err(throw(ctx, "invalidObject", class.name, "add", ""));
    }
    let mut cs = contours(ctx, doc, &item)?;
    let props = args.get_or_undefined(0).clone();
    let s = scale(ctx, doc)?;
    let target = match path {
        None => {
            // A new contour needs its points: from `entirePath`, or the
            // last contour's first point.
            let given = match props.as_object() {
                Some(o) if o.has_property(JsString::from("entirePath"), ctx)? => {
                    let v = o.get(JsString::from("entirePath"), ctx)?;
                    let m = class
                        .members
                        .iter()
                        .find(|m| m.name == "entirePath")
                        .expect("a path has entirePath");
                    read_entire(ctx, &v, s, class, m)?
                }
                _ => Vec::new(),
            };
            // A path added is open (observed, InDesign 20.0.1).
            cs.push(Contour {
                open: true,
                points: given,
            });
            Target::Path {
                doc,
                item: item.clone(),
                path: cs.len() - 1,
                point: None,
            }
        }
        Some(p) => {
            let Some(contour) = cs.get_mut(p) else {
                return Err(throw(ctx, "removedObject", class.name, "add", ""));
            };
            let at = match props.as_object() {
                Some(o) if o.has_property(JsString::from("anchor"), ctx)? => {
                    let v = o.get(JsString::from("anchor"), ctx)?;
                    read_xy(ctx, &v, s)?
                }
                _ => None,
            };
            let at = at
                .or_else(|| contour.points.last().map(|q| q.anchor))
                .unwrap_or([0.0, 0.0]);
            contour.points.push(Point {
                anchor: at,
                left: at,
                right: at,
            });
            Target::Path {
                doc,
                item: item.clone(),
                path: p,
                point: Some(contour.points.len() - 1),
            }
        }
    };
    write(ctx, doc, &item, &cs, class, member)?;
    let index = match &target {
        Target::Path { point: Some(k), .. } => *k,
        Target::Path { path, .. } => *path,
        _ => 0,
    };
    let obj = dom_object(
        ctx,
        DomRef {
            class: c.class,
            specifier: format!("{}[{index}]", c.specifier),
            target,
        },
    )?;
    let r = super::dom_ref_of(&obj.clone().into(), ctx).expect("a path object");
    if props.is_object() {
        set_properties(ctx, &r, class, &props)?;
    }
    Ok(obj.into())
}
