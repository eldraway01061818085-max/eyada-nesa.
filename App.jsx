import { useEffect, useState } from 'react'
import { supabase, supabaseReady } from './lib/supabase'

const menu = [
  ['dashboard', 'الرئيسية'],
  ['patients', 'ملفات المريضات'],
  ['visits', 'الزيارات'],
  ['procedures', 'الإجراءات'],
  ['reports', 'التقارير']
]

export default function App() {
  const [section, setSection] = useState('dashboard')
  const [session, setSession] = useState(null)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    if (!supabase) return
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next))
    return () => data.subscription.unsubscribe()
  }, [])

  async function signIn(e) {
    e.preventDefault()
    setNotice('')
    if (!supabase) return setNotice('إعداد الاتصال غير مكتمل. راجع ملف .env في إعدادات النشر.')
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) setNotice(error.message)
  }

  async function signOut() {
    await supabase?.auth.signOut()
  }

  if (!session) return (
    <main className="login-wrap">
      <section className="login-card">
        <div className="brand-mark">ع</div>
        <p className="eyebrow">نظام الإدارة الطبي</p>
        <h1>عيادة النساء والولادة</h1>
        <p className="muted">سجّل الدخول بحساب معتمد من إدارة العيادة.</p>
        <form onSubmit={signIn}>
          <label>البريد الإلكتروني<input type="email" value={email} onChange={e => setEmail(e.target.value)} required /></label>
          <label>كلمة المرور<input type="password" value={password} onChange={e => setPassword(e.target.value)} required /></label>
          <button className="primary">تسجيل الدخول</button>
        </form>
        {!supabaseReady && <p className="warning">يلزم ضبط متغيرات Supabase قبل تسجيل الدخول.</p>}
        {notice && <p className="warning">{notice}</p>}
      </section>
    </main>
  )

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark small">ع</span><div><b>عيادة النساء</b><small>إدارة العيادة</small></div></div>
        <nav>{menu.map(([id, label]) => <button key={id} className={section === id ? 'nav-item active' : 'nav-item'} onClick={() => setSection(id)}>{label}</button>)}</nav>
        <button className="logout" onClick={signOut}>تسجيل الخروج</button>
      </aside>
      <main className="content">
        <header><div><p className="eyebrow">لوحة التحكم</p><h1>{menu.find(x => x[0] === section)?.[1]}</h1></div><span className="secure">اتصال بحساب مسجل</span></header>
        {section === 'dashboard' ? (
          <div className="welcome panel"><h2>أهلًا بيك في نظام العيادة</h2><p>تم تجهيز الواجهة الأولية. بعد ربط حسابات المالك والطبيبين سنفعّل عرض البيانات حسب الصلاحيات.</p></div>
        ) : (
          <div className="panel"><h2>{menu.find(x => x[0] === section)?.[1]}</h2><p>القسم جاهز للربط بالبيانات. لن تظهر أي بيانات قبل تسجيل الحساب وربطه بالدور الصحيح واختبار صلاحياته.</p></div>
        )}
        <p className="footnote">نسخة تأسيسية — لا تستخدم مع بيانات مريضات حقيقية قبل اكتمال الاختبارات والمراجعة.</p>
      </main>
    </div>
  )
}
