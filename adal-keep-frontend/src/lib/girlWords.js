/** Short words of the girl tracker in English, Amharic and Arabic (lib/i18n.js picks the language). */
import { getLang } from './i18n'

const W = {
  stage: { cv: ['CV', 'ሲቪ', 'السيرة'], musaned: ['Musaned', 'ሙሳነድ', 'مساند'], waiting: ['Waiting', 'በመጠበቅ', 'انتظار'], selected: ['Selected', 'ተመርጣለች', 'مختارة'], wafid: ['Wafid', 'ዋፊድ', 'وافد'], lmis: ['LMIS', 'LMIS', 'LMIS'], epro: ['EPRO', 'EPRO', 'EPRO'] },
  inFor: ['In {s} {d} days', '{s} ላይ {d} ቀን', 'في {s} منذ {d} يوم'],
  stuck: ['Stuck in {s} {d} days', '{s} ላይ ለ{d} ቀን ቆሟል', 'متوقفة في {s} {d} يوم'],
  waitingLongest: ['Waiting longest', 'ብዙ የጠበቀች', 'الأطول انتظاراً'],
  steps: ['Steps', 'ደረጃዎች', 'المراحل'],
  afterWafid: ['After Wafid', 'ከዋፊድ በኋላ', 'بعد وافد'],
  visa_done: ['Visa', 'ቪዛ', 'التأشيرة'], contract_done: ['Contract', 'ውል', 'العقد'], ticket_done: ['Ticket', 'ትኬት', 'التذكرة'],
  flight_date: ['Flight', 'በረራ', 'الرحلة'], arrival_date: ['Arrived', 'ደረሰች', 'الوصول'],
  followUp: ['Follow-up', 'ክትትል', 'المتابعة'], dayOf: ['Day {d} of 90', 'ቀን {d} ከ90', 'اليوم {d} من 90'], followDone: ['90 days done', '90 ቀን ተጠናቋል', 'اكتملت 90 يوماً'],
  logCall: ['Log call', 'ጥሪ መዝግብ', 'سجّل مكالمة'], whatSaid: ['What was said', 'የተባለው', 'ماذا قيل'], noCalls: ['No calls yet', 'ገና ጥሪ የለም', 'لا مكالمات بعد'],
  dates: ['Dates', 'ቀኖች', 'التواريخ'], wafid_result_date: ['Wafid result ends', 'የዋፊድ ውጤት ያበቃል', 'انتهاء نتيجة وافد'], visa_expiry: ['Visa ends', 'ቪዛ ያበቃል', 'انتهاء التأشيرة'],
  coc_expiry: ['COC ends', 'COC ያበቃል', 'انتهاء COC'], training_expiry: ['Training ends', 'ስልጠና ያበቃል', 'انتهاء التدريب'],
  expired: ['{n} ended on {d}', '{n} {d} ላይ አብቅቷል', '{n} انتهت في {d}'], endsIn: ['{n} ends in {x} days ({d})', '{n} በ{x} ቀን ያበቃል ({d})', '{n} تنتهي خلال {x} يوماً ({d})'],
  n_wafid_result_date: ['Wafid result', 'የዋፊድ ውጤት', 'نتيجة وافد'], n_visa_expiry: ['Visa', 'ቪዛ', 'التأشيرة'], n_coc_expiry: ['COC', 'COC', 'COC'], n_training_expiry: ['Training', 'ስልጠና', 'التدريب'],
  docs: ['Documents', 'ሰነዶች', 'المستندات'], docsFor: ['Documents for {c}', 'ለ{c} ሰነዶች', 'مستندات {c}'], stillNeeds: ['Still needs {n}', 'ገና {n} ይቀራሉ', 'ينقصها {n}'], allIn: ['All in', 'ሁሉም ገብቷል', 'اكتملت'],
  country: ['Country', 'አገር', 'الدولة'], pickCountry: ['Pick her country', 'አገሯን ይምረጡ', 'اختر دولتها'],
  family: ['Family', 'ቤተሰብ', 'العائلة'], family_name: ['Name', 'ስም', 'الاسم'], family_relation: ['Relation', 'ዝምድና', 'القرابة'], family_phone: ['Phone', 'ስልክ', 'الهاتف'],
  consent: ['Consent given', 'ፈቃድ ሰጥተዋል', 'تمت الموافقة'], consent_date: ['On', 'ቀን', 'بتاريخ'], consent_note: ['Note', 'ማስታወሻ', 'ملاحظة'], noConsent: ['No family consent yet', 'የቤተሰብ ፈቃድ ገና የለም', 'لا موافقة من العائلة بعد'],
  arrived: ['Arrived', 'ደርሳለች', 'وصلت'], markArrived: ['✈️ Arrived', '✈️ ደርሳለች', '✈️ وصلت'], notArrived: ['Not arrived', 'አልደረሰችም', 'لم تصل'], undo: ['Undo', 'መልስ', 'تراجع'],
  arrivedOn: ['Arrived {d}', '{d} ደርሳለች', 'وصلت {d}'], noRobot: ['No robot runs for her', 'ሮቦት አይሰራላትም', 'لا يعمل لها روبوت'],
  whyCv: ["Her CV isn't marked complete", 'ሲቪዋ ገና አልተሟላም', 'سيرتها لم تكتمل بعد'],
  whyWaiting: ["She's marked Waiting: add her again only if she's not on Musaned", 'በመጠበቅ ላይ ናት፦ ሙሳነድ ላይ ከሌለች ብቻ እንደገና ያስገቡ', 'هي في الانتظار: أضفها فقط إن لم تكن في مساند'],
  whyUnclear: ['Her step is not clear: add her only if she is not on Musaned', 'ደረጃዋ ግልጽ አይደለም፦ ሙሳነድ ላይ ከሌለች ብቻ ያስገቡ', 'مرحلتها غير واضحة: أضفها فقط إن لم تكن في مساند'],
  save: ['Save', 'አስቀምጥ', 'حفظ'], saved: ['Saved', 'ተቀምጧል', 'تم الحفظ'],
  sameGirl: ['Same name and birth date as', 'ተመሳሳይ ስም እና የትውልድ ቀን፦', 'نفس الاسم وتاريخ الميلاد:'],
  stageDays: ['Days before "stuck"', 'ከስንት ቀን በኋላ "ቆሟል"', 'أيام قبل "متوقفة"'],
  countryDocs: ['Documents per country', 'ሰነዶች በአገር', 'المستندات حسب الدولة'], onePerLine: ['One per line', 'በአንድ መስመር አንድ', 'واحد في كل سطر'],
  addCountry: ['Add country', 'አገር ጨምር', 'أضف دولة'],
}
const I = { en: 0, am: 1, ar: 2 }
export function gw(key, vars = {}) {
  const v = key.includes('.') ? key.split('.').reduce((o, k) => o?.[k], W) : W[key]
  const s = Array.isArray(v) ? (v[I[getLang()] ?? 0] || v[0]) : key
  return s.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '')
}
export const stageName = (s) => (W.stage[s] ? gw(`stage.${s}`) : String(s || '').replace(/_/g, ' '))
