import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase, supabaseReady } from './supabase'

const SECTIONS = [
  ['dashboard', 'الرئيسية'], ['patients', 'ملفات المريضات'],
  ['visits', 'الزيارات القادمة'], ['procedures', 'الإجراءات'],
  ['finance', 'الحسابات'], ['reports', 'التقارير']
]
const today = () => { const d = new Date(); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-') }
const money = n => new Intl.NumberFormat('ar-EG', { maximumFractionDigits: 2 }).format(Number(n || 0))
const dateLabel = d => d ? new Date(d + 'T00:00:00').toLocaleDateString('ar-EG') : '—'
const emptyPatient = { full_name: '', file_number: '', phone: '', section: 'pregnancy', notes: '', next_visit_date: '' }

export default function App() {
  const [session, setSession] = useState(null)
  const [member, setMember] = useState(null)
  const [section, setSection] = useState('dashboard')
  const [patients, setPatients] = useState([])
  const [members, setMembers] = useState([])
  const [visits, setVisits] = useState([])
  const [procedures, setProcedures] = useState([])
  const [finance, setFinance] = useState([])
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(null)
  const [detail, setDetail] = useState({ visits: [], procedures: [], finance: [], attachments: [] })
  const [files, setFiles] = useState([])
  const [login, setLogin] = useState({ email: '', password: '' })
  const [form, setForm] = useState(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  const [assistantOpen, setAssistantOpen] = useState(false)

  const isOwner = member?.role === 'owner'
  const user = session?.user

  const loadData = useCallback(async () => {
    if (!user || !supabase) return
    setBusy(true); setError('')
    try {
      const [{ data: m, error: me }, { data: p, error: pe }, { data: v, error: ve }, { data: pr, error: pre }] = await Promise.all([
        supabase.from('clinic_members').select('*').eq('user_id', user.id).maybeSingle(),
        supabase.from('patients').select('*').order('created_at', { ascending: false }).limit(500),
        supabase.from('visits').select('*, patients(file_number, full_name)').gte('visit_date', today()).order('visit_date').limit(300),
        supabase.from('procedures').select('*, patients(file_number, full_name)').order('procedure_date', { ascending: false }).limit(300)
      ])
      if (me) throw me
      if (pe) throw pe
      if (ve) throw ve
      if (pre) throw pre
      if (!m?.is_active) { setMember(null); setError('الحساب غير مربوط بدور نشط في العيادة. تواصل مع المالك.'); return }
      setMember(m); setPatients(p || []); setVisits(v || []); setProcedures(pr || [])
      if (m.role === 'owner') {
        const [{ data: f, error: fe }, { data: allMembers, error: mErr }] = await Promise.all([
          supabase.from('financial_entries').select('*, patients(file_number, full_name)').order('entry_date', { ascending: false }).limit(1000),
          supabase.from('clinic_members').select('user_id, full_name, role, doctor_name, is_active').order('full_name')
        ])
        if (fe) throw fe
        if (mErr) throw mErr
        setFinance(f || []); setMembers(allMembers || [])
      } else { setFinance([]); setMembers([m]) }
    } catch (e) { setError(e.message || 'تعذر تحميل البيانات') }
    finally { setBusy(false) }
  }, [user])

  useEffect(() => {
    if (!supabase) return
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next))
    return () => data.subscription.unsubscribe()
  }, [])
  useEffect(() => { if (user) loadData(); else { setMember(null); setPatients([]) } }, [user, loadData])

  const openPatient = async patient => {
    setSelected(patient); setError('')
    const [v, p, a, f] = await Promise.all([
      supabase.from('visits').select('*').eq('patient_id', patient.id).order('visit_date', { ascending: false }),
      supabase.from('procedures').select('*').eq('patient_id', patient.id).order('procedure_date', { ascending: false }),
      supabase.from('patient_attachments').select('*').eq('patient_id', patient.id).order('created_at', { ascending: false }),
      isOwner ? supabase.from('financial_entries').select('*').eq('patient_id', patient.id).order('entry_date', { ascending: false }) : Promise.resolve({ data: [] })
    ])
    const err = v.error || p.error || a.error || f.error
    if (err) setError(err.message)
    setDetail({ visits: v.data || [], procedures: p.data || [], attachments: a.data || [], finance: f.data || [] })
  }

  const filteredPatients = useMemo(() => {
    const q = query.trim().toLocaleLowerCase()
    return patients.filter(p => !q || [p.full_name, p.phone, String(p.file_number)].some(x => String(x || '').toLocaleLowerCase().includes(q)))
  }, [patients, query])

  async function signIn(e) {
    e.preventDefault(); setBusy(true); setError('')
    const { error: e1 } = await supabase.auth.signInWithPassword(login)
    if (e1) setError('تعذر تسجيل الدخول. راجع البريد وكلمة المرور أو حالة الحساب.')
    setBusy(false)
  }
  async function signOut() { await supabase.auth.signOut(); setSelected(null); setMember(null) }

  async function savePatient(e) {
    e.preventDefault()
    if (!form) return
    const fullName = String(form.full_name || '').trim()
    if (!fullName) { setError('اكتب اسم المريضة'); return }
    if (!form.id && (!String(form.file_number || '').trim() || !/^[0-9]+$/.test(String(form.file_number)))) { setError('اكتب رقم ملف صحيح'); return }
    setBusy(true)
    setError('')
    try {
      const payload = {
        full_name: fullName,
        ...(form.id ? {} : { file_number: Number(form.file_number) }),
        phone: String(form.phone || '').trim() || null,
        section: form.section,
        notes: String(form.notes || '').trim() || null,
        next_visit_date: form.next_visit_date || null
      }
      let result
      if (form.id) {
        result = await supabase.from('patients').update(payload).eq('id', form.id)
      } else {
        payload.assigned_doctor_id = isOwner ? (form.assigned_doctor_id || user.id) : user.id
        result = await supabase.from('patients').insert(payload)
      }
      if (result.error) throw result.error
      setForm(null)
      await loadData()
      setNotice('تم حفظ ملف المريضة')
    } catch (e1) {
      setError(e1?.message || 'تعذر حفظ ملف المريضة')
    } finally {
      setBusy(false)
    }
  }

  async function saveChild(e, kind) {
    e.preventDefault(); setBusy(true); setError('')
    const f = form
    let table, payload
    if (kind === 'visit') {
      table = 'visits'; payload = { patient_id: selected.id, visit_date: f.visit_date || today(), visit_type: f.visit_type, doctor_id: isOwner ? (f.doctor_id || user.id) : user.id, notes: f.notes || null, next_visit_date: f.next_visit_date || null }
    } else if (kind === 'procedure') {
      table = 'procedures'; payload = { patient_id: selected.id, procedure_name: f.procedure_name, procedure_date: f.procedure_date || today(), details: f.details || null, doctor_id: isOwner ? (f.doctor_id || user.id) : user.id }
    } else {
      table = 'financial_entries'; payload = { patient_id: selected.id, entry_type: f.entry_type, description: f.description || null, amount: Number(f.amount), entry_date: f.entry_date || today(), created_by: user.id }
    }
    const { error: e1 } = await supabase.from(table).insert(payload)
    if (e1) setError(e1.message)
    setBusy(false)
    if (!e1) { setForm(null); await openPatient(selected); await loadData(); setNotice('تم الحفظ') }
  }

  async function uploadFiles(e) {
    const chosen = Array.from(e.target.files || [])
    if (!chosen.length) return
    setBusy(true); setError('')
    for (const file of chosen) {
      if (file.size > 15 * 1024 * 1024) { setError('الحد الأقصى لحجم الملف 15 ميجابايت'); continue }
      const path = selected.id + '/' + crypto.randomUUID() + '-' + file.name.replace(/[^\p{L}\p{N}._-]/gu, '_')
      const { error: upError } = await supabase.storage.from('clinic-patient-files').upload(path, file, { contentType: file.type, upsert: false })
      if (upError) { setError(upError.message); continue }
      const { error: rowError } = await supabase.from('patient_attachments').insert({ patient_id: selected.id, storage_path: path, file_name: file.name, mime_type: file.type, file_size: file.size, category: file.type.startsWith('image/') ? 'imaging' : 'document', uploaded_by: user.id })
      if (rowError) { setError(rowError.message); await supabase.storage.from('clinic-patient-files').remove([path]) }
    }
    e.target.value = ''
    await openPatient(selected); setBusy(false)
  }

  async function openAttachment(item) {
    const { data, error: e1 } = await supabase.storage.from('clinic-patient-files').createSignedUrl(item.storage_path, 60)
    if (e1) setError(e1.message)
    else window.open(data.signedUrl, '_blank', 'noopener,noreferrer')
  }

  async function deletePatient(patient) {
    if (!isOwner || !window.confirm('تأكيد حذف ملف المريضة؟ لا يمكن التراجع عن هذا الإجراء.')) return
    setBusy(true)
    const { error: e1 } = await supabase.from('patients').delete().eq('id', patient.id)
    if (e1) setError(e1.message)
    else { setSelected(null); setNotice('تم حذف الملف'); await loadData() }
    setBusy(false)
  }

  const total = finance.filter(x => x.entry_type !== 'payment').reduce((s, x) => s + Number(x.amount), 0)
  const paid = finance.filter(x => x.entry_type === 'payment').reduce((s, x) => s + Number(x.amount), 0)
  const visitsToday = visits.filter(v => v.visit_date === today()).length

  if (!supabaseReady) return <main className="login-wrap"><section className="login-card"><div className="brand-mark">ع</div><h1>عيادة النساء والولادة</h1><p>إعداد الاتصال غير مكتمل. أضف VITE_SUPABASE_URL و VITE_SUPABASE_PUBLISHABLE_KEY في إعدادات بيئة النشر.</p></section></main>
  if (!session) return <main className="login-wrap"><section className="login-card"><div className="brand-mark">ع</div><p className="eyebrow">نظام الإدارة الطبي</p><h1>عيادة النساء والولادة</h1><p className="muted">سجّل الدخول بحساب معتمد من إدارة العيادة.</p><form onSubmit={signIn}><label>البريد الإلكتروني<input type="email" value={login.email} onChange={e => setLogin({ ...login, email: e.target.value })} required /></label><label>كلمة المرور<input type="password" value={login.password} onChange={e => setLogin({ ...login, password: e.target.value })} required /></label><button className="primary" disabled={busy}>{busy ? 'جارٍ الدخول…' : 'تسجيل الدخول'}</button></form>{error && <p className="warning">{error}</p>}</section></main>
  if (!member) return <main className="login-wrap"><section className="login-card"><h1>الحساب غير مربوط بالعيادة</h1><p>تم تسجيل الدخول، لكن الحساب غير موجود ضمن أعضاء العيادة النشطين. يلزم أن يربطه المالك بالدور الصحيح.</p>{error && <p className="warning">{error}</p>}<button className="primary" onClick={signOut}>تسجيل الخروج</button></section></main>

  return <div className="app-shell">
    <aside className="sidebar"><div className="brand"><span className="brand-mark small">ع</span><div><b>عيادة النساء</b><small>{isOwner ? 'حساب المالك' : member.doctor_name || member.full_name}</small></div></div>
      <nav>{SECTIONS.filter(([id]) => id !== 'finance' || isOwner).map(([id, label]) => <button key={id} className={section === id ? 'nav-item active' : 'nav-item'} onClick={() => { setSection(id); setSelected(null) }}>{label}</button>)}</nav>
      <button className="logout" onClick={signOut}>تسجيل الخروج</button>
    </aside>
    <main className="content">
      <header><div><p className="eyebrow">نظام إدارة العيادة</p><h1>{selected ? selected.full_name : SECTIONS.find(x => x[0] === section)?.[1]}</h1></div><div className="header-actions"><span className="secure">{isOwner ? 'المالك' : 'طبيب'}</span><button className="secondary" onClick={loadData}>تحديث</button></div></header>
      {error && <p className="alert">{error}</p>}{notice && <p className="success" onClick={() => setNotice('')}>{notice} ×</p>}{busy && <p className="muted">جارٍ تنفيذ الطلب…</p>}
      {selected ? <PatientDetails patient={selected} detail={detail} isOwner={isOwner} onBack={() => setSelected(null)} onAdd={kind => setForm({ kind, visit_date: today(), procedure_date: today(), entry_date: today(), visit_type: 'follow_up', entry_type: 'consultation', amount: '' })} onUpload={uploadFiles} onOpenFile={openAttachment} onDelete={() => deletePatient(selected)} />
      : section === 'dashboard' ? <><div className="stats"><Stat label="إجمالي ملفات المريضات" value={patients.length} /><Stat label="مواعيد اليوم" value={visitsToday} /><Stat label="الإجراءات المسجلة" value={procedures.length} />{isOwner && <Stat label="إجمالي المقبوضات" value={money(paid) + ' ج.م'} />}</div><section className="panel"><div className="section-head"><h2>مواعيد قادمة</h2><button className="secondary" onClick={() => setSection('visits')}>عرض الكل</button></div><VisitList visits={visits.slice(0, 8)} onOpen={v => { const p = patients.find(x => x.id === v.patient_id); if (p) openPatient(p) }} /></section><p className="footnote">احرص على تسجيل الخروج من الأجهزة المشتركة. لا تستخدم بيانات حقيقية قبل إتمام اختبارات الخصوصية والمراجعة المهنية.</p></>
      : section === 'patients' ? <section className="panel"><div className="section-head"><h2>ملفات المريضات</h2><button className="primary compact" onClick={() => setForm({ ...emptyPatient, assigned_doctor_id: user.id })}>+ ملف جديد</button></div><input className="search" placeholder="ابحثي بالاسم أو رقم الملف أو الهاتف" value={query} onChange={e => setQuery(e.target.value)} /><PatientList patients={filteredPatients} members={members} isOwner={isOwner} onOpen={openPatient} onEdit={p => setForm({ ...p })} /></section>
      : section === 'visits' ? <section className="panel"><h2>الزيارات القادمة</h2><VisitList visits={visits} onOpen={v => { const p = patients.find(x => x.id === v.patient_id); if (p) openPatient(p) }} /></section>
      : section === 'procedures' ? <section className="panel"><h2>سجل الإجراءات</h2><div className="table-wrap"><table><thead><tr><th>المريضة</th><th>الإجراء</th><th>التاريخ</th><th>الطبيب</th></tr></thead><tbody>{procedures.map(x => <tr key={x.id}><td>{x.patients?.full_name || '—'}</td><td>{x.procedure_name}</td><td>{dateLabel(x.procedure_date)}</td><td>{members.find(m => m.user_id === x.doctor_id)?.full_name || '—'}</td></tr>)}</tbody></table></div></section>
      : section === 'finance' && isOwner ? <section className="panel"><h2>الحسابات</h2><div className="stats"><Stat label="إجمالي قيمة الكشوفات والإجراءات" value={money(total) + ' ج.م'} /><Stat label="إجمالي المدفوعات" value={money(paid) + ' ج.م'} /></div><div className="table-wrap"><table><thead><tr><th>المريضة</th><th>النوع</th><th>التفاصيل</th><th>القيمة</th><th>التاريخ</th></tr></thead><tbody>{finance.map(x => <tr key={x.id}><td>{x.patients?.full_name || '—'}</td><td>{x.entry_type === 'payment' ? 'دفعة' : x.entry_type === 'procedure' ? 'إجراء' : 'كشف'}</td><td>{x.description || '—'}</td><td>{money(x.amount)} ج.م</td><td>{dateLabel(x.entry_date)}</td></tr>)}</tbody></table></div></section>
      : <section className="panel"><h2>التقارير</h2><div className="stats"><Stat label="ملفات المريضات" value={patients.length} /><Stat label="الزيارات المسجلة" value={visits.length} /><Stat label="الإجراءات" value={procedures.length} />{isOwner && <Stat label="المدفوعات المسجلة" value={money(paid) + ' ج.م'} />}</div><p className="muted">الأرقام المعروضة تخص السجلات التي يستطيع هذا الحساب الوصول إليها. يمكن طباعة الصفحة من قائمة المتصفح.</p><button className="secondary" onClick={() => window.print()}>طباعة التقرير</button></section>}
    </main>
    <AssistantVoice supabase={supabase} open={assistantOpen} onToggle={() => setAssistantOpen(v => !v)} onSaved={async (savedPatient) => { await loadData(); setPatients(current => current.some(p => p.id === savedPatient.id) ? current : [{ ...savedPatient, section: "women", assigned_doctor_id: user.id }, ...current]); setSection("patients"); setQuery(""); setSelected(null) }} />
    {form && <Modal form={form} setForm={setForm} members={members} isOwner={isOwner} onClose={() => setForm(null)} onSubmit={e => form.kind ? saveChild(e, form.kind) : savePatient(e)} busy={busy} />}
  </div>
}

