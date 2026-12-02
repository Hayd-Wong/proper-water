/**
 * The Bestprod 16-in-1 color chart, row by row from the top of the bottle label. This is also
 * the pad order on the strip, from the tip (top of the photo) to the handle: the white pads at
 * positions 2, 4, 9 and 13 line up with Free Chlorine, Mercury, Manganese and Hydrogen Sulfide,
 * and the crimson pad at 11 with Fluoride.
 *
 * The values are from the kit's printed chart. Bottle photo 1 (2026-12-02) confirms the first three blocks
 * of every row; blocks 4 and up still need checking against bottle photos 2 and 3.
 */

export interface ChartRowDef {
  /** Stable id used in saved files. */
  key: string
  name: string
  /** Short label for drawing on photos. */
  abbr: string
  /** 'ppm', or '' for pH. */
  unit: string
  values: number[]
  /** The last block means "this much or more" (Copper 10+, Fluoride 100+). */
  openTop?: boolean
  /** Decimal places to show (pH). */
  decimals?: number
  note?: string
}

export const CHART: readonly ChartRowDef[] = [
  { key: 'hardness', name: 'Total Hardness', abbr: 'Hard', unit: 'ppm', values: [0, 25, 50, 120, 250, 425] },
  {
    key: 'freeChlorine',
    name: 'Free Chlorine',
    abbr: 'FCl',
    unit: 'ppm',
    values: [0, 0.5, 1, 3, 5, 10],
    note: 'The chart also prints bromine in parentheses: 0 (0), 0.5 (1), 1 (2), so bromine is twice the chlorine value. Readings are reported as chlorine.',
  },
  { key: 'iron', name: 'Iron', abbr: 'Fe', unit: 'ppm', values: [0, 5, 10, 25, 50, 100, 250, 500] },
  { key: 'mercury', name: 'Mercury', abbr: 'Hg', unit: 'ppm', values: [0, 0.002, 0.005, 0.01, 0.02] },
  { key: 'totalChlorine', name: 'Total Chlorine', abbr: 'TCl', unit: 'ppm', values: [0, 0.5, 1, 3, 5, 10] },
  { key: 'copper', name: 'Copper', abbr: 'Cu', unit: 'ppm', values: [0, 0.5, 1, 3, 10], openTop: true },
  { key: 'lead', name: 'Lead', abbr: 'Pb', unit: 'ppm', values: [0, 20, 50, 100, 200, 500] },
  { key: 'zinc', name: 'Zinc', abbr: 'Zn', unit: 'ppm', values: [0, 2, 5, 10, 25, 50, 100] },
  { key: 'manganese', name: 'Manganese', abbr: 'Mn', unit: 'ppm', values: [0, 0.1, 0.5, 1, 2, 5, 10] },
  { key: 'qac', name: 'QAC/QUAT', abbr: 'QAC', unit: 'ppm', values: [0, 5, 10, 20, 40] },
  { key: 'fluoride', name: 'Fluoride', abbr: 'F', unit: 'ppm', values: [0, 10, 25, 50, 100], openTop: true },
  { key: 'sodiumChloride', name: 'Sodium Chloride', abbr: 'NaCl', unit: 'ppm', values: [0, 50, 75, 100, 150, 250, 500] },
  { key: 'hydrogenSulfide', name: 'Hydrogen Sulfide', abbr: 'H₂S', unit: 'ppm', values: [0, 0.5, 1, 2, 5] },
  { key: 'alkalinity', name: 'Total Alkalinity', abbr: 'Alk', unit: 'ppm', values: [0, 40, 80, 120, 180, 240] },
  { key: 'carbonate', name: 'Carbonate', abbr: 'CO₃', unit: 'ppm', values: [0, 40, 80, 120, 180, 240] },
  { key: 'ph', name: 'pH', abbr: 'pH', unit: '', values: [6.0, 6.4, 6.8, 7.2, 7.6, 8.2, 9.0], decimals: 1 },
]

export const BLOCK_COUNT = CHART.reduce((n, r) => n + r.values.length, 0)

/** A chart value as printed: "0.5", "6.4", "10+". */
export function formatValue(row: Pick<ChartRowDef, 'decimals'>, value: number): string {
  return row.decimals === undefined ? String(value) : value.toFixed(row.decimals)
}

/** Label for one block, with "+" on an open-ended last block. */
export function valueLabel(row: ChartRowDef, index: number): string {
  const s = formatValue(row, row.values[index])
  return row.openTop && index === row.values.length - 1 ? `${s}+` : s
}

/** "Iron 25 ppm", "pH 6.4". */
export function blockName(row: ChartRowDef, index: number): string {
  const v = valueLabel(row, index)
  return row.unit ? `${row.name} ${v} ${row.unit}` : `${row.name} ${v}`
}
