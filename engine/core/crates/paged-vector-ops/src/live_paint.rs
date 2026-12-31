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
//! Live paint: which gaps count as closed, and what became of the painted
//! regions and edges when the paths changed.
//!
//! A face's id is the list of paths over it and its number among the faces
//! with the same list, and an edge's id is much the same, so an edit can
//! renumber, split or join them. An update compares the paint on the page
//! with the faces and edges there are now: with one successor the paint moves
//! to it; a split region, or two colours in one region, is a question, and
//! its paint stays until it is answered; with no successor the paint is lost.

use std::collections::{BTreeMap, HashMap, HashSet};

use crate::locate::{line_length, nearest_on_line};
use crate::path::{box_of, dist, flatten, in_rings, lerp, rings, Table};
use crate::P;

/// A region of the arrangement.
#[derive(Clone, Debug)]
pub struct Face {
    pub id: String,
    pub table: Table,
    /// The gaps that open it.
    pub gaps: Vec<String>,
}

/// The part of a path between two places where paths meet.
#[derive(Clone, Debug)]
pub struct Edge {
    pub id: String,
    /// The paths that draw it.
    pub inputs: Vec<usize>,
    /// Whether a path draws it, or only the segment that closes one.
    pub drawn: bool,
    pub table: Table,
}

/// Where a path is open and nothing closes it.
#[derive(Clone, Debug)]
pub struct Gap {
    pub id: String,
    pub input: usize,
    pub subpath: usize,
    pub from: P,
    pub to: P,
    /// Which of the two ends meets no other path.
    pub dangling: [bool; 2],
}

/// How a gap closes.
#[derive(Clone, Debug, PartialEq)]
pub enum Closure {
    /// Its path's two ends are joined.
    Join,
    /// Its loose ends move onto the path they stop short of; none for an end
    /// that meets one already.
    Reach([Option<P>; 2]),
}

impl Edge {
    fn line(&self) -> Vec<P> {
        let closed = self.table.open.first() == Some(&false);
        flatten(&self.table.nodes, closed, FINE)
    }
}

/// Points to a curved segment of an edge: a part of it is to lie on the whole
/// within [`ON_EDGE`].
const FINE: usize = 24;

/// How `gap` closes within `size`: the open path's two ends are that near each
/// other, or each loose one is that near another path. None when it is wider.
pub fn closure(gap: &Gap, edges: &[Edge], size: f64) -> Option<Closure> {
    if size <= 0.0 {
        return None;
    }
    if dist(gap.from, gap.to) <= size {
        return Some(Closure::Join);
    }
    let others = edges
        .iter()
        .filter(|e| e.drawn && e.inputs.iter().any(|i| *i != gap.input));
    let others: Vec<Vec<P>> = others.map(Edge::line).collect();
    let reach = |p: P| {
        let near = others.iter().filter_map(|line| nearest_on_line(p, line));
        let near = near.min_by(|a, b| a.1.total_cmp(&b.1))?;
        (near.1 <= size).then_some(near.0)
    };
    let mut to = [None, None];
    for (i, end) in [gap.from, gap.to].into_iter().enumerate() {
        if gap.dangling[i] {
            to[i] = Some(reach(end)?);
        }
    }
    Some(Closure::Reach(to))
}

/// How each of `gaps` closes, one after the other: an end that moved is met
/// where it is then, so two loose ends that face each other meet at one of
/// them instead of changing places.
pub fn closures(gaps: &[&Gap], edges: &[Edge], size: f64) -> Vec<Option<Closure>> {
    /// Closer than this, an end is there already.
    const THERE: f64 = 1e-6;
    let mut edges = edges.to_vec();
    let closed = gaps.iter().map(|gap| {
        let mut how = closure(gap, &edges, size);
        if let Some(Closure::Reach(to)) = &mut how {
            for (end, to) in [gap.from, gap.to].into_iter().zip(to) {
                *to = to.filter(|to| dist(end, *to) > THERE);
                let Some([x, y]) = *to else { continue };
                let own = edges.iter_mut().filter(|e| e.inputs.contains(&gap.input));
                let nodes = own.flat_map(|e| &mut e.table.nodes);
                for node in nodes.filter(|n| dist(n.anchor, end) <= THERE) {
                    for p in [&mut node.anchor, &mut node.left, &mut node.right] {
                        *p = [p[0] + x - end[0], p[1] + y - end[1]];
                    }
                }
            }
        }
        how
    });
    closed.collect()
}

