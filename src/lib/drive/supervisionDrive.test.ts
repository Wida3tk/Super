import { afterEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("googleapis", () => ({
  google: {
    auth: { JWT: class { async getAccessToken() { return { token: "token" }; } } },
    drive: () => ({ files: { list: async () => ({ data: { files: [{ id: "folder" }] } }) } }),
  },
}));
afterEach(() => vi.unstubAllGlobals());

it("uploads a file with its exact bytes in one request", async () => {
  const send = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify({ id: "file1" })));
  vi.stubGlobal("fetch", send);
  const { savePlatformFile } = await import("./supervisionDrive");
  const bytes = new Uint8Array([0, 255, 13, 10, 45, 45, 7]);
  expect(await savePlatformFile({ name: "a/b.png", bytes, contentType: "image/png" })).toBe("file1");
  const [url, init] = send.mock.calls[0];
  expect(url).toContain("uploadType=multipart");
  const boundary = String((init.headers as Record<string, string>)["Content-Type"]).split("boundary=")[1];
  const body = Buffer.from(init.body as unknown as Uint8Array);
  const text = body.toString("latin1");
  const start = text.indexOf("Content-Type: image/png\r\n\r\n") + "Content-Type: image/png\r\n\r\n".length;
  expect([...body.subarray(start, text.lastIndexOf(`\r\n--${boundary}--`))]).toEqual([...bytes]);
  expect(body.toString("utf8")).toContain('"name":"a-b.png"');
});

it("fails clearly when Drive refuses the upload", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("no", { status: 403 })));
  const { savePlatformFile } = await import("./supervisionDrive");
  await expect(savePlatformFile({ name: "a", bytes: new Uint8Array([1]), contentType: "image/png" })).rejects.toThrow("DRIVE_UPLOAD_FAILED:403");
});
