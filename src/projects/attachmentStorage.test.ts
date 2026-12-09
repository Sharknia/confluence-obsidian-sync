import { describe, expect, it } from "vitest";
import { writeAttachmentFiles, type AttachmentFileToWrite } from "./attachmentStorage";
import type { ProjectStorageAdapter } from "./projectStorage";

interface StorageMock extends ProjectStorageAdapter {
  checkedFolders: string[];
  createdFolders: string[];
  writtenFiles: Array<{ path: string; data: string | Uint8Array }>;
}

function createStorageMock(initialExistingFolders: string[] = []): StorageMock {
  const checkedFolders: string[] = [];
  const createdFolders: string[] = [];
  const writtenFiles: Array<{ path: string; data: string | Uint8Array }> = [];
  const existingFolders = new Set<string>(initialExistingFolders);

  return {
    checkedFolders,
    createdFolders,
    writtenFiles,
    exists: (path) => {
      checkedFolders.push(path);
      return Promise.resolve(existingFolders.has(path));
    },
    mkdir: (path) => {
      existingFolders.add(path);
      createdFolders.push(path);
      return Promise.resolve();
    },
    read: () => Promise.resolve(""),
    write: (path, data) => {
      writtenFiles.push({ path, data });
      return Promise.resolve();
    },
    list: () => Promise.resolve({ files: [], folders: [] }),
    rename: () => Promise.resolve(),
  };
}

