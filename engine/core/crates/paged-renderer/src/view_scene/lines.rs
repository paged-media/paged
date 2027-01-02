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

//! How the text of a box becomes lines, and where they stand in it.

use std::rc::Rc;

use paged_view_scene::{HAlign, TextBox, TextRun, VAlign};

use super::{draw_piece, Face, Out, Shaped, ViewPainter};

/// A spreadsheet's row is about this much higher than a line of its text: a
/// second line shows when a row has room beyond that.
const ROW: f32 = 1.13;

/// A piece of a line: one run's text from `x`, the line's left edge being 0.
pub(super) struct Piece<'s> {
    pub run: &'s TextRun,
    pub shaped: Rc<Shaped>,
    x: f32,
    /// The word of the line it is in.
    word: u16,
}

#[derive(Default)]
pub(super) struct Line<'s> {
    pieces: Vec<Piece<'s>>,
    pub width: f32,
    pub ascent: f32,
    descent: f32,
    words: u16,
    /// How much of the width are the spaces it broke at.
    hang: f32,
    /// It is the last one of its paragraph.
    ends: bool,
}

impl Line<'_> {
    /// Its width without the spaces it broke at.
    fn wide(&self) -> f32 {
        self.width - self.hang
    }

    /// It is the last one of its paragraph, whose spaces count.
    fn end_here(&mut self) {
        (self.ends, self.hang) = (true, 0.0);
    }

    pub fn height(&self) -> f32 {
        self.ascent + self.descent
    }
}

