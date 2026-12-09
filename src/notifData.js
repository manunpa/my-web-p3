/* ------------------------------------------------------------------ */
/* Notifications: alerts forwarded from Telegram (Apps Script APIs)    */
/* plus how the team has handled each one (Firestore notifActions).    */
/* ------------------------------------------------------------------ */
import {
  collection, doc, getDoc, onSnapshot, query, serverTimestamp, setDoc, Timestamp, where, writeBatch,
} from 'firebase/firestore'
import { db } from './firebase'
import { decode } from './adasData'
import { norm } from './fleetData'
import { fetchProtectedJson } from './protectedFetch'

export const NOTIF_LIMIT = 500
export const NOTIF_REFRESH_MS = 60 * 1000

// How each alert has been handled. 'new' = nobody has touched it yet.
export const STATUSES = {
  new: { label: 'ใหม่', color: '#fab219' },
  ack: { label: 'รับทราบ', color: '#3987e5' },
  done: { label: 'ดำเนินการแล้ว', color: '#0ca30c' },
  false: { label: 'แจ้งเตือนผิดพลาด', color: '#898781' },
}

/* ---------- cell helpers ---------- */

// "2026-11-15 14:50:31" is Thailand time (UTC+7) whatever the viewer's time zone.
function thaiTime(s) {
  const m = String(s ?? '').trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/)
  if (!m) {
    const t = Date.parse(s)
    return isNaN(t) ? null : new Date(t)
  }
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 7, +m[5], +(m[6] || 0)))
}

