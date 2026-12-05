import type { ReactNode } from 'react'

export interface ChartDatum {
  label: string
  value: number
  color?: string
}

interface ChartProps {
  title: string
  description?: string
  items: ChartDatum[]
  valueFormatter?: (value: number) => string
}

const palette = ['#78002f', '#c76d88', '#e8a7b9', '#4d1027', '#d99a37', '#527b67']

function colorFor(item: ChartDatum, index: number) {
  return item.color ?? palette[index % palette.length]
}

function ChartShell({
  title,
  description,
  children,
}: {
  title: string
  description?: string
  children: ReactNode
}) {
  return (
    <section className="rounded-lg border border-rose-100 bg-white p-4">
      <header className="mb-4">
        <h2 className="font-semibold text-ink">{title}</h2>
        {description && <p className="mt-1 text-xs text-stone-500">{description}</p>}
      </header>
      {children}
    </section>
  )
}

function EmptyChart() {
  return <p className="py-6 text-center text-sm text-stone-500">No chart data is available.</p>
}

function ChartLegend({
  items,
  valueFormatter = (value) => value.toLocaleString(),
}: Pick<ChartProps, 'items' | 'valueFormatter'>) {
  return (
    <ul className="mt-3 grid gap-x-4 gap-y-2 sm:grid-cols-2">
      {items.map((item, index) => (
        <li className="flex min-w-0 items-center gap-2 text-xs" key={`${item.label}-${index}`}>
          <span
            aria-hidden="true"
            className="size-2.5 shrink-0 rounded-sm"
            style={{ backgroundColor: colorFor(item, index) }}
          />
          <span className="min-w-0 flex-1 truncate text-stone-600">{item.label}</span>
          <strong className="shrink-0 text-ink">{valueFormatter(item.value)}</strong>
        </li>
      ))}
    </ul>
  )
}

export function VerticalBarChart({
  title,
  description,
  items,
  valueFormatter = (value) => value.toLocaleString(),
}: ChartProps) {
  const maximum = Math.max(1, ...items.map((item) => item.value))

  return (
    <ChartShell description={description} title={title}>
      {items.length === 0 ? (
        <EmptyChart />
      ) : (
        <>
          <svg
            aria-label={title}
            className="h-52 w-full"
            preserveAspectRatio="none"
            role="img"
            viewBox={`0 0 ${Math.max(items.length * 52, 220)} 180`}
          >
            {[0, 1, 2, 3].map((line) => {
              const y = 12 + line * 42
              return <line key={line} stroke="#f3e5e9" strokeWidth="1" x1="0" x2={Math.max(items.length * 52, 220)} y1={y} y2={y} />
            })}
            {items.map((item, index) => {
              const slot = Math.max(items.length * 52, 220) / items.length
              const barHeight = (Math.max(0, item.value) / maximum) * 126
              const x = index * slot + slot * 0.22
              const width = slot * 0.56
              return (
                <g key={`${item.label}-${index}`}>
                  <rect fill={colorFor(item, index)} height={barHeight} rx="4" width={width} x={x} y={138 - barHeight} />
                  <text fill="#292524" fontSize="10" textAnchor="middle" x={x + width / 2} y="154">
                    {item.label.length > 10 ? `${item.label.slice(0, 9)}…` : item.label}
                  </text>
                  <text fill="#57534e" fontSize="9" textAnchor="middle" x={x + width / 2} y={Math.max(10, 132 - barHeight)}>
                    {valueFormatter(item.value)}
                  </text>
                </g>
              )
            })}
          </svg>
          <ChartLegend items={items} valueFormatter={valueFormatter} />
        </>
      )}
    </ChartShell>
  )
}

function wedgePath(startAngle: number, endAngle: number, radius: number, innerRadius = 0) {
  const point = (angle: number, r: number) => ({
    x: 120 + r * Math.cos(angle),
    y: 120 + r * Math.sin(angle),
  })
  const start = point(startAngle, radius)
  const end = point(endAngle, radius)
  const largeArc = endAngle - startAngle > Math.PI ? 1 : 0

  if (innerRadius === 0) {
    return `M 120 120 L ${start.x} ${start.y} A ${radius} ${radius} 0 ${largeArc} 1 ${end.x} ${end.y} Z`
  }

  const innerEnd = point(endAngle, innerRadius)
  const innerStart = point(startAngle, innerRadius)
  return `M ${start.x} ${start.y} A ${radius} ${radius} 0 ${largeArc} 1 ${end.x} ${end.y} L ${innerEnd.x} ${innerEnd.y} A ${innerRadius} ${innerRadius} 0 ${largeArc} 0 ${innerStart.x} ${innerStart.y} Z`
}

