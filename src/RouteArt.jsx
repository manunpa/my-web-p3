// Decorative route map beside the home menu: theme colours only, no real data. The truck is moved by CSS (.ra-truck).
const ROUTE = 'M90 560 C90 470 200 500 210 410 S110 300 190 240 S340 300 390 220 S410 150 500 140'
const STOPS = [[90, 560], [210, 410], [190, 240], [390, 220]]
const ROADS = [
  'M-20 480 L620 330', 'M-20 300 L620 130', 'M-20 130 L620 -20', 'M60 660 L620 520',
  'M40 -20 L150 660', 'M260 -20 L330 660', 'M470 -20 L520 660',
]

export default function RouteArt() {
  return (
    <svg className="route-art" viewBox="0 0 600 640" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <path className="ra-river" d="M-40 200 C120 160 220 360 360 380 S540 470 640 430" />
      {ROADS.map((d) => <path key={d} className="ra-road" d={d} />)}
      <path className="ra-halo" d={ROUTE} />
      <path className="ra-line" d={ROUTE} />
      {STOPS.map(([x, y]) => <circle key={x} className="ra-stop" cx={x} cy={y} r="9" />)}
      <g transform="translate(500 140)">
        <path className="ra-pin" d="M0 0C-9 -16 -22 -25 -22 -42A22 22 0 0 1 22 -42C22 -25 9 -16 0 0Z" />
        <circle className="ra-hole" cy="-42" r="8" />
      </g>
      <g className="ra-truck" style={{ offsetPath: `path("${ROUTE}")` }}>
        <rect x="-20" y="-10" width="26" height="20" rx="3" />
        <rect x="8" y="-8" width="12" height="16" rx="4" />
      </g>
    </svg>
  )
}
