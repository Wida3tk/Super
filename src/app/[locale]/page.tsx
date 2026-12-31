import { awayOn } from "@/lib/supervisor/leave";
import { unstable_cache } from "next/cache";
import Link from "next/link";
import { INITIAL_INTERVIEW_BOOKING_OPEN } from "@/lib/onboarding/interviewBooking";
import { getProviderProfile, providerProfiles } from "@/data/providerProfiles";
import { hasPublicBio, isPublicProvider } from "@/lib/admin/accountType";

export const dynamic = "force-dynamic";

/**
 * Public providers and their open dates, cached for 5 minutes. Every visit
 * (bots included) used to read the whole supervisors collection and every
 * future availability slot, which burns the Firestore daily read quota.
 */
const publicDirectory = unstable_cache(
  async () => {
    const { adminDb } = await import("@/lib/firebase/admin");
    const today = new Date().toISOString().slice(0, 10);
    const [supervisorsSnap, availabilitySnap, everyProvider] = await Promise.all([
      adminDb.collection("supervisors").where("isActive", "==", true).get(),
      adminDb.collection("availability").where("date", ">=", today).select("supervisorId", "date", "isBooked").get(),
      // Every account, active or not, so a withdrawn provider's editorial profile is never shown on its own.
      adminDb.collection("supervisors").select("name", "publicProfileId").get(),
    ]);
    const availableDatesByProvider: Record<string, string[]> = {};
    const leaves = new Map(supervisorsSnap.docs.map((doc) => [doc.id, doc.data().leave]));
    availabilitySnap.docs.forEach((doc) => {
      const slot = doc.data();
      if (slot.isBooked || !slot.supervisorId || !slot.date || awayOn(leaves.get(slot.supervisorId), slot.date)) return;
      const dates = availableDatesByProvider[slot.supervisorId] || [];
      if (!dates.includes(slot.date)) dates.push(slot.date);
      availableDatesByProvider[slot.supervisorId] = dates;
    });
    const supervisors = supervisorsSnap.docs
      .map((doc) => ({ id: doc.id, ...doc.data() }))
      .filter((s: any) => s.isActive === true && isPublicProvider(s));
    const known = {
      profileIds: everyProvider.docs.map((doc) => String(doc.data().publicProfileId || "")).filter(Boolean),
      names: everyProvider.docs.map((doc) => String(doc.data().name || "")).filter(Boolean),
    };
    return JSON.parse(JSON.stringify({ supervisors, availableDatesByProvider, known })) as {
      supervisors: any[];
      availableDatesByProvider: Record<string, string[]>;
      known: { profileIds: string[]; names: string[] };
    };
  },
  ["public-directory"],
  { revalidate: 300 },
);

interface HomePageProps {
  params: Promise<{ locale: string }>;
}

