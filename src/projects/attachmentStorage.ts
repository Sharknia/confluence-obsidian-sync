import { storageFailureProgress, type StorageProgress } from "./storageFailure";
import type { ProjectStorageAdapter } from "./projectStorage";

export interface AttachmentFileToWrite {
  attachmentFileId: string;
  pageId: string;
  pageTitle: string;
  attachmentId: string;
  attachmentTitle: string;
  vaultPath: string;
  downloadLink: string;
  versionNumber: number | null;
  // 첨부 원본 바이트다. 텍스트로 디코딩하지 않고 그대로 저장한다.
  bytes: Uint8Array;
}

export interface WriteAttachmentFilesSuccess {
  ok: true;
  writtenFileCount: number;
}

export interface WriteAttachmentFilesFailure extends StorageProgress {
  ok: false;
  reason: "storage-error";
  message: string;
}

export type WriteAttachmentFilesResult = WriteAttachmentFilesSuccess | WriteAttachmentFilesFailure;

function buildParentFolderPaths(vaultPath: string): string[] {
  const pathSegments = vaultPath.split("/");
  const parentPathSegments = pathSegments.slice(0, -1);
  const parentFolderPaths: string[] = [];

  for (let index = 0; index < parentPathSegments.length; index += 1) {
    parentFolderPaths.push(parentPathSegments.slice(0, index + 1).join("/"));
  }

  return parentFolderPaths;
}

function isValidVaultPath(vaultPath: string): boolean {
  if (vaultPath.length === 0 || vaultPath.startsWith("/")) {
    return false;
  }

  const pathSegments = vaultPath.split("/");

  return pathSegments.every((segment) => segment.length > 0 && segment !== "." && segment !== "..");
}

async function ensureFolderExists(storage: ProjectStorageAdapter, path: string): Promise<void> {
  if (!(await storage.exists(path))) {
    await storage.mkdir(path);
  }
}

function buildStorageErrorFailure(progress = storageFailureProgress(undefined, [], null, "validate")): WriteAttachmentFilesFailure {
  return {
    ok: false,
    reason: "storage-error",
    message: "첨부 파일을 저장할 수 없습니다.",
    ...progress
  };
}

export async function writeAttachmentFiles(
  storage: ProjectStorageAdapter,
  files: AttachmentFileToWrite[]
): Promise<WriteAttachmentFilesResult> {
  const ensuredFolderPaths = new Set<string>();
  const completedPaths: string[] = [];
  let failedPath: string | null = null;
  let stage = "mkdir";

  try {
    if (files.some((file) => !isValidVaultPath(file.vaultPath))) {
      return buildStorageErrorFailure();
    }

    for (const file of files) {
      failedPath = file.vaultPath;
      stage = "mkdir";
      for (const parentFolderPath of buildParentFolderPaths(file.vaultPath)) {
        if (ensuredFolderPaths.has(parentFolderPath)) {
          continue;
        }

        // 상위 폴더는 한 호출 안에서 한 번만 확인해 중복 생성을 피한다.
        await ensureFolderExists(storage, parentFolderPath);
        ensuredFolderPaths.add(parentFolderPath);
      }

      stage = "write";
      await storage.write(file.vaultPath, file.bytes);
      completedPaths.push(file.vaultPath);
    }

    return {
      ok: true,
      writtenFileCount: files.length
    };
  } catch (error) {
    return buildStorageErrorFailure(storageFailureProgress(error, completedPaths, failedPath, stage));
  }
}
