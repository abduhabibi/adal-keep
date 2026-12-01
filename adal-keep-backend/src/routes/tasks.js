import { Router } from 'express'
const router = Router()

const OPEN = ['pending', 'todo', 'in_progress', 'ongoing']
// What a person can still act on: notices (reminders, medicals, Wafid, WhatsApp) go
// stale after a day, finished tasks after a week. The list and the top bar's number
// use the same rule, so what the badge says is what the page shows.
const DAY = 24 * 3600e3
const alive = (t, now = Date.now()) => {
  const at = Date.parse(t.created_at) || now
  return OPEN.includes(t.status) ? (t.type !== 'automation' || now - at < DAY) : now - at < 7 * DAY
}

router.get('/', async (req, res) => {
  try {
    const db = req.app.locals.db
    const rows = (await db('tasks').orderBy('created_at', 'desc')).filter(t => alive(t)).slice(0, 500)
    res.json(rows)
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Failed to load tasks' })
  }
})

// The top bar's number: tasks still to do (it asked for every task, with all
// their text, every 10 s just to count them).
router.get('/count', async (req, res) => {
  try {
    const db = req.app.locals.db
    const rows = (await db('tasks').select('status', 'type', 'created_at')).filter(t => alive(t))
    const by_status = {}
    for (const r of rows) by_status[r.status || ''] = (by_status[r.status || ''] || 0) + 1
    const undone = OPEN.reduce((t, s) => t + (by_status[s] || 0), 0)
    res.json({ undone, by_status, total: rows.length })
  } catch (err) {
    res.status(500).json({ error: 'Failed to count tasks' })
  }
})

// The phone app asks every few seconds: "any new call for a person?" —
// runs' notices (type 'automation') newer than `after` (a task id).
router.get('/calls', async (req, res) => {
  try {
    const db = req.app.locals.db
    const after = Number(req.query.after) || 0
    const q = db('tasks').where('type', 'automation').orderBy('id', 'desc').limit(20).select('id', 'title', 'description', 'profile_id', 'created_at', 'payload')
    const rows = after ? await q.where('id', '>', after) : await q.limit(1)
    res.json(rows.map(({ payload, ...r }) => { let run = null, link = null; try { const j = JSON.parse(payload || '{}'); run = j.run || null; link = j.link || null } catch {} return { ...r, run, link } }))
  } catch (err) {
    res.status(500).json({ error: 'Failed to load calls' })
  }
})

// Documents Adal Keep noticed in the last day: waiting, being read (and on
// which step), added to a profile, or not added and why. The Tasks page shows them.
router.get('/documents', async (req, res) => {
  try {
    const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString()
    const rows = await req.app.locals.db('ingest_queue')
      .where('created_at', '>=', since)
      .where(q => q.whereNull('last_error').orWhereNot('last_error', 'was already in the folder'))
      .orderBy('id', 'desc').limit(40)
      .select('id', 'filename', 'status', 'stage', 'result', 'last_error', 'attempts', 'created_at', 'started_at', 'updated_at')
    res.json({ now: new Date().toISOString(), rows: rows.map(r => {
      let result = null
      try { result = r.result ? JSON.parse(r.result) : null } catch {}
      return { ...r, result }
    }) })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

// What is being read right now (name and percent) and how many wait: the bar
// under the search box on the Profiles page, asked every 1–2 s while it shows.
// The "a girl was chosen / moved on" notices (services/chosenNotify.js): every window shows each one once, as a 3-second toast.
// "Create her CV now?" / "Send her to Musaned now?" (services/askCvFirst.js): the windows and phones show them with Yes / Not now.
router.get('/ask', async (req, res) => {
  try {
    const A = await import('../services/askCvFirst.js')
    if (!A.askCvOn()) return res.json({ enabled: false, items: [] })
    res.json({ enabled: true, items: await A.openQuestions(req.app.locals.db) })
  } catch (e) { res.status(500).json({ error: e.message }) }
})
router.post('/ask/:id', async (req, res) => {
  try {
    const A = await import('../services/askCvFirst.js')
    res.json(await A.answer(req.app.locals.db, Number(req.params.id), req.body?.yes === true || req.body?.answer === 'yes'))
  } catch (e) { res.status(e.status || 500).json({ error: e.message }) }
})

router.get('/chosen', async (req, res) => {
  try {
    const { chosenFeed, chosenNotifyOn } = await import('../services/chosenNotify.js')
    if (!chosenNotifyOn()) return res.json({ enabled: false, max: 0, items: [] })
    res.json({ enabled: true, ...(await chosenFeed(req.app.locals.db, req.query.after)) })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

router.get('/reading', async (req, res) => {
  try {
    const { readingNow } = await import('../services/ingestQueue.js')
    res.json(await readingNow(req.app.locals.db))
  } catch (e) { res.status(500).json({ error: e.message }) }
})

router.post('/', async (req, res) => {
  try {
    const db = req.app.locals.db
    const { title, description, status = 'pending', priority = 'medium' } = req.body || {}
    if (!title) return res.status(400).json({ error: 'title required' })
    const [id] = await db('tasks').insert({
      title,
      description: description || null,
      status,
      priority,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    })
    const row = await db('tasks').where({ id }).first()
    res.status(201).json(row)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

router.patch('/:id', async (req, res) => {
  try {
    const db = req.app.locals.db
    const allowed = ['title', 'description', 'status', 'priority', 'assigned_to']
    const patch = {}
    for (const k of allowed) {
      if (req.body[k] !== undefined) patch[k] = req.body[k]
    }
    patch.updated_at = new Date().toISOString()
    await db('tasks').where({ id: req.params.id }).update(patch)
    const row = await db('tasks').where({ id: req.params.id }).first()
    res.json(row)
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// Many at once ("Remove all", "Clear completed"): one call, done here one by one (to Trash).
router.post('/clear', async (req, res) => {
  try {
    const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).map(Number).filter(Boolean).slice(0, 2000)
    const { moveToTrash } = await import('../services/trash.js')
    let removed = 0, failed = 0
    for (const id of ids) {
      try { await moveToTrash(req.app.locals.db, 'task', id, req); removed++ } catch (e) { failed++; console.error('[tasks/clear]', id, e.message) }
    }
    // Never "success" while tasks are still there: the page reloads and says so.
    if (failed) return res.status(500).json({ success: false, removed, failed, error: `${failed} task(s) could not be removed` })
    res.json({ success: true, removed })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

router.delete('/:id', async (req, res) => {
  try {
    const { moveToTrash } = await import('../services/trash.js')
    await moveToTrash(req.app.locals.db, 'task', req.params.id, req)
    res.json({ success: true })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

export default router
