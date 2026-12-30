// Copyright 2026 Joakim Nilsson

// This file is part of Chakes

// Chakes is free software: you can redistribute it and/or modify
// it under the terms of the GNU Affero General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.

// Chakes is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU Affero General Public License for more details.

// You should have received a copy of the GNU Affero General Public License
// along with Chakes.  If not, see <https://www.gnu.org/licenses/>.

#![allow(dead_code,unused_variables)]

use crate::pos::*;
use crate::piece::*;

use std::collections::HashMap;
use thiserror::Error;
use std::fmt;

#[derive(Debug, Error)]
pub enum BoardError {
	#[error("square is occupied at {0}")]
	SquareOccupied(Pos),

	#[error("square is empty at {0}")]
	SquareEmpty(Pos),
}

pub struct Board<'a> {
	num_files:  u8,
	num_ranks:  u8,
	pieces:     HashMap<Pos, Piece>,
	piece_defs: HashMap<&'a str, &'a str>,
}

impl Board<'_> {
	pub fn new(num_files: u8, num_ranks: u8) -> Self {
		// Default piece definitions
		let piece_defs = HashMap::from([
			// Orthodox
			("Pawn",   "o1>,io2>,c1X>"),
			("Rook",   "n+"),
			("Knight", "1/2"),
			("Bishop", "nX"),
			("Queen",  "n*"),
			("King",   "1*"),

			// Fairy
			("Alibaba",       "~2*"),
			("Alfil",         "~2X"),
			("Amazon",        "n*,1/2"),
			("Anti-King",     "of1*"),
			("Archbishop",    "nX,1/2"),
			("Berolina Pawn", "o1X>,io2X>,c1>"),
			("Camel",         "1/3"),
			("Chameleon",     "1/2"),
			("Chancellor",    "n+,1/2"),
			("Commoner",      "1*"),
			("Dabbaba",       "~2+"),
			("Ferz",          "1X"),
			("Ghost Bishop",  "~nX"),
			("Ghost Queen",   "~n*"),
			("Ghost Rook",    "~n+"),
			("Grasshopper",   "^n*"),
			("Gryphon",       "1X.n+"),
			("Nightrider",    "n(1/2)"),
			("Skip Bishop",   "n(2/2)"),
			("Skip Queen",    "n(2/0),n(2/2)"),
			("Skip Rook",     "n(2/0)"),
			("Wazir",         "1+"),
		]);

		Board{
			num_files,
			num_ranks,
			pieces: HashMap::new(),
			piece_defs,
		}
	}

	pub fn new_orthodox() -> Self {
		let mut board = Board::new(8, 8);

		for file in 0 .. 8 {
			board.add_piece(Piece::new("Pawn", Player::White), Pos::new((file, 1))).unwrap();
			board.add_piece(Piece::new("Pawn", Player::Black), Pos::new((file, 6))).unwrap();
		}

		board.add_piece(Piece::new("Rook",   Player::White), Pos::new("a1")).unwrap();
		board.add_piece(Piece::new("Knight", Player::White), Pos::new("b1")).unwrap();
		board.add_piece(Piece::new("Bishop", Player::White), Pos::new("c1")).unwrap();
		board.add_piece(Piece::new("Queen",  Player::White), Pos::new("d1")).unwrap();
		board.add_piece(Piece::new("King",   Player::White), Pos::new("e1")).unwrap();
		board.add_piece(Piece::new("Bishop", Player::White), Pos::new("f1")).unwrap();
		board.add_piece(Piece::new("Knight", Player::White), Pos::new("g1")).unwrap();
		board.add_piece(Piece::new("Rook",   Player::White), Pos::new("h1")).unwrap();

		board.add_piece(Piece::new("Rook",   Player::Black), Pos::new("a8")).unwrap();
		board.add_piece(Piece::new("Knight", Player::Black), Pos::new("b8")).unwrap();
		board.add_piece(Piece::new("Bishop", Player::Black), Pos::new("c8")).unwrap();
		board.add_piece(Piece::new("Queen",  Player::Black), Pos::new("d8")).unwrap();
		board.add_piece(Piece::new("King",   Player::Black), Pos::new("e8")).unwrap();
		board.add_piece(Piece::new("Bishop", Player::Black), Pos::new("f8")).unwrap();
		board.add_piece(Piece::new("Knight", Player::Black), Pos::new("g8")).unwrap();
		board.add_piece(Piece::new("Rook",   Player::Black), Pos::new("h8")).unwrap();

		board
	}

	pub fn add_piece(&mut self, piece: Piece, pos: Pos) -> Result<(), BoardError> {
		if self.pieces.contains_key(&pos) {
			Err(BoardError::SquareOccupied(pos))
		} else {
			self.pieces.insert(pos, piece);
			Ok(())
		}
	}

	pub fn relocate_piece(&mut self, pos1: Pos, pos2: Pos) -> Result<(), BoardError> {
		match self.pieces.remove(&pos1) {
			None        => Err(BoardError::SquareEmpty(pos1)),
			Some(piece) => self.add_piece(piece, pos2),
		}
	}
}

impl fmt::Display for Board<'_> {
	fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
		for rank in (0 .. self.num_ranks).rev() {
			for file in 0 .. self.num_files {
				match self.pieces.get(&Pos::new((file, rank))) {
					Some(piece) => write!(f, "{} ", piece)?,
					None        => write!(f, ". ")?,
				}
			}

			// Omit last line break
			if rank != 0 {
				write!(f, "\n")?
			}
		}
		Ok(())
	}
}
