import { Say } from '../lib/shortWords'
import { childrenOrZero } from '../lib/childrenCount'
import GlassSelect from '../components/shared/GlassSelect'
import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ProfileWarnings, SamePassport, SameGirl } from '../components/ProfileChecks'
import toast from 'react-hot-toast'
import api from '../services/api'
import PageHeader from '../components/shared/PageHeader'
import Spinner from '../components/shared/Spinner'
import { REGIONS, regionByName } from '../lib/regions'
import { useAuth } from '../context/AuthContext'
import PassportFirst from '../components/PassportFirst'
import { onPhone } from '../lib/phoneMode'
import { fastEdit, changedOf, mergeFresh } from '../lib/fastEdit'
import LabourIdInput from '../components/shared/LabourIdInput'
import { parts, keptNow, keep } from '../lib/profileCache'
import { cachedGet } from '../lib/deviceCache'

// Her father's name as the emergency contact: his name and his father's (her surname),
// e.g. "ABAGOLE KEDIR". A saved name that was only his first name gets the surname too.
function fatherFull(p = {}) {
  const base = String(p.father_name || p.middle_name || '').trim()
  const sur = String(p.last_name || '').trim()
  if (!base) return ''
  return sur && !base.toUpperCase().split(/s+/).includes(sur.toUpperCase()) ? `${base} ${sur}` : base
}
function emergencyName(p = {}) {
  const e = String(p.emergency_name || '').trim()
  const bare = [p.father_name, p.middle_name].map(x => String(x || '').trim().toUpperCase()).filter(Boolean)
  return (!e || bare.includes(e.toUpperCase())) ? fatherFull(p) || e : e
}

// Her saved religion as one of the choices ("ISLAM" → Muslim), so the list shows it
// and Save is not stopped with "select an item"; another word stays as it is.
function religionOption(v) {
  const t = String(v || '').trim()
  if (/muslim|islam/i.test(t) && !/non/i.test(t)) return 'Muslim'
  if (/christ|orthodox|protestant|pente|evangel/i.test(t)) return 'Christian'
  return t
}

const STATUS_OPTIONS_AM = [
  { value: 'pending', label: 'በመጠባበቅ ላይ' },
  { value: 'in_progress', label: 'በሂደት ላይ' },
  { value: 'completed', label: 'የተጠናቀቀ' },
  { value: 'medical_applied', label: 'ሕክምና › ተመዝግቧል (Applied)', group: 'medical' },
  { value: 'medical_fit', label: 'ሕክምና › ብቁ (Fit)', group: 'medical' },
  { value: 'medical_rejected', label: 'ሕክምና › ውድቅ (Rejected)', group: 'medical' },
]

// Work experience: Musaned's "Experience" field. Countries A→Z.
const EXPERIENCE_OPTIONS = ['No experience', 'Have experience']
const EXPERIENCE_COUNTRIES = [
  'Bahrain', 'Beirut', 'Jordan', 'Kuwait', 'Lebanon', 'Oman', 'Qatar', 'Saudi Arabia', 'United Arab Emirates',
]
// The PC hands out the newest list (services/pagesInfo.js): pages built into a phone app learn a new country without a new app.
let handedOut = null


// Visa & Contract fields (Musaned employment request).
const CONTRACT_KEYS = ["contract_number", "visa_number", "tawassut_number", "musaned_stage", "musaned_payment", "contract_date", "employer_name", "employer_id", "employer_phone", "employer_address", "work_city", "salary", "issuing_authority", "job_title", "musaned_pro"]
const HIDDEN_EXTRA = /^(card|stages)$/
function contractView(p) {
  let data = {}
  try { data = JSON.parse(p.contract_data || '{}') } catch {}
  return {
    chosen_at: p.chosen_at || null,
    checked_at: p.contract_checked_at || null,
    extra: Object.entries(data).filter(([k, v]) => !HIDDEN_EXTRA.test(k) && typeof v === 'string' && v.trim()),
  }
}

const emptyForm = {
  destination_country: '',
  full_name: '',
  order_id: '',
  phone_number: '',
  phone_number_2: '',
  national_id: '',
  passport_number: '',
  status: 'pending',
  broker_id: '',
  notes: '',
  religion: '',
  marital_status: '',
  gender: '',
  children_count: 0,
  weight: '',
  height: '',
  education_level: '',
  mother_name: '',
  father_name: '',
  region: '',
  zone_subcity: '',
  labor_id: '',
  work_experience: 'No experience',
  experience_country: '',
  experience_years: '',
  personal_number: '',
  emergency_name: '',
  tasheer_date: '',
  tasheer_time: '',
  tasheer_center: '',
  tasheer_ref: '',
  wafid_appt_date: '',
  wafid_appt_time: '',
  wafid_center: '',
  wafid_slip_number: '',
  emergency_phone: '',
  emergency_gender: 'Male',
  emergency_relationship: 'Father',
  emergency_labor_id: '',
  cooking_skill: 'None',
  speaks_english: false,
  speaks_arabic: false,
  complexion: '',
  spouse_name: '',
  skills: '',
  previous_employment: '',
  contract_number: '',
  visa_number: '',
  tawassut_number: '',
  musaned_stage: '',
  musaned_payment: '',
  contract_date: '',
  employer_name: '',
  employer_id: '',
  employer_phone: '',
  employer_address: '',
  work_city: '',
  salary: '',
  issuing_authority: '',
  job_title: '',
  musaned_pro: '',
  visa_stage: '',
  visa_application_number: '',
}

