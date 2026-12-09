import { describe, expect, it, vi } from "vitest";
import { calculateMarkdownBodyHash } from "../projects/pageMarkdown";
import type { ProjectStorageAdapter } from "../projects/projectStorage";
import { DEFAULT_CONFLUENCE_SYNC_SETTINGS, type ConfluenceSyncSettings } from "../settings/defaultSettings";
import { runPullCurrentPageCommand, type PullCurrentPageFetcher } from "./pullCurrentPageCommand";

interface StorageMock extends ProjectStorageAdapter {
  files: Map<string, string>;
  writes: Array<{ path: string; data: string }>;
}

function createSettings(overrides: Partial<ConfluenceSyncSettings> = {}): ConfluenceSyncSettings {
  return {
    ...DEFAULT_CONFLUENCE_SYNC_SETTINGS,
    confluenceBaseUrl: "https://selta.atlassian.net",
    userEmail: "owner@example.com",
    apiToken: "secret-token",
    defaultProjectFolder: "confluence",
    safeDeleteFolder: ".confluence-sync/trash",
    currentProject: null,
    ...overrides
  };
}

function createStorage(initialFiles: Record<string, string>): StorageMock {
  const files = new Map(Object.entries(initialFiles));
  const writes: Array<{ path: string; data: string }> = [];

  return {
    files,
    writes,
    exists: (path) => Promise.resolve(files.has(path)),
    mkdir: () => Promise.resolve(),
    read: (path) => {
      const content = files.get(path);
      return content === undefined ? Promise.reject(new Error("missing file")) : Promise.resolve(content);
    },
    write: (path, data) => {
      // 이 명령은 Markdown 텍스트만 쓰므로 가짜 저장소도 문자열로 보관한다.
      const text = typeof data === "string" ? data : new TextDecoder().decode(data);
      writes.push({ path, data: text });
      files.set(path, text);
      return Promise.resolve();
    },
    list: () => Promise.resolve({ files: [], folders: [] }),
    rename: () => Promise.resolve()
  };
}

function createLocalMarkdown(bodyMarkdown = "Hello\n"): string {
  return `---
confluencePageId: "100"
confluenceTitle: "Root"
confluenceVersion: 3
confluenceSourceUrl: "https://selta.atlassian.net/wiki/spaces/SPACE/pages/100/Root"
confluenceParentId: null
confluenceContentHash: "${calculateMarkdownBodyHash(bodyMarkdown)}"
---

${bodyMarkdown}`;
}

