"use client";

import { useState, useCallback, useMemo } from "react";
import type {
  Trainee,
  Session,
  MonthlySnapshot,
  SessionType,
  AbsenceReason,
  WarningReason,
} from "@/types";
import TraineeMonthlyView from "./TraineeMonthlyView";
import { traineeRules } from "@/lib/qaba/compliance";
import { ackState } from "@/lib/supervision/sessionAcknowledgment";

const COLORS = {
  primary: "#0D40FC",
  deep: "#001442",
  neon: "#55D7FF",
  success: "#10B981",
  warning: "#EF9F27",
  danger: "#EF4444",
  gray100: "#F8FAFC",
  gray200: "#EEF2F7",
  gray300: "#D1D9E6",
  gray500: "#8898AA",
};

const MONTHS_AR: Record<string, string> = {
  "01": "يناير",
  "02": "فبراير",
  "03": "مارس",
  "04": "أبريل",
  "05": "مايو",
  "06": "يونيو",
  "07": "يوليو",
  "08": "أغسطس",
  "09": "سبتمبر",
  "10": "أكتوبر",
  "11": "نوفمبر",
  "12": "ديسمبر",
};

const formatMonth = (m: string) => {
  const [year, month] = m.split("-");
  return `${MONTHS_AR[month] || month} ${year}`;
};

const getLast6Months = () => {
  const months = [];
  const now = new Date();
  for (let i = 0; i < 6; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months.push(d.toISOString().slice(0, 7));
  }
  return months;
};

