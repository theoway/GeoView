import { barHeight, bubbleRadius, formatNumber, fraction, legendValues } from '../scale'
import { useStore } from '../store'

export function Legend() {
  const max = useStore((s) => s.maxValue)
  const { shape, sizeBy } = useStore((s) => s.draft!)
  const values = legendValues(max)
  if (!values.length) return null
  return (
    <div className="legend">
      <h3>{sizeBy}</h3>
      <div>
        {values.map((v) => {
          const f = fraction(v, max)
          const style =
            shape === 'bars'
              ? { width: 10, height: barHeight(f) * 0.32 }
              : { width: bubbleRadius(f) * 2, height: bubbleRadius(f) * 2, borderRadius: '50%' }
          return (
            <span key={v}>
              <i style={style} />
              {formatNumber(v)}
            </span>
          )
        })}
      </div>
    </div>
  )
}