function encodeBytes(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

describe("writeAttachmentFiles", () => {
  it("writes non-HTML binary attachment bytes without conversion", async () => {
    const storage = createStorageMock();
    const pdfBytes = Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0xff, 0x00, 0xfe]);

    const result = await writeAttachmentFiles(storage, [
      {
        attachmentFileId: "att-pdf::0",
        versionNumber: 1,
        pageId: "100",
        pageTitle: "Root",
        attachmentId: "att-pdf",
        attachmentTitle: "decision.pdf",
        vaultPath: "confluence/Root/Root.assets/decision.pdf",
        downloadLink: "/wiki/download/attachments/100/decision.pdf",
        bytes: pdfBytes,
      },
    ]);

    expect(result).toEqual({ ok: true, writtenFileCount: 1 });
    expect(storage.writtenFiles).toEqual([{ path: "confluence/Root/Root.assets/decision.pdf", data: pdfBytes }]);
  });

  it("creates parent folders and writes attachment bytes as they are", async () => {
    const storage = createStorageMock();
    const files: AttachmentFileToWrite[] = [
      {
        attachmentFileId: "att-1::0",
        versionNumber: 1,
        pageId: "100",
        pageTitle: "Root",
        attachmentId: "att-1",
        attachmentTitle: "prototype.html",
        vaultPath: "confluence/Root/Root.assets/prototype.html",
        downloadLink: "/wiki/download/attachments/100/prototype.html",
        bytes: encodeBytes("<html><body>Prototype</body></html>"),
      },
    ];

    const result = await writeAttachmentFiles(storage, files);

    expect(result).toEqual({ ok: true, writtenFileCount: 1 });
    expect(storage.createdFolders).toEqual(["confluence", "confluence/Root", "confluence/Root/Root.assets"]);
    expect(storage.writtenFiles).toEqual([
      {
        path: "confluence/Root/Root.assets/prototype.html",
        data: encodeBytes("<html><body>Prototype</body></html>"),
      },
    ]);
  });

  it("returns a storage error result when writing fails", async () => {
    const files: AttachmentFileToWrite[] = [
      {
        attachmentFileId: "att-1::0",
        versionNumber: 1,
        pageId: "100",
        pageTitle: "Root",
        attachmentId: "att-1",
        attachmentTitle: "prototype.html",
        vaultPath: "confluence/Root/Root.assets/prototype.html",
        downloadLink: "/wiki/download/attachments/100/prototype.html",
        bytes: encodeBytes("<html></html>"),
      },
    ];
    const storage: ProjectStorageAdapter = {
      exists: () => Promise.resolve(false),
      mkdir: () => Promise.resolve(),
      read: () => Promise.resolve(""),
      write: () => Promise.reject(new Error("disk full")),
      list: () => Promise.resolve({ files: [], folders: [] }),
      rename: () => Promise.resolve(),
    };

    await expect(writeAttachmentFiles(storage, files)).resolves.toEqual({
      ok: false,
      reason: "storage-error",
      message: "첨부 파일을 저장할 수 없습니다.",
      writtenFileCount: 0, completedPaths: [], failedPath: "confluence/Root/Root.assets/prototype.html", failedStage: "write", outcomeUnknown: true,
    });
  });

  it("returns a storage error result for invalid vault paths", async () => {
    const invalidVaultPaths = ["", "/a/b.html", "a//b.html", "a/./b.html", "a/../b.html"];

    for (const vaultPath of invalidVaultPaths) {
      const storage = createStorageMock();
      const files: AttachmentFileToWrite[] = [
        {
          attachmentFileId: "att-1::0",
          versionNumber: 1,
          pageId: "100",
          pageTitle: "Root",
          attachmentId: "att-1",
          attachmentTitle: "prototype.html",
          vaultPath,
          downloadLink: "/wiki/download/attachments/100/prototype.html",
          bytes: encodeBytes("<html></html>"),
        },
      ];

      await expect(writeAttachmentFiles(storage, files)).resolves.toEqual({
        ok: false,
        reason: "storage-error",
        message: "첨부 파일을 저장할 수 없습니다.",
        writtenFileCount: 0, completedPaths: [], failedPath: null, failedStage: "validate", outcomeUnknown: false,
      });
      expect(storage.checkedFolders).toEqual([]);
      expect(storage.createdFolders).toEqual([]);
      expect(storage.writtenFiles).toEqual([]);
    }
  });

  it("checks and creates each parent folder only once in the same call", async () => {
    const storage = createStorageMock();
    const files: AttachmentFileToWrite[] = [
      {
        attachmentFileId: "att-1::0",
        versionNumber: 1,
        pageId: "100",
        pageTitle: "Root",
        attachmentId: "att-1",
        attachmentTitle: "prototype.html",
        vaultPath: "confluence/Root/Root.assets/prototype.html",
        downloadLink: "/wiki/download/attachments/100/prototype.html",
        bytes: encodeBytes("<html>Prototype</html>"),
      },
      {
        attachmentFileId: "att-2::0",
        versionNumber: 1,
        pageId: "100",
        pageTitle: "Root",
        attachmentId: "att-2",
        attachmentTitle: "summary.html",
        vaultPath: "confluence/Root/Root.assets/summary.html",
        downloadLink: "/wiki/download/attachments/100/summary.html",
        bytes: encodeBytes("<html>Summary</html>"),
      },
    ];

    await expect(writeAttachmentFiles(storage, files)).resolves.toEqual({ ok: true, writtenFileCount: 2 });
    expect(storage.checkedFolders).toEqual(["confluence", "confluence/Root", "confluence/Root/Root.assets"]);
    expect(storage.createdFolders).toEqual(["confluence", "confluence/Root", "confluence/Root/Root.assets"]);
    expect(storage.writtenFiles).toEqual([
      {
        path: "confluence/Root/Root.assets/prototype.html",
        data: encodeBytes("<html>Prototype</html>"),
      },
      {
        path: "confluence/Root/Root.assets/summary.html",
        data: encodeBytes("<html>Summary</html>"),
      },
    ]);
  });

  it("does not create parent folders that already exist", async () => {
    const storage = createStorageMock(["confluence", "confluence/Root"]);
    const files: AttachmentFileToWrite[] = [
      {
        attachmentFileId: "att-1::0",
        versionNumber: 1,
        pageId: "100",
        pageTitle: "Root",
        attachmentId: "att-1",
        attachmentTitle: "prototype.html",
        vaultPath: "confluence/Root/Root.assets/prototype.html",
        downloadLink: "/wiki/download/attachments/100/prototype.html",
        bytes: encodeBytes("<html></html>"),
      },
    ];

    await expect(writeAttachmentFiles(storage, files)).resolves.toEqual({ ok: true, writtenFileCount: 1 });
    expect(storage.checkedFolders).toEqual(["confluence", "confluence/Root", "confluence/Root/Root.assets"]);
    expect(storage.createdFolders).toEqual(["confluence/Root/Root.assets"]);
  });
});