// Her row → the form's fields (the PC's answer, or what this window kept of her).
const formFrom = (p) => ({
  full_name: p.full_name || '',
  destination_country: p.destination_country || '',
  order_id: p.order_id || '',
  phone_number: p.phone_number || '',
  phone_number_2: p.phone_number_2 || '',
  national_id: p.national_id || '',
  passport_number: p.passport_number || '',
  status: p.status || 'pending',
  broker_id: p.broker_id ?? '',
  notes: p.notes || '',
  religion: religionOption(p.religion),
  marital_status: p.marital_status || '',
  gender: p.gender || '',
  children_count: childrenOrZero(p.children_count),
  weight: /^normal$/i.test(p.weight || '') ? '' : (p.weight || ''),
  height: /^normal$/i.test(p.height || '') ? '' : (p.height || ''),
  education_level: p.education_level || '',
  mother_name: p.mother_name || '',
  father_name: p.father_name || '',
  region: p.region || '',
  zone_subcity: p.zone_subcity || '',
  labor_id: p.labor_id || '',
  work_experience: p.work_experience || 'No experience',
  experience_country: p.experience_country || '',
  experience_years: p.experience_years ?? '',
  personal_number: p.personal_number || '',
  emergency_name: emergencyName(p),
  tasheer_date: p.tasheer_date || '',
  tasheer_time: p.tasheer_time || '',
  tasheer_center: p.tasheer_center || '',
  tasheer_ref: p.tasheer_ref || '',
  wafid_appt_date: p.wafid_appt_date || '',
  wafid_appt_time: p.wafid_appt_time || '',
  wafid_center: p.wafid_center || '',
  wafid_slip_number: p.wafid_slip_number || '',
  emergency_phone: p.emergency_phone || '',
  emergency_gender: p.emergency_gender || 'Male',
  emergency_relationship: p.emergency_relationship || 'Father',
  emergency_labor_id: p.emergency_labor_id || '',
  cooking_skill: p.cooking_skill || 'None',
  speaks_english: !!p.speaks_english,
  speaks_arabic: !!p.speaks_arabic,
  complexion: p.complexion || '',
  spouse_name: p.spouse_name || '',
  skills: p.skills || '',
  previous_employment: p.previous_employment || '',
  contract_number: p.contract_number || '',
  visa_number: p.visa_number || '',
  tawassut_number: p.tawassut_number || '',
  musaned_stage: p.musaned_stage || '',
  musaned_payment: p.musaned_payment || '',
  contract_date: p.contract_date || '',
  employer_name: p.employer_name || '',
  employer_id: p.employer_id || '',
  employer_phone: p.employer_phone || '',
  employer_address: p.employer_address || '',
  work_city: p.work_city || '',
  salary: p.salary || '',
  issuing_authority: p.issuing_authority || '',
  job_title: p.job_title || '',
  musaned_pro: p.musaned_pro || '',
  visa_stage: p.visa_stage || '',
  visa_application_number: p.visa_application_number || '',
})

// embeddedId / onDone: the form inside the profile page's Edit pop-up (asked on 2026-11-19);
// onDone(saved) closes it instead of moving to another page.
const UNSURE_LABEL = { passport_issue_date: 'Date of issue', place_of_birth: 'Place of birth' }

