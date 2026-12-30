import type { GeoViewApi } from '../../shared/types'

declare global {
  interface Window {
    geoview: GeoViewApi
  }
}