impl ViewPainter {
    /// The box's text as lines, broken at `length` when it wraps.
    pub(super) fn lines<'s>(
        &mut self,
        text: &'s TextBox,
        length: f32,
        faces: &[Option<Face<'_>>],
    ) -> Vec<Line<'s>> {
        let mut lines = vec![Line::default()];
        if let (Some(fill), [run]) = (text.fill, text.runs.as_slice()) {
            if let Some((head, tail)) = run.text.split_once('\t') {
                self.filled(&mut lines, run, [head, tail], fill, text.rect.w, faces);
                return lines;
            }
        }
        for atom in atoms(&text.runs) {
            let Atom::Text(parts) = atom else {
                // An empty line is as high as the run that ends it.
                if let Atom::Break(run) = atom {
                    self.place(&mut lines, run, "", faces);
                }
                lines.iter_mut().last().into_iter().for_each(Line::end_here);
                lines.push(Line::default());
                continue;
            };
            let before = lines.last().map_or(0.0, |l| l.width);
            let mut shown = None;
            if text.wrap {
                let width: f32 = parts
                    .iter()
                    .filter_map(|(run, s)| {
                        let face = faces.get(run.face as usize)?.as_ref()?;
                        // The spaces a line ends with may hang over its box.
                        Some(self.shape(face, run.size, s.trim_end()).width)
                    })
                    .sum();
                let breaks = before > 0.0 && before + width > length;
                if breaks {
                    lines.push(Line::default());
                }
                if width > length {
                    self.break_anywhere(&mut lines, &parts, length, faces);
                    continue;
                }
                shown = Some(if breaks { width } else { before + width });
            }
            if let Some(line) = lines.last_mut() {
                line.words += 1;
            }
            for (run, s) in parts {
                self.place(&mut lines, run, s, faces);
            }
            if let (Some(shown), Some(line)) = (shown, lines.last_mut()) {
                line.hang = line.width - shown;
            }
        }
        lines.iter_mut().last().into_iter().for_each(Line::end_here);
        if text.h_align == HAlign::Repeated {
            repeat(&mut lines, text.rect.w);
        }
        lines
    }

    /// One line with `head` at its start, `tail` at its end and `fill` as
    /// often as there is room for between them.
    fn filled<'s>(
        &mut self,
        lines: &mut [Line<'s>],
        run: &'s TextRun,
        [head, tail]: [&str; 2],
        fill: char,
        length: f32,
        faces: &[Option<Face<'_>>],
    ) {
        let Some(face) = faces.get(run.face as usize).and_then(Option::as_ref) else {
            return;
        };
        self.place(lines, run, head, faces);
        let end = length - self.shape(face, run.size, tail).width;
        let between = end - lines.last().map_or(0.0, |l| l.width);
        // Blanks are as good as no text.
        if fill != ' ' && between > 0.0 {
            let one = self.shape(face, run.size, fill.encode_utf8(&mut [0; 4]));
            if one.width > 0.0 {
                let n = (between / one.width) as usize;
                let many = fill.to_string().repeat(n.min(1024));
                self.place(lines, run, &many, faces);
            }
        }
        if let Some(line) = lines.last_mut() {
            line.width = line.width.max(end);
        }
        self.place(lines, run, tail, faces);
    }

    /// Put a word wider than the box on lines, breaking between characters.
    fn break_anywhere<'s>(
        &mut self,
        lines: &mut Vec<Line<'s>>,
        parts: &[(&'s TextRun, &'s str)],
        width: f32,
        faces: &[Option<Face<'_>>],
    ) {
        if let Some(line) = lines.last_mut() {
            line.words += 1;
        }
        for (run, s) in parts {
            let Some(face) = faces.get(run.face as usize).and_then(Option::as_ref) else {
                continue;
            };
            let mut start = 0;
            let mut at = lines.last().map_or(0.0, |l| l.width);
            for (i, ch) in s.char_indices() {
                let w = self.shape(face, run.size, &s[i..i + ch.len_utf8()]).width;
                // The spaces after the word may hang over the box.
                if at > 0.0 && at + w > width && ch != ' ' {
                    self.place(lines, run, &s[start..i], faces);
                    lines.push(Line {
                        words: 1,
                        ..Default::default()
                    });
                    (start, at) = (i, 0.0);
                }
                at += w;
            }
            self.place(lines, run, &s[start..], faces);
            let blank = self.shape(face, run.size, &s[s.trim_end().len()..]).width;
            if let Some(line) = lines.last_mut() {
                line.hang = blank;
            }
        }
    }

    /// Add a run's text to the last line.
    fn place<'s>(
        &mut self,
        lines: &mut [Line<'s>],
        run: &'s TextRun,
        text: &str,
        faces: &[Option<Face<'_>>],
    ) {
        let (Some(line), Some(face)) = (
            lines.last_mut(),
            faces.get(run.face as usize).and_then(Option::as_ref),
        ) else {
            return;
        };
        let gap = face.gap / 2.0;
        line.ascent = line.ascent.max((face.ascent + gap) * run.size + run.rise);
        line.descent = line.descent.max((face.descent + gap) * run.size - run.rise);
        if text.is_empty() {
            return;
        }
        let shaped = self.shape(face, run.size, text);
        let x = line.width;
        line.width += shaped.width;
        line.pieces.push(Piece {
            run,
            shaped,
            x,
            word: line.words.saturating_sub(1),
        });
    }
}

/// Lines with the width of the widest.
pub(super) fn measured(lines: Vec<Line<'_>>) -> (Vec<Line<'_>>, f32) {
    let width = lines.iter().map(|l| l.width).fold(0.0, f32::max);
    (lines, width)
}

/// Say the one line of a text again as often as it fits `room` whole.
fn repeat(lines: &mut [Line<'_>], room: f32) {
    let [line] = lines else { return };
    let (once, width) = (line.pieces.len(), line.width);
    if width <= 0.0 {
        return;
    }
    let times = (((room + 1e-3) / width) as usize).clamp(1, 1024);
    for i in 1..times {
        for k in 0..once {
            let piece = &line.pieces[k];
            let again = Piece {
                shaped: piece.shaped.clone(),
                x: piece.x + width * i as f32,
                ..*piece
            };
            line.pieces.push(again);
        }
    }
    line.width = width * times as f32;
}

/// Leave out the lines of a wrapped text that begin past `room`.
pub(super) fn cut(lines: &mut Vec<Line<'_>>, room: f32) {
    let mut used = 0.0;
    let shown = lines.iter().take_while(|line| {
        let begins = used * ROW < room;
        used += line.height();
        begins
    });
    let shown = shown.count().max(1);
    if shown < lines.len() {
        lines.truncate(shown);
        lines[shown - 1].ends = true;
    }
}

/// Where a block `height` high starts in the box.
pub(super) fn top_of(text: &TextBox, height: f32, ascent: f32, lines: usize) -> f32 {
    let rect = text.rect;
    match text.v_align {
        VAlign::Baseline => rect.y - ascent,
        VAlign::Middle => rect.y + (rect.h - height) / 2.0,
        VAlign::Distributed if lines < 2 => rect.y + (rect.h - height) / 2.0,
        VAlign::Top | VAlign::Justified | VAlign::Distributed => rect.y,
        VAlign::Bottom => rect.bottom() - height,
    }
}

/// The room between lines that are `height` high together.
pub(super) fn apart(text: &TextBox, height: f32, lines: usize) -> f32 {
    match text.v_align {
        VAlign::Justified | VAlign::Distributed if lines > 1 => {
            ((text.rect.h - height) / (lines - 1) as f32).max(0.0)
        }
        _ => 0.0,
    }
}

/// How a line stands on its box: where it starts, and the room between its
/// words beyond their spaces.
#[derive(Clone, Copy)]
pub(super) struct Stand {
    pub x: f32,
    pub between: f32,
}

impl Line<'_> {
    /// Where the line stands in a box from `x`, `room` wide.
    pub fn stand(&self, align: HAlign, x: f32, room: f32) -> Stand {
        let free = room - self.wide();
        let at = |x| Stand { x, between: 0.0 };
        match align {
            HAlign::Justified if self.ends || self.words < 2 => at(x),
            HAlign::Distributed if self.words < 2 => at(x + free / 2.0),
            HAlign::Justified | HAlign::Distributed => Stand {
                x,
                between: (free / f32::from(self.words - 1)).max(0.0),
            },
            HAlign::Left | HAlign::Repeated => at(x),
            HAlign::Center => at(x + free / 2.0),
            HAlign::Right => at(x + free),
        }
    }

    /// Where its letters end, when it stands so.
    pub fn end(&self, stand: Stand) -> f32 {
        stand.x + self.wide() + stand.between * f32::from(self.words.saturating_sub(1))
    }
}

/// Draw lines from `top` down, `apart` from each other, each where `stand`
/// puts it.
pub(super) fn draw_lines(
    out: &mut Out,
    lines: &[Line<'_>],
    faces: &[Option<Face<'_>>],
    (mut top, apart): (f32, f32),
    stand: impl Fn(&Line<'_>) -> Stand,
) {
    for line in lines {
        let (at, baseline) = (stand(line), top + line.ascent);
        for piece in &line.pieces {
            if let Some(face) = faces.get(piece.run.face as usize).and_then(Option::as_ref) {
                let x = at.x + piece.x + at.between * f32::from(piece.word);
                draw_piece(out, piece, face, x, baseline);
            }
        }
        top += line.height() + apart;
    }
}

/// What a line breaks between: a word with the spaces after it, or a line
/// break the text itself has.
enum Atom<'s> {
    Text(Vec<(&'s TextRun, &'s str)>),
    Break(&'s TextRun),
}

/// The runs' text as atoms. A word that changes face halfway is one atom.
fn atoms(runs: &[TextRun]) -> Vec<Atom<'_>> {
    let mut out = Vec::new();
    let mut word: Vec<(&TextRun, &str)> = Vec::new();
    let mut ended = false;
    for run in runs {
        let text = run.text.as_str();
        let mut start = 0;
        let cut = |word: &mut Vec<_>, from: usize, to: usize| {
            if from < to {
                word.push((run, &text[from..to]));
            }
        };
        for (i, ch) in text.char_indices() {
            if ch == '\n' {
                cut(&mut word, start, i);
                if !word.is_empty() {
                    out.push(Atom::Text(std::mem::take(&mut word)));
                }
                out.push(Atom::Break(run));
                (start, ended) = (i + 1, false);
            } else if ch == ' ' {
                ended = true;
            } else if ended {
                cut(&mut word, start, i);
                out.push(Atom::Text(std::mem::take(&mut word)));
                (start, ended) = (i, false);
            }
        }
        cut(&mut word, start, text.len());
        if text.is_empty() {
            word.push((run, text));
        }
    }
    if !word.is_empty() {
        out.push(Atom::Text(word));
    }
    out
}