describe("runPullCurrentPageCommand", () => {
  it("requires Confluence connection settings", async () => {
    const notices: string[] = [];
    const storage = createStorage({ "confluence/Root/Root.md": createLocalMarkdown() });

    await runPullCurrentPageCommand({
      settings: createSettings({ apiToken: "" }),
      storage,
      getActiveMarkdownFile: () => ({ path: "confluence/Root/Root.md" }),
      showNotice: (message) => notices.push(message)
    });

    expect(notices).toEqual(["Pull Current Page 실행 전에 Confluence 연결 설정이 필요합니다: apiToken"]);
    expect(storage.writes).toEqual([]);
  });

  it("requires an active markdown file", async () => {
    const notices: string[] = [];
    const storage = createStorage({ "confluence/Root/Root.md": createLocalMarkdown() });

    await runPullCurrentPageCommand({
      settings: createSettings(),
      storage,
      getActiveMarkdownFile: () => null,
      showNotice: (message) => notices.push(message)
    });

    expect(notices).toEqual(["현재 열린 Markdown 파일이 없습니다."]);
    expect(storage.writes).toEqual([]);
  });

  it("blocks pull when metadata is missing", async () => {
    const notices: string[] = [];

    await runPullCurrentPageCommand({
      settings: createSettings(),
      storage: createStorage({ "notes/Note.md": "---\ntitle: Note\n---\n\nBody\n" }),
      getActiveMarkdownFile: () => ({ path: "notes/Note.md" }),
      showNotice: (message) => notices.push(message)
    });

    expect(notices).toEqual(["Confluence metadata가 있는 Markdown 파일만 Pull할 수 있습니다."]);
  });

  it("blocks pull when version or content hash is missing", async () => {
    const notices: string[] = [];

    await runPullCurrentPageCommand({
      settings: createSettings(),
      storage: createStorage({ "confluence/Root/Root.md": '---\nconfluencePageId: "100"\n---\n\nBody\n' }),
      getActiveMarkdownFile: () => ({ path: "confluence/Root/Root.md" }),
      showNotice: (message) => notices.push(message)
    });

    expect(notices).toEqual([
      "confluenceVersion과 confluenceContentHash가 있어야 Pull Current Page를 실행할 수 있습니다."
    ]);
  });

  it("overwrites current file without backup when local body is unchanged", async () => {
    const notices: string[] = [];
    const storage = createStorage({ "confluence/Root/Root.md": createLocalMarkdown("Hello\n") });
    const fetchPage: PullCurrentPageFetcher = () =>
      Promise.resolve({
        ok: true,
        page: {
          pageId: "100",
          title: "Root",
          parentId: null,
          versionNumber: 4,
          bodyStorageValue: "<p>Remote</p>"
        }
      });

    await runPullCurrentPageCommand({
      settings: createSettings(),
      storage,
      getActiveMarkdownFile: () => ({ path: "confluence/Root/Root.md" }),
      fetchPage,
      showNotice: (message) => notices.push(message)
    });

    expect(storage.writes.map((write) => write.path)).toEqual(["confluence/Root/Root.md"]);
    expect(storage.files.get("confluence/Root/Root.md")).toContain("confluenceVersion: 4");
    expect(storage.files.get("confluence/Root/Root.md")).toContain("Remote\n");
    expect(notices).toEqual(["Pull Current Page 완료: Confluence version 4, 백업 없음"]);
  });

  it("links reference sync blocks to the source page with the configured Confluence base URL", async () => {
    const storage = createStorage({ "confluence/Root/Root.md": createLocalMarkdown("Hello\n") });
    const fetchPage: PullCurrentPageFetcher = () =>
      Promise.resolve({
        ok: true,
        page: {
          pageId: "100",
          title: "Root",
          parentId: null,
          versionNumber: 4,
          bodyStorageValue:
            '<ac:adf-extension><ac:adf-node type="sync-block"><ac:adf-attribute key="resource-id">confluence-page/23068711/c6c7cb9e</ac:adf-attribute></ac:adf-node></ac:adf-extension>'
        }
      });

    await runPullCurrentPageCommand({
      settings: createSettings(),
      storage,
      getActiveMarkdownFile: () => ({ path: "confluence/Root/Root.md" }),
      fetchPage,
      showNotice: () => undefined
    });

    expect(storage.files.get("confluence/Root/Root.md")).toContain(
      "[원본 페이지](https://selta.atlassian.net/wiki/pages/viewpage.action?pageId=23068711)"
    );
  });

  it("leaves attachment image notices and reports conversion warnings in the completion notice", async () => {
    const notices: string[] = [];
    const storage = createStorage({ "confluence/Root/Root.md": createLocalMarkdown("Hello\n") });
    const fetchPage: PullCurrentPageFetcher = () =>
      Promise.resolve({
        ok: true,
        page: {
          pageId: "100",
          title: "Root",
          parentId: null,
          versionNumber: 4,
          bodyStorageValue: '<ac:image><ri:attachment ri:filename="diagram.png" /></ac:image>'
        }
      });

    await runPullCurrentPageCommand({
      settings: createSettings(),
      storage,
      getActiveMarkdownFile: () => ({ path: "confluence/Root/Root.md" }),
      fetchPage,
      showNotice: (message) => notices.push(message)
    });

    expect(storage.files.get("confluence/Root/Root.md")).toContain("> [!note] Confluence attachment image: diagram.png");
    expect(notices).toEqual(["Pull Current Page 완료: Confluence version 4, 백업 없음, 변환 경고 1개"]);
  });

  it("creates detached backup before overwrite when local body changed", async () => {
    const notices: string[] = [];
    const storage = createStorage({
      "confluence/Root/Root.md": `---
confluencePageId: "100"
confluenceTitle: "Root"
confluenceVersion: 3
confluenceSourceUrl: "https://selta.atlassian.net/wiki/spaces/SPACE/pages/100/Root"
confluenceParentId: null
confluenceContentHash: "${calculateMarkdownBodyHash("Original remote\n")}"
---

Local draft
`
    });

    await runPullCurrentPageCommand({
      settings: createSettings(),
      storage,
      getActiveMarkdownFile: () => ({ path: "confluence/Root/Root.md" }),
      fetchPage: () =>
        Promise.resolve({
          ok: true,
          page: {
            pageId: "100",
            title: "Root",
            parentId: null,
            versionNumber: 4,
            bodyStorageValue: "<p>Remote</p>"
          }
        }),
      now: () => new Date("2026-04-29T10:11:12.000Z"),
      showNotice: (message) => notices.push(message)
    });

    expect(storage.writes.map((write) => write.path)).toEqual([
      "confluence/Root/Root.local-backup-2026-04-29T10-11-12-000Z.md",
      "confluence/Root/Root.md"
    ]);
    expect(storage.files.get("confluence/Root/Root.local-backup-2026-04-29T10-11-12-000Z.md")).toContain(
      "Confluence 연결이 해제된 백업본"
    );
    expect(storage.files.get("confluence/Root/Root.local-backup-2026-04-29T10-11-12-000Z.md")).not.toContain(
      "confluencePageId"
    );
    expect(notices).toEqual([
      "Pull Current Page 완료: Confluence version 4, 백업 생성 confluence/Root/Root.local-backup-2026-04-29T10-11-12-000Z.md"
    ]);
  });

  it("requires explicit confirmation before backing up and overwriting local changes", async () => {
    const notices: string[] = [];
    const storage = createStorage({
      "confluence/Root/Root.md": `---
confluencePageId: "100"
confluenceVersion: 3
confluenceContentHash: "${calculateMarkdownBodyHash("Original remote\n")}"
---

Local draft
`
    });

    await runPullCurrentPageCommand({
      settings: createSettings(),
      storage,
      getActiveMarkdownFile: () => ({ path: "confluence/Root/Root.md" }),
      fetchPage: () =>
        Promise.resolve({
          ok: true,
          page: {
            pageId: "100",
            title: "Root",
            parentId: null,
            versionNumber: 4,
            bodyStorageValue: "<p>Remote</p>"
          }
        }),
      confirmOverwriteLocalChanges: (message) => {
        expect(message).toBe(
          "현재 파일에 로컬 수정사항이 있습니다. 연결이 해제된 백업본을 만든 뒤 현재 파일을 원격 본문으로 덮어씁니다.\n\n파일: confluence/Root/Root.md\npageId: 100\n원격 version: 4\n\n계속하시겠습니까?"
        );
        return false;
      },
      showNotice: (message) => notices.push(message)
    });

    expect(storage.writes).toEqual([]);
    expect(notices).toEqual(["Pull Current Page를 취소했습니다."]);
  });

  it("shows remote API failure message", async () => {
    const notices: string[] = [];

    await runPullCurrentPageCommand({
      settings: createSettings(),
      storage: createStorage({ "confluence/Root/Root.md": createLocalMarkdown() }),
      getActiveMarkdownFile: () => ({ path: "confluence/Root/Root.md" }),
      fetchPage: () =>
        Promise.resolve({ ok: false, reason: "not-found", message: "Confluence 페이지를 찾을 수 없습니다." }),
      showNotice: (message) => notices.push(message)
    });

    expect(notices).toEqual(["Confluence 페이지를 찾을 수 없습니다."]);
  });

  it("shows storage failure when backup write fails", async () => {
    const notices: string[] = [];
    const storage = createStorage({
      "confluence/Root/Root.md": `---
confluencePageId: "100"
confluenceVersion: 3
confluenceContentHash: "${calculateMarkdownBodyHash("Original remote\n")}"
---

Local draft
`
    });
    const write = vi.fn(() => Promise.reject(new Error("disk full")));
    storage.write = write;

    await runPullCurrentPageCommand({
      settings: createSettings(),
      storage,
      getActiveMarkdownFile: () => ({ path: "confluence/Root/Root.md" }),
      fetchPage: () =>
        Promise.resolve({
          ok: true,
          page: {
            pageId: "100",
            title: "Root",
            parentId: null,
            versionNumber: 4,
            bodyStorageValue: "<p>Remote</p>"
          }
        }),
      now: () => new Date("2026-04-29T10:11:12.000Z"),
      showNotice: (message) => notices.push(message)
    });

    expect(write).toHaveBeenCalledOnce();
    expect(notices).toEqual(["Pull Current Page 결과를 로컬 파일에 적용할 수 없습니다."]);
  });

  it("shows storage failure when current file write fails", async () => {
    const notices: string[] = [];
    const storage = createStorage({ "confluence/Root/Root.md": createLocalMarkdown() });
    storage.write = vi.fn(() => Promise.reject(new Error("disk full")));

    await runPullCurrentPageCommand({
      settings: createSettings(),
      storage,
      getActiveMarkdownFile: () => ({ path: "confluence/Root/Root.md" }),
      fetchPage: () =>
        Promise.resolve({
          ok: true,
          page: {
            pageId: "100",
            title: "Root",
            parentId: null,
            versionNumber: 4,
            bodyStorageValue: "<p>Remote</p>"
          }
        }),
      showNotice: (message) => notices.push(message)
    });

    expect(notices).toEqual(["Pull Current Page 결과를 로컬 파일에 적용할 수 없습니다."]);
  });
});