export default async function HomePage({ params }: HomePageProps) {
  const { locale } = await params;

  let supervisors: any[] = [];
  const availableDatesByProvider: Record<string, string[]> = {};
  let known: { profileIds: string[]; names: string[] } = { profileIds: [], names: [] };

  try {
    const cached = await publicDirectory();
    Object.assign(availableDatesByProvider, cached.availableDatesByProvider);
    known = cached.known || known;
    supervisors = cached.supervisors;
    supervisors = supervisors.map((provider: any) => ({
      ...provider,
      photo: !provider.photo && !provider.photoPath
        ? ""
        : String(provider.photo || "").startsWith("/api/provider-photo?")
          ? provider.photo
          : `/api/provider-photo?id=${encodeURIComponent(provider.id)}`,
    }));
  } catch {
    supervisors = [];
  }

  // Linked accounts show their editorial profile: photo, credential, role and full bio.
  supervisors = supervisors.map((provider) => {
    const editorial = getProviderProfile(String(provider.publicProfileId || ""));
    const href = String(provider.publicProfileId || provider.id);
    if (!editorial) return { ...provider, href };
    return {
      ...provider,
      href,
      photo: provider.photo || editorial.photo || "",
      credentialType: editorial.credential,
      specialization: editorial.role,
      serviceMode: provider.serviceMode || editorial.serviceMode,
      bio: editorial.bio.join(" "),
    };
  });
  const normalizeName = (name: string) =>
    name.replace(/[.،\sـ]/g, "").replace(/^د/, "").toLowerCase();
  const linkedProfiles = new Set(known.profileIds);
  const storedNames = new Set(
    [...known.names, ...supervisors.map((provider) => provider.name || "")].map(normalizeName),
  );
  supervisors = [
    ...supervisors,
    ...providerProfiles
      .filter((profile) => !linkedProfiles.has(profile.id) && !storedNames.has(normalizeName(profile.name)))
      .map((profile) => ({
        href: profile.id,
        ...profile,
        isActive: true,
        accountType: "supervisor",
        profileOnly: true,
        specialization: profile.role,
        credentialType: profile.credential,
        bio: profile.bio.join(" "),
        availableSeats: 0,
        totalSessions: 0,
      })),
  ];

  // A provider without a written bio stays off this page until one is added.
  supervisors = supervisors.filter((provider) => hasPublicBio(provider.bio));

  const bookable = (provider: any) =>
    (availableDatesByProvider[provider.id]?.length || 0) > 0 && (provider.availableSeats ?? 0) > 0;
  // Open for booking first, then complete profiles, then by name.
  const rank = (provider: any) => (bookable(provider) ? 0 : 2) + (provider.photo ? 0 : 1);
  const supervisorProviders = supervisors
    .filter((provider) => provider.accountType !== "consultant")
    .sort((a, b) => rank(a) - rank(b) || String(a.name).localeCompare(String(b.name), "ar"));
  const consultantProviders = supervisors.filter(
    (provider) => provider.accountType === "consultant",
  );
  // The consultation card, section and wording appear only while there is a consultant to show.
  const hasConsultants = consultantProviders.length > 0;
  return (
    <>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@300;400;500;600;700;800&display=swap');
        *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; font-family: 'IBM Plex Sans Arabic', sans-serif; }

        :root {
          --primary:  #0D40FC;
          --deep:     #001442;
          --neon:     #55D7FF;
          --off-white:#F3FCFF;
          --gray-50:  #F8FAFC;
          --gray-100: #EEF2F7;
          --gray-200: #D1D9E6;
          --gray-400: #94A3B8;
          --gray-600: #475569;
        }

        body { background: var(--off-white); direction: rtl; color: var(--deep); }

        /* ── NAV ── */
        .nav {
          background: #fff;
          height: 68px; padding: 0 48px;
          display: flex; align-items: center; justify-content: space-between;
          position: sticky; top: 0; z-index: 100;
          border-bottom: 1px solid var(--gray-100);
          box-shadow: 0 1px 8px rgba(1,20,66,0.06);
        }
        .nav-logo { height: 36px; width: auto; }
        .nav-right { display: flex; align-items: center; gap: 10px; }
        .nav-lookup {
          display: flex; align-items: center; gap: 6px;
          color: var(--gray-600); text-decoration: none;
          font-size: 13px; font-weight: 500;
          padding: 7px 14px; border-radius: 8px;
          border: 1px solid var(--gray-200);
          transition: all 0.15s;
        }
        .nav-lookup:hover { background: var(--gray-50); color: var(--deep); }
        .nav-lang {
          color: var(--primary); text-decoration: none;
          font-size: 13px; font-weight: 600;
          padding: 6px 14px; border-radius: 8px;
          border: 1px solid rgba(13,64,252,0.2);
          background: rgba(13,64,252,0.04);
          transition: all 0.15s;
        }
        .nav-lang:hover { background: rgba(13,64,252,0.08); }
        .nav-login { color:#fff;text-decoration:none;font-size:12px;font-weight:700;padding:8px 13px;border-radius:9px;background:var(--primary);box-shadow:0 3px 10px rgba(13,64,252,.2);white-space:nowrap }
        .nav-login.signup{background:var(--deep)}
        .nav-journey{display:inline-flex;align-items:center;gap:7px;color:#fff;text-decoration:none;font-size:12px;font-weight:800;padding:9px 14px;border-radius:10px;background:linear-gradient(135deg,#0D40FC,#1836A8);border:1px solid #0D40FC;box-shadow:0 5px 14px rgba(13,64,252,.2);white-space:nowrap;transition:all .18s}.nav-journey:hover{transform:translateY(-1px);box-shadow:0 8px 20px rgba(13,64,252,.28)}.nav-journey::before{content:'✦';color:#55D7FF}
        .portal-note{max-width:760px;margin:18px auto 0;padding:12px 16px;border-radius:12px;background:#ffffffb8;border:1px solid var(--gray-200);font-size:12px;color:var(--gray-600)}

        /* ── HERO ── */
        .hero {
          background: linear-gradient(160deg, #f0f5ff 0%, var(--off-white) 60%);
          padding: 80px 48px 30px;
          text-align: center;
          border-bottom: 1px solid var(--gray-100);
          position: relative;
          overflow: hidden;
        }
        .hero::before {
          content: '';
          position: absolute;
          top: -100px; left: 50%; transform: translateX(-50%);
          width: 700px; height: 700px;
          border-radius: 50%;
          background: radial-gradient(circle, rgba(13,64,252,0.06) 0%, transparent 70%);
          pointer-events: none;
        }
        .hero-badge {
          display: inline-flex; align-items: center; gap: 6px;
          background: #fff;
          border: 1px solid var(--gray-200);
          color: var(--primary); font-size: 12px; font-weight: 600;
          padding: 5px 14px; border-radius: 20px;
          margin-bottom: 28px;
          box-shadow: 0 1px 4px rgba(1,20,66,0.06);
        }
        .hero-badge-dot {
          width: 7px; height: 7px; border-radius: 50%;
          background: #0D40FC;
          animation: pulse 2s infinite;
        }
        @keyframes pulse {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.4; }
        }
        .hero h1 {
          font-size: clamp(30px, 4.5vw, 52px);
          font-weight: 800;
          color: var(--deep);
          line-height: 1.2;
          margin-bottom: 10px;
        }
        .hero h1 span { color: var(--primary); }
        .hero-sub {
          font-size: clamp(16px, 2vw, 20px);
          font-weight: 400;
          color: var(--gray-600);
          margin-bottom: 32px;
        }
        .hero-cta {
          display: inline-flex; align-items: center; gap: 8px;
          background: var(--deep); color: #fff;
          text-decoration: none; font-size: 15px; font-weight: 700;
          padding: 14px 28px; border-radius: 12px;
          box-shadow: 0 4px 16px rgba(0,20,66,0.25);
          transition: all 0.18s;
          margin-bottom: 48px;
        }
        .hero-cta:hover { background: var(--primary); box-shadow: 0 6px 20px rgba(13,64,252,0.35); transform: translateY(-2px); }
        .hero-actions{display:flex;justify-content:center;gap:10px;flex-wrap:wrap;margin-bottom:42px}.hero-actions .hero-cta{margin-bottom:0}.hero-cta.secondary{background:#fff;color:var(--deep);border:1px solid var(--gray-200);box-shadow:0 2px 10px rgba(1,20,66,.08)}
        .hero-stats {
          display: inline-flex; gap: 0;
          background: #fff;
          border: 1px solid var(--gray-200);
          border-radius: 14px; overflow: hidden;
          box-shadow: 0 2px 8px rgba(1,20,66,0.06);
        }
        .hero-stat { padding: 16px 32px; text-align: center; }
        .hero-stat:not(:last-child) { border-left: 1px solid var(--gray-100); }
        .hero-stat-num { font-size: 24px; font-weight: 800; color: var(--deep); }
        .hero-stat-lbl { font-size: 11px; color: var(--gray-400); font-weight: 500; margin-top: 2px; }
        .services{max-width:1080px;margin:0 auto;position:relative;z-index:3;padding:0 24px 54px}.services-grid{display:grid;grid-template-columns:1fr 1fr;gap:20px}.service-card{background:#fff;border:1px solid var(--gray-200);border-radius:20px;padding:24px;box-shadow:0 10px 28px rgba(1,20,66,.08);display:flex;gap:16px;align-items:flex-start}.service-icon{width:48px;height:48px;border-radius:14px;background:#EEF4FF;color:var(--primary);display:grid;place-items:center;font-size:22px;flex:none}.service-card.consult .service-icon{background:#ECFDF5;color:#047857}.service-card h2{font-size:18px;margin-bottom:5px}.service-card p{font-size:13px;color:var(--gray-600);line-height:1.7}.service-link{display:inline-block;margin-top:12px;color:var(--primary);font-size:13px;font-weight:800;text-decoration:none}.consult .service-link{color:#047857}.sup-actions{display:grid;grid-template-columns:1fr 1fr;gap:8px}.sup-actions .sup-btn{font-size:12px;padding:10px}.sup-btn.consult{background:#fff;color:#047857;border:1px solid #A7F3D0;box-shadow:none}

        /* ── SUPERVISORS ── */
        .section { max-width: 1200px; margin: 0 auto; padding: 56px 40px; }
        .section-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 32px; }
        .section-title-wrap { display: flex; align-items: center; gap: 12px; }
        .section-line { width: 4px; height: 28px; border-radius: 2px; background: var(--primary); }
        .section-title { font-size: 22px; font-weight: 800; color: var(--deep); }
        .section-sub { font-size: 13px; color: var(--gray-400); margin-top: 2px; }
        .section-count {
          background: rgba(13,64,252,0.07); color: var(--primary);
          font-size: 13px; font-weight: 700;
          padding: 4px 14px; border-radius: 20px;
          border: 1px solid rgba(13,64,252,0.15);
        }

        .supervisors-grid {
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
          gap: 20px;
        }

        .sup-card {
          background: #fff;
          border: 1px solid var(--gray-200);
          border-radius: 20px;
          overflow: hidden;
          box-shadow: 0 2px 8px rgba(1,20,66,0.05);
          transition: all 0.22s;
          display: flex; flex-direction: column;
        }
        .sup-card:hover {
          box-shadow: 0 12px 32px rgba(13,64,252,0.12);
          transform: translateY(-4px);
          border-color: rgba(13,64,252,0.2);
        }
        .sup-card-top {
          background: linear-gradient(135deg, var(--deep) 0%, #001d6e 100%);
          padding: 24px 24px 0;
          display: flex; gap: 16px; align-items: flex-end;
        }
        .sup-avatar-wrap {
          width: 72px; height: 72px; border-radius: 16px; overflow: hidden;
          border: 3px solid rgba(255,255,255,0.15);
          background: linear-gradient(135deg, var(--primary), var(--neon));
          display: flex; align-items: center; justify-content: center;
          font-size: 28px; font-weight: 800; color: #fff;
          flex-shrink: 0;
        }
        .sup-avatar-wrap img { width: 100%; height: 100%; object-fit: cover; }
        .sup-card-name-area { padding-bottom: 16px; flex: 1; }
        .sup-name { font-size: 17px; font-weight: 700; color: #fff; margin-bottom: 4px; }
        .sup-spec {
          display: inline-block;
          background: rgba(85,215,255,0.15);
          color: var(--neon); font-size: 11px; font-weight: 600;
          padding: 2px 10px; border-radius: 20px;
          border: 1px solid rgba(85,215,255,0.25);
        }
        .sup-card-body { padding: 20px 24px; flex: 1; display: flex; flex-direction: column; }
        .sup-bio {
          font-size: 13px; color: var(--gray-600); line-height: 1.65;
          margin-bottom: 16px; flex: 1;
          display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical;
          overflow: hidden;
        }
        .sup-stats { display: flex; gap: 0; margin-bottom: 18px; border: 1px solid var(--gray-100); border-radius: 12px; overflow: hidden; }
        .sup-stat { flex: 1; padding: 10px 8px; text-align: center; background: var(--gray-50); }
        .sup-stat:not(:last-child) { border-left: 1px solid var(--gray-100); }
        .sup-stat-v { font-size: 18px; font-weight: 800; color: var(--deep); line-height: 1; }
        .sup-stat-l { font-size: 10px; color: var(--gray-400); font-weight: 500; margin-top: 2px; }
        .sup-btn {
          display: block; width: 100%; text-align: center;
          background: var(--primary); color: #fff; text-decoration: none;
          font-size: 14px; font-weight: 700;
          padding: 12px; border-radius: 12px;
          box-shadow: 0 3px 10px rgba(13,64,252,0.2);
          transition: all 0.18s;
        }
        .sup-btn:hover { background: #0935d4; transform: translateY(-1px); }
        .sup-btn.unavailable{background:#F8FAFC;color:#8898AA;border:1px solid #DDE5EF;box-shadow:none;cursor:not-allowed}
        .sup-btn.profile{background:#fff;color:#0D40FC;border:1px solid #BFD0FF;box-shadow:none}.sup-btn.profile:hover{background:#EEF4FF}.sup-btn.profile.primary{background:var(--primary);color:#fff;border-color:var(--primary);box-shadow:0 5px 14px rgba(13,64,252,.2)}.sup-btn.profile.primary:hover{background:#062FC8}
        .availability-line{display:flex;align-items:center;gap:6px;font-size:11px;font-weight:700;margin:-6px 0 13px}.availability-line.open{color:#047857}.availability-line.closed{color:#94A3B8}.availability-dot{width:7px;height:7px;border-radius:50%;background:currentColor}
        .more-toggle{position:absolute;opacity:0;pointer-events:none}.more-toggle:not(:checked)~.supervisors-grid .sup-card:nth-child(n+4){display:none}.more-label{display:flex;width:min(100%,430px);margin:28px auto 0;align-items:center;justify-content:center;gap:10px;padding:15px 24px;border:1px solid #0D40FC;border-radius:14px;background:linear-gradient(135deg,#0D40FC,#1738B8);color:#fff;font-size:15px;font-weight:800;cursor:pointer;box-shadow:0 10px 24px rgba(13,64,252,.24);transition:transform .18s ease,box-shadow .18s ease}.more-label:hover{transform:translateY(-2px);box-shadow:0 14px 30px rgba(13,64,252,.32)}.more-label small{display:block;font-size:11px;font-weight:500;color:#DCE7FF;margin-top:2px}.more-close{display:none}.more-toggle:checked~.more-label .more-open{display:none}.more-toggle:checked~.more-label .more-close{display:inline}.rating-stars{display:block;color:#F5B800;font-size:13px;letter-spacing:1px;line-height:1;margin-bottom:4px}.service-value{font-size:13px!important;line-height:1.2!important}.status-value{font-size:13px!important;line-height:1.2!important}

        /* ── HOW ── */
        .how-section {
          background: var(--deep);
          padding: 64px 48px;
        }
        .how-title { text-align: center; font-size: 26px; font-weight: 800; color: #fff; margin-bottom: 8px; }
        .how-sub { text-align: center; color: rgba(255,255,255,0.4); font-size: 14px; margin-bottom: 48px; }
        .how-steps { display: flex; gap: 20px; justify-content: center; max-width: 900px; margin: 0 auto; }
        @media(max-width:700px){ .how-steps { flex-direction: column; } }
        .how-step {
          flex: 1;
          background: rgba(255,255,255,0.04);
          border: 1px solid rgba(255,255,255,0.08);
          border-radius: 16px; padding: 28px 20px; text-align: center;
          transition: all 0.2s;
        }
        .how-step:hover { background: rgba(255,255,255,0.07); border-color: rgba(85,215,255,0.2); }
        .how-num {
          width: 44px; height: 44px; border-radius: 50%;
          background: var(--primary); color: #fff;
          font-size: 18px; font-weight: 800;
          display: flex; align-items: center; justify-content: center;
          margin: 0 auto 16px;
          box-shadow: 0 4px 12px rgba(13,64,252,0.4);
        }
        .how-step-title { font-size: 16px; font-weight: 700; color: #fff; margin-bottom: 8px; }
        .how-step-desc { font-size: 13px; color: rgba(255,255,255,0.4); line-height: 1.7; }

        /* ── EMPTY ── */
        .empty-state {
          text-align: center; padding: 80px 24px;
          background: #fff; border-radius: 20px;
          border: 1px solid var(--gray-100);
        }
        .empty-ico { font-size: 48px; margin-bottom: 16px; opacity: 0.3; }
        .empty-txt { color: var(--gray-400); font-size: 15px; }

        /* ── FOOTER ── */
        .footer {
          background: var(--deep); padding: 28px 48px;
          display: flex; align-items: center; justify-content: space-between;
        }
        @media(max-width:600px){ .footer { flex-direction: column; gap: 12px; text-align: center; } }
        .footer-copy { font-size: 12px; color: rgba(255,255,255,0.25); }

        /* ── CONVERSION HERO ── */
        .hero{padding:64px 48px 58px;text-align:right}
        .hero::before{top:-160px;right:-80px;left:auto;transform:none;width:760px;height:760px}
        .hero-layout{max-width:1180px;margin:0 auto;display:grid;grid-template-columns:minmax(0,1.08fr) minmax(360px,.92fr);gap:58px;align-items:center;position:relative;z-index:1}
        .hero-copy{text-align:right}.hero-badge{margin-bottom:20px}.hero h1{font-size:clamp(36px,4.4vw,58px);margin-bottom:16px}.hero-sub{font-size:clamp(16px,1.6vw,19px);line-height:1.8;max-width:650px;margin-bottom:24px}
        .hero-actions{justify-content:flex-start;margin-bottom:22px}.hero-cta{margin-bottom:0}.hero-trust{display:flex;gap:16px;flex-wrap:wrap;color:var(--gray-600);font-size:12px;font-weight:600}.hero-trust span{display:inline-flex;align-items:center;gap:6px}.hero-trust span::before{content:'✓';display:grid;place-items:center;width:18px;height:18px;border-radius:50%;background:#DCFCE7;color:#047857;font-size:11px;font-weight:900}
        .hero-stats{display:flex;margin-top:22px}.hero-stat{flex:1;padding:15px 12px}.portal-note{margin-top:15px;padding:0;border:0;background:transparent;text-align:right}.portal-note a{color:var(--primary);font-weight:800;text-decoration:none}
        .path-panel{background:linear-gradient(145deg,#001442 0%,#06277C 100%);border-radius:28px;padding:26px;color:#fff;box-shadow:0 24px 60px rgba(0,20,66,.22);position:relative;overflow:hidden}.path-panel::after{content:'';position:absolute;width:220px;height:220px;border-radius:50%;background:rgba(85,215,255,.12);left:-80px;top:-100px}.path-eyebrow{font-size:12px;color:var(--neon);font-weight:800;margin-bottom:7px;position:relative;z-index:1}.path-title{font-size:23px;font-weight:800;margin-bottom:18px;position:relative;z-index:1}.path-options{display:grid;grid-template-columns:1fr 1fr;gap:10px;position:relative;z-index:1}.path-option{background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.14);border-radius:16px;padding:16px;min-height:142px}.path-option.highlight{background:#fff;color:var(--deep);border-color:#fff}.path-tag{display:inline-block;font-size:10px;font-weight:800;color:var(--neon);background:rgba(85,215,255,.12);border-radius:20px;padding:4px 8px;margin-bottom:10px}.highlight .path-tag{color:var(--primary);background:#EEF4FF}.path-option h3{font-size:16px;margin-bottom:8px}.path-option strong{display:block;font-size:27px;line-height:1;color:var(--neon);margin-bottom:5px}.highlight strong{color:var(--primary)}.path-option p{font-size:11px;line-height:1.55;color:rgba(255,255,255,.67)}.highlight p{color:var(--gray-600)}
        .payment-note{display:inline-flex;margin-top:10px;padding:5px 9px;border-radius:9px;background:rgba(85,215,255,.12);color:var(--neon);font-size:10px;font-weight:800}.highlight .payment-note{background:#EEF4FF;color:var(--primary)}.duration-note{margin-top:14px;font-size:10px;line-height:1.6;color:rgba(255,255,255,.58);position:relative;z-index:1}
        .guides{display:flex;align-items:center;justify-content:space-between;gap:14px;margin-top:18px;padding-top:18px;border-top:1px solid rgba(255,255,255,.12);position:relative;z-index:1}.guide-copy{font-size:12px;line-height:1.6;color:rgba(255,255,255,.75)}.guide-copy strong{display:block;color:#fff;font-size:13px}.guide-avatars{display:flex;direction:ltr}.guide-avatars img{width:40px;height:40px;border-radius:50%;object-fit:cover;border:3px solid #09286F;margin-left:-10px;background:#fff}.guide-avatars img:last-child{margin-left:0}.services{padding-top:28px}

        @media(max-width:768px){
          .nav { padding: 0 20px; }
          .nav-lookup { display:none; }
          .nav-login { padding:7px 9px;font-size:10px; }
          .nav-lang{display:none}.nav{height:auto;min-height:68px;padding-top:8px;padding-bottom:8px}.nav-right{flex-wrap:wrap;justify-content:flex-start}
          .hero { padding: 40px 20px 42px; }
          .hero-layout{grid-template-columns:1fr;gap:32px}.hero-copy{text-align:center}.hero-sub{margin-left:auto;margin-right:auto}.hero-actions{justify-content:center}.hero-trust{justify-content:center}.path-panel{padding:20px;border-radius:22px}.portal-note{text-align:center}.hero-stat-num{font-size:20px}
          .section { padding: 40px 20px; }
          .how-section { padding: 48px 24px; }
          .footer { padding: 24px 20px; }
          .services-grid{grid-template-columns:1fr}.services{margin-top:0;padding-bottom:42px}.service-card{padding:18px}.sup-actions{grid-template-columns:1fr}
        }
        @media(max-width:480px){.path-options{grid-template-columns:1fr}.hero h1{font-size:36px}.hero-cta{width:100%;justify-content:center}.guides{align-items:flex-start}.guide-avatars img{width:34px;height:34px}}
      `}</style>

      <div dir="rtl">
        {/* NAV */}
        <nav className="nav">
          <img src="/logo.svg" alt="سلوكيرا" className="nav-logo" />
          <div className="nav-right">
            <Link
              href={`/${locale}/supervision-journey`}
              className="nav-journey"
            >
              اكتشف رحلة الإشراف
            </Link>
            <Link href={`/${locale}/register`} className="nav-login signup">
              تسجيل جديد
            </Link>
            <Link href={`/${locale}/login`} className="nav-login">
              تسجيل الدخول
            </Link>
            <Link
              href={`/${locale === "ar" ? "en" : "ar"}`}
              className="nav-lang"
            >
              {locale === "ar" ? "English" : "عربي"}
            </Link>
          </div>
        </nav>

        {/* HERO */}
        <section className="hero">
          <div className="hero-layout">
            <div className="hero-copy">
              <div className="hero-badge">
                <div className="hero-badge-dot"></div>
                إشراف مهني منظّم حتى الوصول إلى الرخصة
              </div>
              <h1>
                ابدأ رحلة الإشراف <span>بثقة ووضوح</span>
              </h1>
              <p className="hero-sub">
                اختر المسار المناسب لمؤهلك، تعرّف على مشرفك في مقابلة أولية،
                وتابع ساعاتك وتقدمك من مكان واحد.
              </p>
              <div className="hero-actions">
                <a href="#supervisors" className="hero-cta">
                  {INITIAL_INTERVIEW_BOOKING_OPEN ? "احجز مقابلتك ←" : "تعرّف على المشرفين ←"}
                </a>
                <Link
                  href={`/${locale}/supervision-journey`}
                  className="hero-cta secondary"
                >
                  استكشف المسارات
                </Link>
              </div>
              <div className="hero-trust">
                <span>مشرفون مؤهلون</span>
                <span>فردي وجماعي</span>
                <span>متابعة ذكية للساعات</span>
              </div>
              <div className="hero-stats">
                <div className="hero-stat">
                  <div className="hero-stat-num">
                    {supervisorProviders.length > 0
                      ? `+${supervisorProviders.length}`
                      : "+17"}
                  </div>
                  <div className="hero-stat-lbl">مشرفًا للاختيار</div>
                </div>
                <div className="hero-stat">
                  <div className="hero-stat-num">50 و100</div>
                  <div className="hero-stat-lbl">ساعة إشراف مباشر</div>
                </div>
                <div className="hero-stat">
                  <div className="hero-stat-num">1000 و2000</div>
                  <div className="hero-stat-lbl">ساعة خبرة ميدانية</div>
                </div>
              </div>
              <div className="portal-note">
                لديك حساب؟{" "}
                <Link href={`/${locale}/login`}>ادخل إلى بوابتك</Link>
              </div>
            </div>

            <aside className="path-panel" aria-label="مسارات الإشراف">
              <div className="path-eyebrow">أي رخصة تعمل للوصول إليها؟</div>
              <div className="path-title">اختر مسارك ونرتّب لك الرحلة</div>
              <div className="path-options">
                <div className="path-option highlight">
                  <span className="path-tag">لحملة البكالوريوس</span>
                  <h3>مساعد محلل سلوك</h3>
                  <strong>1000 ساعة</strong>
                  <p>خبرة ميدانية، منها 50 ساعة إشراف مباشر مع المشرف.</p>
                  <span className="payment-note">تقسيط حتى 12 دفعة</span>
                </div>
                <div className="path-option">
                  <span className="path-tag">للماجستير والدكتوراه</span>
                  <h3>محلل سلوك</h3>
                  <strong>2000 ساعة</strong>
                  <p>خبرة ميدانية، منها 100 ساعة إشراف مباشر مع المشرف.</p>
                  <span className="payment-note">تقسيط حتى 18 دفعة</span>
                </div>
              </div>
              <p className="duration-note">
                عدد الدفعات لا يحدد مدة إكمال المسار؛ المدة الفعلية تعتمد على
                تقدم المتدرب في جمع الساعات واستيفاء المتطلبات.
              </p>
              <div className="guides">
                <div className="guide-copy">
                  <strong>مشرفك معك حتى الرخصة</strong>
                  ابدأ بمقابلة تعريفية واختر الشخص الأنسب لك.
                </div>
                <div className="guide-avatars" aria-label="نماذج من المشرفين">
                  <img
                    src="/providers/mona-aboulhol.png"
                    alt="د. منى أبو الهول"
                  />
                  <img src="/providers/nouf-alzarir.png" alt="د. نوف الزرير" />
                  <img src="/providers/mohamed-magdy.png" alt="محمد مجدي" />
                </div>
              </div>
            </aside>
          </div>
        </section>

        <section
          className="services"
          id="services"
          aria-label="خدمات واجهة الإشراف الموحدة"
        >
          <div className="services-grid" style={hasConsultants ? undefined : { gridTemplateColumns: "1fr" }}>
            <article className="service-card">
              <div className="service-icon">↗</div>
              <div>
                <h2>{INITIAL_INTERVIEW_BOOKING_OPEN ? "احجز مقابلة أولية" : "المقابلة الأولية"}</h2>
                <p>
                  لقاء تعارفي مع مشرف لمناقشة أهدافك المهنية، توضيح آلية الإشراف
                  ومتطلباته، والإجابة عن أسئلتك قبل اتخاذ قرار البدء.
                </p>
                <a href="#supervisors" className="service-link">
                  {INITIAL_INTERVIEW_BOOKING_OPEN ? "اختيار المشرف ←" : "الحجز يُفتح قريبًا، تعرّف على المشرفين ←"}
                </a>
              </div>
            </article>
            {hasConsultants && (
            <article className="service-card consult">
              <div className="service-icon">✦</div>
              <div>
                <h2>احجز استشارة</h2>
                <p>
                  جلسة مهنية متخصصة في تحليل السلوك أو إدارة السلوك التنظيمي،
                  مصممة وفق احتياج الفرد أو المؤسسة.
                </p>
                <a href="#consultants" className="service-link">
                  اختيار المستشار ←
                </a>
              </div>
            </article>
            )}
          </div>
        </section>

        {/* HOW IT WORKS */}
        <section className="how-section">
          <div className="how-title">كيف تبدأ؟</div>
          <div className="how-sub">
            ثلاث خطوات واضحة للوصول إلى الخدمة المناسبة
          </div>
          <div className="how-steps">
            {[
              {
                n: "١",
                t: hasConsultants ? "اختر نوع الخدمة" : "ابدأ بالمقابلة الأولية",
                d: hasConsultants
                  ? "حدد مقابلة أولية لبدء الإشراف أو استشارة مهنية في المجال المناسب."
                  : "لقاء تعارفي مع المشرف قبل بدء مسار الإشراف.",
              },
              {
                n: "٢",
                t: hasConsultants ? "اختر مقدم الخدمة" : "اختر المشرف",
                d: hasConsultants
                  ? "تصفح قائمة المشرفين أو المستشارين واختر الخبرة الأنسب لاحتياجك."
                  : "تصفح قائمة المشرفين واختر الخبرة الأنسب لاحتياجك.",
              },
              {
                n: "٣",
                t: "أنشئ حسابك واحجز",
                d: "اختر الموعد، أنشئ حسابك مرة واحدة، ثم تابع مواعيدك من لوحة واحدة.",
              },
            ].map((s) => (
              <div key={s.n} className="how-step">
                <div className="how-num">{s.n}</div>
                <div className="how-step-title">{s.t}</div>
                <div className="how-step-desc">{s.d}</div>
              </div>
            ))}
          </div>
        </section>

        {/* SUPERVISORS */}
        <section className="section" id="supervisors">
          <div className="section-header">
            <div className="section-title-wrap">
              <div className="section-line" />
              <div>
                <div className="section-title">المشرفون</div>
                <div className="section-sub">
                  {INITIAL_INTERVIEW_BOOKING_OPEN
                    ? "اختر مشرفًا لحجز المقابلة الأولية وبدء مسار الإشراف"
                    : "تعرّف على خبرات المشرفين وتخصصاتهم، وحجز المقابلة الأولية يُفتح قريبًا"}
                </div>
              </div>
            </div>
            {supervisorProviders.length > 0 && (
              <span className="section-count">
                {supervisorProviders.length} مشرف
              </span>
            )}
          </div>

          {supervisorProviders.length === 0 ? (
            <div className="empty-state">
              <div className="empty-ico">👨‍🏫</div>
              <div className="empty-txt">
                لا يوجد مشرفون متاحون حالياً، يرجى المحاولة لاحقاً
              </div>
            </div>
          ) : (
            <>
              <input
                id="supervisors-more"
                className="more-toggle"
                type="checkbox"
              />
              <div className="supervisors-grid">
                {supervisorProviders.map((sup) => {
                  const rating = Number(sup.ratingAverage || 0);
                  const credentialLabel = String(
                    sup.credentialType || sup.credential || "موثّق",
                  );
                  const initials = (sup.name || "م")[0];
                  const availableDays =
                    availableDatesByProvider[sup.id]?.length || 0;
                  const canBook =
                    availableDays > 0 && (sup.availableSeats ?? 0) > 0;

                  return (
                    <div key={sup.id} className="sup-card">
                      <div className="sup-card-top">
                        <div className="sup-avatar-wrap">
                          {sup.photo ? (
                            <img src={sup.photo} alt={sup.name} />
                          ) : (
                            initials
                          )}
                        </div>
                        <div className="sup-card-name-area">
                          <div className="sup-name">{sup.name}</div>
                          <span className="sup-spec">
                            {sup.specialization ||
                              (sup.accountType === "consultant"
                                ? "مستشار تحليل سلوك"
                                : "مشرف تحليل سلوك تطبيقي")}
                          </span>
                        </div>
                      </div>

                      <div className="sup-card-body">
                        <p className="sup-bio">
                          {sup.bio ||
                            "مشرف أكاديمي متخصص في تحليل السلوك التطبيقي."}
                        </p>

                        <div className="sup-stats">
                          <div className="sup-stat">
                            <div className="sup-stat-v service-value">
                              {credentialLabel.length > 20
                                ? "ملف مهني موثّق"
                                : credentialLabel}
                            </div>
                            <div className="sup-stat-l">الاعتماد المهني</div>
                          </div>
                          <div className="sup-stat">
                            <div className="sup-stat-v service-value">
                              {sup.serviceMode || "عن بُعد"}
                            </div>
                            <div className="sup-stat-l">تقديم الخدمة</div>
                          </div>
                          <div className="sup-stat">
                            <div
                              className="sup-stat-v status-value"
                              style={{ color: canBook ? "#10B981" : "#0D40FC" }}
                            >
                              {canBook ? "متاح الآن" : "قريبًا"}
                            </div>
                            <div className="sup-stat-l">حالة الحجز</div>
                          </div>
                        </div>

                        {rating > 0 && (
                          <div className="availability-line open">
                            <span className="rating-stars">★★★★★</span>
                            <b>{rating.toFixed(1)}</b> من تقييمات العملاء
                          </div>
                        )}

                        <div
                          className={`availability-line ${canBook ? "open" : "closed"}`}
                        >
                          <span className="availability-dot" />
                          {canBook
                            ? `${availableDays} أيام متاحة — اختر موعدك الآن`
                            : availableDays === 0
                              ? "تصفّح الملف التعريفي والمواعيد ستُضاف قريبًا"
                              : "المقاعد ممتلئة حاليًا"}
                        </div>

                        <div className="sup-actions">
                          <Link
                            href={`/${locale}/supervisor/${sup.href || sup.id}?type=${sup.accountType === "consultant" ? "consultation" : "initial_interview"}`}
                            className={`sup-btn profile ${!canBook ? "primary" : ""}`}
                          >
                            عرض الملف التعريفي
                          </Link>
                          {!canBook ? (
                            <span
                              className="sup-btn unavailable"
                              aria-disabled="true"
                            >
                              لا توجد مواعيد متاحة
                            </span>
                          ) : sup.accountType === "consultant" ? (
                            <Link
                              href={`/${locale}/supervisor/${sup.href || sup.id}?type=consultation`}
                              className="sup-btn consult"
                            >
                              احجز استشارة
                            </Link>
                          ) : (
                            <Link
                              href={`/${locale}/supervisor/${sup.href || sup.id}?type=initial_interview`}
                              className="sup-btn"
                            >
                              احجز مقابلة أولية
                            </Link>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
              {supervisorProviders.length > 3 && (
                <label className="more-label" htmlFor="supervisors-more">
                  <span className="more-open">
                    تعرّف على بقية المشرفين ({supervisorProviders.length - 3})
                    <small>شاهد الخبرات والتخصصات واختر المشرف الأنسب لك</small>
                  </span>
                  <span className="more-close">عرض أقل ↑</span>
                </label>
              )}
            </>
          )}
        </section>

        {hasConsultants && (
        <section className="section" id="consultants" style={{ paddingTop: 0 }}>
          <div className="section-header">
            <div className="section-title-wrap">
              <div className="section-line" style={{ background: "#047857" }} />
              <div>
                <div className="section-title">المستشارون المتاحون</div>
                <div className="section-sub">
                  اختر المستشار المناسب لاحتياجك في تحليل السلوك أو إدارة السلوك
                  التنظيمي
                </div>
              </div>
            </div>
            {consultantProviders.length > 0 && (
              <span
                className="section-count"
                style={{
                  color: "#047857",
                  background: "#ECFDF5",
                  borderColor: "#A7F3D0",
                }}
              >
                {consultantProviders.length} مستشار
              </span>
            )}
          </div>
            <>
              <input
                id="consultants-more"
                className="more-toggle"
                type="checkbox"
              />
              <div className="supervisors-grid">
                {consultantProviders.map((consultant) => (
                  <div key={consultant.id} className="sup-card">
                    <div className="sup-card-top">
                      <div className="sup-avatar-wrap">
                        {consultant.photo ? (
                          <img src={consultant.photo} alt={consultant.name} />
                        ) : (
                          (consultant.name || "م")[0]
                        )}
                      </div>
                      <div className="sup-card-name-area">
                        <div className="sup-name">{consultant.name}</div>
                        <span className="sup-spec">مستشار مهني</span>
                      </div>
                    </div>
                    <div className="sup-card-body">
                      <p className="sup-bio">
                        {consultant.bio ||
                          "مستشار متخصص يقدم استشارات مهنية في تحليل السلوك وإدارة السلوك التنظيمي وفق طبيعة الاحتياج."}
                      </p>
                      <div className="sup-stats">
                        <div className="sup-stat">
                          <div className="sup-stat-v">
                            {consultant.totalSessions ?? 0}
                          </div>
                          <div className="sup-stat-l">الاستشارات</div>
                        </div>
                        <div className="sup-stat">
                          <div
                            className="sup-stat-v"
                            style={{ color: "#FBBF24" }}
                          >
                            {consultant.ratingAverage
                              ? consultant.ratingAverage.toFixed(1)
                              : "—"}
                          </div>
                          <div className="sup-stat-l">التقييم</div>
                        </div>
                      </div>
                      <div
                        className={`availability-line ${(availableDatesByProvider[consultant.id]?.length || 0) > 0 ? "open" : "closed"}`}
                      >
                        <span className="availability-dot" />
                        {(availableDatesByProvider[consultant.id]?.length ||
                          0) > 0
                          ? `${availableDatesByProvider[consultant.id].length} أيام متاحة للحجز`
                          : "بانتظار إضافة مواعيد جديدة"}
                      </div>
                      <div className="sup-actions">
                        <Link
                          href={`/${locale}/supervisor/${consultant.id}?type=consultation`}
                          className={`sup-btn profile ${(availableDatesByProvider[consultant.id]?.length || 0) === 0 ? "primary" : ""}`}
                        >
                          عرض الملف التعريفي
                        </Link>
                        {(availableDatesByProvider[consultant.id]?.length ||
                          0) > 0 ? (
                          <Link
                            href={`/${locale}/supervisor/${consultant.id}?type=consultation`}
                            className="sup-btn consult"
                          >
                            احجز استشارة
                          </Link>
                        ) : (
                          <span
                            className="sup-btn unavailable"
                            aria-disabled="true"
                          >
                            لا توجد مواعيد متاحة
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              {consultantProviders.length > 3 && (
                <label className="more-label" htmlFor="consultants-more">
                  <span className="more-open">
                    تعرّف على بقية المستشارين ({consultantProviders.length - 3})
                    <small>
                      شاهد الخبرات والتخصصات واختر المستشار الأنسب لك
                    </small>
                  </span>
                  <span className="more-close">عرض أقل ↑</span>
                </label>
              )}
            </>
        </section>
        )}

        {/* FOOTER */}
        <footer className="footer">
          <img
            src="/logo.svg"
            alt="سلوكيرا"
            style={{
              height: "28px",
              width: "auto",
              filter: "brightness(0) invert(1)",
            }}
          />
          <div className="footer-copy">
            © {new Date().getFullYear()} سلوكيرا — جميع الحقوق محفوظة
          </div>
        </footer>
      </div>
    </>
  );
}
