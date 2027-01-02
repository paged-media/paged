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

//! The workbook's threaded comments in the document's one comment model
//! (engine ADR 1055; sheet ADR 528).
//!
//! A thread on a cell is a comment thread anchored `cell { item, address }`:
//! `item` is the frame that shows the cell, `address` is `Sheet1!B3`. The
//! comments keep the workbook's GUIDs as their ids, so nothing maps one side
//! to the other and a reload of either finds them again.
//!
//! [`SheetSession::settle_threads`] brings the two together three ways,
//! against what they last agreed on ([`Agreed`]): what moved in the workbook
//! is written to the document, what moved in the document to the workbook.
//! Where both changed a text, the workbook's stands. A thread started on a
//! cell in the document has no GUID yet: the workbook takes it, and the
//! document's is replaced by one that has. A plain note is no thread and
//! stays in the workbook.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use paged_fmt::calendar::{days_from_civil, utc};
use paged_mutate::operation::{CommentAnchorSpec, CommentSpec, PersonSpec, SourceBlobSpec};
use paged_wire::Mutation;
use serde::{Deserialize, Serialize};
use sheet_xlsx::threaded::Author;

use super::binding::Binding;
use crate::session::{a1_of, parse_range, SessionError, SheetSession};

/// What a comment that came from the workbook says it came from.
const SOURCE: &str = "xlsx";

/// One comment of the document, as its `comments` collection has it.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Row {
    pub id: String,
    pub parent_id: Option<String>,
    pub author: Option<String>,
    pub initials: Option<String>,
    pub date: Option<String>,
    pub text: String,
    pub resolved: bool,
    pub person: Option<String>,
    /// What it was attached to is gone.
    pub orphaned: bool,
    pub anchor: Option<CommentAnchorSpec>,
    pub source: Option<SourceBlobSpec>,
}

impl Row {
    fn cell(&self) -> Option<(&str, &str)> {
        match self.anchor.as_ref()? {
            CommentAnchorSpec::Cell { item, address } => Some((item, address)),
            _ => None,
        }
    }

    /// A thread of the workbook.
    fn is_root(&self) -> bool {
        self.parent_id.is_none()
            && self.cell().is_some()
            && self.source.as_ref().is_some_and(|s| s.format == SOURCE)
    }

    /// A thread on a cell the workbook has not taken yet.
    fn is_started(&self) -> bool {
        self.parent_id.is_none() && !self.orphaned && self.cell().is_some() && self.source.is_none()
    }
}

/// A frame that shows cells: its id and its binding's sheet and range.
#[derive(Clone, Debug, Deserialize)]
pub struct Frame {
    pub id: String,
    pub sheet: String,
    pub range: String,
}

impl Frame {
    pub fn new(id: String, binding: &Binding) -> Frame {
        Frame {
            id,
            sheet: binding.sheet.clone(),
            range: binding.range.clone(),
        }
    }

    fn shows(&self, row: u32, col: u32) -> bool {
        parse_range(&self.range)
            .is_ok_and(|r| (r.r0..=r.r1).contains(&row) && (r.c0..=r.c1).contains(&col))
    }
}

/// What both sides said when they last agreed, by comment.
pub type Agreed = BTreeMap<String, Said>;

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Said {
    pub text: String,
    /// The thread is resolved; a reply never is.
    pub done: bool,
}

/// What settling the two takes, beside the workbook itself.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Threads {
    /// The document's comments.
    pub rows: Vec<Row>,
    pub agreed: Agreed,
    /// The frames that show cells, in the document's order.
    pub frames: Vec<Frame>,
    /// The time (ms since 1970) of a comment that has none.
    pub now: f64,
    /// Where the ids of the workbook's new comments start from.
    pub seed: u32,
}

/// What came of it.
#[derive(Debug, Default, Serialize)]
pub struct Settled {
    /// What the document has to take.
    pub ops: Vec<Mutation>,
    /// The workbook took something.
    pub changed: bool,
    /// What the workbook did not take, and why.
    pub refused: Vec<String>,
}

/// One comment of the workbook, with the cell its thread is on.
#[derive(Clone, Debug, Default)]
struct Comment {
    id: String,
    root: String,
    sheet: u16,
    sheet_name: String,
    row: u32,
    col: u32,
    person: String,
    name: String,
    user: String,
    provider: String,
    time: String,
    text: String,
    done: bool,
}

