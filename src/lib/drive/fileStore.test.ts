import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ records: new Map<string, any>(), drive: new Map<string, Uint8Array>(), failRecord: false }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/firebase/admin", () => ({
  adminStorage: {},
  adminDb: { collection: () => ({ doc: (id: string) => ({
    get: async () => ({ data: () => state.records.get(id) }),
    create: async (data: any) => {
      if (state.failRecord || state.records.has(id)) throw new Error("ALREADY_EXISTS");
      state.records.set(id, data);
    },
    delete: async () => { state.records.delete(id); },
  }) }) },
}));
vi.mock("./supervisionDrive", () => ({
  savePlatformFile: async ({ bytes }: { bytes: Uint8Array }) => { const id = `d${Math.random()}`; state.drive.set(id, bytes); return id; },
  readDriveFile: async (id: string) => state.drive.get(id),
  deleteDriveFile: async (id: string) => { state.drive.delete(id); },
}));
import { deleteFile, readFile, saveFile } from "./fileStore";

beforeEach(() => { state.records.clear(); state.drive.clear(); state.failRecord = false; vi.stubEnv("FIREBASE_STORAGE_EMULATOR_HOST", ""); });
const bytes = new Uint8Array([1, 2, 3]);

it("reads back what was saved, with its type and owner details", async () => {
  await saveFile("a/b.pdf", bytes, { contentType: "application/pdf", meta: { traineeId: "t" } });
  expect(await readFile("a/b.pdf")).toEqual({ bytes, contentType: "application/pdf", meta: { traineeId: "t" } });
  expect(await readFile("a/other.pdf")).toBeNull();
});
it("never replaces a file already stored at a path, and leaves nothing behind", async () => {
  await saveFile("a/b.pdf", bytes, { contentType: "application/pdf" });
  await expect(saveFile("a/b.pdf", new Uint8Array([9]), { contentType: "application/pdf" })).rejects.toThrow();
  expect((await readFile("a/b.pdf"))?.bytes).toEqual(bytes);
  expect(state.drive.size).toBe(1);
});
it("deletes the file and its record, and ignores a missing one", async () => {
  await saveFile("a/b.pdf", bytes, { contentType: "application/pdf" });
  await deleteFile("a/b.pdf");
  await deleteFile("a/b.pdf");
  expect(state.drive.size + state.records.size).toBe(0);
});
