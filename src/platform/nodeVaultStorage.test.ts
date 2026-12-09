import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createNodeVaultStorage } from "./nodeVaultStorage";
import { StorageGuardError } from "../projects/storageFailure";

let vaultPath: string;

beforeEach(async () => {
  vaultPath = await mkdtemp(join(tmpdir(), "node-vault-storage-"));
});

afterEach(async () => {
  await rm(vaultPath, { recursive: true, force: true });
});

describe("createNodeVaultStorage binary writes", () => {
  it("writes attachment bytes verbatim and can overwrite the same file again", async () => {
    const storage = createNodeVaultStorage(vaultPath);
    const firstBytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0x00]);
    const secondBytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0xfe, 0x01]);

    await storage.exists("diagram.png");
    await storage.write("diagram.png", firstBytes);
    await storage.write("diagram.png", secondBytes);

    expect(new Uint8Array(await readFile(join(vaultPath, "diagram.png")))).toEqual(secondBytes);
  });

  it("blocks overwriting when binary bytes changed even if their UTF-8 decoding is identical", async () => {
    // 0xff와 0xfe는 UTF-8로 읽으면 둘 다 U+FFFD가 되므로 문자열 비교로는 변경을 놓친다.
    await writeFile(join(vaultPath, "diagram.png"), Uint8Array.from([0xff]));
    const storage = createNodeVaultStorage(vaultPath);

    await storage.exists("diagram.png");
    await writeFile(join(vaultPath, "diagram.png"), Uint8Array.from([0xfe]));

    await expect(storage.write("diagram.png", Uint8Array.from([0x00]))).rejects.toBeInstanceOf(StorageGuardError);
    expect(new Uint8Array(await readFile(join(vaultPath, "diagram.png")))).toEqual(Uint8Array.from([0xfe]));
  });

  it("keeps text read and write snapshots working for Markdown files", async () => {
    await writeFile(join(vaultPath, "page.md"), "원본\n", "utf8");
    const storage = createNodeVaultStorage(vaultPath);

    expect(await storage.read("page.md")).toBe("원본\n");
    await storage.write("page.md", "갱신\n");
    await storage.write("page.md", "다시 갱신\n");

    expect(await readFile(join(vaultPath, "page.md"), "utf8")).toBe("다시 갱신\n");
  });
});