const num = (s) => {
  const n = parseFloat(String(s ?? '').trim())
  return isNaN(n) ? null : n
}
const blank = (s) => (/^(-|—|n\/?a|null|undefined)$/i.test(s) ? '' : s)
const url = (s) => (/^https?:\/\//i.test(s) ? s : '')

/* ---------- the alert feeds ---------- */

// Each feed: its API, the column names it uses, and how a row becomes an alert.
// `prefix` keeps Firestore ids apart, because two Telegram chats can reuse the same message_id.
export const SOURCES = {
  pms: {
    label: 'PMS',
    group: 'pms',
    sub: 'SQL',
    api: 'pms', // MySQL API on the 24-hour PC (see LAP_API_DOC); was the Apps Script in apps-script/pms-alerts.gs
    url: 'mysql-api:pms', // queue key only; the real address comes from Firestore
    secure: true,
    // PMS is a basic Telegram group: its message ids differ per account, so the MySQL feed gets its own ids
    // and does not pick up statuses saved against the old sheet's ids.
    prefix: 'lap_pms_',
    fields: {
      id: ['message_id'], alarm: ['เวลาปลุก'], sent: ['เวลาส่ง'], received: ['received_at'],
      device: ['ชื่ออุปกรณ์'], deviceNo: ['หมายเลขอุปกรณ์'], typeTh: ['ประเภทสัญญาณเตือน'], typeEn: ['Type'],
      satellites: ['satellites'], lat: ['lat'], lon: ['lon'], link: ['ลิงก์', 'link'],
    },
    build: (get) => ({
      at: thaiTime(get('alarm')) ?? thaiTime(get('sent')) ?? thaiTime(get('received')),
      device: get('device'),
      deviceNo: get('deviceNo'),
      type: get('typeTh') || get('typeEn'),
      sub: get('typeEn'),
      satellites: num(get('satellites')),
      lat: num(get('lat')), lon: num(get('lon')),
      link: url(get('link')),
    }),
  },
  pms2: {
    label: 'PMS 2',
    group: 'pms', // a sub-tab under PMS: the same alerts, logged by the second (24-hour) machine into its own sheet
    sub: 'Desk',
    url: 'https://script.google.com/macros/s/AKfycby2v9rxFWKJUB3t0Q8q75k0Cehb88o-E4cTx7BSSehs1LU6BNKditO3ko-3yRejDgVL/exec',
    secure: true, // reads/writes need a Firebase login (apps-script/pms2-notif-post.gs)
    prefix: 'pms2_',
    fields: {
      id: ['message_id'], alarm: ['เวลาเกิดเหตุ'], sent: ['เวลาแจ้งเตือน'], received: ['เวลาข้อความ'],
      device: ['ชื่ออุปกรณ์'], deviceNo: ['หมายเลขอุปกรณ์'], typeTh: ['ประเภทสัญญาณเตือน'], typeEn: ['ประเภท (EN)'],
      detail: ['รายละเอียด'], lat: ['ละติจูด', 'lat'], lon: ['ลองจิจูด', 'lon'], map: ['แผนที่'], link: ['ลิงก์หลักฐาน', 'ลิงก์'],
    },
    build: (get) => ({
      at: thaiTime(get('alarm')) ?? thaiTime(get('sent')) ?? thaiTime(get('received')),
      device: get('device'),
      deviceNo: get('deviceNo'),
      type: get('typeTh') || get('typeEn'),
      sub: get('typeEn'),
      satellites: num(get('detail').match(/satellites\s*:\s*(\d+)/i)?.[1]),
      lat: num(get('lat')), lon: num(get('lon')),
      mapUrl: url(get('map')),
      link: url(get('link')),
    }),
  },
  ngv: {
    label: 'NGV',
    group: 'ngv',
    sub: 'SQL',
    api: 'ngv', // MySQL API (was apps-script/ngv-alerts.gs)
    url: 'mysql-api:ngv',
    secure: true,
    prefix: 'ngv_', // a supergroup: message ids are the same for every account, so saved statuses still match
    fields: {
      id: ['message_id'], time: ['เวลา'], received: ['received_at'],
      device: ['ชื่อรถ'], status: ['สถานะ'], type: ['ประเภท'], group: ['ชื่อกลุ่มรถ'], driver: ['พขร'],
      sim: ['เบอร์ซิม'], location: ['สถานที่'], lat: ['lat'], lon: ['lon'], map: ['แผนที่'], video: ['วิดีโอ'],
    },
    build: (get) => ({
      at: thaiTime(get('time')) ?? thaiTime(get('received')),
      device: get('device'),
      type: get('type') || get('status'),
      sub: get('status'),
      group: get('group'),
      driver: blank(get('driver')),
      location: get('location'),
      lat: num(get('lat')), lon: num(get('lon')),
      mapUrl: url(get('map')),
      video: url(get('video')),
    }),
  },
  ngv2: {
    label: 'NGV 2',
    group: 'ngv', // the same alerts, logged by the second (24-hour) machine into its own sheet
    sub: 'Desk',
    url: 'https://script.google.com/macros/s/AKfycbz1ggXR9tfhX0zjmUZJjiupcovlWLVv00zS6L8eZ1aVZE4mVUihWqSdpdLafjW7P2ET/exec',
    secure: true, // reads/writes need a Firebase login (apps-script/ngv2-notif-post.gs)
    prefix: 'ngv2_',
    fields: {
      id: ['message_id'], time: ['เวลาเกิดเหตุ'], received: ['เวลาข้อความ'],
      device: ['ชื่ออุปกรณ์', 'ชื่อรถ'], type: ['ประเภทสัญญาณเตือน', 'ประเภท'], group: ['กลุ่มรถ', 'ชื่อกลุ่มรถ'],
      driver: ['พนักงานขับรถ', 'พขร'], location: ['สถานที่'], lat: ['ละติจูด', 'lat'], lon: ['ลองจิจูด', 'lon'],
      map: ['แผนที่'], link: ['ลิงก์หลักฐาน'],
    },
    build: (get) => ({
      at: thaiTime(get('time')) ?? thaiTime(get('received')),
      device: get('device'),
      type: get('type'),
      group: get('group'),
      driver: blank(get('driver')),
      location: get('location'),
      lat: num(get('lat')), lon: num(get('lon')),
      mapUrl: url(get('map')),
      link: url(get('link')),
    }),
  },
  ob: {
    label: 'OB',
    group: 'ob',
    sub: 'SQL',
    api: 'ob', // MySQL API (was apps-script/ob-alerts.gs)
    url: 'mysql-api:ob',
    secure: true,
    prefix: 'lap_ob_', // a basic group like PMS: new ids, so old sheet statuses are not matched to the wrong alert
    fields: {
      id: ['message_id'], time: ['เวลา'], received: ['received_at'],
      device: ['ชื่อรถ'], status: ['สถานะ'], type: ['ประเภท'], group: ['ชื่อกลุ่ม', 'ชื่อกลุ่มรถ'], speed: ['ความเร็ว'],
      location: ['สถานที่'], lat: ['lat'], lon: ['lon'], map: ['แผนที่'], video: ['วิดีโอ'],
    },
    build: (get) => ({
      at: thaiTime(get('time')) ?? thaiTime(get('received')),
      device: get('device'),
      type: get('type') || get('status'),
      sub: get('status'),
      group: get('group'),
      speed: num(get('speed')),
      location: get('location'),
      lat: num(get('lat')), lon: num(get('lon')),
      mapUrl: url(get('map')),
      video: url(get('video')),
    }),
  },
  ob2: {
    label: 'OB 2',
    group: 'ob', // the same alerts, logged by the second (24-hour) machine into its own sheet
    sub: 'Desk',
    url: 'https://script.google.com/macros/s/AKfycby_ELUU1hCoba2uL-A4b64J4OxBs6X5E6_HaOu-6vJg_DhrNX5jMUWFgoMJUSgxCh1Kxw/exec',
    secure: true, // reads/writes need a Firebase login (apps-script/ob2-notif-post.gs)
    prefix: 'ob2_',
    fields: {
      id: ['message_id'], time: ['เวลาเกิดเหตุ'], received: ['เวลาข้อความ'],
      device: ['ชื่ออุปกรณ์', 'ชื่อรถ'], type: ['ประเภทสัญญาณเตือน', 'ประเภท'], group: ['กลุ่มรถ', 'ชื่อกลุ่ม'],
      speed: ['ความเร็ว (กม./ชม.)', 'ความเร็ว'], location: ['สถานที่'], lat: ['ละติจูด', 'lat'], lon: ['ลองจิจูด', 'lon'],
      map: ['แผนที่'], video: ['ลิงก์หลักฐาน', 'วิดีโอ'],
    },
    build: (get) => ({
      at: thaiTime(get('time')) ?? thaiTime(get('received')),
      device: get('device'),
      type: get('type'),
      group: get('group'),
      speed: num(get('speed')),
      location: get('location'),
      lat: num(get('lat')), lon: num(get('lon')),
      mapUrl: url(get('map')),
      video: url(get('video')),
    }),
  },
  ttt: {
    label: 'TTT',
    group: 'ttt',
    sub: 'SQL',
    api: 'ttt', // MySQL API (was apps-script/ttt-alerts.gs)
    url: 'mysql-api:ttt',
    secure: true,
    prefix: 'ttt_',
    fields: {
      id: ['message_id'], time: ['เวลา'], received: ['received_at'],
      device: ['ชื่อรถ'], status: ['สถานะ'], type: ['ประเภท'], group: ['ชื่อกลุ่มรถ', 'ชื่อกลุ่ม'], driver: ['พขร'],
      speed: ['ความเร็ว'], area: ['ชื่อพื้นที่'], station: ['สถานี'], location: ['สถานที่'],
      lat: ['lat'], lon: ['lon'], map: ['แผนที่'], video: ['วิดีโอ mp4', 'วิดีโอ'], dtc: ['วิดีโอ DTC'],
    },
    build: (get) => ({
      at: thaiTime(get('time')) ?? thaiTime(get('received')),
      device: get('device'),
      type: get('type') || get('status'),
      sub: get('status'),
      group: get('group'),
      driver: blank(get('driver').replace(/\s+/g, ' ')),
      speed: num(get('speed')),
      location: [get('area'), get('station'), get('location')].filter(Boolean).join(' · '),
      lat: num(get('lat')), lon: num(get('lon')),
      mapUrl: url(get('map')),
      video: url(get('video')),
      link: url(get('dtc')),
      linkLabel: 'วิดีโอ DTC',
    }),
  },
  ttt2: {
    label: 'TTT 2',
    group: 'ttt', // the same alerts, logged by the second (24-hour) machine into its own sheet
    sub: 'Desk',
    url: 'https://script.google.com/macros/s/AKfycbypAF8-VR3sfHgyvhW8pkrNJpjw7WWEbI5DU4sOv_Xi-IMMFLj9KMKaFySO4UYcrQNn/exec',
    secure: true, // reads/writes need a Firebase login (apps-script/ttt2-notif-post.gs)
    prefix: 'ttt2_',
    fields: {
      id: ['message_id'], time: ['เวลาเกิดเหตุ'], received: ['เวลาข้อความ'],
      device: ['ชื่ออุปกรณ์', 'ชื่อรถ'], type: ['ประเภทสัญญาณเตือน', 'ประเภท'], group: ['กลุ่มรถ', 'ชื่อกลุ่มรถ'],
      driver: ['พนักงานขับรถ', 'พขร'], speed: ['ความเร็ว (กม./ชม.)', 'ความเร็ว'], area: ['ชื่อพื้นที่'],
      location: ['สถานที่'], lat: ['ละติจูด', 'lat'], lon: ['ลองจิจูด', 'lon'], map: ['แผนที่'], dtc: ['ลิงก์หลักฐาน'],
    },
    build: (get) => ({
      at: thaiTime(get('time')) ?? thaiTime(get('received')),
      device: get('device'),
      type: get('type'),
      group: get('group'),
      driver: blank(get('driver').replace(/\s+/g, ' ')),
      speed: num(get('speed')),
      location: [get('area'), get('location')].filter(Boolean).join(' · '),
      lat: num(get('lat')), lon: num(get('lon')),
      mapUrl: url(get('map')),
      link: url(get('dtc')),
      linkLabel: 'วิดีโอ DTC',
    }),
  },
  bsrc: {
    label: 'BSRC COC',
    group: 'bsrc',
    sub: 'SQL',
    api: 'bsrc', // MySQL API (was apps-script/bsrc-alerts.gs)
    url: 'mysql-api:bsrc',
    secure: true,
    prefix: 'bsrc_',
    fields: {
      id: ['message_id'], time: ['เวลา'], received: ['received_at'],
      device: ['ชื่อรถ'], status: ['สถานะ'], type: ['ประเภท'], group: ['ชื่อกลุ่มรถ', 'ชื่อกลุ่ม'], driver: ['พขร'],
      speed: ['ความเร็ว'], location: ['สถานที่'], lat: ['lat'], lon: ['lon'], map: ['แผนที่'],
      video: ['วิดีโอ mp4', 'วิดีโอ'], other: ['วิดีโอ อื่น'],
    },
    build: (get) => ({
      at: thaiTime(get('time')) ?? thaiTime(get('received')),
      device: get('device'),
      type: get('type') || get('status'),
      sub: get('status'),
      group: get('group'),
      driver: blank(get('driver').replace(/\s+/g, ' ')),
      speed: num(get('speed')),
      location: get('location'),
      lat: num(get('lat')), lon: num(get('lon')),
      mapUrl: url(get('map')),
      video: url(get('video')),
      link: url(get('other')),
      linkLabel: 'วิดีโออื่น',
    }),
  },
  bsrc2: {
    label: 'BSRC COC 2',
    group: 'bsrc', // the same alerts, logged by the second (24-hour) machine into its own sheet
    sub: 'Desk',
    url: 'https://script.google.com/macros/s/AKfycbx7hgiz_BKEF-m2lfdGmV1LyYOt0-5dWXwgu8IbQzqFecrHnMDw3hj9UGcIBD0Bcqfi/exec',
    secure: true, // reads/writes need a Firebase login (apps-script/bsrc2-notif-post.gs)
    prefix: 'bsrc2_',
    fields: {
      id: ['message_id'], time: ['เวลาเกิดเหตุ'], received: ['เวลาข้อความ'],
      device: ['ชื่ออุปกรณ์', 'ชื่อรถ'], type: ['ประเภทสัญญาณเตือน', 'ประเภท'], group: ['กลุ่มรถ', 'ชื่อกลุ่มรถ'],
      driver: ['พนักงานขับรถ', 'พขร'], location: ['สถานที่'], lat: ['ละติจูด', 'lat'], lon: ['ลองจิจูด', 'lon'],
      map: ['แผนที่'], video: ['ลิงก์หลักฐาน', 'วิดีโอ mp4'],
    },
    build: (get) => ({
      at: thaiTime(get('time')) ?? thaiTime(get('received')),
      device: get('device'),
      type: get('type'),
      group: get('group'),
      driver: blank(get('driver').replace(/\s+/g, ' ')),
      location: get('location'),
      lat: num(get('lat')), lon: num(get('lon')),
      mapUrl: url(get('map')),
      video: url(get('video')),
    }),
  },
}

// Each group has two feeds of the same Telegram alerts: SQL (MySQL on the 24-hour PC) and Desk (its Google Sheet).
// Both are written by the same Telegram account, so an alert has the same message_id in both (checked 2026-12-09).
// `mirror` is the other feed of the group: a status set in either tab is saved to both.
for (const [id, s] of Object.entries(SOURCES)) {
  s.mirror = Object.keys(SOURCES).find((o) => o !== id && SOURCES[o].group === s.group) || null
}

// SQL is the main feed: a group's button opens its SQL tab.
export const mainSource = (group) => Object.keys(SOURCES).find((id) => SOURCES[id].group === group && SOURCES[id].api) || group

export function toNotifs(rows, src) {
  if (!rows.length) return []
  const headers = Object.keys(rows[0])
  const key = {}
  for (const [f, names] of Object.entries(src.fields)) {
    key[f] = headers.find((h) => names.some((n) => norm(h) === norm(n)))
  }
  const out = []
  for (const row of rows) {
    const get = (f) => (key[f] ? String(row[key[f]] ?? '').trim() : '')
    const id = get('id')
    if (!/^[\w-]{1,90}$/.test(id)) continue
    const n = src.build(get)
    if (!n.at) continue
    const hasPos = n.lat !== null && n.lon !== null && !(n.lat === 0 && n.lon === 0)
    const type = n.type || '(ไม่ระบุ)'
    out.push({
      deviceNo: '', group: '', driver: '', location: '', satellites: null, speed: null, link: '', video: '', ...n,
      id,
      key: src.prefix + id,
      device: n.device || '(ไม่ระบุ)',
      type,
      sub: n.sub && n.sub !== type ? n.sub : '',
      mapUrl: n.mapUrl || (hasPos ? `https://www.google.com/maps/search/?api=1&query=${n.lat},${n.lon}` : ''),
      raw: row,
    })
  }
  // Newest first; Telegram can resend the same message, keep one per id.
  const seen = new Set()
  return out.sort((a, b) => b.at - a.at).filter((n) => !seen.has(n.id) && seen.add(n.id))
}

/* ---------- the MySQL API on the 24-hour PC (SQL tabs) ---------- */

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

// Like fetchProtectedJson, but for the SQL API. If the call fails, the tunnel may have moved
// (the PC restarted), so read the address again and retry once.
async function fetchLapApi(src, extra) {
  try {
    return await fetchProtectedJson(`${await lapApiBase()}/notif/${src.api}`, extra)
  } catch (e) {
    const fresh = await lapApiBase(true)
    try {
      return await fetchProtectedJson(`${fresh}/notif/${src.api}`, extra)
    } catch (e2) {
      throw new Error(`ฐานข้อมูล SQL ไม่ตอบ (${e2.message}) อาจกำลังรีสตาร์ต ลองใหม่ในอีก 1-2 นาที`)
    }
  }
}

const fetchFeed = (src, extra) => (src.api ? fetchLapApi(src, extra) : fetchProtectedJson(src.url, extra))

export async function loadNotifs(src) {
  if (src.secure) {
    let json
    try {
      json = await fetchFeed(src, { source: 'notif-read', limit: NOTIF_LIMIT })
    } catch (e) {
      throw new Error(`Could not load notifications (${e.message}).`)
    }
    if (json?.error) throw new Error(json.error)
    return toNotifs(decode(json), src)
  }
  const res = await fetch(`${src.url}${src.url.includes('?') ? '&' : '?'}limit=${NOTIF_LIMIT}`, { cache: 'no-store' })
  if (!res.ok) throw new Error(`Could not load notifications (HTTP ${res.status}).`)
  const text = await res.text()
  if (/^\s*<(!doctype|html)/i.test(text)) throw new Error('The link returned a web page, not data. Is the script deployed with access "Anyone"?')
  const json = JSON.parse(text)
  if (json?.error) throw new Error(json.error)
  return toNotifs(decode(json), src)
}

/* ---------- handling status, shared by everyone (Firestore) ---------- */

const COL = 'notifActions'

// Live map of Firestore id (n.key) -> { status, note, byName, at } for alerts at or after `since`.
// PMS and NGV share the collection; ids from the other feed simply never match.
export function watchActions(since, onData, onError) {
  const q = query(collection(db, COL), where('alarmAt', '>=', Timestamp.fromDate(since)))
  return onSnapshot(q, (snap) => {
    const m = new Map()
    snap.forEach((d) => {
      const x = d.data()
      m.set(d.id, { status: x.status, note: x.note || '', byName: x.byName || '', at: x.at?.toDate?.() ?? null })
    })
    onData(m)
  }, onError)
}

const entry = (n, user, status, note) => ({
  status,
  note,
  alarmAt: Timestamp.fromDate(n.at),
  by: user.uid,
  byName: (user.displayName || user.email || '').slice(0, 100),
  at: serverTimestamp(),
})

// The Firestore ids of an alert: its own, and the same alert in the group's other feed,
// so the SQL and Desk tabs show the same status.
const actionKeys = (src, n) => {
  const m = src?.mirror && SOURCES[src.mirror]
  return m ? [n.key, m.prefix + n.id] : [n.key]
}

export function saveAction(n, user, status, note, src) {
  const keys = actionKeys(src, n)
  if (keys.length === 1) return setDoc(doc(db, COL, n.key), entry(n, user, status, note.slice(0, 500)))
  const b = writeBatch(db)
  for (const k of keys) b.set(doc(db, COL, k), entry(n, user, status, note.slice(0, 500)))
  return b.commit()
}

// Several alerts at once (max 500 writes per Firestore batch).
export async function saveActions(list, user, status, notes, src) {
  const writes = list.flatMap((n) => actionKeys(src, n).map((k) => [k, n]))
  for (let i = 0; i < writes.length; i += 500) {
    const b = writeBatch(db)
    for (const [k, n] of writes.slice(i, i + 500)) b.set(doc(db, COL, k), entry(n, user, status, notes(n)))
    await b.commit()
  }
}

/* ---------- where each status change has been saved (SQL / Desk), for the status bar ---------- */

// Per alert of this visit: { sql, desk } each 'pending' | 'retry' | 'ok' | 'missing' (no such row there) | 'error'.
export const TARGETS = [
  { id: 'sql', label: 'SQL' },
  { id: 'desk', label: 'Desk (Sheet)' },
]
export const targetOf = (src) => (src.api ? 'sql' : 'desk')
const syncMap = new Map()
const syncSubs = new Set()
let syncVersion = 0

export const syncOf = (group, id) => syncMap.get(`${group}:${id}`)
export const syncVersionNow = () => syncVersion
export function onSyncChange(fn) {
  syncSubs.add(fn)
  return () => syncSubs.delete(fn)
}

function markSync(src, ids, state, error) {
  const t = targetOf(src)
  for (const id of ids) {
    const k = `${src.group}:${id}`
    const prev = syncMap.get(k) || {}
    syncMap.set(k, { ...prev, [t]: state, [`${t}Err`]: error || '', at: Date.now() })
  }
  syncVersion++
  syncSubs.forEach((fn) => fn(syncVersion))
}

// Totals for one group: { sql: { pending, ok, missing, error }, desk: {...} }.
export function syncTotals(group) {
  const out = Object.fromEntries(TARGETS.map((t) => [t.id, { pending: 0, ok: 0, missing: 0, error: 0 }]))
  for (const [k, v] of syncMap) {
    if (!k.startsWith(`${group}:`)) continue
    for (const t of TARGETS) {
      const s = v[t.id]
      if (!s) continue
      out[t.id][s === 'retry' ? 'pending' : s]++
    }
  }
  return out
}

/* ---------- copy to the Google Sheet row of each alert (apps-script/telegram-notif-post.gs) ---------- */

// The column the script writes the status label into (NOTIF_COLUMNS[0]).
export const SHEET_STATUS_COL = 'สถานะการจัดการ'

// text/plain avoids a CORS preflight, which Apps Script does not answer.
async function postToSheet(src, items) {
  if (src.secure) {
    const json = await fetchFeed(src, { source: 'notif-page', items })
    if (json?.error) throw new Error(json.error)
    return json
  }
  const res = await fetch(src.url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ source: 'notif-page', items }), // source tells doPost this is not a Telegram update
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const text = await res.text()
  if (/^\s*<(!doctype|html)/i.test(text)) throw new Error('สคริปต์ตอบกลับเป็นหน้าเว็บ ยังไม่ได้ Deploy เวอร์ชันใหม่?')
  const json = JSON.parse(text)
  if (json?.error === 'unauthorized' || json?.error === 'bad secret') throw new Error(`สคริปต์ ${src.label} ยังไม่ได้เพิ่ม handleNotifPost ใน doPost หรือยังไม่ได้ Deploy เวอร์ชันใหม่`)
  if (json?.error) throw new Error(json.error)
  return json
}

