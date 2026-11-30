import { useState } from 'react'
import { labourRuleOn, labourOk, typedLabour, LABOUR_PREFIX, LABOUR_HINT, LABOUR_FLAG, LABOUR_PATTERN } from '../../lib/labourId'

/**
 * The Labour ID box (lib/labourId.js): "EF" already in front (the two letters can be changed), then 8 digits,
 * checked as it is typed, "EF + 8 digits" under it. A saved value that does not fit is shown as it is, flagged,
 * and the form saves with it untouched; once it is changed, it must fit.
 * Without the rule (ADAL_LABOUR_ID_RULE=0): the plain box as before (upper-case).
 */
export default function LabourIdInput({ value, onChange, saved = undefined, className = '', required = false, hint = true, ...rest }) {
  const [touched, setTouched] = useState(false)
  if (!labourRuleOn()) {
    return <input {...rest} required={required} className={className} value={value ?? ''} onChange={e => onChange(e.target.value.toUpperCase())} />
  }
  const v = value ?? ''
  const shown = v === '' && !touched ? LABOUR_PREFIX : v
  // The value she has had for a while, not fitting: kept as it is until someone changes it.
  const legacy = saved != null && saved !== '' && !labourOk(saved) && v === saved
  const good = labourOk(shown)
  const state = legacy ? 'legacy' : /^[A-Z]{0,2}$/.test(shown) ? 'empty' : good ? 'ok' : 'bad'
  return (
    <span className="block">
      <input {...rest}
        required={required}
        pattern={legacy ? undefined : LABOUR_PATTERN}
        title={legacy ? LABOUR_FLAG : LABOUR_HINT}
        inputMode="text" autoCapitalize="characters" spellCheck={false} maxLength={legacy ? undefined : 14}
        className={`${className} ${state === 'bad' ? '!border-amber-500 ring-1 ring-amber-300' : state === 'ok' ? '!border-emerald-500' : ''}`}
        value={shown}
        onFocus={e => { if (v === '') { onChange(LABOUR_PREFIX); setTouched(true); requestAnimationFrame(() => { try { e.target.setSelectionRange(2, 2) } catch {} }) } }}
        onChange={e => { setTouched(true); onChange(typedLabour(e.target.value)) }}
        onBlur={() => { if (v === LABOUR_PREFIX && !required) onChange('') }}
        data-labour-state={state}
      />
      {hint && (
        <span className={`mt-1 block text-[11px] ${state === 'bad' || state === 'legacy' ? 'text-amber-600' : 'text-slate-500'}`} data-labour-hint>
          {state === 'legacy' ? LABOUR_FLAG : state === 'bad' ? `${LABOUR_HINT} (${Math.max(0, shown.replace(/^[A-Z]{0,2}/, '').length)} of 8 digits)` : LABOUR_HINT}
        </span>
      )}
    </span>
  )
}