impl Comment {
    fn address(&self) -> String {
        address(&self.sheet_name, self.row, self.col)
    }

    fn spec(&self) -> CommentSpec {
        CommentSpec {
            id: Some(self.id.clone()),
            author: Some(self.name.clone()),
            initials: Some(initials(&self.name)),
            date: Some(self.time.clone()),
            text: self.text.clone(),
            person: Some(self.person.clone()).filter(|p| !p.is_empty()),
            source: Some(source(&self.user, &self.provider, &self.time)),
            ..CommentSpec::default()
        }
    }
}

/// Who wrote it, as the workbook has it, kept with the document's comment.
fn source(user_id: &str, provider_id: &str, timestamp: &str) -> SourceBlobSpec {
    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    struct Source<'a> {
        user_id: &'a str,
        provider_id: &'a str,
        timestamp: &'a str,
    }
    let data = serde_json::to_string(&Source {
        user_id,
        provider_id,
        timestamp,
    });
    SourceBlobSpec {
        format: SOURCE.into(),
        data: data.unwrap_or_default(),
    }
}

/// `Sheet1!B3`, the sheet's name quoted where a formula has to.
pub fn address(sheet: &str, row: u32, col: u32) -> String {
    let mut chars = sheet.chars();
    let plain = chars
        .next()
        .is_some_and(|c| c.is_ascii_alphabetic() || c == '_')
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '.');
    let cell = a1_of(row, col);
    if plain && !looks_like_a_cell(sheet) {
        format!("{sheet}!{cell}")
    } else {
        format!("'{}'!{cell}", sheet.replace('\'', "''"))
    }
}

/// `A1` and `R1C1` are cells, not names.
fn looks_like_a_cell(name: &str) -> bool {
    let digits = |s: &str| s.chars().all(|c| c.is_ascii_digit());
    let rest = name.trim_start_matches(|c: char| c.is_ascii_alphabetic());
    let letters = name.len() - rest.len();
    let a1 = (1..=3).contains(&letters) && !rest.is_empty() && digits(rest);
    let upper = name.to_ascii_uppercase();
    let r1c1 = upper.strip_prefix('R').and_then(|r| r.split_once('C'));
    a1 || r1c1.is_some_and(|(r, c)| digits(r) && digits(c))
}

/// The sheet's name and the zero-based cell of an address.
fn parse_address(address: &str) -> Option<(String, u32, u32)> {
    let (sheet, cell) = address.rsplit_once('!')?;
    let quoted = sheet.strip_prefix('\'').and_then(|s| s.strip_suffix('\''));
    let sheet = quoted.map_or_else(|| sheet.to_string(), |s| s.replace("''", "'"));
    let (row, col, _, _) = sheet_core::parse_a1(cell)?;
    (!sheet.is_empty()).then_some((sheet, row, col))
}

/// The frame a thread on this cell is pinned to: one that shows the cell,
/// else the first of its sheet.
fn frame_for<'a>(frames: &'a [Frame], sheet: &str, row: u32, col: u32) -> Option<&'a str> {
    let mut of = frames.iter().filter(|f| f.sheet == sheet);
    let first = of.clone().next();
    of.find(|f| f.shows(row, col)).or(first).map(|f| &*f.id)
}

fn initials(name: &str) -> String {
    let words = name.split_whitespace().take(2);
    let first: String = words
        .filter_map(|w| w.chars().next())
        .flat_map(char::to_uppercase)
        .collect();
    if first.is_empty() {
        "?".into()
    } else {
        first
    }
}

/// A time as Excel writes it (`2026-11-01T10:11:12.34`, in UTC); one that is
/// written so already stays as it is.
pub(crate) fn excel_time(date: Option<&str>, now: f64) -> String {
    let given = date.and_then(|d| Some((d, moment(d)?)));
    if let Some((date, Moment { zoned: false, .. })) = given {
        return date.to_string();
    }
    let at = utc(given.map_or(now as i64, |(_, m)| m.ms));
    format!("{}T{}.{:02}", at.date(), at.time(), at.milli / 10)
}

struct Moment {
    ms: i64,
    /// It names its zone.
    zoned: bool,
}

