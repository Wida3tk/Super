export const dynamic = "force-dynamic";

import { markSignedIn } from "@/lib/auth/accountActivation";
import { NextRequest, NextResponse } from "next/server";
import { COMPETENCY_COLLECTION } from "@/lib/competency/model";
import { adminAuth, adminDb } from "@/lib/firebase/admin";
import { withDeadline } from "@/lib/asyncDeadline";
import { ASSISTANT_ROLE, validAssistantScope } from "@/lib/auth/assistantPolicy";
import { ACCOUNTANT_ROLE, ACCOUNTANTS } from "@/lib/auth/accountantPolicy";
import {
  enforceRateLimit,
  getRequestIdentifier,
} from "@/lib/security/rateLimit";

export async function POST(request: NextRequest) {
  try {
    const { token, portal } = await request.json();
    if (typeof token !== "string" || !token || token.length > 10000) {
      return NextResponse.json({ error: "NO_TOKEN" }, { status: 400 });
    }
    const rateLimit = await withDeadline(enforceRateLimit(getRequestIdentifier(request), {
      action: "session",
      limit: 20,
      windowMs: 15 * 60 * 1000,
    }), 8000);
    if (!rateLimit.allowed)
      return NextResponse.json(
        { error: "TOO_MANY_ATTEMPTS" },
        {
          status: 429,
          headers: { "Retry-After": String(rateLimit.retryAfterSeconds) },
        },
      );

    let decoded;
    try {
      decoded = await adminAuth.verifyIdToken(token);
    } catch (e: any) {
      console.error("verifyIdToken failed:", e.message);
      return NextResponse.json({ error: "INVALID_TOKEN" }, { status: 401 });
    }

    let sessionCookie;
    try {
      sessionCookie = await adminAuth.createSessionCookie(token, {
        expiresIn: 60 * 60 * 24 * 14 * 1000,
      });
    } catch (e: any) {
      console.error("createSessionCookie failed:", e.message);
      return NextResponse.json({ error: "SESSION_FAILED" }, { status: 500 });
    }

    const email = decoded.email?.trim().toLowerCase() || "";
    const isAdmin = email === process.env.ADMIN_EMAIL?.trim().toLowerCase();
    let role: "admin" | "administrative_assistant" | "accountant" | "supervisor" | "trainee" | "candidate" | "client" | "unknown" =
      isAdmin ? "admin" : "unknown";
    // The signed-in account, to record its first sign-in once the session is granted.
    let account: { collection: "trainees" | "supervisors"; doc?: FirebaseFirestore.QueryDocumentSnapshot } | null = null;
    if (!isAdmin && decoded.role === ASSISTANT_ROLE) {
      const record = await withDeadline(adminDb.collection("administrativeAssistants").doc(decoded.uid).get(), 8000);
      const assistant = record.data();
      if (!assistant || assistant.active !== true || assistant.role !== ASSISTANT_ROLE || assistant.email !== email || !validAssistantScope(assistant))
        return NextResponse.json({ error: "ACCOUNT_DISABLED" }, { status: 403 });
      role = ASSISTANT_ROLE;
    } else if (!isAdmin && decoded.role === ACCOUNTANT_ROLE) {
      const accountant = (await withDeadline(adminDb.collection(ACCOUNTANTS).doc(decoded.uid).get(), 8000)).data();
      if (!accountant || accountant.active !== true || String(accountant.email || "").trim().toLowerCase() !== email)
        return NextResponse.json({ error: "ACCOUNT_DISABLED" }, { status: 403 });
      role = ACCOUNTANT_ROLE;
    } else if (!isAdmin && email) {
      const supervisor = await withDeadline(adminDb
          .collection("supervisors")
          .where("email", "==", email)
          .limit(1)
          .get(), 8000);
      if (!supervisor.empty) {
        role = "supervisor";
        account = { collection: "supervisors", doc: supervisor.docs?.[0] };
      } else {
        const trainee = await withDeadline(adminDb
          .collection("trainees")
          .where("email", "==", email)
          .limit(1)
          .get(), 8000);
        if (!trainee.empty) {
          role = "trainee";
          account = { collection: "trainees", doc: trainee.docs?.[0] };
        }
        else if (!(await withDeadline(adminDb.collection(COMPETENCY_COLLECTION).where("email", "==", email).limit(1).get(), 8000)).empty) role = "candidate";
        else if ((await withDeadline(adminDb.collection("clients").doc(decoded.uid).get(), 8000)).exists) role = "client";
      }
    }

    if (portal === "admin" && role !== "admin") {
      return NextResponse.json({ error: "ADMIN_ONLY" }, { status: 403 });
    }
    if (portal === "assistant" && role !== ASSISTANT_ROLE)
      return NextResponse.json({ error: "ASSISTANT_ONLY" }, { status: 403 });
    if (portal === "finance" && role !== ACCOUNTANT_ROLE)
      return NextResponse.json({ error: "FINANCE_ONLY" }, { status: 403 });

    if (account?.doc) {
      try { await withDeadline(markSignedIn(account.collection, account.doc.id, account.doc.data()), 5000); }
      catch (e) { console.error("[session] activation:", e); }
    }
    const response = NextResponse.json({ success: true, isAdmin, role });
    response.cookies.set("__session", sessionCookie, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      maxAge: 60 * 60 * 24 * 14,
      path: "/",
      sameSite: "lax",
    });

    return response;
  } catch (error: any) {
    console.error("Session API error:", error.message);
    if (error?.code === 8 || error?.message === "REQUEST_TIMEOUT") return NextResponse.json({ error: "SERVICE_BUSY" }, { status: 503, headers: { "Retry-After": "60" } });
    return NextResponse.json({ error: "SERVER_ERROR" }, { status: 500 });
  }
}