/// The drawn edge nearest `p`, when it is within `reach`.
pub fn nearest_edge(edges: &[Edge], p: P, reach: f64) -> Option<&Edge> {
    let drawn = edges.iter().filter(|e| e.drawn);
    let near = drawn.filter_map(|e| Some((e, nearest_on_line(p, &e.line())?.1)));
    let (edge, away) = near.min_by(|a, b| a.1.total_cmp(&b.1))?;
    (away <= reach).then_some(edge)
}

/// The paint of a face or an edge: its id, and a swatch or none.
#[derive(Clone, Debug, PartialEq)]
pub struct Paint {
    pub id: String,
    pub swatch: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Target {
    Face,
    Edge,
}

/// Something only a person can decide about an edited group.
#[derive(Clone, Debug, PartialEq)]
pub struct Question {
    /// The answer is given under it.
    pub id: String,
    /// Two colours in one region; else one region in parts.
    pub merged: bool,
    pub target: Target,
    pub from: Vec<String>,
    pub to: Vec<String>,
    pub paints: Vec<Option<String>>,
}

/// By question: `all` (paint every part), `none`, or, for joined regions, the
/// swatch to keep.
pub type Answers = HashMap<String, String>;

/// What happens to the paint there was, by the place of a record in the list.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Succession {
    /// What is to be painted now, and the record it comes from.
    pub next: Vec<(usize, Paint)>,
    /// Records a question is open on: left as they are.
    pub waiting: Vec<usize>,
    pub lost: Vec<usize>,
    pub questions: Vec<Question>,
}

/// Turns "record, and what it became" into what happens to each.
fn settle(target: Target, was: &[Paint], became: &[Vec<String>], answers: &Answers) -> Succession {
    let word = match target {
        Target::Face => "face",
        Target::Edge => "edge",
    };
    // In the order the new ids are first named.
    let mut claims: Vec<(&String, Vec<usize>)> = Vec::new();
    for (i, to) in became.iter().enumerate() {
        for id in to {
            match claims.iter_mut().find(|(of, _)| *of == id) {
                Some((_, by)) => by.push(i),
                None => claims.push((id, vec![i])),
            }
        }
    }
    let mut out = Succession::default();
    let mut waiting: HashSet<usize> = HashSet::new();
    let mut chosen: HashMap<&String, Option<String>> = HashMap::new();
    for (id, by) in &claims {
        let mut paints: Vec<Option<String>> = Vec::new();
        for i in by {
            if !paints.contains(&was[*i].swatch) {
                paints.push(was[*i].swatch.clone());
            }
        }
        if paints.len() < 2 {
            continue;
        }
        let from: Vec<String> = by.iter().map(|i| was[*i].id.clone()).collect();
        let question = format!("merged:{word}:{}", from.join("+"));
        match answers.get(&question).map(String::as_str) {
            None => {
                waiting.extend(by);
                out.questions.push(Question {
                    id: question,
                    merged: true,
                    target,
                    from,
                    to: vec![(*id).clone()],
                    paints,
                });
            }
            Some("none") => drop(chosen.insert(id, None)),
            Some(swatch) => drop(chosen.insert(id, Some(swatch.to_string()))),
        }
    }
    let mut dropped: HashSet<usize> = HashSet::new();
    for (i, to) in became.iter().enumerate() {
        if to.len() < 2 || waiting.contains(&i) {
            continue;
        }
        let question = format!("split:{word}:{}", was[i].id);
        match answers.get(&question).map(String::as_str) {
            None => {
                waiting.insert(i);
                out.questions.push(Question {
                    id: question,
                    merged: false,
                    target,
                    from: vec![was[i].id.clone()],
                    to: to.clone(),
                    paints: vec![was[i].swatch.clone()],
                });
            }
            Some("none") => drop(dropped.insert(i)),
            Some(_) => {}
        }
    }
    // An id a waiting record holds cannot be given to another one.
    loop {
        let held: Vec<&String> = waiting.iter().map(|i| &was[*i].id).collect();
        let more = (0..was.len())
            .find(|i| !waiting.contains(i) && became[*i].iter().any(|id| held.contains(&id)));
        match more {
            Some(i) => drop(waiting.insert(i)),
            None => break,
        }
    }
    for (i, to) in became.iter().enumerate() {
        if waiting.contains(&i) {
            out.waiting.push(i);
            continue;
        }
        if dropped.contains(&i) {
            continue;
        }
        if to.is_empty() {
            out.lost.push(i);
        }
        for id in to {
            let swatch = match chosen.get(id) {
                Some(None) => continue,
                Some(chosen) => chosen.clone(),
                None => was[i].swatch.clone(),
            };
            if !out.next.iter().any(|(_, p)| p.id == *id) {
                let id = id.clone();
                out.next.push((i, Paint { id, swatch }));
            }
        }
    }
    out
}