export default function ProfileFormPage({ embeddedId = null, onDone = null } = {}) {
  const { id: routeId } = useParams()
  const id = embeddedId ? String(embeddedId) : routeId
  const isEdit = Boolean(id)
  const navigate = useNavigate()
  const { activeEmployee, user } = useAuth()
  const [form, setForm] = useState(emptyForm)
  // Her Labour ID as it was saved (a value not fitting the rule is kept as it is: components/shared/LabourIdInput).
  const [labourSaved, setLabourSaved] = useState(undefined)
  const [brokers, setBrokers] = useState([])
  // Who created it (a new profile): the employees to pick from, the signed-in one first.
  const [staff, setStaff] = useState([])
  const [createdBy, setCreatedBy] = useState('')
  useEffect(() => {
    if (isEdit) return
    api.get('/employees').then(r => setStaff(Array.isArray(r.data) ? r.data : [])).catch(() => {})
    setCreatedBy(prev => prev || activeEmployee?.name || '')
  }, [isEdit])
  const [loading, setLoading] = useState(isEdit)
  const [saving, setSaving] = useState(false)
  const [consent, setConsent] = useState(false)           // the candidate agreed to share her data for recruitment
  const [consentWas, setConsentWas] = useState(false)
  const [hydrated, setHydrated] = useState(false)
  useEffect(() => { if (hydrated && labourSaved === undefined) setLabourSaved(isEdit ? form.labor_id : '') }, [hydrated])  // eslint-disable-line react-hooks/exhaustive-deps
  // New profile: the passport comes first (PassportFirst), then a short form.
  const [step, setStep] = useState(isEdit ? 'form' : 'passport')
  const [passport, setPassport] = useState(null)   // what was read + the waiting upload
  const [showAll, setShowAll] = useState(isEdit)
  const [contract, setContract] = useState({ chosen_at: null, checked_at: null, extra: [] })
  // The half-typed new profile is kept on the server as a draft (ADAL_BG_INGEST) until she is saved or it is discarded.
  const [liveCountries, setLiveCountries] = useState(handedOut)
  useEffect(() => {
    if (handedOut) return
    api.get('/experience-countries', { adalNoCache: true, timeout: 8000 }).then(r => { if (r.data?.enabled && r.data.countries?.length) { handedOut = r.data.countries; setLiveCountries(handedOut) } }).catch(() => {})
  }, [])
  const countryList = [...new Set([...EXPERIENCE_COUNTRIES, ...(liveCountries || [])])].sort((a, b) => a.localeCompare(b))
  const [draftInfo, setDraftInfo] = useState(null)
  const [draftReady, setDraftReady] = useState(isEdit)
  useEffect(() => {
    if (isEdit) return
    let alive = true
    api.get('/new-profile/draft', { adalNoCache: true, timeout: 8000 }).then(r => {
      const d = r.data?.draft
      if (!alive || !d?.form) return
      setForm({ ...emptyForm, ...d.form }); setPassport(d.passport || null); setStep(d.step || 'form'); setShowAll(!!d.showAll)
      if (d.createdBy) setCreatedBy(d.createdBy)
      setConsent(!!d.consent); setDraftInfo({ at: d.at })
    }).catch(() => {}).finally(() => { if (alive) setDraftReady(true) })
    return () => { alive = false }
  }, [])
  useEffect(() => {
    if (isEdit || !draftReady || saving || passport?.offline) return
    if (step !== 'form' || (!passport && JSON.stringify(form) === JSON.stringify(emptyForm))) return
    const t = setTimeout(() => api.put('/new-profile/draft', { form, passport, step, showAll, createdBy, consent }, { timeout: 8000 }).catch(() => {}), 1200)
    return () => clearTimeout(t)
  }, [form, passport, step, showAll, createdBy, consent, draftReady, saving])
  const discardDraft = async () => {
    await api.delete('/new-profile/draft').catch(() => {})
    if (passport?.upload) await api.delete(`/new-profile/jobs/${encodeURIComponent(passport.upload)}`).catch(() => {})
    setForm(emptyForm); setPassport(null); setStep('passport'); setShowAll(false); setDraftInfo(null)
  }
  const [checkingContract, setCheckingContract] = useState(false)

  // Look this profile up on Musaned now (the same check that runs every 4 hours).
  const checkContractNow = async () => {
    setCheckingContract(true)
    try {
      const r = await api.post('/contracts/check', { profile_id: Number(id) })
      const one = r.data?.results?.[0]
      if (r.data?.busy) toast('The contract check is already running — try again in a minute.', { icon: '⏳' })
      else if (one?.state === 'signed-out') toast.error('Musaned is signed out: sign in to Musaned, then press again.', { duration: 8000 })
      else if (one?.state === 'not-chosen') toast('Nobody has chosen her on Musaned yet.', { icon: 'ℹ️' })
      else if (one?.state === 'error') toast.error(`Musaned: ${one.error}`, { duration: 8000 })
      else if (one?.state === 'chosen') {
        const p = (await api.get(`/profiles/${id}`)).data
        setForm(f => ({ ...f, ...Object.fromEntries(CONTRACT_KEYS.map(k => [k, p[k] || ''])) }))
        setContract(contractView(p))
        toast.success(`Contract ${p.contract_number || ''} · ${p.musaned_stage || ''}${one.pdfs?.length ? ` · ${one.pdfs.length} PDF(s) saved` : ''}`)
      }
    } catch (e) { toast.error(e.response?.data?.error || 'Could not check Musaned') }
    setCheckingContract(false)
  }

  // Fast edit (lib/fastEdit.js): the row the form was filled from, and how it was saved (for Undo).
  const base = useRef(null)
  const formNow = useRef(form)
  formNow.current = form
  useEffect(() => {
    if (!isEdit || !fastEdit()) return
    let alive = true
    // The brokers: what this device kept, at once; the fresh list behind it (never waited for).
    cachedGet('/brokers', { onSaved: (d) => { if (alive && Array.isArray(d)) setBrokers(d) } }).then(d => { if (alive) setBrokers(d || []) }).catch(() => {})
    const show = (p) => {
      setConsent(!!p.data_consent); setConsentWas(!!p.data_consent)
      setContract(contractView(p))
    }
    const had = keptNow(parts(id).profile)
    if (had?.id) {
      const f = formFrom(had)
      base.current = f
      setForm(f); show(had); setLoading(false); setHydrated(true)
    }
    api.get(`/profiles/${id}`).then(res => {
      if (!alive) return
      const p = res.data
      keep(parts(id).profile, p)
      const fresh = formFrom(p)
      // What the person has typed meanwhile stays; the rest is the PC's.
      setForm(base.current ? mergeFresh(formNow.current, base.current, fresh) : fresh)
      base.current = fresh
      show(p); setLoading(false); setHydrated(true)
    }).catch(() => {
      if (!alive || base.current) return
      toast.error('ፕሮፋይሉን መጫን አልተቻለም')
      if (onDone) onDone(false); else navigate('/profiles')
    })
    return () => { alive = false }
  }, [id, isEdit])  // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (isEdit && fastEdit()) return   // (above)
    let alive = true
    async function boot() {
      try {
        const brokersRes = await api.get('/brokers')
        if (!alive) return
        setBrokers(brokersRes.data || [])

        if (isEdit) {
          const res = await api.get(`/profiles/${id}`)
          if (!alive) return
          const p = res.data
          setConsent(!!p.data_consent); setConsentWas(!!p.data_consent)
          setForm(formFrom(p))
          setContract(contractView(p))
        }
      } catch {
        toast.error(isEdit ? 'ፕሮፋይሉን መጫን አልተቻለም' : 'የፎርም መረጃዎችን መጫን አልተቻለም')
        if (isEdit) { if (onDone) onDone(false); else navigate('/profiles') }
      } finally {
        if (alive) { setLoading(false); setHydrated(true) }
      }
    }
    boot()
    return () => { alive = false }
  }, [id, isEdit, navigate])

  // Defaults from broker — personal number + emergency phone
  useEffect(() => {
    if (!hydrated || !form.broker_id) return
    const broker = brokers.find(b => String(b.id) === String(form.broker_id))
    if (!broker) return
    setForm(f => ({
      ...f,
      personal_number: f.personal_number || broker.contact1 || '',
      emergency_phone: f.emergency_phone || broker.contact1 || '',
    }))
  }, [hydrated, form.broker_id, brokers])

  const setField = (key) => (e) => setForm(prev => ({ ...prev, [key]: e.target.value }))

  // The passport was read: fill what it says. The person adds the rest.
  const fromPassport = (r) => {
    const f = r.fields || {}
    if (r.hand) { toast('The PC is off: type her details — her passport goes with the profile.', { icon: '✍️', duration: 6000 }); setShowAll(true) }
    const place = String(f.place_of_birth || '').trim()
    const low = place.toLowerCase()
    const named = String(f.region || '').trim().toLowerCase()
    const region = (low && REGIONS.find(x => x.name.toLowerCase() === low || x.areas.some(a => a.toLowerCase() === low)))
      || (named && REGIONS.find(x => x.name.toLowerCase() === named))
    const zone = region && region.areas.find(a => a.toLowerCase() === low)
    const sex = String(f.gender || '').toUpperCase().startsWith('F') ? 'F' : String(f.gender || '').toUpperCase().startsWith('M') ? 'M' : ''
    setForm(prev => ({
      ...prev,
      full_name: f.full_name || prev.full_name,
      first_name: f.first_name || '',
      middle_name: f.middle_name || '',
      last_name: f.last_name || '',
      passport_number: f.passport_number || prev.passport_number,
      date_of_birth: f.date_of_birth || '',
      gender: sex || prev.gender,
      place_of_birth: place,
      passport_issue_date: f.passport_issue_date || '',
      passport_expiry_date: f.passport_expiry_date || '',
      ...(f.nationality ? { nationality: f.nationality } : {}),
      ...(region ? { region: region.name, zone_subcity: zone || '' } : {}),
      // The middle name is the father's name: the guardian by default.
      emergency_name: prev.emergency_name || fatherFull({ middle_name: f.middle_name, last_name: f.last_name }),
      father_name: prev.father_name || f.middle_name || '',
    }))
    setPassport(r)
    setStep('form')
  }
  // The place of birth, region and date of issue, a few seconds after the rest
  // (PassportFirst): only what is still empty is filled — never what she typed.
  const laterFromPassport = (f = {}) => {
    const place = String(f.place_of_birth || '').trim()
    const low = place.toLowerCase()
    const named = String(f.region || '').trim().toLowerCase()
    const region = (low && REGIONS.find(x => x.name.toLowerCase() === low || x.areas.some(a => a.toLowerCase() === low)))
      || (named && REGIONS.find(x => x.name.toLowerCase() === named))
    const zone = region && region.areas.find(a => a.toLowerCase() === low)
    setForm(prev => ({
      ...prev,
      ...(!prev.place_of_birth && place ? { place_of_birth: place } : {}),
      ...(!prev.passport_issue_date && f.passport_issue_date ? { passport_issue_date: f.passport_issue_date } : {}),
      ...(!prev.region && region ? { region: region.name, zone_subcity: prev.zone_subcity || zone || '' } : {}),
    }))
    setPassport(p => (p ? { ...p, ...(f.unsure ? { unsure: { ...(p.unsure || {}), ...f.unsure } } : {}), fields: { ...(p.fields || {}), ...Object.fromEntries(Object.entries(f).filter(([k, v]) => v && k !== 'unsure')) } } : p))
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      const payload = {
        ...form,
        broker_id: form.broker_id === '' ? null : Number(form.broker_id),
        children_count: childrenOrZero(form.children_count),
        // Living town: her place of birth unless one is written (the region when neither is).
        ...(String(form.living_town || '').trim() ? {} : (form.place_of_birth || form.region) ? { living_town: form.place_of_birth || form.region } : {}),
        experience_country: form.work_experience === 'Have experience' ? form.experience_country : '',
        experience_years: form.work_experience === 'Have experience' && form.experience_years !== '' ? Number(form.experience_years) : null,
      }
      // Tag the creator so this profile shows under the right employee
      if (!isEdit) {
        // Who made it: asked on the form (the signed-in employee to start with).
        if (!createdBy.trim()) { toast.error('Who created this profile? Pick the employee.'); setSaving(false); return }
        payload.created_by = createdBy.trim()
      }
      // The consent line is its own call (it is logged with who and when); a failure never loses the profile.
      const saveConsent = (pid) => api.post(`/profiles/${pid}/consent`, { consent }).catch(() => toast.error('The profile was saved, but the consent line was not — open her page and tick it again.'))
      if (isEdit && fastEdit() && base.current) {
        // Only what was changed goes; the form closes at once; Undo (3 s) puts back what was there.
        const payloadOf = (f) => ({
          ...f,
          broker_id: f.broker_id === '' ? null : Number(f.broker_id),
          children_count: childrenOrZero(f.children_count),
          ...(String(f.living_town || '').trim() ? {} : (f.place_of_birth || f.region) ? { living_town: f.place_of_birth || f.region } : {}),
          experience_country: f.work_experience === 'Have experience' ? f.experience_country : '',
          experience_years: f.work_experience === 'Have experience' && f.experience_years !== '' ? Number(f.experience_years) : null,
        })
        const before = payloadOf(base.current)
        const changes = changedOf(before, payload)
        const undoOf = Object.fromEntries(Object.keys(changes).map(k => [k, before[k] ?? null]))
        const consentChanged = consent !== consentWas
        if (!Object.keys(changes).length && !consentChanged) { toast('Nothing was changed'); if (onDone) onDone(false); else navigate(`/profiles/${id}`); return }
        const had = keptNow(parts(id).profile)
        if (had?.id) keep(parts(id).profile, { ...had, ...changes })   // her page shows it at once
        const send = (body) => api.put(`/profiles/${id}`, body)
        const done = (saved) => { if (onDone) onDone(saved, saved ? changes : null); else navigate(`/profiles/${id}`) }
        done(false)
        const go = async (body, again) => {
          try {
            if (Object.keys(body).length) await send(body)
            if (consentChanged && !again) await saveConsent(id)
            if (onDone) onDone(true)
            toast(t => (
              <span className="flex items-center gap-3 text-sm">
                <span>ፕሮፋይሉ በስኬት ተዘምኗል</span>
                {Object.keys(undoOf).length > 0 && <button type="button" className="rounded-md bg-slate-800 px-2 py-1 text-xs font-semibold text-white"
                  onClick={() => { toast.dismiss(t.id); send(undoOf).then(() => { if (had?.id) keep(parts(id).profile, { ...had, ...undoOf }); if (onDone) onDone(true); toast('Put back as it was') }).catch(() => toast.error('Could not put it back')) }}>Undo</button>}
              </span>
            ), { duration: 3000, id: `edit-${id}` })
          } catch (err) {
            if (onDone) onDone(true)   // her page shows what the PC has
            toast(t => (
              <span className="flex items-center gap-3 text-sm">
                <span>{err.response?.data?.error || 'Not saved: the PC did not take it.'}</span>
                <button type="button" className="rounded-md bg-teal-600 px-2 py-1 text-xs font-semibold text-white" onClick={() => { toast.dismiss(t.id); go(body, true) }}>Try again</button>
              </span>
            ), { duration: 20000, id: `edit-${id}` })
          }
        }
        go(changes)
        return
      }
      if (isEdit) {
        await api.put(`/profiles/${id}`, payload)
        if (consent !== consentWas) await saveConsent(id)
        toast.success('ፕሮፋይሉ በስኬት ተዘምኗል')
        if (onDone) onDone(true)
        else navigate(`/profiles/${id}`)
      } else if (passport?.offline && passport.file) {
        // Read by Adal Admin while the office PC did not answer: the profile and
        // her passport go together and wait online; the PC makes them when it is back.
        const fd = new FormData()
        fd.append('file', passport.file, passport.filename || 'passport.jpg')
        fd.append('profile', JSON.stringify(payload))
        const res = await api.post('/new-profile/with-passport', fd, { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 120000 })
        // (Made on a phone with the PC off: her number is below 0 until the PC makes her.)
        if (Number(res.data?.id)) { toast.success(res.data.queued ? 'Saved on this phone — the PC adds her when it is on' : 'አዲስ ፕሮፋይል ተፈጥሯል'); navigate(`/profiles/${res.data.id}?next=photos`) }
        else { toast.success('Saved — the office PC makes the profile with her passport as soon as it answers', { duration: 7000 }); navigate('/profiles') }
      } else {
        const res = await api.post('/profiles', payload)
        if (consent) await saveConsent(res.data.id)
        if (passport?.upload) {
          try {
            await api.post('/new-profile/attach', { upload: passport.upload, profileId: res.data.id, filename: passport.filename })
          } catch { toast.error('The profile was made, but the passport file could not be added — drop it on the Passport field.') }
        }
        api.delete('/new-profile/draft').catch(() => {})
        toast.success('አዲስ ፕሮፋይል ተፈጥሯል')
        // Next: her photos, then her CV, then Musaned (the pop-ups on her page).
        navigate(`/profiles/${res.data.id}?next=photos`)
      }
    } catch (err) {
      toast.error(err.response?.data?.error || 'ፕሮፋይሉን ማስቀመጥ አልተቻለም')
    } finally {
      setSaving(false)
    }
  }

  if (loading) return <Spinner back label={isEdit ? 'ፕሮፋይል በመጫን ላይ…' : 'በመጫን ላይ…'} />

  const inputClass = "w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/50 px-3 py-3 text-[15px] text-slate-800 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:border-teal-500 focus:outline-none transition-colors"
  const labelClass = "label mb-1.5 block font-semibold text-sm text-slate-700 dark:text-slate-200"
  const smallInput = "w-full rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-900/40 px-2 py-1.5 text-xs text-slate-700 dark:text-slate-200 focus:border-teal-500 focus:outline-none"
  const smallLabel = "mb-1 block text-[11px] text-slate-500 dark:text-slate-400"

  if (!isEdit && step === 'passport') {
    return (
      <div className="mx-auto max-w-2xl animate-fade-up">
        <PageHeader title="አዲስ ፕሮፋይል" subtitle="Start with the passport — the form fills itself" />
        <PassportFirst onRead={fromPassport} onLater={laterFromPassport} onSkip={() => { setShowAll(true); setStep('form') }} />
      </div>
    )
  }

  // After the passport: only what the passport cannot tell. "More details" opens the rest.
  const quick = !isEdit && passport && !showAll
  const pf = passport?.fields || {}

  return (
    <div className="mx-auto max-w-4xl animate-fade-up">
      <PageHeader
        title={isEdit ? 'ፕሮፋይል አርም' : 'አዲስ ፕሮፋይል'}
        subtitle={isEdit ? 'የደንበኛ ዝርዝሮችን ያዘምኑ' : 'አዲስ ደንበኛ ወደ ስራ ቦታዎ ያክሉ'}
      />

      {/* "Please check" (2026-12-01): a detail read without being sure, or worked out (the date of issue from the expiry). */}
      {!isEdit && passport?.unsure && Object.keys(passport.unsure).length > 0 && (
        <div data-please-check="" className="mb-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-900/20 dark:text-amber-200">
          <b>Please check against her passport:</b>
          {Object.entries(passport.unsure).map(([k, why]) => (
            <div key={k}>{UNSURE_LABEL[k] || k}{form[k] ? ` (${form[k]})` : ''} — {why}</div>
          ))}
        </div>
      )}

      {draftInfo && !isEdit && (
        <div data-draft-notice="" className="mb-3 flex items-center justify-between gap-3 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-800 dark:border-sky-800 dark:bg-sky-900/20 dark:text-sky-200">
          <span>Your unfinished profile is back — nothing was lost.</span>
          <button type="button" onClick={discardDraft} className="font-semibold underline">Discard it</button>
        </div>
      )}
      <form onSubmit={handleSubmit} className="panel space-y-5 p-5 sm:p-6 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700/60 rounded-xl shadow-sm">

        {/* ---- Labor ID first ---- */}
        <div className="rounded-xl p-[2px] bg-gradient-to-r from-teal-500 via-sky-500 to-indigo-500">
          <div className="rounded-[10px] bg-white dark:bg-slate-900 p-3">
            <label className="mb-1.5 block text-xs font-bold uppercase tracking-wide bg-gradient-to-r from-teal-600 via-sky-600 to-indigo-600 bg-clip-text text-transparent" htmlFor="labor_id">Labor ID *</label>
            <LabourIdInput id="labor_id" required className={inputClass + ' font-mono text-base font-semibold'} value={form.labor_id} saved={labourSaved} onChange={v => setForm(f => ({ ...f, labor_id: v }))} />
          </div>
        </div>

        {/* (Nothing read — typed by hand: no "read from the passport" box.) */}
        {passport && !isEdit && !passport.hand && (
          <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-900/20 p-4">
            <p className="mb-3 text-xs font-semibold text-emerald-800 dark:text-emerald-200">
              {passport.verified ? '✓ Read from the passport (its check digits match)' : 'Read from the passport — check these, the passport lines did not fully verify'}
              <span className="ml-2 font-normal text-emerald-700/70 dark:text-emerald-300/70">
                {Number.isFinite(passport.ms) ? `${(passport.ms / 1000).toFixed(1)}s` : ''}{passport.source ? ` · ${passport.source}` : ''}
              </span>
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              {quick && (
                <div className="sm:col-span-2">
                  <label className={labelClass} htmlFor="full_name_q">ሙሉ ስም *</label>
                  <input id="full_name_q" required className={inputClass} value={form.full_name} onChange={setField('full_name')} />
                </div>
              )}
              {[['Passport number', form.passport_number], ['Date of birth', form.date_of_birth], ['Sex', form.gender === 'F' ? 'Female' : form.gender === 'M' ? 'Male' : ''],
                ['Place of birth', form.place_of_birth], ['Region', [form.region, form.zone_subcity].filter(Boolean).join(' · ')], ['Passport expires', pf.passport_expiry_date]]
                .map(([k, v]) => (
                  <div key={k} className="text-sm">
                    <span className="block text-[11px] text-slate-500">{k}</span>
                    <span className="font-medium text-slate-800 dark:text-slate-100">{v || '—'}</span>
                  </div>
                ))}
            </div>
            <ProfileWarnings profile={{ date_of_birth: form.date_of_birth, passport_expiry_date: form.passport_expiry_date || pf.passport_expiry_date }} className="mt-3" />
            <SameGirl name={form.full_name} dob={form.date_of_birth} selfId={id} />
          </div>
        )}

        {quick && (
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className={labelClass} htmlFor="phone_number">ስልክ ቁጥር *</label>
              <input id="phone_number" required type="tel" className={inputClass} placeholder="09XX XXX XXX" value={form.phone_number} onChange={setField('phone_number')} />
            </div>
              <div>
              <label className={labelClass} htmlFor="religion">Religion *</label>
              <GlassSelect id="religion" required className={inputClass} value={form.religion} onChange={setField('religion')}>
                <option value="">— Select —</option>
                <option value="Muslim">Muslim</option>
                <option value="Christian">Christian</option>
                {form.religion && !['Muslim', 'Christian'].includes(form.religion) && <option value={form.religion}>{form.religion}</option>}
              </GlassSelect>
            </div>
            <div>
              <label className={labelClass} htmlFor="marital_status">Marital status *</label>
              <GlassSelect id="marital_status" required className={inputClass} value={form.marital_status} onChange={setField('marital_status')}>
                <option value="">— Select —</option>
                <option value="SINGLE">Single</option>
                <option value="MARRIED">Married</option>
              </GlassSelect>
            </div>
            <div>
              <label className={labelClass} htmlFor="destination_country_q">Destination country *</label>
              <GlassSelect id="destination_country_q" required className={inputClass} value={form.destination_country} onChange={setField('destination_country')}>
                <option value="">— Select —</option>
                {['Kuwait', 'Saudi Arabia', 'Jordan', 'UAE', 'Qatar', 'Bahrain', 'Oman', 'Lebanon'].map(c => <option key={c} value={c}>{c}</option>)}
              </GlassSelect>
            </div>
            <div>
              <label className={labelClass} htmlFor="broker_id_q">ደላላ *</label>
              <GlassSelect id="broker_id_q" required className={inputClass} value={form.broker_id} onChange={setField('broker_id')}>
                <option value="">— Select —</option>
                {brokers.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
              </GlassSelect>
            </div>
            <div className="sm:col-span-2">
              <button type="button" onClick={() => setShowAll(true)} className="text-xs text-teal-700 dark:text-teal-300 hover:underline">
                More details (experience, guardian, languages…) ▸
              </button>
            </div>
          </div>
        )}

        {!isEdit && (
          <div className="rounded-xl border-2 border-teal-200 bg-teal-50/50 p-3 dark:border-teal-800 dark:bg-teal-900/10">
            <label className={labelClass} htmlFor="created_by">Who created this profile? *</label>
            <GlassSelect id="created_by" required className={inputClass} value={createdBy} onChange={e => setCreatedBy(e.target.value)}>
              <option value="">— Pick the employee —</option>
              {staff.map(s => <option key={s.id} value={s.name}>{s.name}</option>)}
              {createdBy && !staff.some(s => s.name === createdBy) && <option value={createdBy}>{createdBy}</option>}
            </GlassSelect>
          </div>
        )}

        {!quick && <>
        {/* ---- Core ---- */}
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className={labelClass} htmlFor="full_name">ሙሉ ስም *</label>
            <input id="full_name" required className={inputClass} value={form.full_name} onChange={setField('full_name')} />
          </div>
          <div>
            <label className={labelClass} htmlFor="phone_number">ስልክ ቁጥር *</label>
            <input id="phone_number" required type="tel" className={inputClass} placeholder="251 9XX XXX XXX" value={form.phone_number} onChange={setField('phone_number')} />
          </div>
          <div>
            <label className={labelClass} htmlFor="passport_number">ፓስፖርት ቁጥር</label>
            <input id="passport_number" className={inputClass} value={form.passport_number} onChange={setField('passport_number')} />
            <SamePassport number={form.passport_number} selfId={id} />
            <SameGirl name={form.full_name} dob={form.date_of_birth} selfId={id} />
          </div>
          <div className="sm:col-span-2">
            <label className={labelClass} htmlFor="broker_id">ደላላ *</label>
            <GlassSelect id="broker_id" required className={inputClass} value={form.broker_id} onChange={setField('broker_id')}>
              <option value="">ያልተመደበ</option>
              {brokers.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
            </GlassSelect>
          </div>
        </div>

        {/* ---- CV fields ---- */}
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className={labelClass} htmlFor="destination_country">
              Destination Country *
              <span className="ml-2 text-[10px] text-teal-600 font-semibold">
                (Kuwait auto-starts Police Clearance)
              </span>
            </label>
            <GlassSelect
              id="destination_country"
              required
              className={inputClass}
              value={form.destination_country}
              onChange={setField('destination_country')}
            >
              <option value="">— Select —</option>
              <option value="Kuwait">Kuwait</option>
              <option value="Saudi Arabia">Saudi Arabia</option>
              <option value="Jordan">Jordan</option>
              <option value="UAE">UAE</option>
              <option value="Qatar">Qatar</option>
              <option value="Bahrain">Bahrain</option>
              <option value="Oman">Oman</option>
              <option value="Lebanon">Lebanon</option>
            </GlassSelect>
          </div>
          <div>
            <label className={labelClass} htmlFor="religion">Religion *</label>
            <GlassSelect id="religion" required className={inputClass} value={form.religion} onChange={setField('religion')}>
              <option value="">— Select —</option>
              <option value="Muslim">Muslim</option>
              <option value="Christian">Christian</option>
              {form.religion && !['Muslim', 'Christian'].includes(form.religion) && <option value={form.religion}>{form.religion}</option>}
            </GlassSelect>
          </div>
          <div>
            <label className={labelClass} htmlFor="marital_status">Marital status *</label>
            <GlassSelect id="marital_status" required className={inputClass} value={form.marital_status} onChange={setField('marital_status')}>
              <option value="">— Select —</option>
              <option value="SINGLE">Single</option>
              <option value="MARRIED">Married</option>
            </GlassSelect>
          </div>
          <div>
            <label className={labelClass} htmlFor="children_count">Children count</label>
            <input id="children_count" type="number" min="0" className={inputClass} value={form.children_count} onChange={setField('children_count')} />
          </div>
          <div>
            <label className={labelClass} htmlFor="work_experience">Work experience</label>
            <GlassSelect id="work_experience" className={inputClass} value={form.work_experience}
              onChange={e => setForm(f => {
                const has = e.target.value === 'Have experience'
                return { ...f, work_experience: e.target.value, experience_country: has ? f.experience_country : '', experience_years: has ? f.experience_years : '' }
              })}>
              {EXPERIENCE_OPTIONS.map(o => <option key={o} value={o}>{o}</option>)}
            </GlassSelect>
          </div>
          {form.work_experience === 'Have experience' && (
            <div>
              <label className={labelClass} htmlFor="experience_country">Experience country *</label>
              <GlassSelect id="experience_country" required className={inputClass} value={form.experience_country} onChange={setField('experience_country')}>
                <option value="">— Select —</option>
                {countryList.map(c => <option key={c} value={c}>{c}</option>)}
              </GlassSelect>
            </div>
          )}
          {form.work_experience === 'Have experience' && (
            <div>
              <label className={labelClass} htmlFor="experience_years">Years Of Experience *</label>
              <input id="experience_years" type="number" min="1" max="40" required className={inputClass}
                value={form.experience_years} onChange={setField('experience_years')} />
            </div>
          )}
          <div>
            <label className={labelClass} htmlFor="personal_number">Personal number (auto from broker)</label>
            <input id="personal_number" className={inputClass} value={form.personal_number} onChange={setField('personal_number')} />
          </div>
          <div>
            <label className={labelClass} htmlFor="cooking_skill">Cooking skill</label>
            <GlassSelect id="cooking_skill" className={inputClass} value={form.cooking_skill} onChange={setField('cooking_skill')}>
              <option value="None">None</option>
              <option value="Cooking">Cooking</option>
              <option value="Cooking Helper">Cooking Helper</option>
            </GlassSelect>
          </div>
          <div>
            <label className={labelClass} htmlFor="speaks_english">Speaks English</label>
            <GlassSelect id="speaks_english" className={inputClass} value={form.speaks_english ? 'yes' : 'no'}
              onChange={e => setForm(f => ({ ...f, speaks_english: e.target.value === 'yes' }))}>
              <option value="no">No</option>
              <option value="yes">Yes</option>
            </GlassSelect>
          </div>
          <div>
            <label className={labelClass} htmlFor="speaks_arabic">Speaks Arabic</label>
            <GlassSelect id="speaks_arabic" className={inputClass} value={form.speaks_arabic ? 'yes' : 'no'}
              onChange={e => setForm(f => ({ ...f, speaks_arabic: e.target.value === 'yes' }))}>
              <option value="no">No</option>
              <option value="yes">Yes</option>
            </GlassSelect>
          </div>
        </div>

        {/* ---- Rarely used: kept, editable, folded away ---- */}
        <details className="rounded-xl border border-slate-200 dark:border-slate-700 p-4 group">
          <summary className="cursor-pointer text-sm font-semibold text-slate-600 dark:text-slate-300 select-none">More details — order ID, status, national ID, emergency contact, appointments, visa & contract, second phone, height, weight …</summary>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div>
              <label className={smallLabel} htmlFor="phone_number_2">Second phone</label>
              <input id="phone_number_2" type="tel" className={smallInput} placeholder="09XX XXX XXX" value={form.phone_number_2} onChange={setField('phone_number_2')} />
            </div>
          <div>
            <label className={smallLabel} htmlFor="weight">Weight</label>
            <input id="weight" className={smallInput} value={form.weight} onChange={setField('weight')} placeholder="55–65, filled by itself" inputMode="decimal" />
          </div>
          <div>
            <label className={smallLabel} htmlFor="height">Height</label>
            <input id="height" className={smallInput} value={form.height} onChange={setField('height')} placeholder="155–165, filled by itself" inputMode="decimal" />
          </div>
          <div>
            <label className={smallLabel} htmlFor="education_level">Education</label>
            <input id="education_level" className={smallInput} value={form.education_level} onChange={setField('education_level')} />
          </div>
          <div>
            <label className={smallLabel} htmlFor="region">Region</label>
            <GlassSelect id="region" className={smallInput} value={form.region}
              onChange={e => setForm(f => ({ ...f, region: e.target.value, zone_subcity: '' }))}>
              <option value="">— Select —</option>
              {REGIONS.map(r => <option key={r.name} value={r.name}>{r.name}</option>)}
            </GlassSelect>
          </div>
          <div>
            <label className={smallLabel} htmlFor="zone_subcity">{regionByName(form.region)?.label || 'Zone / Sub-city'}</label>
            <GlassSelect id="zone_subcity" className={smallInput} value={form.zone_subcity} onChange={setField('zone_subcity')} disabled={!form.region}>
              <option value="">— Select —</option>
              {(regionByName(form.region)?.areas || []).map(a => <option key={a} value={a}>{a}</option>)}
            </GlassSelect>
          </div>
          <div>
            <label className={smallLabel} htmlFor="complexion">Complexion</label>
            <input id="complexion" className={smallInput} value={form.complexion} onChange={setField('complexion')} />
          </div>
          <div>
            <label className={smallLabel} htmlFor="spouse_name">Spouse's name</label>
            <input id="spouse_name" className={smallInput} value={form.spouse_name} onChange={setField('spouse_name')} />
          </div>
          <div>
            <label className={smallLabel} htmlFor="skills">Skills</label>
            <input id="skills" className={smallInput} value={form.skills} onChange={setField('skills')} />
          </div>
          <div>
            <label className={smallLabel} htmlFor="previous_employment">Previous employment</label>
            <input id="previous_employment" className={smallInput} value={form.previous_employment} onChange={setField('previous_employment')} />
          </div>
          </div>
          <p className="mt-5 mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">Order, status, ID and her emergency contact</p>
          <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className={labelClass} htmlFor="order_id">Order ID</label>
            <input id="order_id" className={inputClass} value={form.order_id} onChange={setField('order_id')} />
          </div>
          <div>
            <label className={labelClass} htmlFor="status">ሁኔታ</label>
            <GlassSelect id="status" className={inputClass} value={form.status} onChange={setField('status')}>
              {STATUS_OPTIONS_AM.filter(s => !s.group).map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
              <optgroup label="ሕክምና · Medical (Wafid)">
                {STATUS_OPTIONS_AM.filter(s => s.group === 'medical').map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
              </optgroup>
            </GlassSelect>
          </div>
          <div>
            <label className={labelClass} htmlFor="national_id">ብሔራዊ መታወቂያ</label>
            <input id="national_id" className={inputClass} value={form.national_id} onChange={setField('national_id')} />
          </div>
          <div>
            <label className={labelClass} htmlFor="emergency_name">Emergency name (her father — from the middle name)</label>
            <input id="emergency_name" className={inputClass} value={form.emergency_name} onChange={setField('emergency_name')} />
          </div>
          <div>
            <label className={labelClass} htmlFor="emergency_phone">Emergency phone (auto from broker)</label>
            <input id="emergency_phone" className={inputClass} value={form.emergency_phone} onChange={setField('emergency_phone')} />
          </div>
          <div>
            <label className={labelClass} htmlFor="emergency_gender">Emergency gender</label>
            <GlassSelect id="emergency_gender" className={inputClass} value={form.emergency_gender} onChange={setField('emergency_gender')}>
              <option value="Male">Male</option>
              <option value="Female">Female</option>
            </GlassSelect>
          </div>
          <div>
            <label className={labelClass} htmlFor="emergency_relationship">Emergency relationship</label>
            <GlassSelect id="emergency_relationship" className={inputClass} value={form.emergency_relationship} onChange={setField('emergency_relationship')}>
              <option value="Father">Father</option>
              <option value="Mother">Mother</option>
              <option value="Brother">Brother</option>
              <option value="Sister">Sister</option>
              <option value="Spouse">Spouse</option>
              <option value="Other">Other</option>
            </GlassSelect>
          </div>
          {/* Saudi Arabia: LMIS adds the emergency contact person by their own Labor ID (the LMIS contract robot). */}
          {/saudi/i.test(form.destination_country || '') && (
            <div>
              <label className={labelClass} htmlFor="emergency_labor_id">Emergency contact Labor ID (LMIS)</label>
              <input id="emergency_labor_id" className={inputClass + ' font-mono'} placeholder="EF…" value={form.emergency_labor_id}
                onChange={e => setForm(f => ({ ...f, emergency_labor_id: e.target.value.toUpperCase() }))} />
            </div>
          )}
          </div>
          <div className="mt-5">
        {/* ---- Appointment slips: Tasheer (visa biometrics) and the Wafid medical — a reminder the day before ---- */}
        <div className="rounded-xl border border-slate-200 p-4 dark:border-slate-700">
          <p className="mb-3 text-sm font-semibold text-slate-700 dark:text-slate-200">📅 Appointments <Say as="span" className="font-normal text-xs text-slate-500">— a reminder comes the day before; the slips go in Documents (Tasheer Slip; the Wafid one in Appointment Slip)</Say></p>
          {[['tasheer', 'Tasheer (visa biometrics)', ['tasheer_date', 'tasheer_time', 'tasheer_center', 'tasheer_ref'], 'Reference number'],
            ['wafid', 'Wafid medical', ['wafid_appt_date', 'wafid_appt_time', 'wafid_center', 'wafid_slip_number'], 'Slip number']].map(([k, title, [d, t, c, r], refLabel]) => (
            <div key={k} className="mb-3 last:mb-0">
              <p className="mb-1 text-xs font-bold uppercase tracking-wide text-teal-700 dark:text-teal-300">{title}</p>
              <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
                <div><label className={smallLabel} htmlFor={d}>Date</label><input id={d} type="date" className={smallInput} value={form[d]} onChange={setField(d)} /></div>
                <div><label className={smallLabel} htmlFor={t}>Time</label><input id={t} type="time" className={smallInput} value={form[t]} onChange={setField(t)} /></div>
                <div><label className={smallLabel} htmlFor={c}>{k === 'tasheer' ? 'Centre' : 'Medical centre'}</label><input id={c} className={smallInput} value={form[c]} onChange={setField(c)} placeholder={k === 'tasheer' ? 'Addis Ababa' : ''} /></div>
                <div><label className={smallLabel} htmlFor={r}>{refLabel}</label><input id={r} className={smallInput} value={form[r]} onChange={setField(r)} /></div>
              </div>
            </div>
          ))}
        </div>

          </div>
          <div className="mt-5">
        {/* ---- Visa & Contract: from the Musaned employment request ---- */}
        {isEdit && (
          <section className="rounded-xl border-2 border-indigo-200 dark:border-indigo-800 p-4 space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <h3 className="font-display text-lg font-bold">Visa &amp; Contract</h3>
              {contract.chosen_at
                ? <span className="rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300 px-3 py-0.5 text-xs font-semibold">Chosen {new Date(contract.chosen_at).toLocaleDateString()}</span>
                : <span className="rounded-full bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300 px-3 py-0.5 text-xs">Not chosen yet</span>}
              {form.musaned_stage && <span className="rounded-full bg-indigo-100 text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-300 px-3 py-0.5 text-xs font-semibold">{form.musaned_stage}</span>}
              {!onPhone() && <button type="button" disabled={checkingContract} onClick={checkContractNow}
                className="ml-auto rounded-lg border border-indigo-300 px-3 py-1.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-900/20 disabled:opacity-50">
                {checkingContract ? 'Looking on Musaned…' : 'Check Musaned now'}
              </button>}
            </div>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <div>
              <label className={labelClass} htmlFor="contract_number">Contract number</label>
              <input id="contract_number" className={inputClass} value={form.contract_number} onChange={setField('contract_number')} />
            </div>
            <div>
              <label className={labelClass} htmlFor="visa_number">Visa number</label>
              <input id="visa_number" className={inputClass} value={form.visa_number} onChange={setField('visa_number')} />
            </div>
            <div>
              <label className={labelClass} htmlFor="tawassut_number">Tawassut contract no.</label>
              <input id="tawassut_number" className={inputClass} value={form.tawassut_number} onChange={setField('tawassut_number')} />
            </div>
            <div>
              <label className={labelClass} htmlFor="musaned_stage">Musaned stage</label>
              <input id="musaned_stage" className={inputClass} value={form.musaned_stage} onChange={setField('musaned_stage')} />
            </div>
            <div>
              <label className={labelClass} htmlFor="musaned_payment">Payment</label>
              <input id="musaned_payment" className={inputClass} value={form.musaned_payment} onChange={setField('musaned_payment')} />
            </div>
            <div>
              <label className={labelClass} htmlFor="contract_date">Contract date</label>
              <input id="contract_date" className={inputClass} value={form.contract_date} onChange={setField('contract_date')} />
            </div>
            <div>
              <label className={labelClass} htmlFor="employer_name">Employer name</label>
              <input id="employer_name" className={inputClass} value={form.employer_name} onChange={setField('employer_name')} />
            </div>
            <div>
              <label className={labelClass} htmlFor="employer_id">Employer national ID</label>
              <input id="employer_id" className={inputClass} value={form.employer_id} onChange={setField('employer_id')} />
            </div>
            <div>
              <label className={labelClass} htmlFor="employer_phone">Employer mobile</label>
              <input id="employer_phone" className={inputClass} value={form.employer_phone} onChange={setField('employer_phone')} />
            </div>
            <div>
              <label className={labelClass} htmlFor="employer_address">Employer address</label>
              <input id="employer_address" className={inputClass} value={form.employer_address} onChange={setField('employer_address')} />
            </div>
            <div>
              <label className={labelClass} htmlFor="work_city">City of work</label>
              <input id="work_city" className={inputClass} value={form.work_city} onChange={setField('work_city')} />
            </div>
            <div>
              <label className={labelClass} htmlFor="salary">Salary</label>
              <input id="salary" className={inputClass} value={form.salary} onChange={setField('salary')} />
            </div>
            <div>
              <label className={labelClass} htmlFor="issuing_authority">Issuing authority</label>
              <input id="issuing_authority" className={inputClass} value={form.issuing_authority} onChange={setField('issuing_authority')} />
            </div>
            <div>
              <label className={labelClass} htmlFor="job_title">Job</label>
              <input id="job_title" className={inputClass} value={form.job_title} onChange={setField('job_title')} />
            </div>
            <div>
              <label className={labelClass} htmlFor="musaned_pro">PRO / recruitment office</label>
              <input id="musaned_pro" className={inputClass} value={form.musaned_pro} onChange={setField('musaned_pro')} />
            </div>
            <div>
              <label className={labelClass} htmlFor="visa_stage">Visa stage (visa platform)</label>
              <input id="visa_stage" className={inputClass} value={form.visa_stage} onChange={setField('visa_stage')} />
            </div>
            <div>
              <label className={labelClass} htmlFor="visa_application_number">Visa application number</label>
              <input id="visa_application_number" className={inputClass} value={form.visa_application_number} onChange={setField('visa_application_number')} />
            </div>
            </div>
            {contract.extra.length > 0 && (
              <details>
                <summary className="cursor-pointer text-xs font-semibold text-slate-500">Everything else Musaned shows ({contract.extra.length})</summary>
                <dl className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-2 text-sm">
                  {contract.extra.map(([k, v]) => <div key={k} className="flex gap-2"><dt className="text-slate-500 shrink-0">{k}:</dt><dd className="font-medium break-words">{v}</dd></div>)}
                </dl>
              </details>
            )}
            {contract.checked_at && <p className="text-[11px] text-slate-400">Last looked: {new Date(contract.checked_at).toLocaleString()}</p>}
          </section>
        )}

          </div>
        </details>

        </>}

        {!quick && <div>
          <label className={labelClass} htmlFor="notes">ማስታወሻዎች</label>
          <textarea id="notes" rows={4} className={`${inputClass} resize-y`} placeholder="ስለዚህ ደንበኛ ጠቃሚ የሆኑ መረጃዎች…" value={form.notes} onChange={setField('notes')} />
        </div>}

        <div className="flex flex-wrap gap-3 border-t border-slate-200 dark:border-slate-700 pt-5">
          <button type="submit" className="px-5 py-2.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white font-medium text-sm transition-colors disabled:opacity-50" disabled={saving}>
            {saving ? 'በማስቀመጥ ላይ…' : isEdit ? 'ለወጦችን አስቀምጥ' : 'ፕሮፋይል ፍጠር'}
          </button>
          <button type="button" className="px-5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium text-sm transition-colors" onClick={() => (onDone ? onDone(false) : navigate(isEdit ? `/profiles/${id}` : '/profiles'))}>
            ሰርዝ
          </button>
        </div>
      </form>
    </div>
  )
}