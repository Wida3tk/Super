"use client";

import { useEffect, useState } from "react";
import {
  sendPasswordResetEmail,
  signOut,
  signInWithEmailAndPassword,
} from "firebase/auth";
import { auth } from "@/lib/firebase/client";
import UiIcon from "@/components/ui/UiIcon";
import { withDeadline } from "@/lib/asyncDeadline";

export default function LoginPage() {
  const [portal, setPortal] = useState<"trainee" | "provider" | "admin" | "assistant" | "finance">(
    "trainee",
  );
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [showPass, setShowPass] = useState(false);
  const [step, setStep] = useState("");
  const [resetMessage, setResetMessage] = useState("");

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("portal") === "admin") {
      setPortal("admin");
    }
    if (new URLSearchParams(window.location.search).get("portal") === "assistant") setPortal("assistant");
    if (new URLSearchParams(window.location.search).get("portal") === "finance") setPortal("finance");
    if (new URLSearchParams(window.location.search).get("invite") === "expired")
      setError("انتهت صلاحية رابط التفعيل. اكتب بريدك واضغط «نسيت كلمة المرور؟» لتصلك رسالة جديدة لإنشاء كلمة المرور.");
  }, []);

  const handlePasswordReset = async () => {
    setError("");
    setResetMessage("");
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) {
      setError("اكتبي بريد الحساب أولًا ثم اضغطي نسيت كلمة المرور");
      return;
    }
    try {
      await sendPasswordResetEmail(auth, normalizedEmail);
      setResetMessage(
        "أرسلنا رابط إعادة تعيين كلمة المرور. افحصي الوارد والبريد غير المرغوب فيه.",
      );
    } catch (resetError: any) {
      const code = resetError?.code || "";
      setError(
        code.includes("invalid-email")
          ? "صيغة البريد الإلكتروني غير صحيحة"
          : code.includes("too-many-requests")
            ? "تم إرسال محاولات كثيرة؛ انتظري قليلًا ثم حاولي مجددًا"
            : "تعذر إرسال رابط إعادة التعيين. تأكدي من بريد الحساب وحاولي مجددًا.",
      );
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    setStep("جارٍ التحقق من البيانات...");

    try {
      // Step 1: Firebase Auth
      setStep("جارٍ تسجيل الدخول...");
      let userCredential;
      try {
        userCredential = await signInWithEmailAndPassword(
          auth,
          email,
          password,
        );
      } catch (firebaseErr: any) {
        console.error(
          "Firebase auth error:",
          firebaseErr.code,
          firebaseErr.message,
        );
        const code = firebaseErr?.code || "";
        if (
          code.includes("user-not-found") ||
          code.includes("wrong-password") ||
          code.includes("invalid-credential") ||
          code.includes("invalid-email")
        ) {
          setError("البريد الإلكتروني أو كلمة المرور غير صحيحة");
        } else if (code.includes("too-many-requests")) {
          setError("تم تجاوز عدد المحاولات، حاول لاحقاً");
        } else {
          setError(`خطأ Firebase: ${firebaseErr.code}`);
        }
        setLoading(false);
        setStep("");
        return;
      }

      // Step 2: Get token
      setStep("جارٍ إنشاء الجلسة...");
      const token = await withDeadline(userCredential.user.getIdToken(), 15000);

      // Step 3: Create session
      let res;
      const controller = new AbortController();
      const sessionTimeout = setTimeout(() => controller.abort(), 35000);
      try {
        res = await fetch("/api/auth/session", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token, portal }),
          signal: controller.signal,
        });
      } catch {
        setError("تعذر إنشاء الجلسة في الوقت المحدد. قد تكون الخدمة مزدحمة؛ انتظري قليلًا ثم حاولي مجددًا.");
        setLoading(false);
        setStep("");
        return;
      } finally {
        clearTimeout(sessionTimeout);
      }

      const sessionData = await withDeadline(res.json().catch(() => ({})), 5000);

      if (!res.ok) {
        if (sessionData.error === "SERVICE_BUSY" || res.status === 503 || res.status === 504) {
          setError("خدمة الجلسات أو قاعدة البيانات غير متاحة مؤقتًا. انتظري قليلًا ثم حاولي مجددًا؛ لا تحتاجين لتغيير كلمة المرور.");
          setLoading(false); setStep(""); return;
        }
        if (["ADMIN_ONLY", "ASSISTANT_ONLY", "FINANCE_ONLY", "ACCOUNT_DISABLED"].includes(sessionData.error)) {
          await signOut(auth);
          setError("هذا الحساب لا يملك صلاحية الدخول إلى هذه البوابة، أو أن وصوله معطّل.");
          setLoading(false);
          setStep("");
          return;
        }
        setError(
          `فشل إنشاء الجلسة: ${sessionData.error || res.status} - ${sessionData.detail || ""}`,
        );
        setLoading(false);
        setStep("");
        return;
      }

      // Step 4: Redirect
      setStep("تم! جارٍ التوجيه...");
      const role =
        sessionData.role || (sessionData.isAdmin ? "admin" : "supervisor");
      const requestedNext = new URLSearchParams(window.location.search).get("next");
      const safeAdminNext =
        role === "admin" && requestedNext && /^\/(ar|en)\/admin(?:\/|$)/.test(requestedNext)
          ? requestedNext
          : null;
      const dest =
        safeAdminNext ||
        (role === "admin"
          ? "/ar/admin"
          : role === "administrative_assistant" ? "/ar/assistant"
          : role === "accountant" ? "/ar/finance"
          : role === "trainee"
            ? "/ar/trainee-dashboard"
            : role === "candidate"
              ? "/ar/competency"
              : role === "client"
              ? "/ar/client-dashboard"
              : "/ar/supervisor-dashboard");
      // انتظر ثانية عشان الـ cookie ينحفظ
      await new Promise((r) => setTimeout(r, 800));
      window.location.href = dest;
    } catch (err: any) {
      setError(err.message === "REQUEST_TIMEOUT" ? "انتهت مهلة إنشاء الجلسة. انتظري قليلًا ثم حاولي مجددًا." : "تعذر إكمال تسجيل الدخول. حاولي مجددًا بعد قليل.");
      setLoading(false);
      setStep("");
    }
  };

  return (
    <>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@300;400;500;600;700;800&display=swap');
        *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; font-family: 'IBM Plex Sans Arabic', sans-serif; }
        :root { --primary: #0D40FC; --deep: #001442; --neon: #55D7FF; }
        body { background: var(--deep); direction: rtl; min-height: 100vh; }
        .page { min-height: 100vh; display: grid; grid-template-columns: 1fr 480px; }
        @media(max-width: 900px) { .page { grid-template-columns: 1fr; } .page-left { display: none; } }
        .page-left {
          background: linear-gradient(150deg, #020716 0%, #001442 50%, #0D2080 100%);
          display: flex; flex-direction: column; justify-content: center; align-items: center;
          padding: 60px; position: relative; overflow: hidden;
        }
        .page-left::before { content: ''; position: absolute; top: -200px; left: -200px; width: 500px; height: 500px; border-radius: 50%; background: radial-gradient(circle, rgba(13,64,252,0.15) 0%, transparent 70%); }
        .page-left::after { content: ''; position: absolute; bottom: -150px; right: -150px; width: 400px; height: 400px; border-radius: 50%; background: radial-gradient(circle, rgba(85,215,255,0.08) 0%, transparent 70%); }
        .brand-logo { width: 220px; height: auto; margin-bottom: 42px; position: relative; z-index: 1; filter: drop-shadow(0 12px 28px rgba(13,64,252,.3)); }
        .brand-tagline { font-size: 26px; font-weight: 700; color: #fff; text-align: center; line-height: 1.5; margin-bottom: 16px; position: relative; z-index: 1; }
        .brand-sub { font-size: 14px; color: rgba(255,255,255,0.45); text-align: center; line-height: 1.7; max-width: 320px; position: relative; z-index: 1; }
        .brand-points { display:flex;gap:8px;flex-wrap:wrap;justify-content:center;margin-top:34px;position:relative;z-index:1; }
        .brand-point { color:#D6E4FF;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.12);padding:7px 11px;border-radius:99px;font-size:11px; }
        .page-right { background: radial-gradient(circle at 85% 8%,#E6F8FF 0,transparent 30%),#F5F8FD; display: flex; flex-direction: column; justify-content: center; align-items: center; padding: 48px 40px; min-height: 100vh; }
        .login-box { width: 100%; max-width: 410px;background:rgba(255,255,255,.92);border:1px solid #E1E8F2;border-radius:24px;padding:32px;box-shadow:0 24px 70px rgba(1,20,66,.10); }
        .mobile-logo{display:none;width:128px;height:auto;margin:0 auto 24px}
        .login-welcome { margin-bottom: 28px; }
        .login-welcome h1 { font-size: 28px; font-weight: 800; color: var(--deep); margin-bottom: 6px; }
        .login-welcome p { font-size: 14px; color: #8898AA; }
        .portal-picker { display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:26px;padding:5px;background:#EAF0F8;border-radius:14px; }
        .portal-option { border:0;border-radius:10px;padding:12px 10px;background:transparent;color:#64748B;font-family:inherit;font-size:13px;font-weight:700;cursor:pointer;transition:all .18s; }
        .portal-option.active { background:#fff;color:var(--primary);box-shadow:0 3px 12px rgba(1,20,66,.1); }
        .portal-hint { font-size:11px;color:#94A3B8;line-height:1.6;margin:-15px 0 22px; }
        .field { margin-bottom: 20px; }
        .field label { display: block; font-size: 12px; font-weight: 700; color: #8898AA; margin-bottom: 8px; letter-spacing: 0.04em; }
        .input-wrap { position: relative; }
        .field input { width: 100%; background: #fff; border: 1.5px solid #D1D9E6; color: var(--deep); border-radius: 12px; padding: 13px 16px; font-size: 14px; transition: all 0.18s; font-family: inherit; box-shadow: 0 1px 3px rgba(1,20,66,0.05); }
        .field input:focus { outline: none; border-color: var(--primary); box-shadow: 0 0 0 3px rgba(13,64,252,0.1); }
        .field input::placeholder { color: #B0BEC5; }
        .pass-toggle { position: absolute; left: 12px; top: 50%; transform: translateY(-50%); width:32px;height:32px;display:grid;place-items:center;background:#F1F5F9;border: none;border-radius:8px; cursor: pointer; color: #64748B; padding: 0; transition: color 0.15s,background .15s; }
        .pass-toggle:hover { color: var(--deep); }
        .error-box { background: rgba(239,68,68,0.07); border: 1px solid rgba(239,68,68,0.2); border-radius: 10px; padding: 12px 14px; font-size: 12px; color: #dc2626; margin-bottom: 20px; direction: rtl; line-height: 1.6; }
        .step-box { background: rgba(13,64,252,0.05); border: 1px solid rgba(13,64,252,0.15); border-radius: 10px; padding: 10px 14px; font-size: 12px; color: var(--primary); margin-bottom: 20px; }
        .submit-btn { width: 100%; background: var(--primary); color: #fff; border: none; border-radius: 12px; padding: 15px; font-size: 15px; font-weight: 700; cursor: pointer; transition: all 0.2s; font-family: inherit; box-shadow: 0 4px 16px rgba(13,64,252,0.3); }
        .submit-btn:hover:not(:disabled) { background: #0929b4; transform: translateY(-1px); }
        .submit-btn:disabled { background: #CBD5E1; box-shadow: none; cursor: not-allowed; transform: none; }
        .reset-btn { display:block;margin:12px auto 0;border:0;background:transparent;color:var(--primary);font-family:inherit;font-size:12px;font-weight:700;cursor:pointer;padding:5px; }
        .reset-message { background:rgba(5,150,105,.08);border:1px solid rgba(5,150,105,.2);border-radius:10px;padding:12px 14px;font-size:12px;color:#047857;margin-bottom:20px;line-height:1.7; }
        .login-footer { text-align: center; margin-top: 32px; font-size: 12px; color: #94A3B8; }
        .login-footer a { color: var(--primary); text-decoration: none; font-weight: 600; }
        @media(max-width:900px){body{background:#F5F8FD}.page-right{padding:24px 16px}.login-box{padding:26px 22px}.mobile-logo{display:block}}
      `}</style>

      <div className="page" dir="rtl">
        <div className="page-left">
          <img className="brand-logo" src="/logo.svg" alt="سلوكيرا" />
          <div className="brand-tagline">واجهة الإشراف الموحدة</div>
          <div className="brand-sub">
            مساحة واحدة للمتدرب والمشرف لإدارة الساعات والجلسات ومتابعة رحلة الإشراف
          </div>
          <div className="brand-points"><span className="brand-point">متابعة الساعات</span><span className="brand-point">إدارة الجلسات</span><span className="brand-point">ملف إشرافي موحّد</span></div>
        </div>

        <div className="page-right">
          <div className="login-box">
            <img className="mobile-logo" src="/logo.svg" alt="سلوكيرا" />
            <div className="login-welcome">
              <h1>{portal === "admin" ? "دخول الإدارة" : portal === "assistant" ? "دخول المساعد الإداري" : portal === "finance" ? "دخول المحاسبة" : "تسجيل الدخول"}</h1>
              <p>
                {portal === "admin"
                  ? "أدخل بيانات حساب الإدارة للوصول إلى لوحة التحكم"
                  : portal === "assistant" ? "أدخل بيانات حساب المساعد للوصول إلى المتابعة الإدارية"
                  : portal === "finance" ? "أدخل بيانات حساب المحاسبة للوصول إلى العروض والاتفاقيات والسداد"
                  : "اختر نوع حسابك ثم أدخل بيانات الدخول"}
              </p>
            </div>

            {portal !== "admin" && portal !== "assistant" && portal !== "finance" && (
              <div className="portal-picker" aria-label="نوع الحساب">
                <button
                  type="button"
                  className={`portal-option ${portal === "trainee" ? "active" : ""}`}
                  onClick={() => setPortal("trainee")}
                >
                  حساب المتدرب
                </button>
                <button
                  type="button"
                  className={`portal-option ${portal === "provider" ? "active" : ""}`}
                  onClick={() => setPortal("provider")}
                >
                  المشرف أو المستشار
                </button>
              </div>
            )}
            <p className="portal-hint">
              {portal === "admin"
                ? "هذه الصفحة مخصصة لإدارة واجهة الإشراف الموحدة | سلوكيرا."
                : portal === "assistant" ? "متابعة الملفات ضمن النطاق المحدد، دون صلاحية اعتماد الساعات أو تعديلها."
                : portal === "finance" ? "عروض الأسعار والاتفاقيات والسداد والأقساط فقط."
                : portal === "trainee"
                  ? "لمتابعة الساعات والخطة الإشرافية والمواعيد."
                  : "لإدارة المتدربين والجلسات والمواعيد المتاحة."}
            </p>

            <form onSubmit={handleLogin}>
              <div className="field">
                <label>البريد الإلكتروني</label>
                <input
                  type="email"
                  placeholder="example@sulukera.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  autoComplete="email"
                />
              </div>
              <div className="field">
                <label>كلمة المرور</label>
                <div className="input-wrap">
                  <input
                    type={showPass ? "text" : "password"}
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    autoComplete="current-password"
                    style={{ paddingLeft: 44 }}
                  />
                  <button
                    type="button"
                    className="pass-toggle"
                    onClick={() => setShowPass((p) => !p)}
                    aria-label={showPass ? "إخفاء كلمة المرور" : "إظهار كلمة المرور"}
                  >
                    <UiIcon name={showPass ? "eyeOff" : "eye"} size={17} />
                  </button>
                </div>
              </div>

              {step && !error && <div className="step-box">⏳ {step}</div>}
              {resetMessage && (
                <div className="reset-message">✓ {resetMessage}</div>
              )}
              {error && <div className="error-box">⚠️ {error}</div>}

              <button type="submit" disabled={loading} className="submit-btn">
                {loading ? step || "جارٍ الدخول..." : "تسجيل الدخول →"}
              </button>
              <button
                type="button"
                className="reset-btn"
                onClick={handlePasswordReset}
              >
                نسيت كلمة المرور؟
              </button>
            </form>

            <div className="login-footer">
              واجهة الإشراف الموحدة |{" "}
              <a href="https://sulukera.com" target="_blank">
                سلوكيرا
              </a>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
