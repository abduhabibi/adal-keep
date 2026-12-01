import express from 'express'
import path from 'path'
import fs from 'fs'
import sharp from 'sharp'
import imageToPdf from 'image-to-pdf'
import { upload, generateThumbnail, getRelativePath } from '../services/storage.js'
import { keepReplaced } from '../services/keepOriginals.js'
import { fileURLToPath } from 'url'
import { fetchMissing, ANSWER_MS } from '../services/fileOnDemand.js'
import { thumbnailFile, forgetPictures } from '../services/pictures.js'
import { uploadOnce, uploadState } from '../services/uploadOnce.js'


// The backend folder: where the agency's PCs put the documents they copy (sync/index.js), when
// the program was started from another folder.
const BACKEND = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

const router = express.Router()

// Resolve a DB `path` to an absolute file on disk.
// Historically two writers used two roots:
//   - AI pipeline:      data/SafeStorage/<basename>
//   - UI upload/tray:   uploads/<profileId>/<fieldId>/<uuid>
// Try every candidate so both work.
function resolveStoredPath(file) {
  const cwd = process.cwd()
  const raw = file.path || ''
  const base = path.basename(raw)
  // Files attached by profileFiles.js are stored with their full path.
  if (path.isAbsolute(raw)) { try { if (fs.existsSync(raw)) return raw } catch {} }
  const candidates = [...new Set([cwd, BACKEND])].flatMap(root => [
    path.join(root, 'data/SafeStorage', raw),   // AI files (basename) + data/SafeStorage/<subpath>
    path.join(root, raw),                        // uploads/... paths
    path.join(root, 'data/SafeStorage', base),   // basename fallback
    path.join(root, 'uploads', base),            // last-ditch
  ])
  for (const c of candidates) {
    try { if (c && fs.existsSync(c)) return c } catch {}
  }
  return null
}

// Also try to locate a thumbnail next to the resolved original.
function resolveThumbPath(originalAbs) {
  if (!originalAbs) return null
  const dir = path.dirname(originalAbs)
  const name = path.basename(originalAbs)
  const stem = name.replace(/\.\w+$/, '')
  const candidates = [
    path.join(dir, 'thumbnails', 'thumb_' + stem + '.jpg'),
    path.join(dir, 'thumbnails', 'thumb_' + name),
    path.join(dir, stem + '_thumb.jpg'),
    path.join(dir, stem + '_thumb' + path.extname(name)),
  ]
  for (const c of candidates) {
    try { if (fs.existsSync(c)) return c } catch {}
  }
  return null
}

// Helper to convert Image to PDF
const convertImageToPdf = async (inputPath, outputPath) => {
  return new Promise((resolve, reject) => {
    imageToPdf([inputPath])
      .pipe(fs.createWriteStream(outputPath))
      .on('finish', resolve)
      .on('error', reject)
  })
}

// Helper to convert PDF to Image (First page)
const convertPdfToImage = async (inputPath, outputPath) => {
  try {
    await sharp(inputPath, { pdf: { page: 1 } })
      .jpeg({ quality: 90 })
      .toFile(outputPath)
    return true
  } catch (err) {
    console.error('PDF to Image conversion failed:', err)
    return false
  }
}

/* ==========================================================================
   TRAY ROUTES (Capturing & Unassigned Files)
   ========================================================================== */

// An upload stopped with its X: did it reach the PC? (lib/uploads.js)
router.get('/upload-state/:id', (req, res) => res.set('Cache-Control', 'no-store').json(uploadState(req.params.id)))

// 1. Fetch all unassigned tray files
router.get('/files/tray', async (req, res) => {
  try {
    const db = req.app.locals.db
    const files = await db('files')
      .whereNull('profile_field_id')
      .orderBy('id', 'desc')
    res.json(files)
  } catch (err) {
    console.error('Failed to fetch tray files:', err)
    res.status(500).json({ error: 'Failed to load tray files' })
  }
})

// 2. Capture uploaded file directly into the Tray (unassigned)
router.post('/files/tray', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' })

    const db = req.app.locals.db
    const isImage = req.file.mimetype.startsWith('image/')

    if (isImage) {
      const thumbPath = req.file.path.replace(/(\.\w+)$/, '_thumb$1')
      await generateThumbnail(req.file.path, thumbPath)
    }

    const [fileId] = await db('files').insert({
      profile_field_id: null,
      original_name: req.file.originalname,
      path: getRelativePath(req.file.path),
      mimetype: req.file.mimetype,
      size: req.file.size,
    })

    const newFile = await db('files').where('id', fileId).first()
    res.status(201).json(newFile)
  } catch (err) {
    console.error('Tray upload error:', err)
    res.status(500).json({ error: 'Failed to upload file to tray' })
  }
})

