/** Sizes on screen, in pixels, for the largest value among the points shown. */
export const MAX_BAR = 190
const MIN_BAR = 4
export const MAX_RADIUS = 32
const MIN_RADIUS = 5

/** 0 to 1. Blank, zero and negative values get the minimum size. */
export const fraction = (value: number, max: number) => (value > 0 && max > 0 ? value / max : 0)
export const barHeight = (f: number) => Math.max(MIN_BAR, MAX_BAR * f)
/** Area, not radius, follows the value; otherwise large bubbles look far larger than they are. */
export const bubbleRadius = (f: number) => Math.max(MIN_RADIUS, MAX_RADIUS * Math.sqrt(f))

/** 1, 2 or 5 times a power of ten, at or below n. */
function roundDown(n: number) {
  const power = 10 ** Math.floor(Math.log10(n))
  const lead = n / power
  return (lead >= 5 ? 5 : lead >= 2 ? 2 : 1) * power
}

/** Up to three sample values for the legend, ending with the true maximum. */
export function legendValues(max: number): number[] {
  if (!(max > 0)) return []
  const values = [roundDown(max * 0.15), roundDown(max * 0.55), max]
  return values.filter((v, i) => values.indexOf(v) === i)
}

export const formatNumber = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 })
