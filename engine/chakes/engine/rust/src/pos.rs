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