// The script handles one request at a time (script lock), so rapid clicks used to pile up and time out.
// Each feed gets one queue: clicks within FLUSH_MS go out as a single request, one request in flight
// at a time, and a failed batch is retried with backoff before it is reported.
const FLUSH_MS = 1200
const RETRY_MS = [3000, 10000, 30000]
const queues = new Map()

function queueFor(src) {
  let q = queues.get(src.url)
  if (!q) {
    q = { pending: new Map(), busy: false, timer: null, tries: 0, onError: null }
    queues.set(src.url, q)
  }
  return q
}

function schedule(src, q, ms) {
  clearTimeout(q.timer)
  q.timer = setTimeout(() => flush(src, q), ms)
}

async function flush(src, q) {
  q.timer = null
  if (q.busy || !q.pending.size) return
  q.busy = true
  const batch = [...q.pending.values()]
  q.pending.clear()
  try {
    const json = await postToSheet(src, batch)
    q.tries = 0
    const missing = new Set((json?.notFound || []).map(String))
    const ids = batch.map((it) => String(it.id))
    markSync(src, ids.filter((id) => !missing.has(id)), 'ok')
    if (missing.size) markSync(src, ids.filter((id) => missing.has(id)), 'missing')
  } catch (err) {
    for (const it of batch) if (!q.pending.has(it.id)) q.pending.set(it.id, it) // a newer click wins
    if (q.tries < RETRY_MS.length) {
      q.busy = false
      markSync(src, batch.map((it) => String(it.id)), 'retry', err?.message || String(err))
      schedule(src, q, RETRY_MS[q.tries++])
      return
    }
    q.tries = 0
    const failed = [...q.pending.keys()].map(String)
    q.pending.clear()
    markSync(src, failed, 'error', err?.message || String(err))
    q.onError?.(err)
  }
  q.busy = false
  if (q.pending.size) schedule(src, q, FLUSH_MS)
}

