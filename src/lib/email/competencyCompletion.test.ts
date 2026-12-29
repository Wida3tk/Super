import { afterEach, expect, it, vi } from "vitest";
import fs from "node:fs";
import { renderCompetencyCompletionEmail, sendCompetencyCompletionEmail } from "./emailService";

const data = { name: "متدرب <تجربة>", supervisor: { name: "Sample Clinical", email: "clinical@example.test" } };
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it("sends the three attachments, a copy to the supervisor, and replies to care", async () => {
  vi.stubEnv("EMAIL_SERVICE_API_KEY", "k");
  const fetchMock = vi.fn(async (_url: string, _init: { body: string }) => new Response(JSON.stringify({ id: "1" })));
  vi.stubGlobal("fetch", fetchMock);
  const attachments = ["1", "2", "3"].map((n) => ({ filename: `${n}.pdf`, content: "AA==" }));
  await sendCompetencyCompletionEmail({ ...data, to: "c@example.test", cc: "s@example.test", attachments });
  const body = JSON.parse(fetchMock.mock.calls[0][1].body);
  expect(body).toMatchObject({ to: "c@example.test", cc: "s@example.test", reply_to: "care@sulukera.com", attachments });
  expect(body.html).toContain("متدرب &lt;تجربة&gt;");
  expect(body.subject).toContain("مبارك اجتيازك تقييم الكفاءة");
  await sendCompetencyCompletionEmail({ ...data, to: "admin@example.test", trial: true, attachments });
  const trial = JSON.parse(fetchMock.mock.calls[1][1].body);
  expect(trial.cc).toBeUndefined();
  expect(trial.subject).toMatch(/^\[تجربة\]/);
  if (process.env.MAIL_OUT) fs.writeFileSync(process.env.MAIL_OUT, renderCompetencyCompletionEmail(data));
});