// ===========================
// Modal تسجيل جلسة
// ===========================
export function SessionModal({
  trainees,
  onClose,
  onSubmit,
  defaultTraineeId = "",
}: {
  trainees: Trainee[];
  onClose: () => void;
  onSubmit: (data: any) => Promise<void>;
  defaultTraineeId?: string;
}) {
  const [type, setType] = useState<SessionType>("individual");
  const [selectedTrainee, setSelectedTrainee] = useState(defaultTraineeId);
  const [selectedTrainees, setSelectedTrainees] = useState<string[]>([]);
  const [date, setDate] = useState(new Date().toISOString().split("T")[0]);
  const [duration, setDuration] = useState(1);
  const [absenceReason, setAbsenceReason] = useState<AbsenceReason>("health");
  const [warningReason, setWarningReason] =
    useState<WarningReason>("repeated_absence");
  const [scheduledTime, setScheduledTime] = useState("");
  const [noticeGivenAt, setNoticeGivenAt] = useState("");
  const [billingStatus, setBillingStatus] = useState("pending");
  const [notes, setNotes] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const toggleTrainee = (id: string) => {
    setSelectedTrainees((prev) =>
      prev.includes(id) ? prev.filter((t) => t !== id) : [...prev, id],
    );
  };

  const isGroupValid = type === "group" && selectedTrainees.length >= 2;
  const isIndividualValid = type === "individual" && !!selectedTrainee;
  const isAbsenceValid =
    (type === "absence" || type === "warning") && !!selectedTrainee;
  const canSubmit = isGroupValid || isIndividualValid || isAbsenceValid;

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setLoading(true);
    setError("");
    try {
      await onSubmit({
        type,
        traineeIds: type === "group" ? selectedTrainees : [selectedTrainee],
        date,
        duration:
          type === "individual" || type === "group" ? duration : undefined,
        absenceReason: type === "absence" ? absenceReason : undefined,
        warningReason: type === "warning" ? warningReason : undefined,
        scheduledTime: type === "absence" ? scheduledTime : undefined,
        noticeGivenAt: type === "absence" ? noticeGivenAt : undefined,
        billingStatus: type === "absence" ? billingStatus : undefined,
        notes,
      });
      onClose();
    } catch (e: any) {
      setError(e.message || "حدث خطأ");
    } finally {
      setLoading(false);
    }
  };

  const typeConfig: Record<
    SessionType,
    { label: string; color: string; bg: string }
  > = {
    individual: { label: "فردية", color: COLORS.primary, bg: "#E6F1FB" },
    group: { label: "جماعية", color: "#0891b2", bg: "#E0F7FC" },
    absence: { label: "غياب", color: "#854F0B", bg: "#FAEEDA" },
    warning: { label: "إنذار", color: "#791F1F", bg: "#FCEBEB" },
  };

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.45)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 1000,
        padding: "1rem",
      }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        style={{
          background: "#fff",
          borderRadius: 16,
          padding: "1.5rem",
          width: "100%",
          maxWidth: 480,
          maxHeight: "90vh",
          overflowY: "auto",
          direction: "rtl",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: "1.25rem",
          }}
        >
          <p style={{ fontSize: 16, fontWeight: 600, color: COLORS.deep }}>
            تسجيل جلسة جديدة
          </p>
          <span style={{ fontSize: 12, color: COLORS.gray500 }}>
            {formatMonth(new Date().toISOString().slice(0, 7))}
          </span>
        </div>

        <div style={{ marginBottom: "1rem" }}>
          <label
            style={{
              fontSize: 12,
              color: COLORS.gray500,
              display: "block",
              marginBottom: 6,
            }}
          >
            نوع السجل
          </label>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr 1fr 1fr",
              gap: 6,
            }}
          >
            {(
              ["individual", "group", "absence", "warning"] as SessionType[]
            ).map((t) => (
              <button
                key={t}
                onClick={() => setType(t)}
                style={{
                  padding: "8px 4px",
                  border: `1px solid ${type === t ? typeConfig[t].color : COLORS.gray300}`,
                  borderRadius: 8,
                  cursor: "pointer",
                  fontSize: 12,
                  fontWeight: type === t ? 600 : 400,
                  background: type === t ? typeConfig[t].bg : "#fff",
                  color: type === t ? typeConfig[t].color : COLORS.gray500,
                }}
              >
                {typeConfig[t].label}
              </button>
            ))}
          </div>
        </div>

        {(type === "individual" ||
          type === "absence" ||
          type === "warning") && (
          <div style={{ marginBottom: "1rem" }}>
            <label
              style={{
                fontSize: 12,
                color: COLORS.gray500,
                display: "block",
                marginBottom: 6,
              }}
            >
              المتدرب
            </label>
            <select
              value={selectedTrainee}
              onChange={(e) => setSelectedTrainee(e.target.value)}
              style={{
                width: "100%",
                padding: "8px 10px",
                fontSize: 13,
                border: `1px solid ${COLORS.gray300}`,
                borderRadius: 8,
                background: "#fff",
              }}
            >
              <option value="">اختر متدرباً...</option>
              {trainees.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} — {t.license}
                </option>
              ))}
            </select>
          </div>
        )}

        {type === "group" && (
          <div style={{ marginBottom: "1rem" }}>
            <label
              style={{
                fontSize: 12,
                color: COLORS.gray500,
                display: "block",
                marginBottom: 6,
              }}
            >
              المتدربون المشاركون
            </label>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {trainees.map((t) => (
                <div
                  key={t.id}
                  onClick={() => toggleTrainee(t.id)}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    padding: "8px 10px",
                    border: `1px solid ${selectedTrainees.includes(t.id) ? COLORS.primary : COLORS.gray300}`,
                    borderRadius: 8,
                    cursor: "pointer",
                    background: selectedTrainees.includes(t.id)
                      ? "#E6F1FB"
                      : "#fff",
                  }}
                >
                  <div
                    style={{
                      width: 16,
                      height: 16,
                      borderRadius: 4,
                      flexShrink: 0,
                      border: `1.5px solid ${selectedTrainees.includes(t.id) ? COLORS.primary : COLORS.gray300}`,
                      background: selectedTrainees.includes(t.id)
                        ? COLORS.primary
                        : "#fff",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    {selectedTrainees.includes(t.id) && (
                      <span style={{ color: "#fff", fontSize: 10 }}>✓</span>
                    )}
                  </div>
                  <span style={{ fontSize: 13 }}>{t.name}</span>
                  <span
                    style={{
                      fontSize: 11,
                      color: COLORS.gray500,
                      marginRight: "auto",
                    }}
                  >
                    {t.license}
                  </span>
                </div>
              ))}
            </div>
            {selectedTrainees.length === 1 && (
              <p
                style={{
                  fontSize: 12,
                  color: "#854F0B",
                  background: "#FAEEDA",
                  padding: "8px 10px",
                  borderRadius: 8,
                  marginTop: 6,
                }}
              >
                ⚠️ الجلسة الجماعية تتطلب متدربَين على الأقل
              </p>
            )}
            {selectedTrainees.length >= 2 && (
              <p
                style={{
                  fontSize: 12,
                  color: "#185FA5",
                  background: "#E6F1FB",
                  padding: "8px 10px",
                  borderRadius: 8,
                  marginTop: 6,
                }}
              >
                ✓ ساعة واحدة على المشرف، وساعة لكل متدرب
              </p>
            )}
          </div>
        )}

        {type === "absence" && (
          <div style={{ marginBottom: "1rem" }}>
            <label
              style={{
                fontSize: 12,
                color: COLORS.gray500,
                display: "block",
                marginBottom: 6,
              }}
            >
              سبب الغياب
            </label>
            <select
              value={absenceReason}
              onChange={(e) =>
                setAbsenceReason(e.target.value as AbsenceReason)
              }
              style={{
                width: "100%",
                padding: "8px 10px",
                fontSize: 13,
                border: `1px solid ${COLORS.gray300}`,
                borderRadius: 8,
              }}
            >
              <option value="health">ظرف صحي</option>
              <option value="emergency">ظرف طارئ</option>
              <option value="notified_absence">غياب بإشعار مسبق</option>
              <option value="unnotified_absence">غياب بدون إشعار</option>
              <option value="trainee_postpone">تأجيل بطلب من المتدرب</option>
              <option value="other">أخرى</option>
            </select>
            <p
              style={{
                fontSize: 12,
                color: "#854F0B",
                background: "#FAEEDA",
                padding: "8px 10px",
                borderRadius: 8,
                marginTop: 8,
              }}
            >
              في حال تكرار الغياب، يُرجى إبلاغ المرشد الأكاديمي.
            </p>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: 8,
                marginTop: 9,
              }}
            >
              <label style={{ fontSize: 11, color: COLORS.gray500 }}>
                موعد الجلسة
                <input
                  type="time"
                  value={scheduledTime}
                  onChange={(e) => setScheduledTime(e.target.value)}
                  style={{
                    width: "100%",
                    padding: 8,
                    border: `1px solid ${COLORS.gray300}`,
                    borderRadius: 8,
                    marginTop: 4,
                  }}
                />
              </label>
              <label style={{ fontSize: 11, color: COLORS.gray500 }}>
                وقت استلام الاعتذار
                <input
                  type="datetime-local"
                  value={noticeGivenAt}
                  onChange={(e) => setNoticeGivenAt(e.target.value)}
                  style={{
                    width: "100%",
                    padding: 8,
                    border: `1px solid ${COLORS.gray300}`,
                    borderRadius: 8,
                    marginTop: 4,
                  }}
                />
              </label>
            </div>
            <label
              style={{
                fontSize: 11,
                color: COLORS.gray500,
                display: "block",
                marginTop: 9,
              }}
            >
              القرار المالي
              <select
                value={billingStatus}
                onChange={(e) => setBillingStatus(e.target.value)}
                style={{
                  width: "100%",
                  padding: 8,
                  border: `1px solid ${COLORS.gray300}`,
                  borderRadius: 8,
                  marginTop: 4,
                }}
              >
                <option value="pending">بانتظار قرار المشرف أو الإدارة</option>
                <option value="not_billable">لا تُحتسب ماليًا</option>
                <option value="billable">تُحتسب جلسة مدفوعة</option>
              </select>
            </label>
          </div>
        )}

        {type === "warning" && (
          <div style={{ marginBottom: "1rem" }}>
            <label
              style={{
                fontSize: 12,
                color: COLORS.gray500,
                display: "block",
                marginBottom: 6,
              }}
            >
              سبب الإنذار
            </label>
            <select
              value={warningReason}
              onChange={(e) =>
                setWarningReason(e.target.value as WarningReason)
              }
              style={{
                width: "100%",
                padding: "8px 10px",
                fontSize: 13,
                border: `1px solid ${COLORS.gray300}`,
                borderRadius: 8,
              }}
            >
              <option value="repeated_absence">تكرار الغياب</option>
              <option value="late_attendance">عدم الالتزام بالمواعيد</option>
              <option value="late_documents">تأخر في تسليم المستندات</option>
              <option value="policy_violation">مخالفة سياسات البرنامج</option>
              <option value="other">أخرى</option>
            </select>
            <p
              style={{
                fontSize: 12,
                color: "#791F1F",
                background: "#FCEBEB",
                padding: "8px 10px",
                borderRadius: 8,
                marginTop: 8,
              }}
            >
              سيُسجَّل هذا الإنذار في ملف المتدرب.
            </p>
          </div>
        )}

        <div
          style={{
            display: "grid",
            gridTemplateColumns:
              type === "individual" || type === "group" ? "1fr 1fr" : "1fr",
            gap: 10,
            marginBottom: "1rem",
          }}
        >
          <div>
            <label
              style={{
                fontSize: 12,
                color: COLORS.gray500,
                display: "block",
                marginBottom: 6,
              }}
            >
              التاريخ
            </label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              max={new Date().toISOString().split("T")[0]}
              style={{
                width: "100%",
                padding: "8px 10px",
                fontSize: 13,
                border: `1px solid ${COLORS.gray300}`,
                borderRadius: 8,
              }}
            />
          </div>
          {(type === "individual" || type === "group") && (
            <div>
              <label
                style={{
                  fontSize: 12,
                  color: COLORS.gray500,
                  display: "block",
                  marginBottom: 6,
                }}
              >
                المدة
              </label>
              <select
                value={duration}
                onChange={(e) => setDuration(Number(e.target.value))}
                style={{
                  width: "100%",
                  padding: "8px 10px",
                  fontSize: 13,
                  border: `1px solid ${COLORS.gray300}`,
                  borderRadius: 8,
                }}
              >
                <option value={0.5}>نصف ساعة (0.5)</option>
                <option value={1}>ساعة واحدة (1)</option>
                <option value={1.5}>ساعة ونصف (1.5)</option>
                <option value={2}>ساعتان (2)</option>
                <option value={2.5}>ساعتان ونصف (2.5)</option>
                <option value={3}>ثلاث ساعات (3)</option>
              </select>
            </div>
          )}
        </div>

        <div style={{ marginBottom: "1rem" }}>
          <label
            style={{
              fontSize: 12,
              color: COLORS.gray500,
              display: "block",
              marginBottom: 6,
            }}
          >
            ملاحظات (اختياري)
          </label>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="أضف ملاحظة..."
            style={{
              width: "100%",
              padding: "8px 10px",
              fontSize: 13,
              border: `1px solid ${COLORS.gray300}`,
              borderRadius: 8,
            }}
          />
        </div>

        {error && (
          <p
            style={{
              fontSize: 12,
              color: COLORS.danger,
              background: "#FCEBEB",
              padding: "8px 10px",
              borderRadius: 8,
              marginBottom: "1rem",
            }}
          >
            {error}
          </p>
        )}

        <div style={{ display: "flex", gap: 8 }}>
          <button
            onClick={onClose}
            style={{
              flex: 1,
              padding: 10,
              border: `1px solid ${COLORS.gray300}`,
              borderRadius: 8,
              background: "#fff",
              color: COLORS.gray500,
              cursor: "pointer",
              fontSize: 13,
            }}
          >
            إلغاء
          </button>
          <button
            onClick={handleSubmit}
            disabled={!canSubmit || loading}
            style={{
              flex: 1,
              padding: 10,
              border: "none",
              borderRadius: 8,
              cursor: canSubmit ? "pointer" : "not-allowed",
              fontSize: 13,
              fontWeight: 600,
              background: !canSubmit
                ? COLORS.gray200
                : type === "absence"
                  ? "#BA7517"
                  : type === "warning"
                    ? "#A32D2D"
                    : COLORS.primary,
              color: !canSubmit ? COLORS.gray500 : "#fff",
            }}
          >
            {loading
              ? "جاري الحفظ..."
              : type === "absence"
                ? "تسجيل الغياب"
                : type === "warning"
                  ? "إصدار الإنذار"
                  : "حفظ الجلسة"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ===========================
// بطاقة المتدرب
// ===========================
function TraineeCard({
  trainee,
  snapshot,
  cumulative,
  target,
  onSelect,
}: {
  trainee: Trainee;
  snapshot: any;
  cumulative: number;
  target: number;
  onSelect: () => void;
}) {
  const remaining = Math.max(0, target - cumulative);
  const pct = target ? Math.min(Math.round((cumulative / target) * 100), 100) : 0;
  const groupPct = snapshot?.groupPercentage || 0;
  const isGroupWarn = groupPct > 25;

  return (
    <div
      onClick={onSelect}
      style={{
        background: "#fff",
        borderRadius: 12,
        padding: "14px 16px",
        border: `1px solid ${COLORS.gray200}`,
        cursor: "pointer",
        marginBottom: 10,
        display: "flex",
        alignItems: "center",
        gap: 12,
      }}
      onMouseOver={(e) => (e.currentTarget.style.borderColor = COLORS.primary)}
      onMouseOut={(e) => (e.currentTarget.style.borderColor = COLORS.gray200)}
    >
      <div
        style={{
          width: 36,
          height: 36,
          borderRadius: "50%",
          background: "#E6F1FB",
          color: "#0C447C",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontSize: 12,
          fontWeight: 600,
          flexShrink: 0,
        }}
      >
        {trainee.name.slice(0, 2)}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 4,
          }}
        >
          <span style={{ fontSize: 13, fontWeight: 600, color: COLORS.deep }}>
            {trainee.name}
          </span>
          <span
            style={{
              fontSize: 11,
              color: COLORS.gray500,
              background: COLORS.gray100,
              padding: "2px 8px",
              borderRadius: 99,
              border: `1px solid ${COLORS.gray200}`,
            }}
          >
            {trainee.license}
          </span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <div
            style={{
              flex: 1,
              height: 6,
              background: COLORS.gray200,
              borderRadius: 99,
              overflow: "hidden",
            }}
          >
            <div
              style={{
                height: "100%",
                borderRadius: 99,
                width: `${pct}%`,
                background: pct >= 100 ? COLORS.success : COLORS.primary,
              }}
            />
          </div>
          <span style={{ fontSize: 11, color: COLORS.gray500, minWidth: 76 }}>
            {cumulative}/{target} ساعة إشراف
          </span>
        </div>
        <div style={{ display: "flex", gap: 12, marginTop: 4, flexWrap: "wrap" }}>
          <span style={{ fontSize: 11, color: COLORS.gray500 }}>
            🎯 فردية هذا الشهر: <strong>{snapshot?.individualHours || 0}</strong>
          </span>
          <span
            style={{
              fontSize: 11,
              color: isGroupWarn ? COLORS.warning : COLORS.gray500,
            }}
          >
            {isGroupWarn ? "⚠️" : "👥"} جماعية هذا الشهر:{" "}
            <strong>{snapshot?.groupHours || 0}</strong>
            {isGroupWarn && (
              <span style={{ color: COLORS.warning }}> ({groupPct}%)</span>
            )}
          </span>
          {(snapshot?.absenceCount || 0) > 0 && (
            <span style={{ fontSize: 11, color: COLORS.warning }}>
              🚫 غياب: <strong>{snapshot.absenceCount}</strong>
            </span>
          )}
          <span
            style={{
              fontSize: 11,
              fontWeight: 700,
              color: remaining ? "#C2410C" : COLORS.success,
              marginRight: "auto",
            }}
          >
            {remaining ? `متبقي ${remaining} ساعة` : "بلغ الهدف ✓"}
          </span>
        </div>
      </div>
      <span style={{ color: COLORS.gray300, fontSize: 18 }}>‹</span>
    </div>
  );
}

