import { useEffect, useRef, useState } from 'react'
import { LOCALES } from '../../shared/constants'
import { useI18n } from '../lib/i18n'
import type { Overview } from '../lib/types'

const H = 180
const LEFT = 34
const BOTTOM = 24

/** Rounds the axis up to a clean number with whole-number steps. */
function niceMax(max: number): number {
  for (const m of [4, 8, 12, 20, 40, 60, 80, 100, 200, 400, 600, 800, 1000]) if (max <= m) return m
  return Math.ceil(max / 1000) * 1000
}

export function WeeklyVisits({ weeks, timezone }: { weeks: Overview['weeks']; timezone: string }) {
  const { t, language, number } = useI18n()
  const [active, setActive] = useState<number | null>(null)
  // Drawn at its real size, so text stays readable on every screen.
  const box = useRef<HTMLDivElement>(null)
  const [W, setWidth] = useState(640)
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => entry && setWidth(Math.max(240, Math.round(entry.contentRect.width))))
    observer.observe(box.current!)
    return () => observer.disconnect()
  }, [])
  const max = niceMax(Math.max(...weeks.map((w) => w.visits)))
  const slot = (W - LEFT) / weeks.length
  const bar = Math.min(24, slot * 0.6)
  const y = (v: number) => H - BOTTOM - (v / max) * (H - BOTTOM - 12)
  const short = (iso: string) => new Intl.DateTimeFormat(LOCALES[language], { day: 'numeric', month: 'short', timeZone: timezone }).format(new Date(iso))
  const total = weeks.reduce((sum, w) => sum + w.visits, 0)
  const shown = active === null ? null : weeks[active]
  return (
    <figure className="chart">
      <p className="chart-readout">
        {shown ? `${short(shown.from)} – ${short(shown.to)}: ${t('overview.visitsCount', { n: shown.visits })}` : t('overview.chartSummary', { n: number(total), weeks: weeks.length, average: number(total / weeks.length, 1) })}
      </p>
      <div ref={box}>
      <svg viewBox={`0 0 ${W} ${H}`} aria-hidden="true" onPointerLeave={() => setActive(null)}>
        {[0, max / 2, max].map((v) => (
          <g key={v}>
            <line x1={LEFT} x2={W} y1={y(v)} y2={y(v)} className="grid" />
            <text x={LEFT - 8} y={y(v) + 4} textAnchor="end">
              {v}
            </text>
          </g>
        ))}
        {weeks.map((w, i) => {
          const x = LEFT + i * slot + (slot - bar) / 2
          const top = y(w.visits)
          const h = H - BOTTOM - top
          const r = Math.min(4, h)
          return (
            <g key={w.from} onPointerEnter={() => setActive(i)} onPointerDown={() => setActive(i)}>
              <rect x={LEFT + i * slot} y={0} width={slot} height={H} fill="transparent" />
              {h > 0 && (
                <path className={active === i ? 'bar active' : 'bar'} d={`M${x} ${H - BOTTOM}V${top + r}Q${x} ${top} ${x + r} ${top}H${x + bar - r}Q${x + bar} ${top} ${x + bar} ${top + r}V${H - BOTTOM}Z`} />
              )}
              {(weeks.length - 1 - i) % 3 === 0 && (
                <text x={i === weeks.length - 1 ? W : x + bar / 2} y={H - 6} textAnchor={i === weeks.length - 1 ? 'end' : 'middle'}>
                  {short(w.to)}
                </text>
              )}
            </g>
          )
        })}
      </svg>
      </div>
      <details>
        <summary>{t('overview.asTable')}</summary>
        <table>
          <thead>
            <tr>
              <th>{t('overview.week')}</th>
              <th className="num">{t('overview.completedVisits')}</th>
            </tr>
          </thead>
          <tbody>
            {weeks.map((w) => (
              <tr key={w.from}>
                <td>
                  {short(w.from)} – {short(w.to)}
                </td>
                <td className="num">{w.visits}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  )
}
