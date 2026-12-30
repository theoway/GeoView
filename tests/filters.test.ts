import { expect, test } from 'vitest'
import { applyFilters, type Dataset, listValues, noTicks, type Ticks } from '../src/renderer/src/dataset'
import { FILTER_FIELDS, type FilterField } from '../src/shared/types'

const ROWS = [
  ['Aba', 'Ikeja', 'Lagos', 'Nigeria'],
  ['Aba', 'Otukpo', 'Benue', 'Nigeria'],
  ['Aba', 'Umuahia', 'Abia', 'Nigeria'],
  ['Ababu', 'Zaria', 'Kaduna', 'Nigeria'],
  ['Zaki', 'Ikeja', 'Lagos', 'Nigeria'],
  ['Tema', 'Accra', 'Greater Accra', 'Ghana']
]
const texts = Object.fromEntries(
  FILTER_FIELDS.map((f, i) => {
    const dictionary = [...new Set(ROWS.map((r) => r[i]))].sort()
    return [f, { dictionary, codes: Uint32Array.from(ROWS, (r) => dictionary.indexOf(r[i])) }]
  })
) as Dataset['texts']
const ds = { rowCount: ROWS.length, texts } as Dataset
const ticks = (t: Partial<Record<FilterField, string[]>>): Ticks => ({
  ...noTicks(),
  ...Object.fromEntries(Object.entries(t).map(([f, v]) => [f, new Set(v.map((x) => texts[f as FilterField].dictionary.indexOf(x)))]))
})
const list = (t: Ticks, f: FilterField, search = '') => {
  const { counts } = applyFilters(ds, t)
  return listValues(texts[f].dictionary, counts[f], search).map((c) => `${texts[f].dictionary[c]} (${counts[f][c]})`)
}

test('a new map shows no points but lists every value', () => {
  expect(applyFilters(ds, noTicks()).rows).toHaveLength(0)
  expect(list(noTicks(), 'Name')).toEqual(['Aba (3)', 'Ababu (1)', 'Tema (1)', 'Zaki (1)'])
})

test('any value inside a section, every section that has a tick', () => {
  const t = ticks({ State: ['Lagos', 'Benue', 'Kaduna'], Name: ['Aba', 'Ababu'] })
  expect([...applyFilters(ds, t).rows]).toEqual([0, 1, 3])
})

test('lists narrow each other but not themselves', () => {
  const t = ticks({ State: ['Lagos'] })
  expect(list(t, 'Name')).toEqual(['Aba (1)', 'Zaki (1)'])
  expect(list(t, 'Locality')).toEqual(['Ikeja (2)'])
  expect(list(t, 'State')).toHaveLength(5)
})

test('matches brute force for every pair of ticks', () => {
  for (const [f, g] of [['Name', 'State'], ['Locality', 'Country'], ['State', 'Country']] as [FilterField, FilterField][]) {
    for (const a of texts[f].dictionary) for (const b of texts[g].dictionary) {
      const expected = ROWS.flatMap((r, i) => (r[FILTER_FIELDS.indexOf(f)] === a && r[FILTER_FIELDS.indexOf(g)] === b ? [i] : []))
      expect([...applyFilters(ds, ticks({ [f]: [a], [g]: [b] })).rows]).toEqual(expected)
    }
  }
})

test('search ignores case and accents and puts names that start with it first', () => {
  const dictionary = ['Bode', 'Òdè', 'Zaki']
  expect(listValues(dictionary, new Uint32Array([1, 1, 1]), 'ODE')).toEqual([1, 0])
})
