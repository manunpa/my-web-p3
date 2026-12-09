// Which store a Dashboard is reading from right now (see fetchSqlOrSheet in lapApi.js).
// SQL = this PC's MySQL copy (fast); Google Sheet = the original (used when SQL is down, stale or slower).
// `label` (optional) names the data set when a page shows more than one badge.
export default function SourceBadge({ state, label = '' }) {
  if (state.sample) return null
  const loading = state.status === 'loading' || !state.via
  const sql = state.via === 'SQL'
  const cls = loading ? 'wait' : sql ? 'ok' : 'skip'
  const text = (label ? `${label}: ` : '')
    + (loading && !state.via ? 'กำลังเชื่อมต่อ SQL / Google Sheet…' : `กำลังอ่านจาก ${state.via}`)
  const title = loading
    ? 'ถามทั้ง SQL และ Google Sheet พร้อมกัน แล้วใช้ฝั่งที่ตอบก่อน'
    : sql
      ? 'สำเนาใน MySQL บนเครื่อง 24 ชม. (อัปเดตจาก Sheet ทุก 5 นาที)'
      : state.viaNote || 'อ่านจาก Google Sheet โดยตรง'
  return (
    <span className={`sync-badge src-badge ${cls}`} title={title} role="status">
      <i /> {text}
      {!loading && !sql && state.viaNote && (
        <em>· {state.viaNote.startsWith('SQL ใช้ไม่ได้') ? 'SQL ไม่ตอบ (ชี้เพื่อดูสาเหตุ)' : 'ตอบเร็วกว่า SQL'}</em>
      )}
    </span>
  )
}