// بطاقة مصغّرة لعرض "الشبكة" — تتيح مسح حالة عدد كبير من المتدربين بنظرة واحدة
function TraineeRosterCard({
  trainee,
  cumulative,
  target,
  onSelect,
}: {
  trainee: Trainee;
  cumulative: number;
  target: number;
  onSelect: () => void;
}) {
  const remaining = Math.max(0, target - cumulative);
  const accent = !target
    ? COLORS.gray300
    : remaining === 0
      ? COLORS.success
      : remaining <= target * 0.25
        ? COLORS.warning
        : COLORS.danger;
  return (
    <div
      onClick={onSelect}
      style={{
        background: "#fff",
        borderRadius: 12,
        padding: 12,
        border: `1px solid ${COLORS.gray200}`,
        borderRight: `3px solid ${accent}`,
        cursor: "pointer",
      }}
      onMouseOver={(e) => (e.currentTarget.style.boxShadow = "0 4px 12px rgba(1,20,66,.08)")}
      onMouseOut={(e) => (e.currentTarget.style.boxShadow = "none")}
    >
      <div
        style={{
          width: 30,
          height: 30,
          borderRadius: 9,
          background: "#E6F1FB",
          color: "#0C447C",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontSize: 11,
          fontWeight: 700,
          marginBottom: 8,
        }}
      >
        {trainee.name.slice(0, 2)}
      </div>
      <div
        style={{
          fontSize: 12,
          fontWeight: 700,
          color: COLORS.deep,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {trainee.name}
      </div>
      <div style={{ fontSize: 10, color: COLORS.gray500, marginBottom: 6 }}>
        {trainee.license}
      </div>
      <div style={{ fontSize: 10, fontWeight: 700, color: accent }}>
        {!target
          ? "—"
          : remaining
            ? `متبقي ${remaining} ساعة`
            : "بلغت الهدف ✓"}
      </div>
    </div>
  );
}

// ===========================
// المكوّن الرئيسي
// ===========================
export default function SupervisionHours({
  supervisorId,
  initialTrainees = [],
  initialSessions = [],
  initialSnapshots = [],
  approvedActivities = [],
  focusTraineeId,
}: {
  supervisorId: string;
  initialTrainees?: any[];
  initialSessions?: any[];
  initialSnapshots?: any[];
  approvedActivities?: any[];
  /** Opens straight on one trainee (inside the trainee file); hides the roster. */
  focusTraineeId?: string;
}) {
  const currentMonth = new Date().toISOString().slice(0, 7);
  const [selectedMonth, setSelectedMonth] = useState(currentMonth);
  const [trainees] = useState<Trainee[]>(initialTrainees as Trainee[]);
  const [sessions] = useState<Session[]>(initialSessions as Session[]);
  const [snapshots] = useState<MonthlySnapshot[]>(
    initialSnapshots as MonthlySnapshot[],
  );
  const [showModal, setShowModal] = useState(false);
  const [deletingSessionId, setDeletingSessionId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState("");
  const [selectedTrainee, setSelectedTrainee] = useState<Trainee | null>(
    () => (focusTraineeId ? (initialTrainees as Trainee[]).find((t) => t.id === focusTraineeId) || null : null),
  );
  const [traineeSearch, setTraineeSearch] = useState("");
  const [traineeSort, setTraineeSort] = useState<
    "name" | "remaining" | "cumulative"
  >("remaining");
  const [traineePage, setTraineePage] = useState(0);
  const [viewMode, setViewMode] = useState<"list" | "grid">("grid");
  const months = getLast6Months();

  // إجمالي ساعات الإشراف المعتمدة تراكمياً لكل متدرب، مقابل الهدف (50 أو 100 ساعة)
  const traineeProgress = useMemo(() => {
    const cumulativeByTrainee: Record<string, number> = {};
    approvedActivities.forEach((a: any) => {
      if (!String(a.activityType || "").startsWith("supervision_")) return;
      cumulativeByTrainee[a.traineeId] =
        (cumulativeByTrainee[a.traineeId] || 0) + Number(a.duration || 0);
    });
    const map: Record<string, { cumulative: number; target: number }> = {};
    trainees.forEach((t: any) => {
      const cumulative = cumulativeByTrainee[t.id] || 0;
      const target =
        traineeRules(t).supervisionTarget;
      map[t.id] = { cumulative, target };
    });
    return map;
  }, [approvedActivities, trainees]);

  const traineePageSize = 8;
  const visibleTrainees = useMemo(() => {
    const filtered = trainees.filter((t: any) =>
      `${t.name || ""} ${t.email || ""} ${t.license || ""}`
        .toLowerCase()
        .includes(traineeSearch.toLowerCase()),
    );
    const sorted = [...filtered].sort((a: any, b: any) => {
      if (traineeSort === "name")
        return String(a.name || "").localeCompare(String(b.name || ""), "ar");
      const pa = traineeProgress[a.id] || { cumulative: 0, target: 0 };
      const pb = traineeProgress[b.id] || { cumulative: 0, target: 0 };
      if (traineeSort === "cumulative") return pb.cumulative - pa.cumulative;
      const remainingA = Math.max(0, pa.target - pa.cumulative);
      const remainingB = Math.max(0, pb.target - pb.cumulative);
      return remainingB - remainingA;
    });
    return sorted;
  }, [trainees, traineeSearch, traineeSort, traineeProgress]);
  const traineePageCount = Math.max(
    1,
    Math.ceil(visibleTrainees.length / traineePageSize),
  );
  const pagedTrainees = visibleTrainees.slice(
    traineePage * traineePageSize,
    traineePage * traineePageSize + traineePageSize,
  );

  // Session rows carry the trainee's acknowledgment (see sessionAcknowledgment.ts).
  const ackRows = useMemo(() => new Map(approvedActivities.map((a: any) => [a.id, a])), [approvedActivities]);

  const getTraineeSnapshot = useCallback(
    (traineeId: string) => {
      return snapshots.find((s) => s.traineeId === traineeId) || null;
    },
    [snapshots],
  );

  const monthTotals = useCallback(() => {
    const sessionSet = new Set<string>();
    let individual = 0,
      group = 0;
    sessions.forEach((s) => {
      if (s.type === "individual") individual += s.duration || 0;
      if (s.type === "group" && !sessionSet.has(s.id)) {
        group += s.duration || 0;
        sessionSet.add(s.id);
      }
    });
    return { individual, group, total: individual + group };
  }, [sessions]);

  // تسجيل جلسة عبر API
  const submitSession = async (data: any) => {
    const res = await fetch("/api/supervisor/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error || "حدث خطأ");
    window.location.reload();
  };

  const removeSession = async (session: Session) => {
    const confirmed = window.confirm(
      "هل تريد حذف هذه الجلسة؟ سيتم عكس ساعاتها من إجماليات المتدرب.",
    );
    if (!confirmed) return;

    setDeletingSessionId(session.id);
    setDeleteError("");
    try {
      const res = await fetch("/api/supervisor/session", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: session.id }),
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || "تعذر حذف الجلسة");
      window.location.reload();
    } catch (error) {
      setDeleteError(
        error instanceof Error ? error.message : "تعذر حذف الجلسة",
      );
      setDeletingSessionId(null);
    }
  };

  const totals = monthTotals();

  if (selectedTrainee) {
    const snap = getTraineeSnapshot(selectedTrainee.id);
    const traineeSessions = sessions.filter((s) =>
      s.traineeIds.includes(selectedTrainee.id),
    );

    return (
      <div style={{ direction: "rtl" }}>
        <div
          style={{
            display: focusTraineeId ? "none" : "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: "1rem",
          }}
        >
          <button
            onClick={() => setSelectedTrainee(null)}
            hidden={Boolean(focusTraineeId)}
            style={{
              display: focusTraineeId ? "none" : "flex",
              alignItems: "center",
              gap: 6,
              background: "none",
              border: "none",
              color: COLORS.gray500,
              cursor: "pointer",
              fontSize: 13,
            }}
          >
            → رجوع
          </button>
          <button
            onClick={() => setShowModal(true)}
            style={{
              background: COLORS.deep,
              color: "#fff",
              border: "none",
              borderRadius: 10,
              padding: "8px 16px",
              fontSize: 13,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            + تسجيل جلسة
          </button>
        </div>

        <div
          style={{
            background: "#fff",
            borderRadius: 14,
            padding: "1.25rem",
            border: `1px solid ${COLORS.gray200}`,
            marginBottom: "1rem",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 12,
              marginBottom: "1rem",
            }}
          >
            <div
              style={{
                width: 44,
                height: 44,
                borderRadius: "50%",
                background: "#E6F1FB",
                color: "#0C447C",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: 14,
                fontWeight: 600,
              }}
            >
              {selectedTrainee.name.slice(0, 2)}
            </div>
            <div>
              <p style={{ fontSize: 15, fontWeight: 600, color: COLORS.deep }}>
                {selectedTrainee.name}
              </p>
              <p style={{ fontSize: 12, color: COLORS.gray500 }}>
                {selectedTrainee.license} ·{" "}
                {traineeRules(selectedTrainee).postLicense
                  ? `${traineeRules(selectedTrainee).label} · المطلوب 5٪ من ساعات كل شهر`
                  : `${traineeRules(selectedTrainee).label} · ${traineeRules(selectedTrainee).total} ساعة خبرة · ${traineeRules(selectedTrainee).supervisionTarget} ساعة إشراف مطلوبة`}
              </p>
            </div>
          </div>

          {/* ملخص الشهر الحالي */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr 1fr",
              gap: 8,
              marginBottom: "1rem",
            }}
          >
            {[
              {
                label: "فردية",
                value: snap?.individualHours || 0,
                color: COLORS.primary,
              },
              {
                label: "جماعية",
                value: snap?.groupHours || 0,
                color: "#0891b2",
              },
              {
                label: "الإجمالي",
                value: snap?.totalHours || 0,
                color: COLORS.success,
              },
            ].map((s) => (
              <div
                key={s.label}
                style={{
                  background: COLORS.gray100,
                  borderRadius: 8,
                  padding: "10px 12px",
                  textAlign: "center",
                }}
              >
                <div style={{ fontSize: 20, fontWeight: 700, color: s.color }}>
                  {s.value}
                </div>
                <div style={{ fontSize: 11, color: COLORS.gray500 }}>
                  {s.label}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* جدول الأشهر */}
        <div
          style={{
            background: "#fff",
            borderRadius: 14,
            border: `1px solid ${COLORS.gray200}`,
            overflow: "hidden",
            marginBottom: "1rem",
          }}
        >
          <div
            style={{
              padding: "12px 16px",
              borderBottom: `1px solid ${COLORS.gray200}`,
              background: COLORS.gray100,
            }}
          >
            <span style={{ fontSize: 13, fontWeight: 600, color: COLORS.deep }}>
              📅 الملخص الشهري
            </span>
            <span
              style={{ fontSize: 11, color: COLORS.gray500, marginRight: 8 }}
            >
              اضغط ✏️ لإدخال ساعات العمل
            </span>
          </div>
          <TraineeMonthlyView
            traineeId={selectedTrainee.id}
            supervisorId={supervisorId}
          />
        </div>

        <div
          style={{
            background: "#fff",
            borderRadius: 14,
            border: `1px solid ${COLORS.gray200}`,
            overflow: "hidden",
          }}
        >
          <div
            style={{
              padding: "12px 16px",
              borderBottom: `1px solid ${COLORS.gray200}`,
              display: "flex",
              justifyContent: "space-between",
              background: COLORS.gray100,
            }}
          >
            <span style={{ fontSize: 13, fontWeight: 600, color: COLORS.deep }}>
              جلسات {formatMonth(selectedMonth)}
            </span>
            <span style={{ fontSize: 12, color: COLORS.gray500 }}>
              {traineeSessions.length} جلسة
            </span>
          </div>
          {traineeSessions.length === 0 ? (
            <div
              style={{
                padding: "2rem",
                textAlign: "center",
                color: COLORS.gray500,
                fontSize: 13,
              }}
            >
              لا توجد جلسات مسجّلة هذا الشهر
            </div>
          ) : (
            <>
            {deleteError && (
              <div style={{ padding: "10px 14px", color: "#B42318", fontSize: 12 }}>
                {deleteError}
              </div>
            )}
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr style={{ background: COLORS.gray100 }}>
                  {["التاريخ", "النوع", "المدة", "ملاحظات", "إقرار المتدرب", "إجراء"].map((h) => (
                    <th
                      key={h}
                      style={{
                        padding: "10px 14px",
                        fontSize: 11,
                        color: COLORS.gray500,
                        fontWeight: 500,
                        textAlign: "right",
                        borderBottom: `1px solid ${COLORS.gray200}`,
                      }}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {traineeSessions.map((s) => (
                  <tr
                    key={s.id}
                    style={{ borderBottom: `1px solid ${COLORS.gray200}` }}
                  >
                    <td
                      style={{
                        padding: "11px 14px",
                        fontSize: 12,
                        color: COLORS.gray500,
                      }}
                    >
                      {s.date}
                    </td>
                    <td style={{ padding: "11px 14px" }}>
                      <span
                        style={{
                          fontSize: 11,
                          padding: "3px 9px",
                          borderRadius: 99,
                          background:
                            s.type === "individual"
                              ? "#E6F1FB"
                              : s.type === "group"
                                ? "#E0F7FC"
                                : s.type === "absence"
                                  ? "#FAEEDA"
                                  : "#FCEBEB",
                          color:
                            s.type === "individual"
                              ? "#185FA5"
                              : s.type === "group"
                                ? "#0E6E7A"
                                : s.type === "absence"
                                  ? "#854F0B"
                                  : "#791F1F",
                        }}
                      >
                        {s.type === "individual"
                          ? "فردية"
                          : s.type === "group"
                            ? "جماعية"
                            : s.type === "absence"
                              ? "غياب"
                              : "إنذار"}
                      </span>
                    </td>
                    <td
                      style={{
                        padding: "11px 14px",
                        fontSize: 13,
                        fontWeight: 500,
                      }}
                    >
                      {s.duration ? `${s.duration} ساعة` : "—"}
                    </td>
                    <td
                      style={{
                        padding: "11px 14px",
                        fontSize: 12,
                        color: COLORS.gray500,
                      }}
                    >
                      {s.notes || "—"}
                    </td>
                    <td style={{ padding: "11px 14px" }}>
                      <SessionAckCell row={ackRows.get(`session_${s.id}_${selectedTrainee.id}`)} />
                    </td>
                    <td style={{ padding: "11px 14px" }}>
                      <button
                        type="button"
                        onClick={() => removeSession(s)}
                        disabled={deletingSessionId !== null}
                        style={{
                          border: "1px solid #FECACA",
                          background: "#FFF7F7",
                          color: "#B42318",
                          borderRadius: 8,
                          padding: "5px 9px",
                          fontSize: 11,
                          cursor: deletingSessionId ? "wait" : "pointer",
                          opacity:
                            deletingSessionId && deletingSessionId !== s.id
                              ? 0.5
                              : 1,
                        }}
                      >
                        {deletingSessionId === s.id ? "جارٍ الحذف..." : "حذف"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </>
          )}
        </div>
        {showModal && (
          <SessionModal
            trainees={trainees}
            onClose={() => setShowModal(false)}
            onSubmit={submitSession}
            defaultTraineeId={selectedTrainee.id}
          />
        )}
      </div>
    );
  }

  return (
    <div style={{ direction: "rtl" }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: "1.25rem",
        }}
      >
        <div>
          <h2 style={{ fontSize: 16, fontWeight: 700, color: COLORS.deep }}>
            ساعات الإشراف
          </h2>
          <p style={{ fontSize: 12, color: COLORS.gray500, marginTop: 2 }}>
            {formatMonth(selectedMonth)} — الشهور السابقة مفتوحة لتسجيل وتصحيح الساعات
          </p>
        </div>
        <button
          onClick={() => setShowModal(true)}
          style={{
            background: COLORS.deep,
            color: "#fff",
            border: "none",
            borderRadius: 10,
            padding: "9px 18px",
            fontSize: 13,
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          + تسجيل جلسة
        </button>
      </div>

      <div
        style={{
          display: "flex",
          gap: 6,
          marginBottom: "1.25rem",
          overflowX: "auto",
          paddingBottom: 4,
        }}
      >
        {months.map((m) => (
          <button
            key={m}
            onClick={() => setSelectedMonth(m)}
            style={{
              padding: "6px 14px",
              borderRadius: 99,
              fontSize: 12,
              cursor: "pointer",
              whiteSpace: "nowrap",
              border: `1px solid ${selectedMonth === m ? COLORS.primary : COLORS.gray300}`,
              background: selectedMonth === m ? COLORS.deep : "#fff",
              color: selectedMonth === m ? "#fff" : COLORS.gray500,
              fontWeight: selectedMonth === m ? 600 : 400,
            }}
          >
            {formatMonth(m)}
          </button>
        ))}
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 1fr 1fr 1fr",
          gap: 10,
          marginBottom: "1.25rem",
        }}
      >
        {[
          {
            label: "إجمالي الساعات",
            value: totals.total,
            color: COLORS.primary,
          },
          { label: "فردية", value: totals.individual, color: COLORS.primary },
          { label: "جماعية", value: totals.group, color: "#0891b2" },
          {
            label: "المتدربون النشطون",
            value: trainees.length,
            color: COLORS.success,
          },
        ].map((s) => (
          <div
            key={s.label}
            style={{
              background: "#fff",
              borderRadius: 12,
              padding: "14px",
              border: `1px solid ${COLORS.gray200}`,
            }}
          >
            <div style={{ fontSize: 22, fontWeight: 700, color: s.color }}>
              {s.value}
            </div>
            <div style={{ fontSize: 11, color: COLORS.gray500, marginTop: 2 }}>
              {s.label}
            </div>
          </div>
        ))}
      </div>

      <div
        style={{
          background: "#fff",
          borderRadius: 14,
          border: `1px solid ${COLORS.gray200}`,
          overflow: "hidden",
        }}
      >
        <div
          style={{
            padding: "12px 16px",
            borderBottom: `1px solid ${COLORS.gray200}`,
            background: COLORS.gray100,
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          <span style={{ fontSize: 13, fontWeight: 600, color: COLORS.deep }}>
            متدربوك ({trainees.length})
          </span>
          <div style={{ display: "flex", gap: 7, alignItems: "center" }}>
            <input
              value={traineeSearch}
              onChange={(e) => {
                setTraineeSearch(e.target.value);
                setTraineePage(0);
              }}
              placeholder="بحث بالاسم أو الرخصة"
              style={{
                border: `1px solid ${COLORS.gray300}`,
                background: "#fff",
                borderRadius: 8,
                padding: "6px 10px",
                fontSize: 12,
                fontFamily: "inherit",
                width: 180,
              }}
            />
            <select
              value={traineeSort}
              onChange={(e) => {
                setTraineeSort(e.target.value as any);
                setTraineePage(0);
              }}
              style={{
                border: `1px solid ${COLORS.gray300}`,
                background: "#fff",
                borderRadius: 8,
                padding: "6px 8px",
                fontSize: 12,
                fontFamily: "inherit",
              }}
            >
              <option value="remaining">الأكثر احتياجاً للساعات</option>
              <option value="cumulative">الأكثر ساعات مكتسبة</option>
              <option value="name">الاسم</option>
            </select>
            <div
              style={{
                display: "flex",
                border: `1px solid ${COLORS.gray300}`,
                borderRadius: 8,
                overflow: "hidden",
              }}
            >
              {(
                [
                  ["grid", "شبكة"],
                  ["list", "قائمة"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  onClick={() => setViewMode(key)}
                  style={{
                    border: "none",
                    padding: "6px 12px",
                    fontSize: 12,
                    fontFamily: "inherit",
                    cursor: "pointer",
                    background: viewMode === key ? COLORS.deep : "#fff",
                    color: viewMode === key ? "#fff" : COLORS.gray500,
                    fontWeight: viewMode === key ? 700 : 400,
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div style={{ padding: "12px 16px" }}>
          {trainees.length === 0 ? (
            <div
              style={{
                padding: "2rem",
                textAlign: "center",
                color: COLORS.gray500,
                fontSize: 13,
              }}
            >
              لا يوجد متدربون مسندون إليك حالياً
            </div>
          ) : visibleTrainees.length === 0 ? (
            <div
              style={{
                padding: "2rem",
                textAlign: "center",
                color: COLORS.gray500,
                fontSize: 13,
              }}
            >
              لا توجد نتائج مطابقة للبحث
            </div>
          ) : (
            <>
              {viewMode === "grid" ? (
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fill,minmax(140px,1fr))",
                    gap: 10,
                  }}
                >
                  {pagedTrainees.map((t: any) => (
                    <TraineeRosterCard
                      key={t.id}
                      trainee={t}
                      cumulative={traineeProgress[t.id]?.cumulative || 0}
                      target={traineeProgress[t.id]?.target || 0}
                      onSelect={() => setSelectedTrainee(t)}
                    />
                  ))}
                </div>
              ) : (
                pagedTrainees.map((t: any) => (
                  <TraineeCard
                    key={t.id}
                    trainee={t}
                    snapshot={getTraineeSnapshot(t.id)}
                    cumulative={traineeProgress[t.id]?.cumulative || 0}
                    target={traineeProgress[t.id]?.target || 0}
                    onSelect={() => setSelectedTrainee(t)}
                  />
                ))
              )}
              {visibleTrainees.length > traineePageSize && (
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 10,
                    marginTop: 6,
                    fontSize: 12,
                    color: COLORS.gray500,
                  }}
                >
                  <button
                    disabled={traineePage === 0}
                    onClick={() => setTraineePage((p) => Math.max(0, p - 1))}
                    style={{
                      border: `1px solid ${COLORS.gray300}`,
                      background: "#fff",
                      borderRadius: 7,
                      padding: "4px 10px",
                      cursor: "pointer",
                      opacity: traineePage === 0 ? 0.4 : 1,
                    }}
                  >
                    السابق
                  </button>
                  <span>
                    {traineePage + 1} / {traineePageCount}
                  </span>
                  <button
                    disabled={traineePage >= traineePageCount - 1}
                    onClick={() =>
                      setTraineePage((p) =>
                        Math.min(traineePageCount - 1, p + 1),
                      )
                    }
                    style={{
                      border: `1px solid ${COLORS.gray300}`,
                      background: "#fff",
                      borderRadius: 7,
                      padding: "4px 10px",
                      cursor: "pointer",
                      opacity: traineePage >= traineePageCount - 1 ? 0.4 : 1,
                    }}
                  >
                    التالي
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {showModal && (
        <SessionModal
          trainees={trainees}
          onClose={() => setShowModal(false)}
          onSubmit={submitSession}
        />
      )}
    </div>
  );
}

function SessionAckCell({ row }: { row?: any }) {
  const state = row ? ackState(row) : null;
  if (!state) return <span style={{ fontSize: 11, color: COLORS.gray500 }}>—</span>;
  const style = {
    confirmed: { bg: "#ECFDF5", color: "#047857", label: "أقرّ بها" },
    pending: { bg: "#EEF4FF", color: "#0D40FC", label: "بانتظار الإقرار" },
    disputed: { bg: "#FEF2F2", color: "#B91C1C", label: "اعترض عليها" },
  }[state];
  return (
    <span title={state === "disputed" ? row.traineeAcknowledgment?.note || "" : undefined}
      style={{ fontSize: 11, fontWeight: 600, padding: "3px 9px", borderRadius: 99, background: style.bg, color: style.color, whiteSpace: "nowrap" }}>
      {style.label}
    </span>
  );
}