// items: [{ id, status (label), note, by }]. onError runs only after the retries have failed.
export function queueSheet(src, items, onError) {
  const q = queueFor(src)
  if (onError) q.onError = onError
  for (const it of items) q.pending.set(it.id, it)
  markSync(src, items.map((it) => String(it.id)), 'pending')
  if (!q.busy && !q.timer) schedule(src, q, FLUSH_MS) // a send at most FLUSH_MS after the first click, even while clicking on
}

// Send a status change to this feed's store and to the group's other feed (SQL and Desk), each on its own queue.
// onError(err, label) runs per store, only after that store's retries have failed.
export function sendToSheet(src, list, user, status, notes, onError) {
  const by = user.displayName || user.email || ''
  const items = list.map((n) => ({ id: n.id, status: STATUSES[status]?.label ?? status, note: notes(n), by }))
  for (const s of [src, src.mirror && SOURCES[src.mirror]].filter(Boolean)) {
    const label = TARGETS.find((t) => t.id === targetOf(s)).label
    queueSheet(s, items, onError && ((err) => onError(err, label)))
  }
}

// Alerts whose status in Firestore is not in their sheet row yet (e.g. a request that failed earlier).
export function sheetMismatches(items, actions) {
  const out = []
  for (const n of items) {
    const a = actions.get(n.key)
    if (!a || !STATUSES[a.status]) continue
    const inSheet = String(n.raw?.[SHEET_STATUS_COL] ?? '').trim()
    const label = STATUSES[a.status].label
    if (a.status === 'new' ? inSheet && inSheet !== label : inSheet !== label) {
      out.push({ id: n.id, status: label, note: a.note || '', by: a.byName || '' })
    }
  }
  return out
}