/// `YYYY-MM-DDThh:mm:ss`, a fraction, `Z` or an offset.
fn moment(text: &str) -> Option<Moment> {
    let number = |at: std::ops::Range<usize>| {
        let digits = text.get(at)?;
        let all = digits.bytes().all(|b| b.is_ascii_digit());
        all.then(|| digits.parse::<i64>().ok())?
    };
    let marks = [(4, b'-'), (7, b'-'), (10, b'T'), (13, b':'), (16, b':')];
    if !marks
        .iter()
        .all(|&(i, m)| text.as_bytes().get(i) == Some(&m))
    {
        return None;
    }
    let days = days_from_civil(number(0..4)?, number(5..7)? as u32, number(8..10)? as u32);
    let seconds = number(11..13)? * 3600 + number(14..16)? * 60 + number(17..19)?;
    let mut rest = text.get(19..)?;
    let mut milli = 0;
    if let Some(fraction) = rest.strip_prefix('.') {
        let digits = fraction.trim_start_matches(|c: char| c.is_ascii_digit());
        let fraction = &fraction[..fraction.len() - digits.len()];
        milli = format!("{fraction:0<3}").get(..3)?.parse().ok()?;
        rest = digits;
    }
    let offset = match rest.as_bytes() {
        [] | [b'Z'] => 0,
        [sign @ (b'+' | b'-'), ..] => {
            let (hours, minutes) = rest[1..].split_once(':')?;
            let minutes = hours.parse::<i64>().ok()? * 60 + minutes.parse::<i64>().ok()?;
            if *sign == b'-' {
                -minutes
            } else {
                minutes
            }
        }
        _ => return None,
    };
    Some(Moment {
        ms: ((days * 86_400 + seconds) - offset * 60) * 1000 + milli,
        zoned: !rest.is_empty(),
    })
}

/// A text with one kind of line end: neither side's own is a change.
fn norm(text: &str) -> String {
    text.replace("\r\n", "\n").replace('\r', "\n")
}

/// A change the workbook has to take.
#[derive(Clone, Debug, PartialEq)]
enum Write {
    Edit {
        sheet: u16,
        id: String,
        text: String,
    },
    Done {
        sheet: u16,
        row: u32,
        col: u32,
        done: bool,
    },
    Delete {
        sheet: u16,
        id: String,
    },
}

/// A thread started on a cell in the document, with its replies.
struct Start<'a> {
    row: &'a Row,
    item: &'a str,
    sheet: u16,
    sheet_name: String,
    cell: (u32, u32),
    replies: Vec<&'a Row>,
}

#[derive(Default)]
struct Plan<'a> {
    ops: Vec<Mutation>,
    writes: Vec<Write>,
    /// Replies the workbook does not have, each with its thread's root there.
    replies: Vec<(&'a Row, Comment)>,
    starts: Vec<Start<'a>>,
}

fn resolve(id: &str, resolved: bool) -> Mutation {
    Mutation::ResolveComment {
        comment_id: id.into(),
        resolved,
    }
}

fn delete(id: &str) -> Mutation {
    Mutation::DeleteComment {
        comment_id: id.into(),
    }
}

fn insert(item: &str, address: String, comment: CommentSpec) -> Mutation {
    Mutation::InsertCommentThread {
        anchor: CommentAnchorSpec::Cell {
            item: item.into(),
            address,
        },
        thread_kind: None,
        comment,
    }
}

impl<'a> Plan<'a> {
    /// A comment both sides have: the text of the one that moved.
    fn text(&mut self, book: &Comment, row: &Row, agreed: Option<&Said>) {
        let ours = norm(&book.text);
        if ours == norm(&row.text) {
            return;
        }
        if agreed.is_none_or(|a| a.text != ours) {
            self.ops.push(Mutation::EditComment {
                comment_id: book.id.clone(),
                text: book.text.clone(),
                date: None,
            });
        } else {
            self.writes.push(Write::Edit {
                sheet: book.sheet,
                id: book.id.clone(),
                text: row.text.clone(),
            });
        }
    }

    /// Name the author of a comment the document gets, once.
    fn person(&mut self, book: &Comment) {
        let known = self
            .ops
            .iter()
            .any(|op| matches!(op, Mutation::SetPerson { person } if person.id == book.person));
        if !known && !book.person.is_empty() {
            self.ops.push(Mutation::SetPerson {
                person: PersonSpec {
                    id: book.person.clone(),
                    name: book.name.clone(),
                    initials: Some(initials(&book.name)),
                    ..PersonSpec::default()
                },
            });
        }
    }

