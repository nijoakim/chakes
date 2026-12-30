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

use std::fmt;

#[derive(Debug, Eq, PartialEq, Hash)]
pub struct Pos {
	file: u8,
	rank: u8,
}

impl Pos {
	pub fn new(value: impl Into<Self>) -> Self {
		value.into()
	}
}

impl From<(u8, u8)> for Pos {
	fn from((file, rank): (u8, u8)) -> Self {
		Pos{file, rank}
	}
}

impl From<&str> for Pos {
	fn from(pos_str: &str) -> Self {
		let (file, rank) = pos_str.split_at(1);

		let file = file.bytes().next().unwrap().to_ascii_lowercase() - b'a';
		let rank = rank.parse::<u8>().ok().unwrap() - 1;

		Pos::new((file, rank))
	}
}

impl fmt::Display for Pos {
	fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
		write!(f, "{}{}", (b'a' + self.file as u8) as char, self.rank-1)
	}
}
