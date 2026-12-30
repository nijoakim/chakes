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
use std::collections::HashSet;
use std::ops::Range;

#[derive(Debug)]
pub enum MoveType {
	Normal,
	Leap,
	Hop,
	Locust,
}

#[derive(Debug)]
pub struct Moveset {
	moves: Vec<Vec<Move>>,
}

#[derive(Debug)]
pub struct Move {
	capture_friend: bool,
	capture_enemy:  bool,
	capture_none:   bool,
	initial_only:   bool,

	move_type:  MoveType,
	num_steps:  Range<i8>,
	diff_poses: HashSet<Pos>,
}

impl Moveset {
	pub fn new(move_set_str: impl Into<String>) -> Moveset {
		let moves = Vec::new();

		// let re = 

		Moveset {moves}
	}
}
