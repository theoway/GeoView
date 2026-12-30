export const BLUE = '#2f6fd8'
export const BLACK = '#111111'

/**
 * One colour per Name, handed out in this order. Chosen by measured colour difference: every pair is
 * easy to tell apart, and each shows on both the pale map and dark satellite pictures.
 *
 * Saved maps store each name's place in this list, so changing or reordering it recolours them.
 */
export const NAME_COLORS = [
  BLUE, '#ff4444', '#008844', '#ffaa00', '#8800ee', '#ff44cc', '#442200', '#cccc00', '#228888', '#660044',
  '#00ff22', '#aa6600', '#66ccaa', '#002266', '#aa0000', '#888822', '#cc0066', '#ffaa88', '#aa88ee', '#eeaacc'
]

/** Quick choices on the hover card. */
export const POINT_PALETTE = ['#c00000', '#0000ff', '#7030a0', '#6666ff', '#99ff33', '#ffff66', '#00ffff', '#000000']
export const TEXT_PALETTE = [BLUE, '#d9362b', '#2f9e55', '#f08a17', '#8a3fc7', '#e0b400', '#17a3b5', BLACK]

const parsed = new Map<string, [number, number, number]>()
export function toRgb(hex: string): [number, number, number] {
  let rgb = parsed.get(hex)
  if (!rgb) {
    const n = parseInt(hex.slice(1), 16)
    parsed.set(hex, (rgb = [n >> 16, (n >> 8) & 255, n & 255]))
  }
  return rgb
}
