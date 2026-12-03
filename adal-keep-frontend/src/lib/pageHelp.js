/**
 * Short help for each page (the owner, 2026-12-03, #38): the "?" in the top bar shows 3 to 5 plain lines in the
 * language chosen (English, Amharic, Arabic). helpFor(path) picks the page; a page with none shows the general lines.
 * Off: ?adal_off=pagehelp (no "?").
 */
const H = {
  '/': {
    en: ['This is the start page: what needs doing today is at the top.', 'Press a card to go to that work.', 'Ctrl+K searches everything: girls, passports, agents, brokers, staff.'],
    am: ['ይህ መነሻ ገጽ ነው፤ ዛሬ መሰራት ያለበት ከላይ ይታያል።', 'ወደ ሥራው ለመሄድ ካርዱን ይጫኑ።', 'Ctrl+K ሁሉንም ይፈልጋል፦ ሰራተኞች፣ ፓስፖርቶች፣ ወኪሎች፣ ደላሎች፣ የቢሮ ሰራተኞች።'],
    ar: ['هذه صفحة البداية: ما يجب عمله اليوم في الأعلى.', 'اضغط على البطاقة للذهاب إلى ذلك العمل.', 'Ctrl+K يبحث في كل شيء: العاملات، الجوازات، الوكلاء، الوسطاء، الموظفين.'],
  },
  '/profiles': {
    en: ['Every girl, one line each. The steps at the top show where each one is.', 'Search by name, passport or labor ID.', '"Excel" saves this list; "Import from Excel" adds many girls — nothing is saved until you press Add.', 'Press a name to open her page.'],
    am: ['እያንዳንዷ ሰራተኛ በአንድ መስመር። ከላይ ያሉት ደረጃዎች የት እንዳለች ያሳያሉ።', 'በስም፣ በፓስፖርት ወይም በሌበር መታወቂያ ይፈልጉ።', '«Excel» ይህን ዝርዝር ያስቀምጣል፤ «Import from Excel» ብዙ ሰራተኞችን ያስገባል — «Add» እስኪጫኑ ምንም አይቀመጥም።', 'ገጿን ለመክፈት ስሟን ይጫኑ።'],
    ar: ['كل عاملة في سطر. المراحل في الأعلى تبيّن أين وصلت كل واحدة.', 'ابحث بالاسم أو الجواز أو رقم العمل.', '«Excel» يحفظ هذه القائمة؛ «Import from Excel» يضيف عاملات كثيرات — لا يُحفظ شيء قبل الضغط على Add.', 'اضغط على الاسم لفتح صفحتها.'],
  },
  '/profiles/new': {
    en: ['Start with the passport: take a photo or choose the file, the form fills itself.', 'Check every box against her passport before you save.', 'Nothing is lost if you leave: your unfinished profile comes back.'],
    am: ['በፓስፖርቱ ይጀምሩ፦ ፎቶ ያንሱ ወይም ፋይሉን ይምረጡ፤ ቅጹ ራሱ ይሞላል።', 'ከማስቀመጥዎ በፊት እያንዳንዱን ሳጥን ከፓስፖርቷ ጋር ያረጋግጡ።', 'ቢወጡም ምንም አይጠፋም፤ ያልጨረሱት ፕሮፋይል ይመለሳል።'],
    ar: ['ابدأ بالجواز: التقط صورة أو اختر الملف، ويُعبَّأ النموذج تلقائيًا.', 'طابق كل خانة مع جوازها قبل الحفظ.', 'لا يضيع شيء إذا خرجت: يعود ملفك غير المكتمل.'],
  },
  '/profiles/:id': {
    en: ['Her page: her steps, her documents and what happened day by day.', 'A red or yellow note says what is missing.', 'Money (costs, what the agent paid, profit) shows only for a role that may see money.'],
    am: ['የሷ ገጽ፦ ደረጃዎቿ፣ ሰነዶቿ እና በየቀኑ የሆነው።', 'ቀይ ወይም ቢጫ ማስታወሻ የጎደለውን ይናገራል።', 'ገንዘብ (ወጪ፣ ወኪሉ የከፈለው፣ ትርፍ) የሚታየው ገንዘብ ማየት ለተፈቀደለት ሚና ብቻ ነው።'],
    ar: ['صفحتها: مراحلها ومستنداتها وما حدث يومًا بيوم.', 'الملاحظة الحمراء أو الصفراء تقول ما الناقص.', 'المال (التكاليف، ما دفعه الوكيل، الربح) يظهر فقط لدور مسموح له برؤية المال.'],
  },
  '/brokers': {
    en: ['The brokers who bring girls, and how many each brought.', 'Press a broker to see their girls.', 'Add a broker with + Add.'],
    am: ['ሰራተኞችን የሚያመጡ ደላሎች እና እያንዳንዳቸው ስንት እንዳመጡ።', 'ሰራተኞቻቸውን ለማየት ደላላውን ይጫኑ።', 'ደላላ በ«+ Add» ያክሉ።'],
    ar: ['الوسطاء الذين يأتون بالعاملات، وكم أحضر كل واحد.', 'اضغط على الوسيط لترى عاملاته.', 'أضف وسيطًا بـ «+ Add».'],
  },
  '/employees': {
    en: ['The office staff and what each may do (their role).', 'Roles are simple switches: delete, templates, robots, settings, staff, backups, money.', 'Only someone who may manage staff can change them.'],
    am: ['የቢሮ ሰራተኞች እና እያንዳንዳቸው ማድረግ የሚችሉት (ሚናቸው)።', 'ሚናዎች ቀላል ማብሪያዎች ናቸው፦ መሰረዝ፣ ቅጦች፣ ሮቦቶች፣ ቅንብሮች፣ ሰራተኞች፣ ምትኬ፣ ገንዘብ።', 'ሊቀይራቸው የሚችለው ሰራተኞችን ማስተዳደር የተፈቀደለት ብቻ ነው።'],
    ar: ['موظفو المكتب وما يُسمح لكل واحد بعمله (دوره).', 'الأدوار مفاتيح بسيطة: الحذف، القوالب، الروبوتات، الإعدادات، الموظفون، النسخ الاحتياطي، المال.', 'لا يغيّرها إلا من يُسمح له بإدارة الموظفين.'],
  },
  '/tasks': {
    en: ['Work waiting for a person: a code to type, a step a robot could not do.', 'Do the top one first.', 'A task leaves the list when it is done.'],
    am: ['ሰው የሚጠብቅ ሥራ፦ የሚጻፍ ኮድ፣ ሮቦት ያልቻለው ደረጃ።', 'መጀመሪያ ከላይ ያለውን ይስሩ።', 'ሥራው ሲያልቅ ከዝርዝሩ ይወጣል።'],
    ar: ['عمل ينتظر شخصًا: رمز يُكتب، خطوة لم يستطعها الروبوت.', 'ابدأ بالذي في الأعلى.', 'تخرج المهمة من القائمة عند إنجازها.'],
  },
  '/cvs': {
    en: ['Every CV made, newest first.', '+ New CV: pick a girl and a design.', 'Templates: the agency\'s CV designs.'],
    am: ['የተሰሩ ሲቪዎች በሙሉ፣ አዲሱ መጀመሪያ።', '«+ New CV»፦ ሰራተኛ እና ቅጥ ይምረጡ።', 'Templates፦ የኤጀንሲው የሲቪ ቅጦች።'],
    ar: ['كل السير الذاتية المُنشأة، الأحدث أولًا.', '«+ New CV»: اختر عاملة وتصميمًا.', 'Templates: تصاميم السيرة الذاتية للوكالة.'],
  },
  '/chat': {
    en: ['Messages between the office staff.', 'Type below and press Enter to send.', 'You can edit or delete your own message.'],
    am: ['በቢሮ ሰራተኞች መካከል የሚላኩ መልእክቶች።', 'ከታች ይጻፉና ለመላክ Enter ይጫኑ።', 'የራስዎን መልእክት ማረም ወይም መሰረዝ ይችላሉ።'],
    ar: ['رسائل بين موظفي المكتب.', 'اكتب في الأسفل واضغط Enter للإرسال.', 'يمكنك تعديل رسالتك أو حذفها.'],
  },
  '/notifications': {
    en: ['What Adal Keep wants you to know: duplicates, unreadable passports, finished work.', 'Press one to go to it.', 'Clear the ones you have seen.'],
    am: ['Adal Keep እንዲያውቁ የሚፈልገው፦ ድግግሞሽ፣ የማይነበብ ፓስፖርት፣ ያለቀ ሥራ።', 'ወደሱ ለመሄድ ይጫኑት።', 'ያዩዋቸውን ያጽዱ።'],
    ar: ['ما يريد Adal Keep أن تعرفه: التكرار، الجوازات غير المقروءة، العمل المنجز.', 'اضغط على واحدة للذهاب إليها.', 'امسح ما رأيته.'],
  },
  '/trash': {
    en: ['Deleted profiles wait here.', 'Restore brings her back with everything.', 'Delete for ever cannot be undone.'],
    am: ['የተሰረዙ ፕሮፋይሎች እዚህ ይቆያሉ።', '«Restore» ሁሉንም ይዛ ትመለሳለች።', 'ለዘለቄታው መሰረዝ መመለስ አይቻልም።'],
    ar: ['الملفات المحذوفة تنتظر هنا.', '«Restore» يعيدها بكل شيء.', 'الحذف النهائي لا يمكن التراجع عنه.'],
  },
  '/robot-history': {
    en: ['What each robot did in the last 30 days, from every PC.', 'Filter by site, person or PC.', 'A stopped run shows why, with a picture of the page.'],
    am: ['እያንዳንዱ ሮቦት ባለፉት 30 ቀናት ያደረገው፣ ከሁሉም ኮምፒውተሮች።', 'በገጽ፣ በሰው ወይም በኮምፒውተር ይለዩ።', 'የቆመ ሥራ ለምን እንደቆመ ከገጹ ምስል ጋር ያሳያል።'],
    ar: ['ما فعله كل روبوت في آخر 30 يومًا، من كل الأجهزة.', 'صفِّ حسب الموقع أو الشخص أو الجهاز.', 'التشغيل المتوقف يبيّن السبب مع صورة الصفحة.'],
  },
  '/whatsapp-send': {
    en: ['The girls ready for agents: Musaned and her CV done, not chosen yet.', 'Tick girls, press Send to WhatsApp, pick the agents.', 'By agent: what each agent has not been sent yet.'],
    am: ['ለወኪሎች ዝግጁ የሆኑ ሰራተኞች፦ Musaned እና ሲቪዋ ያለቀ፣ ገና ያልተመረጠች።', 'ሰራተኞችን ይምረጡ፣ «Send to WhatsApp» ይጫኑ፣ ወኪሎችን ይምረጡ።', 'በወኪል፦ ለእያንዳንዱ ወኪል ገና ያልተላከው።'],
    ar: ['العاملات الجاهزات للوكلاء: Musaned وسيرتها جاهزان، ولم تُختَر بعد.', 'حدّد العاملات، اضغط Send to WhatsApp، واختر الوكلاء.', 'حسب الوكيل: ما لم يُرسل بعد إلى كل وكيل.'],
  },
  '/whatsapp-sent': {
    en: ['Every CV sent to agents on WhatsApp.', '"Not sent only" shows the ones to send again.', 'Search a girl by name or passport.'],
    am: ['በWhatsApp ለወኪሎች የተላኩ ሲቪዎች በሙሉ።', '«Not sent only» እንደገና መላክ ያለባቸውን ያሳያል።', 'ሰራተኛን በስም ወይም በፓስፖርት ይፈልጉ።'],
    ar: ['كل السير الذاتية المُرسَلة إلى الوكلاء على WhatsApp.', '«Not sent only» يعرض ما يجب إرساله مرة أخرى.', 'ابحث عن عاملة بالاسم أو الجواز.'],
  },
  '/whatsapp': {
    en: ['Connect the agency\'s WhatsApp once: scan the code or type the number.', 'It stays connected by itself.', 'Linked devices on the phone shows Adal Keep.'],
    am: ['የኤጀንሲውን WhatsApp አንዴ ያገናኙ፦ ኮዱን ይቃኙ ወይም ቁጥሩን ይጻፉ።', 'ራሱ ተገናኝቶ ይቆያል።', 'በስልኩ «Linked devices» ውስጥ Adal Keep ይታያል።'],
    ar: ['اربط WhatsApp الوكالة مرة واحدة: امسح الرمز أو اكتب الرقم.', 'يبقى متصلًا بنفسه.', 'في «Linked devices» على الهاتف يظهر Adal Keep.'],
  },
  '/reports': {
    en: ['Girls reaching each step, month by month; per broker and per agent.', 'How many days each step takes on average.', 'Money totals show only for a role that may see money.', 'Print or save as Excel at the top.'],
    am: ['በየወሩ እያንዳንዱ ደረጃ ላይ የደረሱ ሰራተኞች፤ በደላላ እና በወኪል።', 'እያንዳንዱ ደረጃ በአማካይ ስንት ቀን እንደሚወስድ።', 'የገንዘብ ድምር የሚታየው ገንዘብ ማየት ለተፈቀደለት ሚና ብቻ ነው።', 'ከላይ ያትሙ ወይም በExcel ያስቀምጡ።'],
    ar: ['العاملات اللواتي وصلن إلى كل مرحلة شهرًا بشهر؛ حسب الوسيط وحسب الوكيل.', 'متوسط الأيام التي تأخذها كل مرحلة.', 'مجاميع المال تظهر فقط لدور مسموح له برؤية المال.', 'اطبع أو احفظ كـ Excel من الأعلى.'],
  },
  '/settings': {
    en: ['The agency\'s settings: portals, WhatsApp, backups, updates, language.', 'Language: English, Amharic or Arabic, for each employee.', 'Only a role that may change settings can save here.'],
    am: ['የኤጀንሲው ቅንብሮች፦ ፖርታሎች፣ WhatsApp፣ ምትኬ፣ ዝማኔ፣ ቋንቋ።', 'ቋንቋ፦ እንግሊዝኛ፣ አማርኛ ወይም ዓረብኛ፣ ለእያንዳንዱ ሰራተኛ።', 'እዚህ ማስቀመጥ የሚችለው ቅንብሮችን መቀየር የተፈቀደለት ሚና ብቻ ነው።'],
    ar: ['إعدادات الوكالة: البوابات، WhatsApp، النسخ الاحتياطي، التحديثات، اللغة.', 'اللغة: الإنجليزية أو الأمهرية أو العربية، لكل موظف.', 'لا يحفظ هنا إلا دور مسموح له بتغيير الإعدادات.'],
  },
}
const GENERAL = {
  en: ['Ctrl+K searches everything.', 'The menu on the left opens each page.', 'Ask the admin if a button says your role cannot do it.'],
  am: ['Ctrl+K ሁሉንም ይፈልጋል።', 'በግራ ያለው ዝርዝር እያንዳንዱን ገጽ ይከፍታል።', 'ቁልፉ ሚናዎ እንደማይፈቅድ ከተናገረ አስተዳዳሪውን ይጠይቁ።'],
  ar: ['Ctrl+K يبحث في كل شيء.', 'القائمة على اليسار تفتح كل صفحة.', 'اسأل المسؤول إذا قال الزر إن دورك لا يسمح بذلك.'],
}
export const PAGE_HELP = H

/** The lines for this address, in this language (English when the language has none). */
export function helpFor(pathname, lang = 'en') {
  const p = String(pathname || '/').replace(/\/+$/, '') || '/'
  const key = H[p] ? p : /^\/profiles\/\d+(\/edit)?$/.test(p) ? '/profiles/:id' : /^\/brokers\/\d+$/.test(p) ? '/brokers'
    : /^\/cvs\//.test(p) ? '/cvs' : /^\/whatsapp\/chats/.test(p) ? '/whatsapp' : /^\/profiles\/board$/.test(p) ? '/profiles' : null
  const h = key ? H[key] : GENERAL
  return { lines: h[lang] || h.en, general: !key }
}