function Stat({ label, value }) { return <div className="stat"><small>{label}</small><strong>{value}</strong></div> }
function PatientList({ patients, members, isOwner, onOpen, onEdit }) {
  if (!patients.length) return <p className="muted empty">لا توجد ملفات مطابقة حتى الآن.</p>
  return <div className="table-wrap"><table><thead><tr><th>رقم الملف</th><th>اسم المريضة</th><th>الهاتف</th><th>القسم</th><th>الطبيب</th><th>موعد قادم</th><th></th></tr></thead><tbody>{patients.map(p => <tr key={p.id}><td>{p.file_number}</td><td><button className="text-button" onClick={() => onOpen(p)}>{p.full_name}</button></td><td>{p.phone || '—'}</td><td>{p.section === 'pregnancy' ? 'متابعة حمل' : 'نساء'}</td><td>{members.find(m => m.user_id === p.assigned_doctor_id)?.doctor_name || members.find(m => m.user_id === p.assigned_doctor_id)?.full_name || (isOwner ? '—' : 'ملفك')}</td><td>{dateLabel(p.next_visit_date)}</td><td><button className="secondary small-btn" onClick={() => onEdit(p)}>تعديل</button></td></tr>)}</tbody></table></div>
}
function VisitList({ visits, onOpen }) {
  if (!visits.length) return <p className="muted empty">لا توجد مواعيد مسجلة.</p>
  return <div className="table-wrap"><table><thead><tr><th>المريضة</th><th>التاريخ</th><th>نوع الزيارة</th><th>موعد المتابعة</th><th></th></tr></thead><tbody>{visits.map(v => <tr key={v.id}><td>{v.patients?.full_name || '—'}</td><td>{dateLabel(v.visit_date)}</td><td>{v.visit_type === 'new' ? 'جديدة' : 'متابعة'}</td><td>{dateLabel(v.next_visit_date)}</td><td><button className="secondary small-btn" onClick={() => onOpen(v)}>فتح الملف</button></td></tr>)}</tbody></table></div>
}
function PatientDetails({ patient, detail, isOwner, onBack, onAdd, onUpload, onOpenFile, onDelete }) {
  return <section className="panel detail-panel"><div className="section-head"><div><button className="text-button" onClick={onBack}>← رجوع للملفات</button><h2>{patient.full_name}</h2><p className="muted">رقم الملف: {patient.file_number} · {patient.section === 'pregnancy' ? 'متابعة حمل' : 'نساء'} · {patient.phone || 'لا يوجد هاتف'}</p></div>{isOwner && <button className="danger" onClick={onDelete}>حذف الملف</button>}</div>
    <div className="action-row"><button className="primary compact" onClick={() => onAdd('visit')}>+ تسجيل زيارة</button><button className="secondary" onClick={() => onAdd('procedure')}>+ إجراء</button>{isOwner && <button className="secondary" onClick={() => onAdd('finance')}>+ قيد مالي</button>}</div>
    <div className="detail-grid"><section><h3>الملاحظات</h3><p>{patient.notes || 'لا توجد ملاحظات'}</p><h3>الزيارات السابقة</h3>{detail.visits.map(v => <article className="record" key={v.id}><b>{dateLabel(v.visit_date)} · {v.visit_type === 'new' ? 'جديدة' : 'متابعة'}</b><p>{v.notes || 'بدون ملاحظات'}</p><small>الموعد القادم: {dateLabel(v.next_visit_date)}</small></article>)}</section>
    <section><h3>الإجراءات</h3>{detail.procedures.map(p => <article className="record" key={p.id}><b>{p.procedure_name}</b><small>{dateLabel(p.procedure_date)}</small><p>{p.details || ''}</p></article>)}<h3>المرفقات</h3><label className="upload-label">إضافة صور أو ملفات<input type="file" multiple accept="image/jpeg,image/png,image/webp,application/pdf" onChange={onUpload} /></label>{detail.attachments.map(a => <button className="file-link" key={a.id} onClick={() => onOpenFile(a)}>{a.file_name} ↗</button>)}</section></div>
    {isOwner && <section className="finance-detail"><h3>الحسابات</h3>{detail.finance.map(f => <div className="record" key={f.id}><b>{f.entry_type === 'payment' ? 'دفعة' : f.entry_type === 'procedure' ? 'إجراء' : 'كشف'} · {money(f.amount)} ج.م</b><small>{dateLabel(f.entry_date)}</small><p>{f.description || ''}</p></div>)}</section>}
  </section>
}
function Modal({ form, setForm, members, isOwner, onClose, onSubmit, busy }) {
  const change = (k, v) => setForm(old => ({ ...old, [k]: v }))
  const field = (label, key, type='text') => <label>{label}<input type={type} value={form[key] || ''} onChange={e => change(key, e.target.value)} /></label>
  return <div className="modal-backdrop"><form className="modal-card" onSubmit={onSubmit}><div className="section-head"><h2>{form.kind === 'visit' ? 'تسجيل زيارة' : form.kind === 'procedure' ? 'إضافة إجراء' : form.kind === 'finance' ? 'إضافة قيد مالي' : form.id ? 'تعديل ملف' : 'ملف مريضة جديد'}</h2><button type="button" className="text-button" onClick={onClose}>إغلاق ×</button></div>
    {!form.kind ? <>{field('اسم المريضة','full_name')}{!form.id && field('رقم الملف','file_number','number')}{field('رقم الهاتف','phone','tel')}<label>القسم<select value={form.section} onChange={e => change('section',e.target.value)}><option value="pregnancy">متابعة حمل</option><option value="women">نساء</option></select></label>{field('موعد الزيارة القادمة','next_visit_date','date')}<label>ملاحظات<textarea value={form.notes || ''} onChange={e => change('notes',e.target.value)} rows="3" /></label>{isOwner && <label>الطبيب المسؤول<select value={form.assigned_doctor_id || ''} onChange={e => change('assigned_doctor_id',e.target.value)}>{members.filter(m => m.role === 'doctor' && m.is_active).map(m => <option value={m.user_id} key={m.user_id}>{m.doctor_name || m.full_name}</option>)}</select></label>}</>
    : form.kind === 'visit' ? <>{field('تاريخ الزيارة','visit_date','date')}<label>نوع الزيارة<select value={form.visit_type} onChange={e => change('visit_type',e.target.value)}><option value="new">جديدة</option><option value="follow_up">متابعة</option></select></label>{field('موعد الزيارة القادمة','next_visit_date','date')}<label>ملاحظات الزيارة<textarea rows="4" value={form.notes || ''} onChange={e => change('notes',e.target.value)} /></label></>
    : form.kind === 'procedure' ? <>{field('اسم الإجراء','procedure_name')}{field('تاريخ الإجراء','procedure_date','date')}<label>التفاصيل<textarea rows="3" value={form.details || ''} onChange={e => change('details',e.target.value)} /></label></>
    : <><label>نوع القيد<select value={form.entry_type} onChange={e => change('entry_type',e.target.value)}><option value="consultation">كشف</option><option value="procedure">إجراء</option><option value="payment">دفعة</option></select></label>{field('القيمة بالجنيه','amount','number')}{field('التاريخ','entry_date','date')}{field('التفاصيل','description')}</>}
    <button className="primary" disabled={busy}>{busy ? 'جارٍ الحفظ…' : 'حفظ'}</button>
  </form></div>
}

