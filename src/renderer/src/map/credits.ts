import type { SavedState } from '../../../shared/types'

/** Credits the map data providers require, on screen and in exports. */
export const CREDITS: Record<SavedState['base'], { text: string; url: string }[]> = {
  map: [
    { text: '© OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright' },
    { text: '© OpenMapTiles', url: 'https://openmaptiles.org/' },
    { text: 'OpenFreeMap', url: 'https://openfreemap.org/' }
  ],
  satellite: [{ text: 'Imagery © Google', url: 'https://www.google.com/maps' }]
}
export const creditText = (base: SavedState['base']) => CREDITS[base].map((c) => c.text).join(' · ')