    /// What to change on each side so that the two agree.
    fn new(book: &[Comment], with: &'a Threads, sheets: &[(u16, String)]) -> Plan<'a> {
        let Threads {
            rows,
            agreed,
            frames,
            ..
        } = with;
        let mut plan = Plan::default();
        let ours: HashMap<&str, &Comment> = book.iter().map(|c| (&*c.id, c)).collect();
        let roots: HashMap<&str, &Row> = rows
            .iter()
            .filter(|r| r.is_root())
            .map(|r| (&*r.id, r))
            .collect();
        let parent = |r: &Row| r.parent_id.clone().filter(|p| roots.contains_key(&**p));
        let answers: HashMap<&str, &Row> = rows
            .iter()
            .filter(|r| parent(r).is_some())
            .map(|r| (&*r.id, r))
            .collect();
        // The threads of both sides, the workbook's first, each once.
        let once = |ids: Vec<&'_ str>| {
            let mut seen = HashSet::new();
            let ids = ids.into_iter().filter(|id| seen.insert(id.to_string()));
            ids.map(str::to_string).collect::<Vec<_>>()
        };
        let threads = once(
            book.iter()
                .filter(|c| c.id == c.root)
                .map(|c| &*c.id)
                .chain(rows.iter().filter(|r| r.is_root()).map(|r| &*r.id))
                .collect(),
        );

        // In the document once this is written; resolved there; and those a
        // reply they get opens again.
        let mut there: HashSet<String> = roots.keys().map(|id| id.to_string()).collect();
        let mut done = HashMap::new();
        let mut reopened = BTreeSet::new();
        let mut resolves = Vec::new();
        for id in threads {
            let said = agreed.get(&id);
            match (ours.get(&*id), roots.get(&*id)) {
                (Some(c), Some(r)) => {
                    plan.text(c, r, said);
                    let mut now = c.done;
                    if c.done != r.resolved {
                        if said.is_none_or(|s| s.done != c.done) {
                            plan.ops.push(resolve(&id, c.done));
                        } else {
                            now = r.resolved;
                            plan.writes.push(Write::Done {
                                sheet: c.sheet,
                                row: c.row,
                                col: c.col,
                                done: now,
                            });
                        }
                    }
                    // Its cell moved, or its sheet has another name.
                    if let Some((item, at)) = r.cell().filter(|(_, at)| *at != c.address()) {
                        let moved = parse_address(at) != Some((c.sheet_name.clone(), c.row, c.col));
                        if moved && !r.orphaned {
                            plan.ops.push(Mutation::SetCommentAnchor {
                                thread_id: id.clone(),
                                anchor: CommentAnchorSpec::Cell {
                                    item: item.into(),
                                    address: c.address(),
                                },
                            });
                        }
                    }
                    done.insert(id, now);
                }
                (Some(c), None) => {
                    // No frame shows its sheet: not yet, or no longer.
                    let Some(item) = frame_for(frames, &c.sheet_name, c.row, c.col) else {
                        continue;
                    };
                    if said.is_some() {
                        let sheet = c.sheet;
                        plan.writes.push(Write::Delete { sheet, id });
                        continue;
                    }
                    plan.person(c);
                    plan.ops.push(insert(item, c.address(), c.spec()));
                    there.insert(id.clone());
                    reopened.insert(id.clone());
                    if c.done {
                        resolves.push(id.clone());
                    }
                    done.insert(id, c.done);
                }
                (None, Some(_)) if said.is_some() => {
                    plan.ops.push(delete(&id));
                    there.remove(&id);
                }
                _ => {}
            }
        }

        // Threads started in the document: the workbook takes them, unless
        // the cell has one or no sheet has the address's name.
        let mut taken: HashSet<_> = book.iter().map(|c| (c.sheet, c.row, c.col)).collect();
        for row in rows.iter().filter(|r| r.is_started()) {
            let Some((item, at)) = row.cell() else {
                continue;
            };
            let Some((name, r, c)) = parse_address(at) else {
                continue;
            };
            let Some((sheet, _)) = sheets.iter().find(|(_, n)| *n == name) else {
                continue;
            };
            if taken.insert((*sheet, r, c)) {
                plan.starts.push(Start {
                    row,
                    item,
                    sheet: *sheet,
                    sheet_name: name,
                    cell: (r, c),
                    replies: rows
                        .iter()
                        .filter(|x| x.parent_id.as_deref() == Some(&row.id))
                        .collect(),
                });
            }
        }

        let replies = once(
            book.iter()
                .filter(|c| c.id != c.root)
                .map(|c| &*c.id)
                .chain(rows.iter().filter(|r| parent(r).is_some()).map(|r| &*r.id))
                .collect(),
        );
        for id in replies {
            let said = agreed.get(&id);
            let (c, r) = (ours.get(&*id), answers.get(&*id));
            let root = c.map(|c| c.root.clone()).or_else(|| parent(r?));
            let root = root.unwrap_or_default();
            if !there.contains(&root) {
                continue;
            }
            match (c, r) {
                (Some(c), Some(r)) => plan.text(c, r, said),
                (Some(c), None) if said.is_some() => {
                    let sheet = c.sheet;
                    plan.writes.push(Write::Delete { sheet, id });
                }
                (Some(c), None) => {
                    plan.person(c);
                    plan.ops.push(Mutation::ReplyComment {
                        parent_id: root.clone(),
                        comment: c.spec(),
                    });
                    reopened.insert(root);
                }
                (None, Some(_)) if said.is_some() => plan.ops.push(delete(&id)),
                (None, Some(r)) => {
                    if let Some(root) = ours.get(&*root) {
                        plan.replies.push((*r, (*root).clone()));
                    }
                }
                _ => {}
            }
        }

        // A reply opens a resolved thread again; it stays resolved here.
        for root in reopened {
            if done.get(&root) == Some(&true) && !resolves.contains(&root) {
                resolves.push(root);
            }
        }
        plan.ops.extend(resolves.iter().map(|id| resolve(id, true)));
        plan
    }
}