// 3. Assign/Move a file from Tray to a Profile Field (Drag and Drop destination)
// A picture put into Passport, Photo or Full Body Photo is looked at by JEV
// afterwards (services/placement.js): in the wrong box it moves to the right one.
function checkLater(db, profileId, field, fileRow) {
  // Her emergency contact's ID card: read at once, her emergency details filled (emergencyId.js).
  if (fileRow && field?.name === 'Emergency Contact ID') {
    import('../services/emergencyId.js').then(m => m.readEmergencyId(db, Number(profileId), fileRow)).catch(e => console.warn('[emergency-id]', e.message))
    return
  }
  if (!fileRow || !/^image\//.test(fileRow.mimetype || '')) return
  import('../services/placement.js')
    .then(p => p.watched(field.name) && p.checkPlacement(db, Number(profileId), field.name, fileRow, { review: true }))
    .catch(e => console.warn('[placement]', e.message))
}

router.post('/profiles/:id/fields/:fieldId/assign-tray-file', async (req, res) => {
  try {
    const { id: profileId, fieldId } = req.params
    const { fileId } = req.body

    if (!fileId) return res.status(400).json({ error: 'fileId is required' })

    const db = req.app.locals.db

    const field = await db('profile_fields')
      .where('id', fieldId)
      .andWhere('profile_id', profileId)
      .first()

    if (!field) return res.status(404).json({ error: 'Profile field not found' })

    const file = await db('files').where('id', fileId).first()
    if (!file) return res.status(404).json({ error: 'File not found' })

    // Optionally clean up existing files for this field if it only holds one
    const oldFiles = await db('files').where('profile_field_id', fieldId)
    for (const oldFile of oldFiles) {
      keepReplaced(oldFile.path)   // moved to SafeStorage/replaced, not destroyed (services/keepOriginals.js)
      forgetPictures(oldFile.path)
      const thumbPath = oldFile.path.replace(/(\.\w+)$/, '_thumb$1')
      if (fs.existsSync(thumbPath)) fs.unlinkSync(thumbPath)
    }
    await db('files').where('profile_field_id', fieldId).del()

    // Assign file to profile field
    await db('files').where('id', fileId).update({ profile_field_id: fieldId })

    const updatedFile = await db('files').where('id', fileId).first()
    res.json({ success: true, file: updatedFile })
    checkLater(db, profileId, field, updatedFile)
  } catch (err) {
    console.error('Assign tray file error:', err)
    res.status(500).json({ error: 'Failed to assign tray file to profile field' })
  }
})

/* ==========================================================================
   PROFILE FIELD FILES ROUTES
   ========================================================================== */

// Upload file to specific field with optional format conversion
router.post('/profiles/:id/fields/:fieldId/upload', uploadOnce, upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' })

    const { id: profileId, fieldId } = req.params
    const { targetFormat } = req.body // 'image' or 'pdf'
    const db = req.app.locals.db

    const field = await db('profile_fields').where('id', fieldId).andWhere('profile_id', profileId).first()
    if (!field) return res.status(404).json({ error: 'Profile field not found' })

    // The ones it replaces: gone only once the new one is saved (a PC stopped in between lost both).
    const oldFiles = await db('files').where('profile_field_id', fieldId)
    const savedFiles = []

    // 1. Save ORIGINAL file
    if (req.file.mimetype.startsWith('image/')) {
      const thumbPath = req.file.path.replace(/(\.\w+)$/, '_thumb$1')
      await generateThumbnail(req.file.path, thumbPath)
    }

    const [origId] = await db('files').insert({
      profile_field_id: fieldId,
      original_name: `Original_${req.file.originalname}`,
      path: getRelativePath(req.file.path),
      mimetype: req.file.mimetype,
      size: req.file.size,
    })
    savedFiles.push({ id: origId, path: req.file.path, mimetype: req.file.mimetype, size: req.file.size })

    // 2. Convert and save TARGET format if requested
    if (targetFormat) {
      const isOriginalImage = req.file.mimetype.startsWith('image/')
      const targetIsPdf = targetFormat.toLowerCase() === 'pdf'

      let convertedPath = ''
      let convertedMime = ''
      let convertedName = ''

      if (targetIsPdf && isOriginalImage) {
        convertedPath = req.file.path.replace(/\.\w+$/, '.pdf')
        convertedMime = 'application/pdf'
        convertedName = `PDF_${req.file.originalname.replace(/\.\w+$/, '')}.pdf`
        await convertImageToPdf(req.file.path, convertedPath)
      } else if (!targetIsPdf && !isOriginalImage) {
        convertedPath = req.file.path.replace(/\.\w+$/, '.jpg')
        convertedMime = 'image/jpeg'
        convertedName = `Image_${req.file.originalname.replace(/\.\w+$/, '')}.jpg`
        await convertPdfToImage(req.file.path, convertedPath)
        await generateThumbnail(convertedPath, convertedPath.replace(/(\.\w+)$/, '_thumb$1'))
      }

      if (convertedPath && fs.existsSync(convertedPath)) {
        const [convId] = await db('files').insert({
          profile_field_id: fieldId,
          original_name: convertedName,
          path: getRelativePath(convertedPath),
          mimetype: convertedMime,
          size: fs.statSync(convertedPath).size,
        })
        savedFiles.push({ id: convId, path: convertedPath, mimetype: convertedMime, size: fs.statSync(convertedPath).size })
      }
    }

    await db('files').where('profile_field_id', fieldId).whereIn('id', oldFiles.map(f => f.id)).del()
    for (const oldFile of oldFiles) {
      try {
        keepReplaced(oldFile.path)   // moved to SafeStorage/replaced, not destroyed (services/keepOriginals.js)
        forgetPictures(oldFile.path)
        const thumbPath = oldFile.path.replace(/(\.\w+)$/, '_thumb$1')
        if (fs.existsSync(thumbPath)) fs.unlinkSync(thumbPath)
      } catch (e) { console.warn('[files] the one replaced:', e.message) }
    }

    res.json({ success: true, files: savedFiles })
    checkLater(db, profileId, field, await db('files').where('id', origId).first())
  } catch (err) {
    console.error('Upload error:', err)
    res.status(500).json({ error: 'Failed to upload/convert file' })
  }
})