function AssistantVoice({ supabase, open, onToggle, onSaved }) {
  const [listening, setListening] = useState(false)
  const [working, setWorking] = useState(false)
  const [heard, setHeard] = useState('')
  const [reply, setReply] = useState('أهلاً بيك، أنا مساعدك. اسألني عن أي حاجة أو عن بيانات العيادة.')
  const [voiceError, setVoiceError] = useState('')
  const [history, setHistory] = useState([])
  const [pendingAction, setPendingAction] = useState(null)
  const recognitionRef = useRef(null)
  const historyRef = useRef([])

  const speak = text => {
    if (!('speechSynthesis' in window)) return
    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.lang = 'ar-EG'
    const voices = window.speechSynthesis.getVoices()
    const arabicVoice = voices.find(v => /^ar(-|_)/i.test(v.lang))
    if (arabicVoice) utterance.voice = arabicVoice
    utterance.rate = 0.88
    utterance.pitch = 1
    utterance.volume = 1
    window.speechSynthesis.speak(utterance)
  }

  const ask = async question => {
    const cleanQuestion = String(question || '').trim()
    if (!cleanQuestion || working) return
    setWorking(true)
    setVoiceError('')
    setHeard(cleanQuestion)
    const confirmation = /^(أكد|اكد|تأكيد|موافق|احفظ|نفذ|نعم|ايوه|أيوه|تمام)$/i.test(cleanQuestion.replace(/[.!؟?]/g, '').trim())
    const cancellation = /^(إلغاء|الغاء|لا|مش موافق|وقف)$/i.test(cleanQuestion.replace(/[.!؟?]/g, '').trim())
    if (pendingAction && cancellation) {
      setPendingAction(null)
      setReply('تمام، ألغيت العملية ومفيش أي بيانات اتحفظت.')
      speak('تمام، ألغيت العملية ومفيش أي بيانات اتحفظت.')
      setWorking(false)
      return
    }
    if (pendingAction && confirmation) {
      try {
        let data, rpcError;
        if (pendingAction.action_type === 'create_patient') {
          ({ data, error: rpcError } = await supabase.rpc('owner_create_patient', {
            p_file_number: Number(pendingAction.file_number),
            p_patient_name: pendingAction.patient_name,
            p_section: pendingAction.section || 'women',
            p_notes: pendingAction.notes || null
          }))
        } else {
          ({ data, error: rpcError } = await supabase.rpc('owner_create_patient_and_appointment', {
            p_doctor_name: pendingAction.doctor_name,
            p_appointment_date: pendingAction.appointment_date,
            p_appointment_time: pendingAction.appointment_time,
            p_file_number: Number(pendingAction.file_number),
            p_patient_name: pendingAction.patient_name || null,
            p_section: pendingAction.section || 'women',
            p_notes: pendingAction.notes || null,
            p_operational_note: pendingAction.operational_note || null,
            p_create_patient: pendingAction.action_type === 'create_patient_and_appointment'
          }))
        }
        if (rpcError) throw rpcError
        if (!data?.success || !data?.patient_id) throw new Error('قاعدة البيانات لم ترجع رقمًا مؤكدًا للملف. لم يتم اعتماد العملية.')
        if (pendingAction.action_type === 'create_patient' || data?.patient_created) {
          const { data: savedPatient, error: verifyError } = await supabase
            .from('patients')
            .select('id,file_number,full_name')
            .eq('id', data.patient_id)
            .maybeSingle()
          if (verifyError) throw verifyError
          if (!savedPatient || Number(savedPatient.file_number) !== Number(data.file_number)) {
            throw new Error('قاعدة البيانات لم تُظهر الملف بعد الحفظ. لم أعتبر العملية ناجحة؛ حدّث الصفحة أو راجع صلاحيات عرض الملفات.')
          }
          await onSaved?.(savedPatient)
        }
        const successText = pendingAction.action_type === 'create_patient'
          ? `تم إنشاء ملف المريضة ${data.patient_name} برقم ${data.file_number}.`
          : data?.patient_created
            ? `تم إنشاء ملف المريضة ${data.patient_name} برقم ${data.file_number}، واتسجل الحجز عند ${data.doctor_name} يوم ${data.appointment_date} الساعة ${String(data.appointment_time).slice(0,5)}.`
            : `تم تسجيل الحجز للمريضة ${data.patient_name}، رقم الملف ${data.file_number}، عند ${data.doctor_name} يوم ${data.appointment_date} الساعة ${String(data.appointment_time).slice(0,5)}.`
        setPendingAction(null); setReply(successText); speak(successText)
        const updated = [...historyRef.current, { role: 'user', content: cleanQuestion }, { role: 'assistant', content: successText }].slice(-12)
        historyRef.current = updated; setHistory(updated)
      } catch (e) {
        const message = e?.message || 'تعذر الحفظ. راجع البيانات وحاول مرة تانية.'
        setVoiceError(message); setReply(message); speak(message)
      } finally { setWorking(false) }
      return
    }
    const nextHistory = [...historyRef.current, { role: 'user', content: cleanQuestion }].slice(-12)
    try {
      const { data, error: invokeError } = await supabase.functions.invoke('groq-chat', {
        body: { messages: nextHistory }
      })
      if (invokeError) throw invokeError
      if (data?.error) throw new Error(data.error)
      const answer = data?.reply || 'معلش، الرد ما وصلنيش بشكل واضح. ممكن تعيد السؤال؟'
      if (data?.actionDraft) {
        const previous = pendingAction || {}
        const draft = Object.fromEntries(Object.entries({ ...previous, ...data.actionDraft }).filter(([, value]) => value !== null && value !== undefined && value !== ''))
        setPendingAction(draft)
        const required = draft.action_type === 'create_patient'
          ? ['patient_name','file_number']
          : draft.action_type === 'create_patient_and_appointment'
            ? ['patient_name','file_number','doctor_name','appointment_date','appointment_time']
            : ['file_number','doctor_name','appointment_date','appointment_time']
        const missingKey = required.find(key => !draft[key])
        const prompts = {
          patient_name: 'اسم المريضة؟', file_number: 'رقم الملف اللي تحب تخصصه؟',
          doctor_name: 'الحجز عند دكتور مصطفى ولا دكتور عمر؟',
          appointment_date: 'تاريخ الحجز؟', appointment_time: 'الساعة كام؟'
        }
        const draftText = missingKey
          ? `تمام، محتاج أعرف منك بس: ${prompts[missingKey]}`
          : draft.action_type === 'create_patient'
            ? `راجع معايا: إنشاء ملف للمريضة ${draft.patient_name} برقم ${draft.file_number}، قسم ${draft.section === 'pregnancy' ? 'متابعة حمل' : 'نساء'}. لو صحيح قول أكد، أو قول إلغاء.`
            : `راجع معايا: ${draft.action_type === 'create_patient_and_appointment' ? 'إنشاء ملف جديد' : 'استخدام الملف الموجود'} للمريضة ${draft.patient_name || 'رقم ' + draft.file_number}، رقم الملف ${draft.file_number}، عند ${draft.doctor_name} يوم ${draft.appointment_date} الساعة ${draft.appointment_time}. لو صحيح قول أكد، أو قول إلغاء.`
        setReply(draftText); speak(draftText)
        const updated = [...nextHistory, { role: 'assistant', content: draftText }].slice(-12)
        historyRef.current = updated; setHistory(updated)
      } else {
        const updated = [...nextHistory, { role: 'assistant', content: answer }].slice(-12)
        historyRef.current = updated
        setHistory(updated)
        setReply(answer)
        speak(answer)
      }
    } catch (e) {
      const message = e?.message || 'حصلت مشكلة في الاتصال بالمساعد.'
      setVoiceError(message)
      setReply(message)
      speak(message)
    } finally {
      setWorking(false)
    }
  }

  const startListening = () => {
    if ('speechSynthesis' in window) window.speechSynthesis.cancel()
    setVoiceError('')
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!SpeechRecognition) {
      setVoiceError('المتصفح لا يدعم التعرف على الصوت. افتح الموقع من Chrome وحدّثه.')
      return
    }
    if (recognitionRef.current) recognitionRef.current.stop()
    const recognition = new SpeechRecognition()
    recognition.lang = 'ar-EG'
    recognition.interimResults = false
    recognition.maxAlternatives = 3
    recognition.onresult = event => {
      const phrase = event.results?.[0]?.[0]?.transcript || ''
      setListening(false)
      if (phrase) ask(phrase)
    }
    recognition.onerror = event => {
      setListening(false)
      setVoiceError(event.error === 'not-allowed' ? 'اسمح للمتصفح باستخدام الميكروفون من إعدادات الموقع.' : 'ماقدرتش أسمعك كويس. جرّب تتكلم تاني.')
    }
    recognition.onend = () => setListening(false)
    recognitionRef.current = recognition
    try {
      recognition.start()
      setListening(true)
    } catch {
      setListening(false)
      setVoiceError('الميكروفون مشغول. استنى لحظة وجرب تاني.')
    }
  }

  const resetConversation = () => {
    historyRef.current = []
    setHistory([])
    setPendingAction(null)
    setHeard('')
    setReply('تمام، بدأنا محادثة جديدة. اتفضل اسألني.')
    setVoiceError('')
    if ('speechSynthesis' in window) window.speechSynthesis.cancel()
  }

  useEffect(() => {
    if ('speechSynthesis' in window) window.speechSynthesis.getVoices()
    return () => {
      recognitionRef.current?.stop()
      if ('speechSynthesis' in window) window.speechSynthesis.cancel()
    }
  }, [])

  return <div className="voice-assistant">
    <button className="primary voice-launch" onClick={onToggle} aria-expanded={open}>
      {open ? 'إغلاق المساعد الصوتي' : '🎙️ المساعد الصوتي'}
    </button>
    {open && <section className="panel voice-panel" aria-label="المساعد الصوتي">
      <div className="section-head"><h2>مساعد العيادة الذكي</h2><button className="secondary" onClick={resetConversation}>محادثة جديدة</button></div>
      <p className="muted">اتكلم معايا بالمصري واسألني عن أي حاجة، أو عن ملفات ومواعيد العيادة.</p>
      {heard && <p><b>أنت:</b> {heard}</p>}
      <p className="voice-reply" dir="rtl">{working ? 'ثواني بفكر في الرد…' : reply}</p>
      {voiceError && <p className="warning">{voiceError}</p>}
      {pendingAction && <div className="action-row"><button className="primary" onClick={() => ask('أكد')} disabled={working}>تأكيد وحفظ</button><button className="secondary" onClick={() => ask('إلغاء')} disabled={working}>إلغاء العملية</button></div>}
      <button className={listening ? 'danger voice-mic' : 'primary voice-mic'} onClick={startListening} onPointerDown={() => { if ('speechSynthesis' in window) window.speechSynthesis.cancel() }} disabled={working}>
        {working ? 'لحظة…' : listening ? '🎙️ سامعك…' : '🎤 اضغط واتكلم'}
      </button>
      <button className="secondary" onClick={() => speak(reply)} disabled={working}>إعادة سماع الرد</button>
    </section>}
  </div>
}
