import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { PDFDocument } from "pdf-lib";
import { fieldworkFormPdf } from "./formPdf";
import fs from "node:fs";

const evaluator = { name: "Sample Evaluator", credential: "QASP-S", board: "QABA", number: "10001", expiresAt: "2028-10-01", email: "a.long.evaluator.address@example.test", phone: "+966500000000", signedAt: "2026-12-29", by: "S1" };
const clinical = { ...evaluator, name: "Sample Clinical", credential: "BCBA", board: "BACB", email: "clinical@example.test", signedAt: "2026-12-30", by: "S2" };

describe("the QABA fieldwork form", () => {
  it("fills the official two-page form, before and after the second signature", async () => {
    const a = { intake: { nameEn: "Candidate Sample Longname Of The Family" }, verification: { periodStart: "2026-12-17", periodEnd: "2026-12-24", evaluator } };
    const one = await fieldworkFormPdf(a);
    const two = await fieldworkFormPdf({ ...a, verification: { ...a.verification, clinical } });
    expect((await PDFDocument.load(two)).getPageCount()).toBe(2);
    expect(two.length).toBeGreaterThan(one.length);
    if (process.env.FORM_OUT) fs.writeFileSync(process.env.FORM_OUT, await fieldworkFormPdf({ ...a, verification: { ...a.verification, clinical } }, process.env.FORM_SIG ? fs.readFileSync(process.env.FORM_SIG) : null));
  });
});