// Get files for a profile field
router.get('/profiles/:id/fields/:fieldId/files', async (req, res) => {
  try {
    const { id: profileId, fieldId } = req.params
    const db = req.app.locals.db
    const files = await db('files')
      .leftJoin('profile_fields', 'files.profile_field_id', 'profile_fields.id')
      .where('profile_fields.profile_id', profileId)
      .andWhere('profile_fields.id', fieldId)
      .select('files.*')
    res.json(files)
  } catch (err) {
    res.status(500).json({ error: 'Failed to load files' })
  }
})

/* ==========================================================================
   FILE MANAGEMENT & DOWNLOADS
   ========================================================================== */

// Delete file
router.delete('/files/:fileId', async (req, res) => {
  try {
    const { fileId } = req.params
    const db = req.app.locals.db
    const file = await db('files').where('id', fileId).first()
    if (!file) return res.status(404).json({ error: 'File not found' })

    // To the Trash (the file and its thumbnail move there), restorable from the main PC.
    const { moveToTrash } = await import('../services/trash.js')
    const trashId = await moveToTrash(db, 'file', fileId, req)
    res.json({ success: true, trash_id: trashId })   // (the toast's Undo: routes/undoDelete.js)
  } catch (err) {
    console.error('Delete error:', err)
    res.status(500).json({ error: 'Failed to delete file' })
  }
})

// Serve file for download
router.get('/files/:fileId/download', async (req, res) => {
  try {
    const { fileId } = req.params
    const db = req.app.locals.db
    const file = await db('files').where('id', fileId).first()
    if (!file) return res.status(404).json({ error: 'File not found' })

    const fullPath = resolveStoredPath(file) || ((await fetchMissing(file, { answerWithinMs: ANSWER_MS })) ? resolveStoredPath(file) : null)
    // Listed here, its file still on another PC: the page shows "coming" and asks again.
    if (!fullPath) return res.status(404).set('X-Adal-Pending', '1').json({ error: 'This file is not on this PC yet — it is being copied from the other PC.', pending: true })

    res.download(fullPath, file.original_name || path.basename(fullPath))
  } catch (err) {
    console.error('Download error:', err)
    res.status(500).json({ error: 'Failed to download file' })
  }
})

// Serve thumbnail
router.get('/files/:fileId/thumbnail', async (req, res) => {
  try {
    const { fileId } = req.params
    const db = req.app.locals.db
    const file = await db('files').where('id', fileId).first()
    if (!file) return res.status(404).json({ error: 'File not found' })

    const fullPath = resolveStoredPath(file) || ((await fetchMissing(file, { answerWithinMs: ANSWER_MS })) ? resolveStoredPath(file) : null)
    // Listed here, its file still on another PC: the page shows "coming" and asks again.
    if (!fullPath) return res.status(404).set('X-Adal-Pending', '1').json({ error: 'This file is not on this PC yet — it is being copied from the other PC.', pending: true })

    // A real thumbnail: the one beside it, else one made once and kept; the file
    // itself while that one is being made (asked again soon: it is small then).
    const thumb = resolveThumbPath(fullPath) || await thumbnailFile(fullPath, file.mimetype)
    const whole = !thumb && /^image\//.test(file.mimetype || '') && (fs.statSync(fullPath).size > 60 * 1024)
    // Kept by the browser for an hour (a file id's picture does not change; a new
    // upload is a new id): reopening a profile shows her pictures with no request.
    res.set('Cache-Control', `private, max-age=${whole ? 60 : 3600}`)
    res.sendFile(thumb || fullPath, { cacheControl: false })
  } catch (err) {
    console.error('Thumbnail error:', err)
    res.status(500).json({ error: 'Failed to load thumbnail' })
  }
})