function SegmentChart({
  title,
  description,
  items,
  valueFormatter,
  donut,
}: ChartProps & { donut: boolean }) {
  const positiveItems = items.filter((item) => item.value > 0)
  const total = positiveItems.reduce((sum, item) => sum + item.value, 0)
  const slices = positiveItems.reduce<
    Array<{ item: ChartDatum; startAngle: number; endAngle: number }>
  >((result, item) => {
    const startAngle = result.at(-1)?.endAngle ?? -Math.PI / 2
    const endAngle = startAngle + (item.value / total) * Math.PI * 2
    return [...result, { item, startAngle, endAngle }]
  }, [])

  return (
    <ChartShell description={description} title={title}>
      {total === 0 ? (
        <EmptyChart />
      ) : (
        <div className="grid items-center gap-3 sm:grid-cols-[minmax(130px,0.8fr)_minmax(0,1.2fr)]">
          <svg aria-label={title} className="mx-auto w-full max-w-48" role="img" viewBox="0 0 240 240">
            {positiveItems.length === 1 ? (
              <circle cx="120" cy="120" fill={colorFor(positiveItems[0], items.indexOf(positiveItems[0]))} r="104" />
            ) : slices.map(({ item, startAngle, endAngle }, index) => {
              const path = wedgePath(startAngle, endAngle, 104, donut ? 62 : 0)
              return <path d={path} fill={colorFor(item, items.indexOf(item))} key={`${item.label}-${index}`} />
            })}
            {donut && (
              <>
                <circle cx="120" cy="120" fill="white" r="55" />
                <text fill="#292524" fontSize="13" fontWeight="700" textAnchor="middle" x="120" y="116">
                  {valueFormatter ? valueFormatter(total) : total.toLocaleString()}
                </text>
                <text fill="#78716c" fontSize="10" textAnchor="middle" x="120" y="134">Total</text>
              </>
            )}
          </svg>
          <ChartLegend items={items} valueFormatter={valueFormatter} />
        </div>
      )}
    </ChartShell>
  )
}

export function PieChart(props: ChartProps) {
  return <SegmentChart {...props} donut={false} />
}

export function DonutChart(props: ChartProps) {
  return <SegmentChart {...props} donut />
}

export function LineChart({
  title,
  description,
  items,
  valueFormatter = (value) => value.toLocaleString(),
}: ChartProps) {
  const maximum = Math.max(1, ...items.map((item) => item.value))
  const points = items.map((item, index) => {
    const x = items.length < 2 ? 110 : 16 + (index / (items.length - 1)) * 208
    const y = 142 - (Math.max(0, item.value) / maximum) * 116
    return { x, y, item }
  })

  return (
    <ChartShell description={description} title={title}>
      {items.length === 0 ? (
        <EmptyChart />
      ) : (
        <>
          <svg aria-label={title} className="h-52 w-full" role="img" viewBox="0 0 240 180">
            {[0, 1, 2, 3].map((line) => {
              const y = 26 + line * 38
              return <line key={line} stroke="#f3e5e9" strokeWidth="1" x1="10" x2="230" y1={y} y2={y} />
            })}
            {items.length > 1 && (
              <polyline
                fill="none"
                points={points.map(({ x, y }) => `${x},${y}`).join(' ')}
                stroke="#78002f"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="3"
              />
            )}
            {points.map(({ x, y, item }, index) => (
              <g key={`${item.label}-${index}`}>
                <circle cx={x} cy={y} fill="#78002f" r="4" />
                <text fill="#57534e" fontSize="8" textAnchor="middle" x={x} y="160">
                  {item.label.length > 9 ? `${item.label.slice(0, 8)}…` : item.label}
                </text>
                <text fill="#292524" fontSize="8" textAnchor="middle" x={x} y={Math.max(16, y - 9)}>
                  {valueFormatter(item.value)}
                </text>
              </g>
            ))}
          </svg>
          <ChartLegend items={items} valueFormatter={valueFormatter} />
        </>
      )}
    </ChartShell>
  )
}
