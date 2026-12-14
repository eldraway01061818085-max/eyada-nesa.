import { createClient } from '@supabase/supabase-js'
import { generateText } from 'ai'

const PRIVATE_TEXT = /(اسم\\s*(المريضة|المريض)|رقم\\s*الملف|ملف\\s*رقم|رقم\\s*(الهاتف|الموبايل)|تشخيص|تحاليل|تحليل|أشعة|روشتة|بيانات\\s*(المريضة|المريض)|تاريخ\\s*مرضي)/i
const PRIVATE_PHONE = /(?:\\+?20|0)?1[0125]\\d{8}/
const PRIVATE_EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\\.[A-Z]{2,}/i
const LONG_NUMBER = /\\b\\d{7,}\\b/

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'الطلب غير مسموح.' })
  }

  try {
    const authorization = req.headers.authorization || ''
    const token = authorization.match(/^Bearer\\s+(.+)$/i)?.[1]
    const supabaseUrl = process.env.VITE_SUPABASE_URL
    const publishableKey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY
    if (!token || !supabaseUrl || !publishableKey) {
      return res.status(401).json({ error: 'سجّل الدخول مرة أخرى لتشغيل المساعد.' })
    }

    const supabase = createClient(supabaseUrl, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    })
    const { data: userData, error: authError } = await supabase.auth.getUser(token)
    if (authError || !userData?.user) {
      return res.status(401).json({ error: 'انتهت جلسة الدخول. سجّل الدخول مرة أخرى.' })
    }

    // Verify active clinic membership only. This endpoint never queries patient records.
    const { data: member, error: memberError } = await supabase
      .from('clinic_members')
      .select('user_id')
      .eq('user_id', userData.user.id)
      .eq('is_active', true)
      .maybeSingle()
    if (memberError || !member) {
      return res.status(403).json({ error: 'هذا الحساب غير مصرح له باستخدام المساعد.' })
    }

    const messages = req.body?.messages
    if (!Array.isArray(messages) || messages.length < 1 || messages.length > 8) {
      return res.status(400).json({ error: 'المحادثة غير صالحة. ابدأ سؤالًا جديدًا.' })
    }

    const safeMessages = []
    for (const item of messages) {
      if (!item || !['user', 'assistant'].includes(item.role) || typeof item.content !== 'string') {
        return res.status(400).json({ error: 'صيغة الرسالة غير صحيحة.' })
      }
      const content = item.content.trim()
      if (!content || content.length > 1000) {
        return res.status(400).json({ error: 'الرسالة فارغة أو طويلة جدًا.' })
      }
      if (PRIVATE_TEXT.test(content) || PRIVATE_PHONE.test(content) || PRIVATE_EMAIL.test(content) || LONG_NUMBER.test(content)) {
        return res.status(400).json({ error: 'لم نرسل الرسالة لحماية الخصوصية. لا تدخل بيانات مرضى أو أرقامًا أو تفاصيل طبية.' })
      }
      safeMessages.push({ role: item.role, content })
    }

    const { text } = await generateText({
      model: 'openai/gpt-5.4',
      system: 'أنت مساعد استخدام عام لبرنامج إدارة عيادة. أجب بالعربية المصرية البسيطة وباختصار. ساعد فقط في فهم واجهة البرنامج وطريقة استخدام أقسامه بشكل عام. لا تطلب أو تقبل أسماء مرضى أو أرقام ملفات أو هواتف أو أي بيانات تعريفية أو سجلات أو مرفقات طبية. لا تقدم تشخيصًا أو علاجًا أو جرعات أو تفسيرًا لحالة مريض. إذا سأل المستخدم سؤالًا طبيًا أو أرسل بيانات مريض، ارفض بلطف واطلب منه عدم مشاركة البيانات، ووجّهه لمختص صحي مؤهل عند الحاجة. لا تدّع أنك ترى قاعدة البيانات أو ملفات المرضى. ليس لديك أدوات للوصول إلى أي سجلات.',
      messages: safeMessages,
      maxOutputTokens: 260
    })

    return res.status(200).json({ text })
  } catch {
    return res.status(502).json({ error: 'تعذر الاتصال بخدمة المحادثة الآن. حاول مرة أخرى لاحقًا.' })
  }
}