/* ==========================================================================
   ENCRYPTED UPLOAD ROUTE
   ========================================================================== */

/* MULTI-FILE-ROUTE-MARKER — appends (does not replace) files to a field */
// "Refine" on a Photo or Full Body Photo: the same girl, cleaned and at 4K
// (services/photoRefine.js). The original stays; the refined one is the newest file.
router.post('/files/:fileId/refine', async (req, res) => {
  try {
    const db = req.app.locals.db
    const file = await db('files').where('id', req.params.fileId).first()
    if (!file) return res.status(404).json({ error: 'File not found' })
    const field = await db('profile_fields').where('id', file.profile_field_id).first()
    const { refinePhoto, REFINABLE } = await import('../services/photoRefine.js')
    if (!field || !REFINABLE.includes(field.name)) return res.status(400).json({ error: 'Only a Photo or Full Body Photo can be refined' })
    if (!String(file.mimetype || '').startsWith('image/')) return res.status(400).json({ error: 'That file is not a picture' })
    const { resolveStoredPath } = await import('../services/cvRender.js')
    const src = resolveStoredPath(file.path)
    if (!src || !fs.existsSync(src)) return res.status(404).json({ error: 'The picture is not on this PC' })
    const { refineSmart } = await import('../services/cloudRefine.js')
    const r = await refineSmart(db, fs.readFileSync(src), field.name)
    const dir = path.join(process.cwd(), 'data', 'SafeStorage')
    fs.mkdirSync(dir, { recursive: true })
    const stem = String(file.original_name || field.name).replace(/\.[^.]+$/, '').replace(/[^\w.\-]+/g, '_').slice(0, 60)
    const stored = `${Date.now()}_${stem}-refined.jpg`
    const abs = path.join(dir, stored)
    fs.writeFileSync(abs, r.buf)
    try { await generateThumbnail(abs) } catch {}
    const now = new Date().toISOString()
    const [newId] = await db('files').insert({
      profile_field_id: field.id, original_name: `${stem}-refined.jpg`, path: stored,
      mimetype: 'image/jpeg', size: r.buf.length, created_at: now, updated_at: now,
    })
    console.log(`[refine] ${field.name} of profile ${field.profile_id}: ${r.by}, ${r.width}x${r.height}${r.note ? ' — note: ' + r.note.slice(0, 200) : ''}`)
    res.json({ ok: true, file: await db('files').where('id', newId).first(), by: r.by, width: r.width, height: r.height, ai: r.by !== 'local', cloud: r.by.startsWith('cloud:') })
  } catch (e) {
    console.error('[refine]', e)
    res.status(500).json({ error: 'Refine failed: ' + e.message })
  }
})

router.post('/profiles/:id/fields/:fieldId/files', uploadOnce, upload.array('files', 20), async (req, res) => {
  try {
    const { id: profileId, fieldId } = req.params
    if (!req.files || req.files.length === 0) return res.status(400).json({ error: 'No files uploaded' })
    const db = req.app.locals.db
    const field = await db('profile_fields').where('id', fieldId).andWhere('profile_id', profileId).first()
    if (!field) return res.status(404).json({ error: 'Profile field not found' })
    const inserted = []
    for (const f of req.files) {
      if (f.mimetype.startsWith('image/')) {
        const thumbPath = f.path.replace(/(\.\w+)$/, '_thumb$1')
        try { await generateThumbnail(f.path, thumbPath) } catch (e) {}
      }
      const [fileId] = await db('files').insert({
        profile_field_id: fieldId,
        original_name: f.originalname,
        path: getRelativePath(f.path),
        mimetype: f.mimetype,
        size: f.size,
      })
      inserted.push(await db('files').where('id', fileId).first())
    }

    res.status(201).json({ success: true, files: inserted })
    for (const row of inserted) checkLater(db, profileId, field, row)
  } catch (err) {
    console.error('Multi-upload error:', err)
    res.status(500).json({ error: 'Failed to upload files' })
  }
})

export default router