/// Whether the document's comments on cells say something else than when the
/// two last agreed.
pub fn moved(rows: &[Row], agreed: &Agreed) -> bool {
    let now = said(rows);
    let known = |id: &String| agreed.contains_key(id);
    now != *agreed
        || rows
            .iter()
            .any(|r| r.is_started() || (!known(&r.id) && r.parent_id.as_ref().is_some_and(known)))
}

/// What the document's comments of the workbook say: what the two agree on in
/// a document as it is opened.
pub fn said(rows: &[Row]) -> Agreed {
    let roots: HashSet<&str> = rows
        .iter()
        .filter(|r| r.is_root())
        .map(|r| &*r.id)
        .collect();
    let of = |r: &&Row| match &r.parent_id {
        None => r.is_root(),
        Some(parent) => roots.contains(&**parent) && r.source.is_some(),
    };
    rows.iter()
        .filter(of)
        .map(|r| {
            let said = Said {
                text: norm(&r.text),
                done: r.parent_id.is_none() && r.resolved,
            };
            (r.id.clone(), said)
        })
        .collect()
}

impl SheetSession {
    /// Every threaded comment of the workbook, each thread's root first.
    fn comments(&self) -> Vec<Comment> {
        let mut out = Vec::new();
        for sheet in self.list_sheets() {
            for thread in self.list_threads(sheet.id).unwrap_or_default() {
                for c in thread.comments {
                    let filled = |v: Option<String>| v.filter(|v| !v.is_empty());
                    let name = filled(c.display_name).or_else(|| filled(c.user_id.clone()));
                    let name = name.unwrap_or_default();
                    let root = filled(c.parent_id);
                    out.push(Comment {
                        done: root.is_none() && (c.done || thread.resolved),
                        root: root.unwrap_or_else(|| c.id.clone()),
                        id: c.id,
                        sheet: sheet.id,
                        sheet_name: sheet.name.clone(),
                        row: thread.row,
                        col: thread.col,
                        person: c.person_id,
                        user: filled(c.user_id).unwrap_or_else(|| name.clone()),
                        name,
                        provider: filled(c.provider_id).unwrap_or_else(|| "None".into()),
                        time: c.timestamp,
                        text: c.text,
                    });
                }
            }
        }
        out
    }

    /// Whether the workbook has threaded comments.
    pub fn has_threads(&self) -> bool {
        let mut sheets = self.list_sheets().into_iter();
        sheets.any(|s| self.list_threads(s.id).is_ok_and(|t| !t.is_empty()))
    }

    /// What the two say now, of the comments both have: what they agree on
    /// once they are settled.
    pub fn agreed_threads(&self, rows: &[Row]) -> Agreed {
        let there = said(rows);
        let both = self.comments().into_iter();
        both.filter(|c| there.contains_key(&c.id))
            .map(|c| {
                let text = norm(&c.text);
                (c.id, Said { text, done: c.done })
            })
            .collect()
    }

