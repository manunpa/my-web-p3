/* ------------------------------------------------------------------ */
/* The MySQL API on the 24-hour PC (tg_api/api_server.py)               */
/* ------------------------------------------------------------------ */
import { doc, getDoc } from 'firebase/firestore'
import { db } from './firebase'
import { fetchProtectedJson } from './protectedFetch'

// The PC reaches the internet through a free Cloudflare tunnel whose address changes each time it
// restarts (08:00 and 20:00). On every start it writes the new address to this Firestore document
// (tg_api/run_api.py), and the website reads it from here.
export const LAP_API_DOC = ['apiEndpoints', 'lap']
const API_URL_RE = /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/
let apiBase = null // { url, at }

async function lapApiBase(fresh = false) {
  if (!fresh && apiBase && Date.now() - apiBase.at < 5 * 60 * 1000) return apiBase.url
  const snap = await getDoc(doc(db, ...LAP_API_DOC))
  const url = String(snap.data()?.url || '')
  if (!API_URL_RE.test(url)) throw new Error('ยังไม่มีลิงก์ API ของฐานข้อมูล SQL (เครื่องอาจกำลังรีสตาร์ต)')
  apiBase = { url, at: Date.now() }
  return url
}

// Like fetchProtectedJson, for a path of the SQL API (e.g. '/notif/pms'). If the call fails, the
// tunnel may have moved (the PC restarted), so read the address again and retry once.
export async function fetchLapApi(path, extra, opts = {}) {
  try {
    return await fetchProtectedJson(`${await lapApiBase()}${path}`, extra, opts)
  } catch (e) {
    if (opts.signal?.aborted) throw e
    const fresh = await lapApiBase(true)
    try {
      return await fetchProtectedJson(`${fresh}${path}`, extra, opts)
    } catch (e2) {
      throw new Error(`ฐานข้อมูล SQL ไม่ตอบ (${e2.message}) อาจกำลังรีสตาร์ต ลองใหม่ในอีก 1-2 นาที`)
    }
  }
}

export const lastSource = new Map() // name -> { via, viaNote } of the last answer

const isError = (j) => !j || (typeof j === 'object' && !Array.isArray(j) && (j.error || j.status === 'error'))

// Read-only Dashboard data: the PC keeps a copy of each Google Sheet in MySQL (tg_api/sheet_mirror.py,
// every 5 minutes). Ask both at once and use whichever answers first with good data (normally SQL);
// the slower request is cancelled. The answer's source is also kept in `lastSource` (by name) for
// pages that load through another module, e.g. the Report Center.
// Returns { json, via: 'SQL' | 'Google Sheet', note: why the Sheet was used (empty when SQL answered) }.
// `extra` goes in the Apps Script request body (e.g. { source: 'distance-read' }).
export async function fetchSqlOrSheet(name, sheetUrl, extra = {}) {
  const sql = new AbortController()
  const sheet = new AbortController()
  const errs = {}
  const run = (via, p) => p.then((json) => {
    if (isError(json)) throw new Error(json?.message || json?.error || 'ไม่มีข้อมูล')
    const note = via === 'SQL' ? '' : errs.SQL ? `SQL ใช้ไม่ได้: ${errs.SQL}` : 'Google Sheet ตอบเร็วกว่า SQL'
    return { json, via, note }
  }).catch((e) => {
    if (!sql.signal.aborted || via !== 'SQL') errs[via] = e.message
    throw new Error(`${via}: ${e.message}`)
  })
  try {
    const win = await Promise.any([
      run('SQL', fetchLapApi(`/sheet/${name}`, {}, { signal: sql.signal })),
      run('Google Sheet', fetchProtectedJson(sheetUrl, extra, { signal: sheet.signal })),
    ])
    ;(win.via === 'SQL' ? sheet : sql).abort()
    lastSource.set(name, { via: win.via, viaNote: win.note })
    return win
  } catch (e) {
    throw new Error((e.errors || [e]).map((x) => x.message).join(' / '))
  }
}
