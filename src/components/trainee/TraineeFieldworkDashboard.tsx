"use client";

import SupervisionBookingPanel from "@/components/supervisionBooking/SupervisionBookingPanel";
import { useEffect, useMemo, useState } from "react";
import { ChatInbox, useUnreadMessages } from "@/components/messages/Chat";
import { useRouter } from "next/navigation";
import type { FieldworkActivity, FieldworkActivityType } from "@/types";
import TraineeAccountSettings from "@/components/trainee/TraineeAccountSettings";
import MonthlyHoursInsights from "@/components/trainee/MonthlyHoursInsights";
import { isPostLicense, monthlySupervisionRequired, POST_LICENSE_LABEL } from "@/lib/postLicense";
import SupervisionPolicies from "@/components/policies/SupervisionPolicies";
import TraineeHoursGuide from "@/components/trainee/TraineeHoursGuide";
import TraineeFilesWorkspace from "@/components/trainee/TraineeFilesWorkspace";
import { evaluatePeriod, traineeRules } from "@/lib/qaba/compliance";
import SupervisionProgress from "./SupervisionProgress";
import TraineeWelcome from "./TraineeWelcome";
import { addDays, arabicDay, leaveActive, leaveUpcoming, riyadhToday } from "@/lib/trainee/leave";
import SessionAcknowledgments from "./SessionAcknowledgments";
import { ClockToggle, TimeField, useClock } from "@/components/ui/TimeField";
import { formatClock } from "@/lib/time/clock";
import { canChangeOwnEntry } from "@/lib/fieldwork/ownEntry";
import { ackState } from "@/lib/supervision/sessionAcknowledgment";
import {
  AttendanceRecord,
  FinancialPlan,
  TraineeRequests,
} from "@/components/trainee/TraineeOperations";

const labels: Record<FieldworkActivityType, string> = {
  direct: "ساعات مباشرة",
  indirect: "ساعات غير مباشرة",
  supervision_direct: "إشراف مباشر",
  supervision_indirect: "إشراف غير مباشر",
};
const statusLabels: Record<string, string> = {
  draft: "مسودة",
  submitted: "بانتظار الاعتماد",
  approved: "معتمد",
  revision_requested: "يحتاج تعديل",
  rejected: "مرفوض",
};
const categoryLabels: Record<string, string> = {
  service_delivery: "تقديم خدمة مباشرة",
  data_collection: "جمع وتلخيص البيانات",
  data_analysis: "تحليل البيانات",
  assessment: "إجراء تقييم",
  program_development: "إعداد برنامج أو خطة",
  reporting_graphing: "تقارير ورسوم بيانية",
  stakeholder_training: "تدريب الأسرة أو الفريق",
  fidelity_monitoring: "مراقبة دقة التنفيذ",
  person_centered_meeting: "اجتماع متعلق بخطة المستفيد",
  research_programming: "بحث أو برمجة",
  other_aba: "نشاط تحليلي سلوكي آخر",
};

type TabKey =
  | "overview" | "hours" | "hoursGuide" | "plan" | "competency" | "meetings" | "documents" | "agreement"
  | "improvement" | "reports" | "policies" | "attendance" | "requests" | "finance" | "account" | "messages" | "booking";

/** Sixteen sections, six groups: the group row stays short, the sub-row shows only what belongs together. */
const TAB_GROUPS: { key: string; label: string; icon: string; tabs: [TabKey, string][] }[] = [
  { key: "home", label: "نظرة عامة", icon: "overview", tabs: [["overview", "نظرة عامة"]] },
  { key: "hours", label: "الساعات", icon: "hours", tabs: [["hours", "سجل الساعات"], ["hoursGuide", "دليل التسجيل"], ["attendance", "الغياب والإنذارات"]] },
  { key: "supervision", label: "الإشراف والتقييم", icon: "competency", tabs: [["booking", "جلسات الإشراف"], ["plan", "خطة الإشراف"], ["meetings", "الاجتماعات والمهام"], ["competency", "تقييم الكفاءة"], ["reports", "تقارير التقدم"], ["improvement", "تحسين الأداء"]] },
  { key: "messages", label: "المحادثات", icon: "messages", tabs: [["messages", "المحادثات"]] },
  { key: "files", label: "الملفات والاتفاقية", icon: "documents", tabs: [["documents", "المستندات"], ["agreement", "الاتفاقية"], ["finance", "الخطة المالية"], ["policies", "السياسات"]] },
  { key: "account", label: "حسابي وطلباتي", icon: "account", tabs: [["requests", "طلباتي"], ["account", "إعدادات الحساب"]] },
];