    /// Bring the workbook's threads and the document's together: writes to
    /// the workbook what moved in the document, and answers what the document
    /// has to take.
    pub fn settle_threads(&mut self, with: &Threads) -> Settled {
        let sheets = self.list_sheets().into_iter();
        let sheets: Vec<_> = sheets.map(|s| (s.id, s.name)).collect();
        let plan = Plan::new(&self.comments(), with, &sheets);
        let mut out = Settled {
            ops: plan.ops,
            ..Settled::default()
        };
        for write in &plan.writes {
            let done = match write {
                Write::Edit { sheet, id, text } => self.edit_thread_comment(*sheet, id, text),
                Write::Done {
                    sheet,
                    row,
                    col,
                    done,
                } => self.set_thread_done(*sheet, *row, *col, *done),
                Write::Delete { sheet, id } => self.delete_thread_comment(*sheet, id),
            };
            out.took(done.map(|_| Vec::new()));
        }
        let mut seed = with.seed;
        let mut next = || {
            seed = seed.wrapping_add(1);
            seed
        };
        for (row, root) in &plan.replies {
            let by = Writer::of(row, with.now);
            let (sheet, r, c) = (root.sheet, root.row, root.col);
            let id = self.reply_thread(sheet, r, c, &by.author(), &by.time, &row.text, next());
            // The document gave the reply an id of its own: the workbook's
            // takes its place.
            out.took(id.map(|id| {
                let comment = by.spec(id, row);
                let parent_id = root.id.clone();
                vec![
                    delete(&row.id),
                    Mutation::ReplyComment { parent_id, comment },
                ]
            }));
        }
        for start in &plan.starts {
            let ops = self.take_thread(start, with.now, &mut next);
            out.took(ops);
        }
        out
    }

    /// Write a thread started in the document, its replies with it.
    fn take_thread(
        &mut self,
        start: &Start,
        now: f64,
        mut next: impl FnMut() -> u32,
    ) -> Result<Vec<Mutation>, SessionError> {
        let (sheet, (r, c)) = (start.sheet, start.cell);
        let by = Writer::of(start.row, now);
        let text = &start.row.text;
        let root = self.add_thread(sheet, r, c, &by.author(), &by.time, text, next())?;
        let mut ops = vec![
            delete(&start.row.id),
            insert(
                start.item,
                address(&start.sheet_name, r, c),
                by.spec(root.clone(), start.row),
            ),
        ];
        for reply in &start.replies {
            let by = Writer::of(reply, now);
            let id = self.reply_thread(sheet, r, c, &by.author(), &by.time, &reply.text, next())?;
            ops.push(Mutation::ReplyComment {
                parent_id: root.clone(),
                comment: by.spec(id, reply),
            });
        }
        if start.row.resolved {
            self.set_thread_done(sheet, r, c, true)?;
            ops.push(resolve(&root, true));
        }
        Ok(ops)
    }
}

impl Settled {
    fn took(&mut self, done: Result<Vec<Mutation>, SessionError>) {
        match done {
            Ok(ops) => {
                self.changed = true;
                self.ops.extend(ops);
            }
            Err(e) => self.refused.push(e.to_string()),
        }
    }
}

/// Who wrote a comment of the document, and when, as the workbook says it.
struct Writer {
    name: String,
    user: String,
    time: String,
}

pub(crate) const NO_PROVIDER: &str = "None";

impl Writer {
    fn of(row: &Row, now: f64) -> Writer {
        let name = row.author.as_deref().unwrap_or_default().trim();
        let name = if name.is_empty() { "Unknown" } else { name };
        Writer {
            name: name.into(),
            user: row.person.clone().unwrap_or_else(|| name.into()),
            time: excel_time(row.date.as_deref(), now),
        }
    }

    fn author(&self) -> Author<'_> {
        Author {
            display_name: &self.name,
            user_id: &self.user,
            provider_id: NO_PROVIDER,
        }
    }

    /// The document's comment once the workbook gave it the id `id`.
    fn spec(&self, id: String, row: &Row) -> CommentSpec {
        CommentSpec {
            id: Some(id),
            author: row.author.clone(),
            initials: row.initials.clone(),
            date: row.date.clone(),
            text: row.text.clone(),
            person: row.person.clone(),
            source: Some(source(&self.user, NO_PROVIDER, &self.time)),
            ..CommentSpec::default()
        }
    }
}

#[cfg(test)]
#[path = "threads_tests.rs"]
mod tests;