/// The paths a face is under, or an edge is drawn by.
fn head(id: &str, end: char) -> &str {
    id.split(end).next().unwrap_or(id)
}

/// Points spread over the inside of a closed outline.
fn inside(table: &Table, rings: &[Vec<P>]) -> Vec<P> {
    let points = table.nodes.iter().flat_map(|n| [n.anchor, n.left, n.right]);
    let Some([top, left, bottom, right]) = box_of(points) else {
        return Vec::new();
    };
    let spread = |n: usize| {
        let at =
            move |k: usize, from: f64, to: f64| from + (k as f64 + 0.5) * (to - from) / n as f64;
        let grid = (0..n * n).map(|k| [at(k / n, left, right), at(k % n, top, bottom)]);
        grid.filter(|p| in_rings(*p, rings)).collect::<Vec<P>>()
    };
    let few = spread(16);
    if few.len() >= 12 {
        few
    } else {
        spread(64)
    }
}

/// A share of a region too small to be a part of it.
const SLIVER: f64 = 0.05;

/// The share of `points` that are in `rings`.
fn share(points: &[P], rings: &[Vec<P>]) -> f64 {
    let hits = points.iter().filter(|p| in_rings(**p, rings)).count();
    hits as f64 / points.len().max(1) as f64
}

/// What became of painted faces. `before` has the outline of each on the
/// page; one with none is followed by its id alone. Nothing can be painted in
/// a face `opened` has.
pub fn faces_after(
    was: &[Paint],
    before: &HashMap<String, Table>,
    faces: &[Face],
    opened: &HashSet<String>,
    answers: &Answers,
) -> Succession {
    let follow = |id: &String| -> Vec<String> {
        let present = faces.iter().any(|f| f.id == *id);
        let by_id = || present.then(|| id.clone()).into_iter().collect::<Vec<_>>();
        let same: Vec<&Face> = faces
            .iter()
            .filter(|f| head(&f.id, '#') == head(id, '#'))
            .collect();
        if same.len() == 1 && present {
            return by_id();
        }
        let Some(old) = before.get(id) else {
            return by_id();
        };
        let old_rings = rings(old);
        let points = inside(old, &old_rings);
        if points.is_empty() {
            return by_id();
        }
        // How much of the old face is in `f`, and how much of `f` in it.
        let shares = |f: &Face| {
            let now = rings(&f.table);
            let of = inside(&f.table, &now);
            (share(&points, &now), share(&of, &old_rings))
        };
        if !same.is_empty() {
            let part = |f: &&&Face| {
                let (kept, covered) = shares(f);
                kept >= SLIVER || covered >= 0.5
            };
            let to: Vec<String> = same.iter().filter(part).map(|f| f.id.clone()).collect();
            return if to.is_empty() { by_id() } else { to };
        }
        // No face is under the same paths any more: the one that took its
        // place, if there is one and nobody painted it.
        let took = |f: &&Face| {
            let (kept, covered) = shares(f);
            kept >= 0.5 && covered >= 0.5 && !was.iter().any(|p| p.id == f.id)
        };
        faces.iter().filter(took).map(|f| f.id.clone()).collect()
    };
    let shut = |ids: Vec<String>| ids.into_iter().filter(|id| !opened.contains(id)).collect();
    let became: Vec<Vec<String>> = was.iter().map(|p| shut(follow(&p.id))).collect();
    settle(Target::Face, was, &became, answers)
}

/// How near a point is to be on an edge.
const ON_EDGE: f64 = 0.25;