export default function TraineeFieldworkDashboard({
  trainee,
  supervisorName,
  initialActivities,
  supervisionFile,
}: {
  trainee: any;
  supervisorName: string;
  initialActivities: FieldworkActivity[];
  supervisionFile?: any;
}) {
  const router = useRouter();
  const [activities, setActivities] = useState(initialActivities);
  const [open, setOpenRaw] = useState(false);
  const [activeTab, setActiveTab] = useState<TabKey>("overview");
  // No hours can be added or sent while the trainee is on leave.
  const today = riyadhToday();
  const onLeave = leaveActive(trainee.leave, today);
  const leaveSoon = leaveUpcoming(trainee.leave, today);
  const [leaveNudge, setLeaveNudge] = useState(0);
  const setOpen = (value: boolean) => {
    if (value && onLeave) { setActiveTab("overview"); setLeaveNudge((n) => n + 1); window.scrollTo({ top: 0, behavior: "smooth" }); return; }
    setOpenRaw(value);
    if (!value) {
      setError("");
      // Leaving an edit must not turn the next new entry into a change of the same record.
      if (editingId) { setEditingId(null); setForm(emptyForm()); }
    }
  };
  const [chatId, setChatId] = useState<string | null>(null);
  // Email links open the conversation: ?tab=messages&chat=<id>.
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    if (query.get("tab") === "messages") { setActiveTab("messages"); setChatId(query.get("chat")); }
    if (query.get("tab") === "booking") setActiveTab("booking");
  }, []);
  const [unreadMessages, setUnreadMessages] = useUnreadMessages("trainee", activeTab !== "messages");
  const activeGroup = TAB_GROUPS.find((group) => group.tabs.some(([key]) => key === activeTab)) || TAB_GROUPS[0];
  const [statusFilter, setStatusFilter] = useState("all");
  const [monthFilter, setMonthFilter] = useState("all");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [continuationDecision, setContinuationDecision] = useState(trainee.traineeContinuationIntent || supervisionFile?.continuationBooking?.traineeContinuationIntent || "pending");
  const [continuationLoading, setContinuationLoading] = useState(false);
  const [monthlyApproval, setMonthlyApproval] = useState(
    supervisionFile?.monthlyApproval || null,
  );
  const [approvalMessage, setApprovalMessage] = useState("");
  const [meetings, setMeetings] = useState(supervisionFile?.meetings || []);
  const emptyForm = () => ({
    date: new Date().toISOString().slice(0, 10),
    startTime: "",
    endTime: "",
    activityType: "direct" as FieldworkActivityType,
    activityCategory: "service_delivery",
    centerName: "",
    clientCode: "",
    planGoalId: "",
    evidenceNote: "",
    setting: "video",
    format: "individual",
    observedWithClient: false,
    description: "",
  });
  const [form, setForm] = useState(emptyForm);
  const [clock, setClock] = useClock();
  const [listError, setListError] = useState("");
  const editingStatus = editingId ? activities.find((a) => a.id === editingId)?.status : undefined;
  const editingDraft = editingStatus === "draft";
  const isSupervision = form.activityType.startsWith("supervision_");
  const duration = useMemo(() => {
    if (!form.startTime || !form.endTime) return 0;
    const [sh, sm] = form.startTime.split(":").map(Number),
      [eh, em] = form.endTime.split(":").map(Number);
    return Math.max(
      0,
      Math.round(((eh * 60 + em - (sh * 60 + sm)) / 60) * 100) / 100,
    );
  }, [form.startTime, form.endTime]);
  const approved = activities.filter((a) => a.status === "approved");
  const sum = (types: FieldworkActivityType[]) =>
    approved
      .filter((a) => types.includes(a.activityType))
      .reduce((n, a) => n + a.duration, 0);
  const direct = sum(["direct"]),
    indirect = sum(["indirect"]);
  const supervisionIndividual = approved.filter(a => a.activityType.startsWith("supervision_") && a.format !== "group").reduce((n, a) => n + a.duration, 0);
  const supervisionGroup = approved.filter(a => a.activityType.startsWith("supervision_") && a.format === "group").reduce((n, a) => n + a.duration, 0);
  const supervision = supervisionIndividual + supervisionGroup;
  const total = direct + indirect + supervision;
  const pathway = traineeRules(trainee, supervisionFile?.agreement);
  // Requirements come from the license and contract date (QABA rules), not stored copies.
  const requiredHours = pathway.total;
  const supervisionTargetHours = pathway.supervisionTarget;
  const progress = Math.min(100, (total / requiredHours) * 100);
  // Approved ledger includes current sessions and certified historical hours once.
  const supervisionPct = total ? (supervision / total) * 100 : 0;
  const maxBar = Math.max(direct, indirect, supervision, 1);
  const supervisionProgress = Math.min(
    100,
    (supervision / supervisionTargetHours) * 100,
  );
  const individualSharePct = supervision
    ? (supervisionIndividual / supervision) * 100
    : 0;
  const groupSharePct = supervision ? (supervisionGroup / supervision) * 100 : 0;
  const pendingCount = activities.filter(
    (a) => a.status === "submitted",
  ).length;
  const currentMonth = new Date().toISOString().slice(0, 7);
  const motivation = isPostLicense(trainee)
    ? "إشرافك بعد الرخصة: حافظ على إشراف لا يقل عن 5٪ من ساعات عملك كل شهر."
    : progress >= 100
      ? "اكتمل هدف الساعات؛ راجع التوثيق ونسب الساعات وسجلات الإشراف قبل التقديم."
      : progress >= 60
        ? "أصبحت أقرب للجاهزية المهنية؛ واصل تطوير مهارات التقييم وتصميم التدخل والتعاون مع أصحاب المصلحة."
        : progress >= 25
          ? "تقدمك لا يقاس بعدد الساعات فقط، بل بجودة جمع البيانات والتحليل والتطبيق الأخلاقي."
          : "كل ملاحظة دقيقة وقرار قائم على البيانات يبني كفاءتك في تحليل السلوك التطبيقي.";
  const latestAssessment = supervisionFile?.assessments?.[0];
  const assessmentPct = latestAssessment?.maxScore
    ? (latestAssessment.totalScore / latestAssessment.maxScore) * 100
    : 0;
  const goals = supervisionFile?.plan?.goals || [];
  const filteredActivities = activities.filter(
    (a) =>
      (statusFilter === "all" || a.status === statusFilter) &&
      (monthFilter === "all" || a.month === monthFilter),
  );
  const activityMonths = [...new Set(activities.map((a) => a.month))]
    .sort()
    .reverse();
  const monthApproved = approved.filter((a) => a.month === currentMonth);
  const monthFieldwork = monthApproved
    .filter((a) => !a.activityType.startsWith("supervision_"))
    .reduce((n, a) => n + a.duration, 0);
  const monthActivitySupervision = monthApproved
    .filter((a) => a.activityType.startsWith("supervision_"))
    .reduce((n, a) => n + a.duration, 0);
  const monthActivityGroup = monthApproved
    .filter(
      (a) => a.activityType.startsWith("supervision_") && a.format === "group",
    )
    .reduce((n, a) => n + a.duration, 0);
  const currentMonthSessions = (supervisionFile?.supervisionSessions || []).filter(
    (session: any) => String(session.month || session.date || "").slice(0, 7) === currentMonth,
  );
  const monthSessionSupervision = currentMonthSessions.reduce(
    (total: number, session: any) => total + Number(session.duration || 0),
    0,
  );
  const monthSessionGroup = currentMonthSessions
    .filter((session: any) => session.type === "group")
    .reduce((total: number, session: any) => total + Number(session.duration || 0), 0);
  const monthSupervision = Math.max(monthActivitySupervision, monthSessionSupervision);
  const monthGroup = Math.max(monthActivityGroup, monthSessionGroup);
  // Supervision hours count inside the month total (QABA decision, 2026-11-02).
  const monthHours = monthFieldwork + monthSupervision;
  const monthPeriod = evaluatePeriod({ total: monthHours, supervision: monthSupervision, group: monthGroup }, pathway);
  const monthSupervisionPct = monthPeriod.supervisionRate * 100;
  // After the licence there is no total to reach: each month's supervision must cover 5% of its hours.
  const postLicense = isPostLicense(trainee);
  const monthRequired = monthlySupervisionRequired(monthHours);
  const monthCoverage = monthRequired > 0 ? Math.min(100, (monthSupervision / monthRequired) * 100) : monthSupervision > 0 ? 100 : 0;
  const packageHours = Number(trainee?.postLicense?.monthlyHours) || 0;
  const monthGroupPct = monthSupervision
    ? (monthGroup / monthSupervision) * 100
    : 0;
  const monthDirect = monthApproved
    .filter((a) => a.activityType === "direct")
    .reduce((n, a) => n + a.duration, 0);
  const monthIndirect = monthApproved
    .filter((a) => a.activityType === "indirect")
    .reduce((n, a) => n + a.duration, 0);
  const monthSupervisionDirect = monthApproved
    .filter((a) => a.activityType === "supervision_direct")
    .reduce((n, a) => n + a.duration, 0);
  const monthDirectPct = monthHours
    ? ((monthDirect + monthSupervisionDirect) / monthHours) * 100
    : 0;
  const monthIndirectPct = monthHours
    ? ((monthIndirect + monthSupervision - monthSupervisionDirect) / monthHours) * 100
    : 0;
  const editActivity = (activity: FieldworkActivity) => {
    setEditingId(activity.id);
    setForm({
      ...form,
      date: activity.date,
      startTime: activity.startTime || "",
      endTime: activity.endTime || "",
      activityType: activity.activityType,
      activityCategory: activity.activityCategory || "service_delivery",
      centerName: activity.centerName || "",
      clientCode: activity.clientCode || "",
      planGoalId: activity.planGoalId || "",
      evidenceNote: activity.evidenceNote || "",
      setting: activity.setting || "video",
      format: activity.format || "individual",
      observedWithClient: Boolean(activity.observedWithClient),
      description: activity.description,
    });
    setOpen(true);
  };
  const acknowledgeMonth = async () => {
    setApprovalMessage("جارٍ الإقرار...");
    const response = await fetch("/api/trainee/monthly-approval", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        month: supervisionFile?.currentMonth || currentMonth,
        attestation: true,
      }),
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      setApprovalMessage(
        data.error === "SESSION_DISPUTED"
          ? "لديك اعتراض مفتوح على جلسة إشراف هذا الشهر؛ يُحل أولًا (يصححها المشرف أو تُقرّ بها)."
          : "يجب أن يعتمد المشرف الشهر أولًا.",
      );
      return;
    }
    setActivities((rows: any[]) => rows.map((row) => ackState(row) === "pending" && row.month === (supervisionFile?.currentMonth || currentMonth)
      ? { ...row, traineeAcknowledgment: { status: "confirmed", at: new Date().toISOString(), via: "monthly" } }
      : row));
    setMonthlyApproval({
      ...monthlyApproval,
      traineeAcknowledgedAt: new Date().toISOString(),
      locked: true,
    });
    setApprovalMessage("تم إقرار السجل وإغلاق الشهر.");
  };

  const submit = async (saveAsDraft: boolean) => {
    setSaving(true);
    setError("");
    const res = await fetch("/api/trainee/activities", {
      method: editingId ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        editingId
          ? { ...form, id: editingId, action: "update", saveAsDraft }
          : { ...form, saveAsDraft },
      ),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const messages: Record<string, string> = {
        TIME_OVERLAP: "يوجد نشاط آخر متداخل مع هذا الوقت.",
        BEFORE_ELIGIBLE_START:
          "لا يمكن احتساب ساعات قبل بدء المقرر أو فترة الخبرة.",
        MONTH_LOCKED: "هذا الشهر مغلق بعد اعتماد المشرف وإقرارك.",
        ON_LEAVE: "أنت في إجازة، وإضافة الساعات متوقفة حتى موعد عودتك.",
        ACTIVITY_CATEGORY_REQUIRED: "اختر تصنيف النشاط.",
        INVALID_DURATION: "تحقق من وقت البداية والنهاية.",
        FORBIDDEN: "راجع المشرف هذه الساعات قبل حفظ تعديلك. حدّث الصفحة لترى حالتها.",
        SUPERVISION_DETAILS_REQUIRED: "أكمل بيانات جلسة الإشراف.",
      };
      setError(messages[data.error] || "تعذر حفظ النشاط، تحقق من البيانات.");
      setSaving(false);
      return;
    }
    const refreshed = await fetch("/api/trainee/activities").then((r) =>
      r.json(),
    );
    setActivities(refreshed.activities || []);
    setOpenRaw(false);
    setSaving(false);
    setForm(editingId ? emptyForm() : { ...form, startTime: "", endTime: "", description: "" });
    setEditingId(null);
  };
  const deleteActivity = async (a: FieldworkActivity) => {
    if (!window.confirm(`حذف ساعات ${a.date} ومدتها ${a.duration} ساعة؟ لا يمكن التراجع عن الحذف.`)) return;
    setSaving(true);
    setListError("");
    const r = await fetch("/api/trainee/activities", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: a.id }),
    }).catch(() => null);
    const data = await r?.json().catch(() => ({}));
    if (r?.ok) setActivities((rows) => rows.filter((row) => row.id !== a.id));
    else setListError(data?.error === "MONTH_LOCKED" ? "هذا الشهر مغلق بعد اعتماد المشرف وإقرارك."
      : data?.error === "FORBIDDEN" ? "راجع المشرف هذه الساعات فلم يعد حذفها متاحًا. حدّث الصفحة لترى حالتها."
      : "تعذر حذف الساعات، حاول مرة أخرى.");
    setSaving(false);
  };
  const submitExisting = async (id: string) => {
    setSaving(true);
    const r = await fetch("/api/trainee/activities", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, action: "submit" }),
    });
    if (r.ok) {
      const refreshed = await fetch("/api/trainee/activities").then((x) =>
        x.json(),
      );
      setActivities(refreshed.activities || []);
    }
    setSaving(false);
  };
  const logout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/ar/login");
    router.refresh();
  };
  const chooseContinuation = async (decision: "continue" | "decline") => {
    const bookingId = supervisionFile?.continuationBooking?.id;
    if (!bookingId) return;
    setContinuationLoading(true);
    const response = await fetch("/api/continuation-intent", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bookingId, decision }) });
    if (response.ok) setContinuationDecision(decision);
    else setError("تعذر حفظ اختيارك الآن، حاول مرة أخرى.");
    setContinuationLoading(false);
  };
  const updateMeeting = async (
    id: string,
    action: "acknowledge" | "complete_task",
    taskId?: string,
  ) => {
    const response = await fetch("/api/trainee/supervision-file", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entity: "meeting", id, action, taskId }),
    });
    if (!response.ok) return;
    setMeetings((current: any[]) =>
      current.map((meeting) =>
        meeting.id !== id
          ? meeting
          : action === "acknowledge"
            ? {
                ...meeting,
                acknowledgedByTrainee: true,
                acknowledgedAt: new Date().toISOString(),
              }
            : {
                ...meeting,
                tasks: (meeting.tasks || []).map((task: any) =>
                  task.id === taskId ? { ...task, status: "completed" } : task,
                ),
              },
      ),
    );
  };

  return (
    <main className="fw-page" dir="rtl">
      <style>{`
      *{box-sizing:border-box}.fw-page{min-height:100vh;background:#f5f7fb;color:#001442;padding:28px;font-family:'IBM Plex Sans Arabic',Arial,sans-serif}.fw-wrap{max-width:1180px;margin:auto}.fw-head{display:flex;justify-content:space-between;align-items:center;gap:16px;margin-bottom:24px}.fw-head h1{font-size:28px;margin:0}.muted{color:#718096;font-size:13px}.primary{border:0;background:#0d40fc;color:#fff;padding:11px 18px;border-radius:11px;font-weight:700;cursor:pointer}.cards{display:grid;grid-template-columns:repeat(5,1fr);gap:12px;margin-bottom:18px}.card,.panel{background:#fff;border:1px solid #e4e9f1;border-radius:15px;box-shadow:0 2px 8px #0014420a}.card{padding:17px}.card b{display:block;font-size:23px;margin-top:6px}.grid{display:grid;grid-template-columns:1.05fr 1.95fr;gap:16px}.panel{padding:20px}.bars{display:flex;align-items:flex-end;gap:18px;height:210px;padding:18px 12px 0}.bar-col{flex:1;text-align:center;font-size:12px;color:#718096}.bar{width:100%;min-height:5px;border-radius:8px 8px 3px 3px;margin-bottom:8px}.table-wrap{overflow:auto}table{width:100%;border-collapse:collapse;min-width:760px}th,td{padding:11px 9px;text-align:right;border-bottom:1px solid #edf0f5;font-size:12px}th{color:#718096;background:#fafbfc}.status{padding:4px 8px;border-radius:20px;background:#eef2ff;color:#2947a9;white-space:nowrap}.modal-bg{position:fixed;inset:0;background:#00144299;display:grid;place-items:center;padding:16px;z-index:50}.modal{background:#fff;border-radius:18px;padding:22px;width:min(650px,100%);max-height:92vh;overflow:auto}.fields{display:grid;grid-template-columns:1fr 1fr;gap:13px}.field label{display:block;font-size:12px;color:#64748b;margin-bottom:6px}.field input,.field select,.field textarea{width:100%;padding:10px;border:1px solid #d8dfeb;border-radius:9px;font:inherit}.field-hint{font-size:10.5px;color:#64748b;line-height:1.55;margin-top:6px}.field textarea{min-height:90px}.full{grid-column:1/-1}.duration{background:#eef4ff;padding:12px;border-radius:10px;color:#0d40fc;font-weight:700}.actions{display:flex;gap:8px;margin-top:18px}.secondary{background:#fff;border:1px solid #cfd8e6;padding:10px 15px;border-radius:9px;cursor:pointer}@media(max-width:850px){.cards{grid-template-columns:repeat(2,1fr)}.grid{grid-template-columns:1fr}.fields{grid-template-columns:1fr}.fw-page{padding:16px}.fw-head{align-items:flex-start;flex-direction:column}}
    `}</style>
      <style>{`
      .fw-page{background:radial-gradient(circle at 8% 4%,#dff7ff 0,transparent 27%),radial-gradient(circle at 95% 8%,#eae7ff 0,transparent 25%),#f5f7fb;padding-top:0!important}
      .top-nav{height:68px;display:flex;align-items:center;justify-content:space-between}.brand-logo{display:block;width:auto;height:34px;object-fit:contain}.role-pill{font-size:11px;color:#53657d;background:#fff;border:1px solid #dfe6f0;padding:6px 11px;border-radius:99px}
      .leave-banner{display:flex;gap:16px;align-items:center;background:#fff8eb;border:1px solid #f6d89b;border-radius:20px;padding:18px 22px;margin-bottom:16px;color:#5b3b00}.leave-banner.soon{background:#eef4ff;border-color:#c9d8ff;color:#1e3a8a}.leave-banner.nudge{animation:leaveNudge .5s ease 2}.leave-icon{font-size:30px;flex:none}.leave-banner h2{margin:0 0 4px;font-size:18px;color:inherit}.leave-banner p{margin:2px 0;font-size:13px;line-height:1.8}.leave-banner>div:nth-child(2){flex:1}.leave-banner button{flex:none;border:0;background:#001442;color:#fff;border-radius:12px;padding:10px 16px;font:inherit;font-weight:700;cursor:pointer}@keyframes leaveNudge{0%,100%{transform:none}30%{transform:translateX(-6px)}70%{transform:translateX(6px)}}@media(max-width:700px){.leave-banner{flex-direction:column;align-items:flex-start}}
      .welcome-hero{position:relative;overflow:hidden;background:linear-gradient(125deg,#001442 0%,#0935ce 62%,#0d70fc 100%);border-radius:24px;padding:32px 34px;color:#fff;display:grid;grid-template-columns:1.5fr .8fr;gap:24px;align-items:center;box-shadow:0 20px 50px #0d40fc25;margin-bottom:18px}.welcome-hero:after{content:'';position:absolute;width:310px;height:310px;border-radius:50%;background:#55d7ff18;left:-80px;top:-155px}.hero-main{position:relative;z-index:1}.eyebrow{font-size:12px;color:#73e3ff;font-weight:700;margin-bottom:7px}.welcome-hero h1{font-size:30px;margin:0 0 8px}.hero-sub{font-size:14px;color:#d5e1ff;line-height:1.8;max-width:620px}.welcome-hero .primary{background:#fff;color:#0d40fc;box-shadow:none;margin-top:18px}.welcome-hero .primary:hover{transform:translateY(-2px)}
      .quote-card{position:relative;z-index:1;background:#ffffff13;border:1px solid #ffffff24;border-radius:18px;padding:20px;backdrop-filter:blur(8px)}.quote-icon{font-size:27px;margin-bottom:8px}.quote{font-size:14px;line-height:1.8;font-weight:600}.supervisor-line{font-size:11px;color:#a9c4ff;margin-top:12px}.progress-wrap{margin-top:18px}.progress-label{display:flex;justify-content:space-between;font-size:11px;color:#c9d8ff;margin-bottom:7px}.progress-track{height:8px;background:#ffffff20;border-radius:99px;overflow:hidden}.progress-fill{height:100%;background:linear-gradient(90deg,#55d7ff,#6fffc2);border-radius:99px}
      .fw-head{display:none!important}.cards{gap:14px!important}.card,.panel{border-radius:18px!important;box-shadow:0 9px 28px #0014420b!important;background:#ffffffeb!important}.card{border-top:3px solid #dce6ff!important;transition:.2s}.card:hover{transform:translateY(-3px);box-shadow:0 14px 30px #0d40fc14!important}.card:nth-child(2){border-top-color:#7668ff!important}.card:nth-child(3){border-top-color:#43bedb!important}.card:nth-child(4){border-top-color:#10b981!important}.card:nth-child(5){border-top-color:#f59e0b!important}.panel h3{font-size:16px;margin-bottom:4px}.bar{border-radius:10px 10px 4px 4px!important}.status{font-weight:600}.motivation-strip{display:flex;align-items:center;justify-content:space-between;gap:12px;background:linear-gradient(90deg,#ecfdf5,#effaff);border:1px solid #c8f2e2;border-radius:14px;padding:13px 17px;margin-bottom:16px}.motivation-strip b{color:#047857;font-size:13px}.motivation-strip span{font-size:12px;color:#4b6472}
      .compliance-card{padding:16px}.compliance-title{display:flex;align-items:center;gap:10px;margin-bottom:8px}.compliance-title h4{margin:0!important;min-width:0}.compliance-icon{width:29px;height:29px;flex:0 0 29px;border-radius:9px;display:grid;place-items:center;font-size:13px;font-weight:900}.compliance-icon.ok{background:#dcfce7;color:#15803d}.compliance-icon.follow{background:#fff7ed;color:#c2410c}.account-panel{max-width:760px;margin:auto}.account-heading{display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #edf0f5;padding-bottom:15px}.account-lock{width:28px;height:28px;border-radius:50%;background:#ecfdf5;color:#10b981;display:grid;place-items:center;font-size:9px}.account-form{display:grid;grid-template-columns:1fr 1fr;gap:15px;margin-top:18px}.account-form label{font-size:12px;color:#64748b;font-weight:700}.account-form small{font-weight:400}.account-form input{display:block;width:100%;padding:11px;margin-top:6px;border:1px solid #d8dfeb;border-radius:9px;font:inherit}.account-message{grid-column:1/-1;padding:10px;border-radius:9px;font-size:12px}.account-message.success{background:#ecfdf5;color:#047857}.account-message.error{background:#fef2f2;color:#b91c1c}.account-save{grid-column:1/-1;justify-self:start}.account-save:disabled{opacity:.6}
      @media(max-width:850px){.welcome-hero{grid-template-columns:1fr;padding:25px}.welcome-hero h1{font-size:25px}.quote-card{display:none}.top-nav{height:58px}.fw-page{padding-top:0!important}}
      .stage-strip{background:linear-gradient(125deg,#001442,#0D40FC);border-radius:20px;padding:20px 24px;margin-bottom:18px;color:#fff}
      .stage-strip-head{font-size:12px;color:#8FE8FF;font-weight:700;margin-bottom:14px}
      .stage-row{display:flex;align-items:flex-start;overflow-x:auto;padding-bottom:2px}
      .stage-step{display:flex;flex-direction:column;align-items:center;gap:6px;flex:1;min-width:74px;position:relative}
      .stage-step:not(:last-child)::after{content:'';position:absolute;top:11px;right:50%;width:100%;height:2px;background:rgba(255,255,255,.18);z-index:0}
      .stage-step.done:not(:last-child)::after{background:#55D7FF}
      .stage-dot{width:22px;height:22px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:700;z-index:1;background:rgba(255,255,255,.12);color:rgba(255,255,255,.55);border:2px solid rgba(255,255,255,.2)}
      .stage-step.done .stage-dot{background:#55D7FF;color:#001442;border-color:#55D7FF}
      .stage-step.current .stage-dot{background:#fff;color:#0D40FC;border-color:#fff;box-shadow:0 0 0 4px rgba(255,255,255,.16)}
      .stage-label{font-size:9.5px;color:rgba(255,255,255,.55);text-align:center;max-width:76px;line-height:1.4}
      .stage-step.current .stage-label{color:#fff;font-weight:700}
      .stage-step.done .stage-label{color:#B9E3FF}
      .ring-row{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin:14px 0 4px}
      .ring-card{background:#fff;border:1px solid #e4e9f1;border-radius:15px;padding:14px 16px;display:flex;align-items:center;gap:14px;box-shadow:0 2px 8px #0014420a}
      .ring{width:52px;height:52px;border-radius:50%;flex-shrink:0;display:flex;align-items:center;justify-content:center}
      .ring-inner{width:39px;height:39px;border-radius:50%;background:#fff;display:flex;align-items:center;justify-content:center;font-size:10.5px;font-weight:700;color:#001442}
      .ring-card b{display:block;font-size:12.5px;color:#001442}
      .ring-card span{font-size:11px;color:#8898AA}
      @media(max-width:850px){.ring-row{grid-template-columns:1fr}}
    `}</style>
      <style>{`.trainee-tabs{display:flex;gap:5px;background:linear-gradient(120deg,#001442,#082b83);padding:7px;border-radius:16px;margin-bottom:18px;overflow-x:auto;scrollbar-width:none;box-shadow:0 10px 26px #00144218;border:1px solid #ffffff12}.trainee-tabs::-webkit-scrollbar{display:none}.trainee-tabs button{border:0;background:transparent;color:#b9c7e8;padding:10px 13px;border-radius:10px;font:inherit;white-space:nowrap;cursor:pointer;display:flex;align-items:center;gap:7px;transition:.18s}.trainee-tabs button:hover{background:#ffffff0d;color:#fff}.trainee-tabs button.active{background:#fff;color:#0d40fc;font-weight:700;box-shadow:0 5px 14px #00000024}.tab-icon{width:17px;height:17px;flex:0 0 17px;stroke:currentColor;fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}.logout-mini{border:1px solid #d9e1ed;background:#fff;color:#64748b;border-radius:9px;padding:7px 10px;cursor:pointer}.nav-user{display:flex;gap:8px;align-items:center}.filters{display:flex;gap:8px;flex-wrap:wrap;margin:10px 0}.filters select{border:1px solid #d9e1ed;border-radius:8px;padding:7px;background:#fff;font:inherit}.row-actions{display:flex;gap:5px}.row-actions button{border:0;border-radius:7px;padding:5px 8px;cursor:pointer;font:inherit;font-size:11px}.detail-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:14px}.detail-card{background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:16px}.detail-card h4{margin:0 0 8px}.detail-card p{font-size:12px;color:#64748b}.action-btn{border:0;border-radius:8px;padding:7px 10px;background:#eef4ff;color:#0d40fc;cursor:pointer}.action-btn.done{background:#ecfdf5;color:#047857}@media(max-width:800px){.detail-grid{grid-template-columns:1fr}.nav-user .role-pill{display:none}.trainee-tabs button{padding:9px 11px}}`}</style>
      <style>{`.trainee-tabs button{min-height:42px;justify-content:center;line-height:1}.trainee-tabs .tab-icon{display:block}`}</style>
      <div className="fw-wrap">
        <TraineeWelcome traineeId={trainee.id} name={trainee.name} active onOpenGuide={() => setActiveTab("hoursGuide")} />
        <nav className="top-nav">
          <img className="brand-logo" src="/logo.svg" alt="سلوكيرا" />
          <div className="nav-user">
            <div className="role-pill">بوابة المتدرب · {trainee.license}</div>
            <button className="logout-mini" onClick={logout}>
              تسجيل الخروج
            </button>
          </div>
        </nav>
        {!trainee.currentSupervisorId && (
          <section style={{background:"linear-gradient(125deg,#001442,#0D40FC)",color:"#fff",borderRadius:24,padding:"30px 34px",marginBottom:18,boxShadow:"0 20px 50px #0d40fc25"}}>
            <div style={{fontSize:12,color:"#73e3ff",fontWeight:700}}>رحلة الانضمام إلى الإشراف</div>
            <h1 style={{fontSize:28,margin:"8px 0"}}>أهلًا {trainee.name}</h1>
            {!supervisionFile?.continuationBooking ? (
              <>
                <p style={{color:"#d5e1ff",lineHeight:1.8}}>حسابك جاهز. اختر المشرف واحجز المقابلة الأولية، وبعد اكتمالها سيظهر لك هنا قرار الاستمرار.</p>
                <button className="primary" onClick={() => router.push("/ar#supervisors")}>اختيار المشرف وحجز المقابلة</button>
              </>
            ) : continuationDecision === "pending" ? (
              <>
                <p style={{color:"#d5e1ff",lineHeight:1.8}}>اكتملت المقابلة الأولية. أخبرنا إن كنت ترغب في بدء رحلة الإشراف مع هذا المشرف.</p>
                <div style={{display:"flex",gap:8,flexWrap:"wrap",marginTop:16}}>
                  <button className="primary" disabled={continuationLoading} onClick={() => chooseContinuation("continue")}>أرغب في البدء مع المشرف</button>
                  <button className="secondary" disabled={continuationLoading} onClick={() => chooseContinuation("decline")}>لا أرغب في الاستمرار</button>
                </div>
              </>
            ) : continuationDecision === "continue" ? (
              <p style={{color:"#d5e1ff",lineHeight:1.8}}>تم تسجيل رغبتك ✓ سننتظر قرار المشرف، ثم تراجع الإدارة الطلب وتستكمل التعاقد والموافقات قبل الإسناد النهائي.</p>
            ) : (
              <p style={{color:"#d5e1ff",lineHeight:1.8}}>تم تسجيل عدم رغبتك في الاستمرار. يمكنك التواصل مع الإدارة لاختيار مشرف آخر.</p>
            )}
            <div style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:8,marginTop:22}}>
              {["المقابلة الأولية","قرار الطرفين","مراجعة الإدارة والتعاقد","الإسناد وفتح الساعات"].map((step,index) => <div key={step} style={{background:"#ffffff12",border:"1px solid #ffffff20",borderRadius:12,padding:12,fontSize:11}}><b style={{display:"block",color:"#55D7FF",marginBottom:4}}>0{index+1}</b>{step}</div>)}
            </div>
          </section>
        )}
        {onLeave && (
          <section key={leaveNudge} className={`leave-banner${leaveNudge ? " nudge" : ""}`} role="status">
            <div className="leave-icon" aria-hidden>🌴</div>
            <div>
              <h2>أنت في إجازة حتى {arabicDay(addDays(trainee.leave.until, -1))}</h2>
              <p>موعد عودتك {arabicDay(trainee.leave.until)}، وسنذكّرك قبلها بيوم. إضافة الساعات متوقفة خلال الإجازة وتعود تلقائيًا يوم عودتك.</p>
              <p>رجعت قبل الموعد؟ أبلغ المرشد الأكاديمي من المحادثات ليفتحها لك.</p>
            </div>
            <button type="button" onClick={() => setActiveTab("messages")}>مراسلة المرشد الأكاديمي</button>
          </section>
        )}
        {leaveSoon && (
          <section className="leave-banner soon" role="status">
            <div className="leave-icon" aria-hidden>🗓️</div>
            <div>
              <h2>إجازتك تبدأ {arabicDay(trainee.leave.from)}</h2>
              <p>تمتد حتى {arabicDay(addDays(trainee.leave.until, -1))}، وعودتك {arabicDay(trainee.leave.until)}. سجّل ساعاتك قبل بدايتها.</p>
            </div>
          </section>
        )}
        <section className="welcome-hero">
          <div className="hero-main">
            <div className="eyebrow">
              رحلتك نحو ممارسة تحليل السلوك القائمة على الدليل ✦
            </div>
            <h1>أهلًا {trainee.name} 👋</h1>
            <div className="hero-sub">
              وثّق خبراتك، راقب توازن الساعات، واستفد من التغذية الراجعة
              الإشرافية لتطوير كفاءتك المهنية.
              <br />
              {postLicense ? (
                <>مسارك: {POST_LICENSE_LABEL} · {trainee.license}{packageHours ? ` · باقتك ${packageHours} ${packageHours === 1 ? "ساعة" : "ساعات"} إشراف شهريًا` : ""}</>
              ) : (
                <>
                  مسارك: {pathway.label} · {requiredHours} ساعة خبرة ميدانية ·{" "}
                  {supervisionTargetHours} ساعة إشراف
                  {pathway.credential === "QBA" && pathway.contractDateMissing && " · تاريخ العقد غير مسجّل بعد، فيُعتمد متطلب 2000 ساعة"}
                </>
              )}
            </div>
            <button className="primary" disabled={!trainee.currentSupervisorId || onLeave} title={onLeave ? "إضافة الساعات متوقفة خلال الإجازة" : undefined} style={{opacity:trainee.currentSupervisorId && !onLeave ? 1 : .5,cursor:trainee.currentSupervisorId && !onLeave ? "pointer" : "not-allowed"}} onClick={() => trainee.currentSupervisorId && setOpen(true)}>
              {onLeave ? "إضافة الساعات متوقفة خلال الإجازة" : "＋ إضافة ساعات جديدة"}
            </button>
            {postLicense ? (
            <div className="progress-wrap">
              <div className="progress-label">
                <span>إشراف هذا الشهر: {monthSupervision.toFixed(1)} من {monthRequired.toFixed(1)} ساعة مطلوبة (5٪ من {monthHours.toFixed(1)} ساعة عمل)</span>
                <b>{monthCoverage.toFixed(0)}%</b>
              </div>
              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${monthCoverage}%` }} />
              </div>
            </div>
            ) : (
            <div className="progress-wrap">
              <div className="progress-label">
                <span>التقدم نحو {requiredHours} ساعة</span>
                <b>{progress.toFixed(0)}%</b>
              </div>
              <div className="progress-track">
                <div
                  className="progress-fill"
                  style={{ width: `${progress}%` }}
                />
              </div>
              <div className="progress-label" style={{ marginTop: 11 }}>
                <span>
                  ساعات الإشراف: {supervision.toFixed(1)} من{" "}
                  {supervisionTargetHours} ساعة
                </span>
                <b>{supervisionProgress.toFixed(0)}%</b>
              </div>
              <div className="progress-track">
                <div
                  className="progress-fill"
                  style={{ width: `${supervisionProgress}%` }}
                />
              </div>
            </div>
            )}
          </div>
          <aside className="quote-card">
            <div className="quote-icon">🌱</div>
            <div className="quote">{postLicense ? (monthCoverage >= 100 ? "إشراف هذا الشهر يغطي نسبة 5٪ من ساعات عملك؛ استمر في توثيق ساعاتك أولًا بأول." : "سجّل ساعات عملك وجلسات الإشراف أولًا بأول ليبقى إشرافك الشهري عند 5٪ أو أكثر.") : motivation}</div>
            <div className="supervisor-line">
              معك في الرحلة: {supervisorName || "فريق الإشراف"}
            </div>
          </aside>
        </section>
        <SessionAcknowledgments
          activities={activities}
          supervisorName={supervisorName}
          onChange={(row) => setActivities((rows: any[]) => rows.map((item) => (item.id === row.id ? { ...item, ...row } : item)))}
        />
        <SupervisionProgress trainee={trainee} transitions={supervisionFile?.lifecycleTransitions || []} requests={supervisionFile?.requests || []} />
        {(supervisionFile?.notifications || []).length > 0 && (
          <section className="panel" style={{marginBottom:18,borderRight:"4px solid #0D40FC"}}>
            <h3 style={{margin:"0 0 10px"}}>رسائل الإدارة</h3>
            {(supervisionFile.notifications || []).map((notification: any) => (
              <div key={notification.id} style={{padding:"10px 0",borderBottom:"1px solid #EEF2F7",fontSize:13}}>
                <b style={{color:"#0D40FC",marginLeft:8}}>{notification.type === "warning" ? "تنبيه" : notification.type === "shoutout" ? "إشادة" : "تذكير"}</b>
                {notification.message}
              </div>
            ))}
          </section>
        )}
        <style>{`.fw-page button,.fw-page input,.fw-page select,.fw-page textarea{font-family:inherit}.trainee-tabs{gap:6px;margin-bottom:0}.trainee-tabs button{font-size:14px;line-height:1.5;flex:1 0 auto}.trainee-nav{margin-bottom:18px}.trainee-subtabs{display:flex;gap:4px;padding:8px 4px 0;overflow-x:auto;scrollbar-width:none;border-bottom:1px solid #e2e8f0}.trainee-subtabs::-webkit-scrollbar{display:none}.trainee-subtabs button{font:inherit;font-size:13px;font-weight:600;color:#64748b;background:none;border:0;border-bottom:2px solid transparent;padding:10px 12px;cursor:pointer;white-space:nowrap}.trainee-subtabs button:hover{color:#0f172a}.trainee-subtabs button.active{color:#0d40fc;border-bottom-color:#0d40fc}.trainee-subtabs button:focus-visible{outline:2px solid #57ddff;outline-offset:-2px}.trainee-tabs button:focus-visible{outline:2px solid #57ddff;outline-offset:2px}.ack-chip{display:inline-block;margin-top:4px;font-size:11px;font-weight:700;border-radius:99px;padding:1px 8px}.ack-confirmed{background:#ecfdf5;color:#047857}.ack-pending{background:#eef4ff;color:#0d40fc}.ack-disputed{background:#fef2f2;color:#b91c1c}.tab-count{font-style:normal;min-width:18px;height:18px;padding:0 5px;border-radius:99px;background:#0d40fc;color:#fff;font-size:11px;font-weight:700;display:inline-grid;place-items:center;line-height:1;margin-inline-start:4px}.trainee-tabs button.active .tab-count{background:#fff;color:#0d40fc}.account-form input[readonly]{background:#f1f5f9;color:#475569;cursor:default}@media(max-width:600px){.trainee-tabs{flex-wrap:wrap;overflow:visible}.trainee-tabs button{flex:1 1 calc(33.333% - 6px);font-size:12px;padding:8px 6px;flex-direction:column;gap:4px;min-height:58px;white-space:normal;text-align:center}}`}</style>
        <nav className="trainee-nav" aria-label="أقسام لوحة المتدرب">
          <div className="trainee-tabs" role="tablist">
            {TAB_GROUPS.map((group) => (
              <button
                key={group.key}
                role="tab"
                aria-selected={activeGroup.key === group.key}
                className={activeGroup.key === group.key ? "active" : ""}
                onClick={() => setActiveTab(group.tabs[0][0])}
              >
                <TabIcon name={group.icon} />
                {group.label}
                {group.key === "messages" && unreadMessages > 0 && <em className="tab-count" aria-label={`${unreadMessages} رسائل غير مقروءة`}>{unreadMessages}</em>}
              </button>
            ))}
          </div>
          {activeGroup.tabs.length > 1 && (
            <div className="trainee-subtabs" role="tablist" aria-label={activeGroup.label}>
              {activeGroup.tabs.map(([key, label]) => (
                <button
                  key={key}
                  role="tab"
                  aria-selected={activeTab === key}
                  className={activeTab === key ? "active" : ""}
                  onClick={() => setActiveTab(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </nav>
        {activeTab === "overview" && (
          <>
            {(supervisionFile?.priorCredits || []).length > 0 && <section className="fw-card" dir="rtl">
              <h3>رصيد الإشراف السابق</h3>
              <p>محتسب ضمن إجمالي الإشراف بعد اعتماد الإدارة، وليس جلسات للمشرف الحالي.</p>
              {supervisionFile.priorCredits.map((r: any) => <p key={r.id}>{r.supervisorName} — {r.startDate} إلى {r.endDate} — فردي: {r.individualHours} / جماعي: {r.groupHours} ساعة</p>)}
            </section>}
            <div className="motivation-strip">
              <b>✨ {motivation}</b>
              <span>
                {monthHours.toFixed(1)} ساعة هذا الشهر · {pendingCount} بانتظار
                الاعتماد
              </span>
            </div>
            <div className="fw-head">
              <div>
                <h1>مرحبًا، {trainee.name}</h1>
                <div className="muted">
                  المشرف: {supervisorName || "—"} · {trainee.license}
                </div>
              </div>
              <button className="primary" onClick={() => setOpen(true)}>
                + إضافة ساعات
              </button>
            </div>
            <div className="ring-row">
              <div className="ring-card">
                <div
                  className="ring"
                  style={{
                    background: `conic-gradient(#0D40FC ${postLicense ? monthCoverage : supervisionProgress}%, #E7ECF8 0)`,
                  }}
                >
                  <div className="ring-inner">
                    {(postLicense ? monthCoverage : supervisionProgress).toFixed(0)}%
                  </div>
                </div>
                <div>
                  <b>
                    {postLicense ? `${monthSupervision.toFixed(1)}/${monthRequired.toFixed(1)} ساعة` : `${supervision.toFixed(1)}/${supervisionTargetHours} ساعة`}
                  </b>
                  <span>{postLicense ? "إشراف هذا الشهر من المطلوب" : "إجمالي ساعات الإشراف"}</span>
                </div>
              </div>
              <div className="ring-card">
                <div
                  className="ring"
                  style={{
                    background: `conic-gradient(#0D40FC ${individualSharePct}%, #E7ECF8 0)`,
                  }}
                >
                  <div className="ring-inner">
                    {supervisionIndividual.toFixed(1)}س
                  </div>
                </div>
                <div>
                  <b>فردي</b>
                  <span>{individualSharePct.toFixed(0)}% من إجمالي الإشراف</span>
                </div>
              </div>
              <div className="ring-card">
                <div
                  className="ring"
                  style={{
                    background: `conic-gradient(#7C3AED ${groupSharePct}%, #E7ECF8 0)`,
                  }}
                >
                  <div className="ring-inner">
                    {supervisionGroup.toFixed(1)}س
                  </div>
                </div>
                <div>
                  <b>جماعي</b>
                  <span>{groupSharePct.toFixed(0)}% من إجمالي الإشراف</span>
                </div>
              </div>
            </div>
            <section className="cards">
              <div className="card">
                <span className="muted">إجمالي المعتمد</span>
                <b>{total.toFixed(2)}</b>
              </div>
              <div className="card">
                <span className="muted">مباشرة</span>
                <b>{direct.toFixed(2)}</b>
              </div>
              <div className="card">
                <span className="muted">غير مباشرة</span>
                <b>{indirect.toFixed(2)}</b>
              </div>
              <div className="card">
                <span className="muted">ساعات الإشراف</span>
                <b>
                  {supervision.toFixed(1)} {!postLicense && <small className="muted" style={{ fontSize: 13, fontWeight: 600 }}>من {supervisionTargetHours}</small>}
                </b>
              </div>
              <div className="card">
                <span className="muted">نسبة الإشراف</span>
                <b
                  style={{ color: supervisionPct >= 5 ? "#059669" : "#dc2626" }}
                >
                  {supervisionPct.toFixed(1)}%
                </b>
              </div>
            </section>
            <section className="panel" style={{ marginTop: 16 }}>
              <h3>مؤشرات الالتزام للشهر الحالي</h3>
              <div className="detail-grid" style={{ marginTop: 14 }}>
                {postLicense ? (
                  <ComplianceItem
                    ok={monthHours > 0}
                    title="ساعات الشهر"
                    value={`${monthHours.toFixed(1)} ساعة (منها ${monthSupervision.toFixed(1)} إشراف)`}
                  />
                ) : (
                  <ComplianceItem
                    ok={monthPeriod.validHoursBand}
                    title="ساعات الشهر"
                    value={`${monthHours.toFixed(1)} ساعة (منها ${monthSupervision.toFixed(1)} إشراف) من النطاق الشهري ${pathway.monthlyMin}–${pathway.monthlyMax} ساعة`}
                  />
                )}
                <ComplianceItem
                  ok={monthPeriod.meetsSupervision}
                  title="نسبة الإشراف"
                  value={`${monthSupervisionPct.toFixed(1)}% (الحد الأدنى 5%)${monthPeriod.supervisionShortfall ? ` · ينقص ${monthPeriod.supervisionShortfall} ساعة` : ""}`}
                />
                <ComplianceItem
                  ok={monthGroupPct <= 50}
                  title="الإشراف الجماعي"
                  value={`${monthGroupPct.toFixed(1)}% (الحد الأعلى 50%)`}
                />
                {!postLicense && (
                  <>
                    <ComplianceItem
                      ok={monthHours > 0 && monthDirectPct <= 40}
                      title="الساعات المباشرة"
                      value={`${monthDirectPct.toFixed(1)}% (الحد الأعلى 40%)`}
                    />
                    <ComplianceItem
                      ok={monthHours > 0 && monthIndirectPct >= 60}
                      title="الساعات غير المباشرة"
                      value={`${monthIndirectPct.toFixed(1)}% (الحد الأدنى 60%)`}
                    />
                  </>
                )}
                <ComplianceItem
                  ok={Boolean(latestAssessment)}
                  title="تقييم الكفاءة"
                  value={
                    latestAssessment
                      ? `آخر تقييم ${latestAssessment.date || "مسجل"}`
                      : "لم يسجل تقييم بعد"
                  }
                />
              </div>
            </section>
          </>
        )}
        {activeTab === "hours" && (
          <>
          <MonthlyHoursInsights activities={activities} supervisionTarget={postLicense ? 0 : supervisionTargetHours} />
          <div className="grid">
            <section className="panel">
              <h3>توزيع الساعات</h3>
              <div className="bars">
                {[
                  [direct, "#0d40fc", "مباشرة"],
                  [indirect, "#55b7d7", "غير مباشرة"],
                  [supervision, "#10b981", "إشراف"],
                ].map(([v, c, l]) => (
                  <div className="bar-col" key={String(l)}>
                    <div
                      className="bar"
                      style={{
                        height: `${(Number(v) / maxBar) * 150}px`,
                        background: String(c),
                      }}
                    />
                    <b>{Number(v).toFixed(1)}</b>
                    <div>{l}</div>
                  </div>
                ))}
              </div>
            </section>
            <section className="panel">
              <h3>سجل الأنشطة</h3>
              <div className="filters">
                <select
                  value={monthFilter}
                  onChange={(e) => setMonthFilter(e.target.value)}
                >
                  <option value="all">كل الأشهر</option>
                  {activityMonths.map((month) => (
                    <option key={month} value={month}>
                      {month}
                    </option>
                  ))}
                </select>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                >
                  <option value="all">كل الحالات</option>
                  {Object.entries(statusLabels).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
                <ClockToggle clock={clock} onChange={setClock} />
                <a className="action-btn" href="/api/trainee/export">
                  تصدير مسودة Excel
                </a>
                {monthlyApproval?.locked && (
                  <a
                    className="action-btn done"
                    href={`/api/trainee/export?month=${supervisionFile?.currentMonth || currentMonth}`}
                  >
                    تصدير السجل المعتمد
                  </a>
                )}
              </div>
              {listError && <p role="alert" style={{ color: "#b91c1c", fontSize: 13 }}>{listError}</p>}
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>التاريخ</th>
                      <th>النوع</th>
                      <th>الوقت</th>
                      <th>المدة</th>
                      <th>الوصف</th>
                      <th>الحالة</th>
                      <th>الإجراء</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredActivities.map((a) => (
                      <tr key={a.id}>
                        <td>{a.date}</td>
                        <td>{labels[a.activityType]}</td>
                        <td>
                          {a.startTime ? <bdi>{formatClock(a.startTime, clock)} – {formatClock(a.endTime, clock)}</bdi> : "—"}
                        </td>
                        <td>{a.duration}</td>
                        <td>{a.description || "—"}</td>
                        <td>
                          <span className="status">
                            {statusLabels[a.status]}
                          </span>
                          {a.reviewerNote && (
                            <div className="muted">{a.reviewerNote}</div>
                          )}
                          {ackState(a) && (
                            <div className={`ack-chip ack-${ackState(a)}`}>
                              {ackState(a) === "confirmed" ? "أقررت بالجلسة" : ackState(a) === "disputed" ? "اعترضت عليها" : "بانتظار إقرارك"}
                            </div>
                          )}
                        </td>
                        <td>
                          <div className="row-actions">
                            {canChangeOwnEntry(a) && !(monthlyApproval?.locked && monthlyApproval.month === a.month) && (
                              <>
                                <button onClick={() => editActivity(a)}>
                                  تعديل
                                </button>
                                <button onClick={() => deleteActivity(a)} disabled={saving} style={{ color: "#b91c1c", background: "#fef2f2" }}>
                                  حذف
                                </button>
                              </>
                            )}
                            {a.status === "draft" && (
                              <button
                                onClick={() => submitExisting(a.id)}
                                disabled={saving}
                              >
                                إرسال
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                    {!filteredActivities.length && (
                      <tr>
                        <td
                          colSpan={7}
                          style={{ textAlign: "center", padding: 30 }}
                        >
                          لم تُضف ساعات بعد
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
          </>
        )}
        {activeTab === "hoursGuide" && (
          <TraineeHoursGuide onStart={() => setOpen(true)} />
        )}
        {activeTab === "plan" && (
          <section className="panel" style={{ marginTop: 16 }}>
            <h3>ملف الإشراف والتطور المهني</h3>
            <div className="cards" style={{ marginTop: 14, marginBottom: 14 }}>
              <div className="card">
                <span className="muted">آخر تقييم كفاءة</span>
                <b>{assessmentPct.toFixed(0)}%</b>
              </div>
              <div className="card">
                <span className="muted">أهداف الخطة</span>
                <b>{goals.length}</b>
              </div>
              <div className="card">
                <span className="muted">أهداف متحققة</span>
                <b>
                  {goals.filter((g: any) => g.status === "achieved").length}
                </b>
              </div>
              <div className="card">
                <span className="muted">محاضر الاجتماعات</span>
                <b>{supervisionFile?.meetings?.length || 0}</b>
              </div>
              <div className="card">
                <span className="muted">المستندات والموافقات</span>
                <b>{supervisionFile?.documents?.length || 0}</b>
              </div>
            </div>
            {monthlyApproval?.supervisorApprovedAt && (
              <div className="motivation-strip" style={{ marginBottom: 14 }}>
                <div>
                  <b>اعتماد سجل {supervisionFile?.currentMonth}</b>
                  <span style={{ display: "block", marginTop: 4 }}>
                    أقر بأن الساعات والأنشطة المسجلة صحيحة وتمت مراجعتها مع
                    المشرف.
                  </span>
                </div>
                <button
                  className="primary"
                  disabled={monthlyApproval?.traineeAcknowledgedAt}
                  onClick={acknowledgeMonth}
                >
                  {monthlyApproval?.traineeAcknowledgedAt
                    ? "✓ تم الإقرار وإغلاق الشهر"
                    : "إقرار السجل الشهري"}
                </button>
              </div>
            )}
            {approvalMessage && (
              <p className="muted" style={{ textAlign: "right" }}>
                {approvalMessage}
              </p>
            )}
            {goals.length > 0 && (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>المجال</th>
                      <th>الهدف</th>
                      <th>معيار الإتقان</th>
                      <th>الموعد</th>
                      <th>الحالة</th>
                    </tr>
                  </thead>
                  <tbody>
                    {goals.map((g: any) => (
                      <tr key={g.id}>
                        <td>{g.domain}</td>
                        <td>{g.title}</td>
                        <td>{g.masteryCriterion || "—"}</td>
                        <td>{g.dueDate || "—"}</td>
                        <td>
                          <span className="status">
                            {{
                              not_started: "لم يبدأ",
                              in_progress: "قيد التنفيذ",
                              achieved: "متحقق",
                              retrain: "يحتاج إعادة تدريب",
                            }[g.status as "not_started"] || g.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
        {activeTab === "competency" && (
          <CompetencyDetails assessments={supervisionFile?.assessments || []} />
        )}
        {activeTab === "meetings" && (
          <MeetingDetails meetings={meetings} onUpdate={updateMeeting} />
        )}
        {activeTab === "documents" && (
          <TraineeFilesWorkspace traineeId={trainee.id} initialDocuments={supervisionFile?.documents || []} />
        )}
        {activeTab === "agreement" && (
          <AgreementSummary
            agreement={supervisionFile?.agreement || null}
            assignments={supervisionFile?.assignments || []}
            supervisorName={supervisorName}
          />
        )}
        {activeTab === "improvement" && (
          <ImprovementSummary items={supervisionFile?.improvementPlans || []} />
        )}
        {activeTab === "reports" && (
          <ProgressReportSummary
            items={supervisionFile?.progressReports || []}
          />
        )}
        {activeTab === "policies" && <SupervisionPolicies audience="trainee" />}
        {activeTab === "booking" && <SupervisionBookingPanel />}
        {activeTab === "messages" && <ChatInbox as="trainee" initialId={chatId} onUnread={setUnreadMessages} />}
        {activeTab === "attendance" && (
          <AttendanceRecord sessions={supervisionFile?.attendance || []} />
        )}
        {activeTab === "requests" && (
          <TraineeRequests initialRequests={supervisionFile?.requests || []} />
        )}
        {activeTab === "finance" && (
          <FinancialPlan plan={supervisionFile?.financialPlan || null} />
        )}
        {activeTab === "account" && (
          <TraineeAccountSettings trainee={trainee} />
        )}
      </div>
      {open && (
        <div
          className="modal-bg"
          onClick={(e) => e.target === e.currentTarget && setOpen(false)}
        >
          <div className="modal">
            <h2>
              {editingId ? "تعديل النشاط" : "إضافة نشاط ميداني"}
            </h2>
            <div className="fields">
              <div className="field">
                <label>التاريخ</label>
                <input
                  type="date"
                  value={form.date}
                  onChange={(e) => setForm({ ...form, date: e.target.value })}
                />
              </div>
              <div className="field">
                <label>نوع النشاط</label>
                <select
                  value={form.activityType}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      activityType: e.target.value as FieldworkActivityType,
                    })
                  }
                >
                  {Object.entries(labels).filter(([v]) => v === "direct" || v === "indirect").map(([v, l]) => (
                    <option value={v} key={v}>
                      {l}
                    </option>
                  ))}
                </select>
                <div className="field-hint">
                  {form.activityType === "direct" && "ساعات تطبيق مباشر مع المستفيد، ولا تشمل اجتماع الإشراف."}
                  {form.activityType === "indirect" && "عمل تحليلي مثل تحليل البيانات، التقييم، التقارير أو إعداد البرامج."}
                  {form.activityType === "supervision_direct" && "لقاء إشرافي متزامن مع المشرف للمراجعة والتغذية الراجعة."}
                  {form.activityType === "supervision_indirect" && "نشاط إشرافي موثق مرتبط بتطوير الكفاءة؛ تحقق من تصنيفه مع المشرف."}
                </div>
              </div>
              <div className="field full" style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <label style={{ margin: 0 }}>نظام الوقت</label>
                <ClockToggle clock={clock} onChange={setClock} />
              </div>
              <TimeField label="وقت البداية" clock={clock} value={form.startTime} onChange={(startTime) => setForm({ ...form, startTime })} />
              <TimeField label="وقت النهاية" clock={clock} value={form.endTime} onChange={(endTime) => setForm({ ...form, endTime })} />
              {!isSupervision && (
                <>
                  <div className="field">
                    <label>تصنيف النشاط</label>
                    <select
                      value={form.activityCategory}
                      onChange={(e) =>
                        setForm({ ...form, activityCategory: e.target.value })
                      }
                    >
                      {Object.entries(categoryLabels).map(([v, l]) => (
                        <option key={v} value={v}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label>المركز</label>
                    <input
                      value={form.centerName}
                      onChange={(e) =>
                        setForm({ ...form, centerName: e.target.value })
                      }
                      placeholder="اسم المركز"
                    />
                  </div>
                  <div className="field">
                    <label>رمز المستفيد (دون الاسم)</label>
                    <input
                      value={form.clientCode}
                      onChange={(e) =>
                        setForm({ ...form, clientCode: e.target.value })
                      }
                    />
                  </div>
                  <div className="field">
                    <label>دليل أو منتج العمل</label>
                    <input
                      value={form.evidenceNote}
                      onChange={(e) =>
                        setForm({ ...form, evidenceNote: e.target.value })
                      }
                      placeholder="مثال: تحليل بيانات أو تقرير تقدم"
                    />
                  </div>
                </>
              )}
              {isSupervision && (
                <>
                  <div className="field">
                    <label>طريقة الإشراف</label>
                    <select
                      value={form.setting}
                      onChange={(e) =>
                        setForm({ ...form, setting: e.target.value })
                      }
                    >
                      <option value="video">اتصال مرئي</option>
                      <option value="in_person">حضوري</option>
                    </select>
                  </div>
                  <div className="field">
                    <label>الصيغة</label>
                    <select
                      value={form.format}
                      onChange={(e) =>
                        setForm({ ...form, format: e.target.value })
                      }
                    >
                      <option value="individual">فردي</option>
                      <option value="group">جماعي</option>
                    </select>
                  </div>
                  <label className="full">
                    <input
                      type="checkbox"
                      checked={form.observedWithClient}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          observedWithClient: e.target.checked,
                        })
                      }
                    />{" "}
                    تمت ملاحظتي مع العميل
                  </label>
                </>
              )}
              <div className="field full">
                <label>وصف النشاط</label>
                <textarea
                  value={form.description}
                  onChange={(e) =>
                    setForm({ ...form, description: e.target.value })
                  }
                  placeholder="اكتب وصفًا مختصرًا لما تم إنجازه"
                />
              </div>
              <div className="duration full">
                المدة المحسوبة: {duration.toFixed(2)} ساعة
                {form.startTime && form.endTime && form.endTime <= form.startTime && <div role="alert" style={{ color: "#b91c1c", fontSize: 12, marginTop: 4 }}>وقت النهاية يجب أن يكون بعد وقت البداية{clock === "12" ? "، تأكد من اختيار صباحًا أو مساءً" : ""}.</div>}
              </div>
            </div>
            {error && <p style={{ color: "#dc2626" }}>{error}</p>}
            <div className="actions">
              <button
                className="primary"
                disabled={saving}
                onClick={() => submit(false)}
              >
                {editingStatus === "submitted" ? "حفظ التعديل" : editingStatus === "revision_requested" ? "حفظ وإعادة الإرسال" : "إرسال للمشرف"}
              </button>
              {(!editingId || editingDraft) && (
                <button
                  className="secondary"
                  disabled={saving}
                  onClick={() => submit(true)}
                >
                  حفظ كمسودة
                </button>
              )}
              <button
                className="secondary"
                onClick={() => setOpen(false)}
              >
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

function TabIcon({ name }: { name: string }) {
  const paths: Record<string, React.ReactNode> = {
    overview: (
      <>
        <rect x="3" y="3" width="7" height="7" rx="1" />
        <rect x="14" y="3" width="7" height="7" rx="1" />
        <rect x="3" y="14" width="7" height="7" rx="1" />
        <rect x="14" y="14" width="7" height="7" rx="1" />
      </>
    ),
    hours: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </>
    ),
    hoursGuide: (
      <>
        <path d="M4 5h6a3 3 0 0 1 3 3v12a3 3 0 0 0-3-3H4zM20 5h-4a3 3 0 0 0-3 3v12a3 3 0 0 1 3-3h4z" />
        <path d="M7 9h3M16 9h1" />
      </>
    ),
    plan: (
      <>
        <path d="M9 5h6M9 3v4M15 3v4" />
        <rect x="4" y="5" width="16" height="16" rx="2" />
        <path d="m8 13 2 2 5-5" />
      </>
    ),
    competency: (
      <>
        <path d="m12 3 2.7 5.5 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" />
      </>
    ),
    meetings: (
      <>
        <circle cx="9" cy="8" r="3" />
        <circle cx="17" cy="9" r="2" />
        <path d="M3 20c0-4 2-6 6-6s6 2 6 6M15 15c3 0 5 1.7 5 5" />
      </>
    ),
    documents: (
      <>
        <path d="M6 3h8l4 4v14H6z" />
        <path d="M14 3v5h5M9 13h6M9 17h6" />
      </>
    ),
    agreement: (
      <>
        <path d="M6 3h12v18H6z" />
        <path d="M9 8h6M9 12h6M9 16h4" />
      </>
    ),
    improvement: (
      <>
        <path d="M4 19V9M10 19V5M16 19v-7M22 19H2" />
        <path d="m4 7 6-4 6 6 5-5" />
      </>
    ),
    reports: (
      <>
        <path d="M5 3h14v18H5z" />
        <path d="M8 8h8M8 12h8M8 16h5" />
      </>
    ),
    attendance: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v6M12 17h.01" />
      </>
    ),
    requests: (
      <>
        <path d="M4 5h16v14H4zM4 13h5l2 3h2l2-3h5" />
      </>
    ),
    finance: (
      <>
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <path d="M3 10h18M7 15h3" />
      </>
    ),
    policies: (
      <>
        <path d="M4 4h6a3 3 0 0 1 3 3v13a3 3 0 0 0-3-3H4zM20 4h-4a3 3 0 0 0-3 3v13a3 3 0 0 1 3-3h4z" />
      </>
    ),
    messages: (
      <>
        <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" />
        <path d="M8.5 11h7M8.5 14.5h4" />
      </>
    ),
    account: (
      <>
        <circle cx="12" cy="8" r="4" />
        <path d="M4 21c0-5 3-7 8-7s8 2 8 7" />
      </>
    ),
  };
  return (
    <svg className="tab-icon" viewBox="0 0 24 24" aria-hidden="true">
      {paths[name]}
    </svg>
  );
}

function ComplianceItem({
  ok,
  title,
  value,
}: {
  ok: boolean;
  title: string;
  value: string;
}) {
  return (
    <div className="detail-card compliance-card">
      <div className="compliance-title">
        <span
          className={`compliance-icon ${ok ? "ok" : "follow"}`}
          aria-hidden="true"
        >
          {ok ? "✓" : "○"}
        </span>
        <h4>{title}</h4>
      </div>
      <p>{value}</p>
      <span className={`status ${ok ? "" : "warning"}`}>
        {ok ? "مستوفى" : "يحتاج متابعة"}
      </span>
    </div>
  );
}

function CompetencyDetails({ assessments }: { assessments: any[] }) {
  const latest = assessments[0];
  if (!latest)
    return (
      <section className="panel">
        <h3>تقييم الكفاءة</h3>
        <p className="muted">لم يضف المشرف تقييم الكفاءة الأول بعد.</p>
      </section>
    );
  return (
    <section className="panel">
      <h3>تقييم الكفاءة والتطور</h3>
      <div className="detail-grid" style={{ marginTop: 14 }}>
        <div className="detail-card">
          <h4>النتيجة الحالية</h4>
          <b style={{ fontSize: 28 }}>
            {latest.maxScore
              ? ((latest.totalScore / latest.maxScore) * 100).toFixed(0)
              : 0}
            %
          </b>
          <p>تاريخ التقييم: {latest.date || "—"}</p>
          <p>
            التقييم القادم:{" "}
            {latest.nextDueDate || "بعد ثلاثة أشهر من آخر تقييم"}
          </p>
        </div>
        <div className="detail-card">
          <h4>نقاط القوة</h4>
          <p>{latest.strengths || "لم تسجل ملاحظات"}</p>
          <h4>أولويات التطوير</h4>
          <p>{latest.developmentPriorities || "لم تسجل ملاحظات"}</p>
          <h4>توصية المشرف</h4>
          <p>{latest.recommendation || "—"}</p>
        </div>
      </div>
      <h3 style={{ marginTop: 22 }}>سجل التقييمات</h3>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>التاريخ</th>
              <th>النتيجة</th>
              <th>عدد البنود</th>
            </tr>
          </thead>
          <tbody>
            {assessments.map((item) => (
              <tr key={item.id}>
                <td>{item.date}</td>
                <td>
                  {item.maxScore
                    ? ((item.totalScore / item.maxScore) * 100).toFixed(0)
                    : 0}
                  %
                </td>
                <td>{item.scores?.length || 0}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function MeetingDetails({
  meetings,
  onUpdate,
}: {
  meetings: any[];
  onUpdate: (
    id: string,
    action: "acknowledge" | "complete_task",
    taskId?: string,
  ) => void;
}) {
  if (!meetings.length)
    return (
      <section className="panel">
        <h3>الاجتماعات والمهام</h3>
        <p className="muted">لا توجد محاضر اجتماعات مسجلة بعد.</p>
      </section>
    );
  return (
    <section className="panel">
      <h3>محاضر الاجتماعات والمهام</h3>
      <div className="detail-grid" style={{ marginTop: 14 }}>
        {meetings.map((meeting) => (
          <article className="detail-card" key={meeting.id}>
            <h4>
              {meeting.date} · {meeting.format === "group" ? "جماعي" : "فردي"}
            </h4>
            <p>
              <b>الموضوعات:</b> {meeting.agenda || "—"}
            </p>
            <p>
              <b>ملخص النقاش:</b> {meeting.discussion || meeting.notes || "—"}
            </p>
            <p>
              <b>القرارات:</b> {meeting.decisions || "—"}
            </p>
            {(meeting.tasks || []).map((task: any) => (
              <div
                key={task.id}
                style={{
                  borderTop: "1px solid #edf0f5",
                  paddingTop: 8,
                  marginTop: 8,
                }}
              >
                <p>
                  <b>مهمة:</b> {task.title || task.description}{" "}
                  {task.dueDate ? `· ${task.dueDate}` : ""}
                </p>
                <button
                  className={`action-btn ${task.status === "completed" ? "done" : ""}`}
                  disabled={task.status === "completed"}
                  onClick={() => onUpdate(meeting.id, "complete_task", task.id)}
                >
                  {task.status === "completed" ? "✓ مكتملة" : "تحديد كمكتملة"}
                </button>
              </div>
            ))}
            <button
              className={`action-btn ${meeting.acknowledgedByTrainee ? "done" : ""}`}
              style={{ marginTop: 12 }}
              disabled={meeting.acknowledgedByTrainee}
              onClick={() => onUpdate(meeting.id, "acknowledge")}
            >
              {meeting.acknowledgedByTrainee
                ? "✓ تم الاطلاع"
                : "إقرار الاطلاع على المحضر"}
            </button>
          </article>
        ))}
      </div>
    </section>
  );
}

const documentLabels: Record<string, string> = {
  contract: "عقد الإشراف",
  guardian_consent: "موافقة ولي الأمر",
  center_approval: "موافقة المركز",
  observation_consent: "موافقة الملاحظة",
  video_consent: "موافقة الاتصال المرئي",
  data_consent: "موافقة الاطلاع على البيانات",
  supervisor_credential: "اعتماد المشرف",
  coursework: "إثبات المقررات",
  background_check: "فحص الخلفية",
  recommendation: "التوصية المهنية",
  final_verification: "التحقق النهائي",
  other: "مستند آخر",
};
function ProgressReportSummary({ items }: { items: any[] }) {
  if (!items.length)
    return (
      <section className="panel">
        <h3>تقارير التقدم</h3>
        <p className="muted">لم يصدر المشرف تقرير تقدم دوري بعد.</p>
      </section>
    );
  return (
    <section className="panel" style={{ marginTop: 16 }}>
      <h3>تقارير التقدم الدورية</h3>
      <div className="detail-grid" style={{ marginTop: 14 }}>
        {items.map((item) => (
          <article className="detail-card" key={item.id}>
            <h4>
              {item.periodStart} — {item.periodEnd}
            </h4>
            <p>{item.progressSummary}</p>
            <p>
              <b>نقاط القوة:</b> {item.strengths || "—"}
            </p>
            <p>
              <b>مجالات التطوير:</b> {item.developmentAreas || "—"}
            </p>
            <p>
              <b>أهداف الفترة القادمة:</b> {item.nextGoals}
            </p>
            {item.attendanceNote && (
              <p>
                <b>الحضور:</b> {item.attendanceNote}
              </p>
            )}
            {item.documentationNote && (
              <p>
                <b>التوثيق:</b> {item.documentationNote}
              </p>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}

function ImprovementSummary({ items }: { items: any[] }) {
  if (!items.length)
    return (
      <section className="panel">
        <h3>تحسين الأداء</h3>
        <p className="muted">لا توجد خطة تحسين أداء نشطة في ملفك.</p>
      </section>
    );
  return (
    <section className="panel" style={{ marginTop: 16 }}>
      <h3>خطط تحسين الأداء والتغذية الراجعة</h3>
      <p className="muted" style={{ textAlign: "right", padding: "5px 0" }}>
        تعرض هذه الصفحة الملاحظات المهنية والإجراءات المتفق عليها ونتائج
        المتابعة.
      </p>
      <div className="detail-grid" style={{ marginTop: 14 }}>
        {items.map((item) => (
          <article className="detail-card" key={item.id}>
            <h4>{item.title}</h4>
            <p>{item.issue}</p>
            <p>
              <b>الإجراء المطلوب:</b> {item.requiredAction}
            </p>
            <span className="status">
              {item.status === "completed"
                ? "مكتملة"
                : item.status === "review_required"
                  ? "تحتاج قرارًا"
                  : "قيد المتابعة"}
            </span>
            <small style={{ display: "block", marginTop: 8 }}>
              المهلة: {item.dueDate} · المحاولات: {item.attempts?.length || 0}/3
            </small>
            {(item.attempts || []).map((attempt: any) => (
              <div
                key={attempt.number}
                style={{
                  background: "#f8fafc",
                  padding: 9,
                  borderRadius: 8,
                  marginTop: 8,
                }}
              >
                <b>
                  المتابعة {attempt.number} · {attempt.date}
                </b>
                <p>{attempt.feedback}</p>
                <p>النتيجة: {attempt.outcome}</p>
              </div>
            ))}
          </article>
        ))}
      </div>
    </section>
  );
}

function AgreementSummary({ agreement, assignments, supervisorName }: any) {
  if (!agreement)
    return (
      <section className="panel">
        <h3>اتفاقية الإشراف</h3>
        <p className="muted">لم تُسجل بطاقة الاتفاقية في ملفك بعد.</p>
      </section>
    );
  const statuses: Record<string, string> = {
    draft: "مسودة",
    active: "سارية",
    paused: "معلقة",
    completed: "مكتملة",
    terminated: "منتهية",
  };
  const endDate = new Date(`${agreement.effectiveFrom}T00:00:00`);
  if (!Number.isNaN(endDate.getTime()))
    endDate.setMonth(
      endDate.getMonth() + Number(agreement.durationMonths || 0),
    );
  return (
    <section className="panel" style={{ marginTop: 16 }}>
      <div className="account-heading">
        <div>
          <h3>ملخص اتفاقية الإشراف</h3>
          <p className="muted" style={{ padding: "5px 0", textAlign: "right" }}>
            النسخة الموقعة المعتمدة في المستندات هي المرجع الرسمي.
          </p>
        </div>
        <span className="status">
          {statuses[agreement.status] || agreement.status}
        </span>
      </div>
      <div className="detail-grid" style={{ marginTop: 14 }}>
        {[
          ["المشرف الحالي", supervisorName || "—"],
          ["تاريخ التوقيع", agreement.signedAt || "—"],
          ["بداية الإشراف", agreement.effectiveFrom || "—"],
          [
            "النهاية المتوقعة",
            Number.isNaN(endDate.getTime())
              ? "—"
              : endDate.toISOString().slice(0, 10),
          ],
          ["مدة الاتفاقية", `${agreement.durationMonths || 0} شهر`],
          [
            "ساعات الإشراف المتفق عليها",
            `${agreement.plannedSupervisionHours || 0} ساعة`,
          ],
          ["الساعات المرحلة", `${agreement.carriedSupervisionHours || 0} ساعة`],
          ["مهلة إشعار الإنهاء", `${agreement.noticeDays || 0} يوم`],
        ].map(([label, value]) => (
          <article className="detail-card" key={label}>
            <h4>{label}</h4>
            <p>{value}</p>
          </article>
        ))}
      </div>
      {agreement.notes && (
        <div className="motivation-strip" style={{ marginTop: 14 }}>
          <b>ملاحظات الاتفاقية</b>
          <span>{agreement.notes}</span>
        </div>
      )}
      {assignments.length > 0 && (
        <div className="table-wrap" style={{ marginTop: 16 }}>
          <table>
            <thead>
              <tr>
                <th>الإسناد</th>
                <th>البداية</th>
                <th>النهاية</th>
                <th>ملاحظات</th>
              </tr>
            </thead>
            <tbody>
              {assignments.map((item: any, index: number) => (
                <tr key={item.id}>
                  <td>
                    {item.endDate
                      ? `إسناد سابق ${assignments.length - index}`
                      : "الإسناد الحالي"}
                  </td>
                  <td>{item.startDate || "—"}</td>
                  <td>{item.endDate || "مستمر"}</td>
                  <td>{item.notes || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

// Kept as a reusable view for the upcoming documents tab rollout.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
function DocumentDetails({ documents }: { documents: any[] }) {
  if (!documents.length)
    return (
      <section className="panel">
        <h3>المستندات والموافقات</h3>
        <p className="muted">لا توجد مستندات مرفوعة في ملفك بعد.</p>
      </section>
    );
  return (
    <section className="panel">
      <h3>المستندات والموافقات</h3>
      <p className="muted">
        تراجع سلوكيرا الموافقات الورقية يدويًا، ولا يوجد لها تاريخ انتهاء.
      </p>
      <div className="detail-grid" style={{ marginTop: 14 }}>
        {documents.map((document) => (
          <article className="detail-card" key={document.id}>
            <h4>{documentLabels[document.type] || document.title}</h4>
            <p>
              {document.title} · {document.issuedAt || "—"}
            </p>
            <span className="status">
              {document.status === "reviewed"
                ? "تمت المراجعة"
                : document.status === "replace_required"
                  ? "يحتاج استبدال"
                  : "مرفوع"}
            </span>
            {document.fileUrl && (
              <a
                className="action-btn"
                style={{ display: "inline-block", marginRight: 8 }}
                href={`/api/supervisor/document-upload?path=${encodeURIComponent(document.fileUrl)}`}
              >
                تنزيل
              </a>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}
