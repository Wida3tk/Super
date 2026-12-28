"use client";
const messages: Record<string, string> = {
  INVALID_INPUT: "تحقق من الاسم والبريد وتاريخ الدفع.", ALREADY_OPEN: "لهذا البريد ملف تقييم كفاءة مفتوح.", EMAIL_IS_SUPERVISOR: "هذا البريد مسجّل لمشرف.",
  CLOSED: "ملف التقييم مغلق (مكتمل أو منسحب أو منتهٍ).", SAME_EVALUATOR: "المتدرب مسند لهذا المقيّم أصلًا.", NOT_AN_EVALUATOR: "هذا الحساب ليس مقيّم كفاءة نشطًا.", DRIVE_FAILED: "تعذّر تجهيز مجلد الملفات في الدرايف. حاول بعد قليل.", NOT_FOUND: "الملف غير موجود.",
  UNAUTHORIZED: "انتهت الجلسة أو عُطّل الوصول. سجّل الدخول مجددًا.", FORBIDDEN: "هذا الإجراء أو الملف خارج صلاحيتك.", ACCESS_DISABLED: "عُطّل الوصول أو تغيّر نطاقه.",
  EMAIL_EXISTS: "البريد مستخدم مسبقًا. استخدم بريدًا وظيفيًا مستقلًا.", PHONE_EXISTS: "الرقم مستخدم في ملف آخر.", INVALID_DATA: "تحقق من الحقول والنطاق المحدد.",
  INVALID_SCOPE: "اختيار المشرفين غير صالح أو يتضمن حسابًا غير نشط.", INVALID_FILE: "اختر ملف PDF أو صورة أو Word بحجم لا يتجاوز 10MB وعنوانًا واضحًا.",
  ORDER_REQUIRED: "أدخل رقم طلب عصارة.", SUPERVISORS_REQUIRED: "اختر مشرفًا واحدًا على الأقل، أو «جميع المشرفين المتاحين».",
  INTERVIEW_SUPERVISOR_REQUIRED: "اختر المشرف الذي أجرى المقابلة.", ACTIVE_TRAINEE: "هذا المتدرب مفعّل ومسند لمشرف بالفعل.",
  INTAKE_EXISTS: "يوجد طلب مقابلة مفتوح لهذا المتدرب.", OFFER_EXISTS: "يوجد عرض سعر مفتوح لهذا البريد لدى المحاسب.",
  MISSING_EMAIL: "لا يوجد بريد صالح في ملف المتدرب.", SUPERVISOR_WITHDRAWN: "مشرف هذا المتدرب منسحب؛ لا تُرسل له رسائل. راجع الإدارة.",
  SENT_RECENTLY: "أُرسل بريد قبل دقائق؛ انتظر قليلًا قبل الإرسال مجددًا.", NO_ACCOUNT: "لا يوجد حساب دخول بعد؛ أرسل بريد التفعيل بدلًا من ذلك.",
  WRONG_STATUS: "تغيّرت حالة الطلب؛ حدّث الصفحة.", REMINDED_TODAY: "أُرسل تذكير لهذا المتدرب خلال آخر 24 ساعة.", EMAIL_FAILED: "تعذّر إرسال البريد؛ حاول بعد قليل.",
  NOT_CANCELLABLE: "لا يمكن إلغاء الطلب في هذه المرحلة؛ عرض السعر عند المحاسب.", REASON_REQUIRED: "اكتب سبب الإلغاء.",
  INTERVIEW_NOT_YET: "موعد المقابلة لم يحن بعد.",
  ACTION_NOT_ALLOWED: "هذه العملية غير متاحة للمساعد.", AUTH_UPDATE_FAILED_ACCESS_DISABLED: "تعذر تحديث تسجيل الدخول؛ أُبقي الحساب معطّلًا للأمان. حاول مجددًا.",
};
export async function assistantFetch(path: string, body?: Record<string, unknown> | FormData, method?: string) {
  const controller = new AbortController(), deadline = setTimeout(() => controller.abort(), 25000);
  try {
    const response = await fetch(path, { method: method || (body ? "POST" : "GET"), cache: "no-store", signal: controller.signal,
      ...(body instanceof FormData ? { body } : body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
    const data = await response.json();
    if (!response.ok) throw new Error(messages[data.error] || "تعذر تنفيذ العملية؛ تحقق من الحالة قبل إعادة المحاولة.");
    return data;
  } catch (error) {
    if (controller.signal.aborted) throw new Error("انتهت مهلة الاتصال. حدّث البيانات للتحقق قبل تكرار العملية.");
    throw error;
  } finally { clearTimeout(deadline); }
}