/// `n` points spread evenly along a line, its ends left out.
fn spread_along(line: &[P], n: usize) -> Vec<P> {
    let total = line_length(line);
    let at = |mut left: f64| {
        line.windows(2).find_map(|w| {
            let length = dist(w[0], w[1]);
            if left <= length && length > 0.0 {
                return Some(lerp(w[0], w[1], left / length));
            }
            left -= length;
            None
        })
    };
    let steps = (1..=n).map(|k| total * k as f64 / (n + 1) as f64);
    steps.filter_map(at).collect()
}

/// How many drawn edges the paths of `id` have.
pub fn edges_alike(edges: &[Edge], id: &str) -> usize {
    let alike = |e: &&Edge| e.drawn && head(&e.id, '~') == head(id, '~');
    edges.iter().filter(alike).count()
}

/// What became of painted edges. `before` has the path of each on the page,
/// `of` how many edges its paths had when it was painted.
pub fn edges_after(
    was: &[Paint],
    before: &HashMap<String, Table>,
    of: &[Option<usize>],
    edges: &[Edge],
    answers: &Answers,
) -> Succession {
    let drawn: Vec<(&Edge, Vec<P>)> = edges
        .iter()
        .filter(|e| e.drawn)
        .map(|e| (e, e.line()))
        .collect();
    let on = |p: P, line: &[P]| nearest_on_line(p, line).is_some_and(|near| near.1 <= ON_EDGE);
    let follow = |i: usize| -> Vec<String> {
        let id = &was[i].id;
        let drawers: Vec<&str> = head(id, '~').split('-').collect();
        if let Some(table) = before.get(id).filter(|t| t.nodes.len() > 1) {
            let closed = table.open.first() == Some(&false);
            let line = flatten(&table.nodes, closed, FINE);
            let by_same = |e: &Edge| {
                let mut inputs = e.inputs.iter();
                inputs.any(|i| drawers.contains(&i.to_string().as_str()))
            };
            let near: Vec<_> = drawn.iter().filter(|(e, _)| by_same(e)).collect();
            let samples = spread_along(&line, 25);
            let mut hits: BTreeMap<usize, usize> = BTreeMap::new();
            for p in &samples {
                if let Some(hit) = near.iter().position(|(_, line)| on(*p, line)) {
                    *hits.entry(hit).or_default() += 1;
                }
            }
            // It is still where it was: the edges it lies on, and the short
            // ones that lie on it.
            let found: usize = hits.values().sum();
            if !samples.is_empty() && found as f64 / samples.len() as f64 >= 0.6 {
                let part = |(at, (_, own)): &(usize, &&(&Edge, Vec<P>))| {
                    let middle = spread_along(own, 1);
                    hits.get(at).is_some_and(|n| *n > 1)
                        || middle.first().is_some_and(|p| on(*p, &line))
                };
                let parts = near.iter().enumerate().filter(part);
                return parts.map(|(_, (e, _))| e.id.clone()).collect();
            }
        }
        // Its path moved: the id holds while the path has as many edges.
        let there = drawn.iter().any(|(e, _)| e.id == *id);
        let as_many = of[i].is_none_or(|n| n == edges_alike(edges, id));
        (there && as_many).then(|| id.clone()).into_iter().collect()
    };
    let became: Vec<Vec<String>> = (0..was.len()).map(follow).collect();
    settle(Target::Edge, was, &became, answers)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::path::Node;

    fn shape(x: f64, y: f64, w: f64, h: f64) -> Table {
        Table::of_box([y, x, y + h, x + w])
    }

    fn face(id: &str, table: Table) -> Face {
        Face {
            id: id.into(),
            table,
            gaps: Vec::new(),
        }
    }

    fn line(points: &[P]) -> Table {
        Table::of_run(points.iter().map(|p| Node::corner(*p)).collect(), true)
    }

    fn edge(id: &str, points: &[P]) -> Edge {
        let inputs = head(id, '~').split('-');
        Edge {
            id: id.into(),
            inputs: inputs.filter_map(|i| i.parse().ok()).collect(),
            drawn: true,
            table: line(points),
        }
    }

    fn paint(id: &str, swatch: &str) -> Paint {
        Paint {
            id: id.into(),
            swatch: Some(swatch.into()),
        }
    }

    fn after(
        was: &[Paint],
        before: &[(&str, Table)],
        faces: &[Face],
        answers: &[(&str, &str)],
    ) -> Succession {
        let before = before.iter().map(|(id, t)| (id.to_string(), t.clone()));
        let opened = HashSet::new();
        faces_after(was, &before.collect(), faces, &opened, &said(answers))
    }

    fn said(answers: &[(&str, &str)]) -> Answers {
        let own = answers.iter().map(|(q, a)| (q.to_string(), a.to_string()));
        own.collect()
    }

    fn painted(of: &Succession) -> Vec<(&str, &str)> {
        let of = of.next.iter().map(|(_, p)| p);
        of.map(|p| (p.id.as_str(), p.swatch.as_deref().unwrap_or("none")))
            .collect()
    }

    #[test]
    fn a_face_alone_under_its_paths_is_told_by_its_id() {
        let moved = [face("0#0", shape(500.0, 500.0, 10.0, 10.0))];
        let out = after(&[paint("0#0", "red")], &[], &moved, &[]);
        assert_eq!(painted(&out), [("0#0", "red")]);
        assert!(out.lost.is_empty() && out.questions.is_empty());
        let opened = HashSet::from(["0#0".to_string()]);
        let red = [paint("0#0", "red")];
        let out = faces_after(&red, &HashMap::new(), &moved, &opened, &said(&[]));
        assert_eq!(out.lost, [0], "an open face takes no paint");
    }

    #[test]
    fn renumbered_faces_keep_their_own_paint() {
        let (left, right) = (shape(0.0, 0.0, 10.0, 10.0), shape(50.0, 0.0, 10.0, 10.0));
        let out = after(
            &[paint("0#0", "red"), paint("0#1", "blue")],
            &[("0#0", left.clone()), ("0#1", right.clone())],
            &[face("0#0", right), face("0#1", left)],
            &[],
        );
        assert_eq!(painted(&out), [("0#1", "red"), ("0#0", "blue")]);
        assert!(out.questions.is_empty());
    }

    #[test]
    fn a_split_face_waits_for_an_answer_and_takes_it() {
        let was = [paint("0#0", "red")];
        let before = [("0#0", shape(0.0, 0.0, 100.0, 20.0))];
        let faces = [
            face("0#0", shape(0.0, 0.0, 45.0, 20.0)),
            face("0#1", shape(55.0, 0.0, 45.0, 20.0)),
        ];
        let asked = after(&was, &before, &faces, &[]);
        assert!(asked.next.is_empty());
        assert_eq!(asked.waiting, [0]);
        let question = &asked.questions[0];
        assert!(!question.merged);
        assert_eq!(question.to, ["0#0", "0#1"]);
        let all = after(&was, &before, &faces, &[(&question.id, "all")]);
        assert_eq!(painted(&all), [("0#0", "red"), ("0#1", "red")]);
        let none = after(&was, &before, &faces, &[(&question.id, "none")]);
        assert_eq!(none, Succession::default());
    }

    #[test]
    fn joined_faces_of_two_colours_ask_which_one_stays() {
        let before = [
            ("0#0", shape(0.0, 0.0, 45.0, 20.0)),
            ("0#1", shape(55.0, 0.0, 45.0, 20.0)),
        ];
        let one = [face("0#0", shape(0.0, 0.0, 100.0, 20.0))];
        let red = paint("0#0", "red");
        let same = after(&[red.clone(), paint("0#1", "red")], &before, &one, &[]);
        assert_eq!(painted(&same), [("0#0", "red")]);
        let two = [red, paint("0#1", "blue")];
        let asked = after(&two, &before, &one, &[]);
        assert!(asked.questions[0].merged);
        assert_eq!(asked.questions[0].paints.len(), 2);
        assert_eq!(asked.waiting, [0, 1]);
        let blue = after(&two, &before, &one, &[(&asked.questions[0].id, "blue")]);
        assert_eq!(painted(&blue), [("0#0", "blue")]);
    }

    #[test]
    fn the_one_unpainted_face_that_took_its_place_gets_the_paint() {
        let was = [paint("0-1#0", "red")];
        let before = [("0-1#0", shape(0.0, 0.0, 20.0, 20.0))];
        let near = after(
            &was,
            &before,
            &[face("0#0", shape(1.0, 1.0, 20.0, 20.0))],
            &[],
        );
        assert_eq!(painted(&near), [("0#0", "red")]);
        let far = [face("0#0", shape(0.0, 0.0, 200.0, 200.0))];
        assert_eq!(after(&was, &before, &far, &[]).lost, [0]);
    }

    #[test]
    fn an_edge_is_followed_by_where_it_lies() {
        let was = [paint("0~0", "red")];
        let across = [[0.0, 0.0], [100.0, 0.0]];
        let before = HashMap::from([("0~0".to_string(), line(&across))]);
        let of = [Some(1)];
        let after = |edges: &[Edge]| edges_after(&was, &before, &of, edges, &said(&[]));

        let renumbered = [
            edge("0~0", &[[100.0, 0.0], [100.0, 90.0]]),
            edge("0~1", &across),
        ];
        assert_eq!(painted(&after(&renumbered)), [("0~1", "red")]);
        let crossed = [
            edge("0~0", &[[0.0, 0.0], [30.0, 0.0]]),
            edge("0~1", &[[30.0, 0.0], [100.0, 0.0]]),
        ];
        assert_eq!(after(&crossed).questions[0].to, ["0~0", "0~1"]);

        // It moved: the id holds while its path has as many edges.
        let moved = edge("0~0", &[[0.0, 50.0], [100.0, 50.0]]);
        assert_eq!(
            painted(&after(std::slice::from_ref(&moved))),
            [("0~0", "red")]
        );
        let more = [moved, edge("0~1", &[[0.0, 80.0], [100.0, 80.0]])];
        assert_eq!(after(&more).lost, [0]);
    }

    #[test]
    fn two_ends_that_face_each_other_meet_at_one_of_them() {
        // The two halves of a square, 4 apart at the upper left corner.
        let (over, under) = (
            [[0.0, 0.0], [100.0, 0.0], [100.0, 100.0]],
            [[100.0, 100.0], [0.0, 100.0], [0.0, 4.0]],
        );
        let edges = [edge("0~0", &over), edge("1~0", &under)];
        let gap = |input: usize, from: P, to: P, dangling| Gap {
            id: format!("{input}/0"),
            input,
            subpath: 0,
            from,
            to,
            dangling,
        };
        let gaps = [
            gap(0, over[2], over[0], [false, true]),
            gap(1, under[2], under[0], [true, false]),
        ];
        let both = closures(&[&gaps[0], &gaps[1]], &edges, 5.0);
        let reach = |to| Some(Closure::Reach([None, to]));
        assert_eq!(both, [reach(Some([0.0, 4.0])), reach(None)]);
        // Alone, each reaches where the other is.
        let one = closures(&[&gaps[1]], &edges, 5.0);
        assert_eq!(one, [Some(Closure::Reach([Some([0.0, 0.0]), None]))]);
        assert_eq!(closures(&[&gaps[0]], &edges, 3.0), [None]);
    }

    #[test]
    fn a_gap_closes_at_its_ends_or_on_another_path() {
        let gap = |to: P| Gap {
            id: "0/0".into(),
            input: 0,
            subpath: 0,
            from: [0.0, 0.0],
            to,
            dangling: [true, true],
        };
        assert_eq!(closure(&gap([3.0, 0.0]), &[], 3.0), Some(Closure::Join));
        assert_eq!(closure(&gap([3.0, 0.0]), &[], 2.0), None);
        assert_eq!(closure(&gap([0.0, 0.0]), &[], 0.0), None);
        let lid = [[-10.0, -2.0], [60.0, -2.0]];
        let near = [edge("1~0", &lid)];
        let ends = [Some([0.0, -2.0]), Some([50.0, -2.0])];
        assert_eq!(
            closure(&gap([50.0, 0.0]), &near, 3.0),
            Some(Closure::Reach(ends))
        );
        assert_eq!(closure(&gap([50.0, 0.0]), &near, 1.0), None);
        // Its own path does not close it.
        assert_eq!(closure(&gap([50.0, 0.0]), &[edge("0~0", &lid)], 3.0), None);
        assert_eq!(
            nearest_edge(&near, [0.0, 0.0], 6.0).map(|e| &*e.id),
            Some("1~0")
        );
        assert!(nearest_edge(&near, [0.0, 9.0], 6.0).is_none());
    }
}
