const MAX_SQUARE_PX = 112
/**
 * Extra square-widths reserved for the slim rank-label gutter on the left of
 * the board, and the file-label gutter below it (`--gutter` in ChakesBoard.vue).
 */
const LABEL_COLUMNS = 0.4

/**
 * Responsive square size (a CSS length) for a board `cols` × `rows` squares.
 * Single source for the game board and anything that must line up with it.
 *
 * The board fills the space its page gives it, read from two CSS custom
 * properties (any length expression, e.g. `100vw - 32px`):
 * - `--board-avail-w`: width for the board and its rank labels;
 * - `--board-avail-h`: height for the board and its file labels.
 */
export function responsiveSquareSize(cols: number, rows: number = cols): string {
  const byWidth = `calc((var(--board-avail-w, 100vw - 44px)) / ${cols + LABEL_COLUMNS})`
  const byHeight = `calc((var(--board-avail-h, 100dvh - 96px)) / ${rows + LABEL_COLUMNS})`
  return `min(${MAX_SQUARE_PX}px, ${byWidth}, ${byHeight})`
}
