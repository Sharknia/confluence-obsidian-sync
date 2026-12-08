import { describe, expect, it } from "vitest";
import {
  MAX_ATTACHMENT_DOWNLOAD_BYTES,
  downloadConfluenceAttachment,
  fetchConfluencePageAttachments,
  type ConfluenceAttachment,
} from "./attachments";
import type { ConfluenceRequestTransport } from "./requestTransport";
import type { ConfluenceSyncSettings } from "../settings/defaultSettings";

function createSettings(): ConfluenceSyncSettings {
  return {
    confluenceBaseUrl: "https://selta.atlassian.net",
    userEmail: "owner@example.com",
    apiToken: "secret-token",
    defaultRootContentUrl: "https://selta.atlassian.net/wiki/spaces/DEV/pages/100/Root",
    defaultProjectFolder: "confluence",
    safeDeleteFolder: ".confluence-sync/trash",
    graphifyExecutablePath: "",
    graphifyTimeoutSeconds: 600,
    currentProject: null,
  };
}

function encodeText(value: string): ArrayBuffer {
  return new TextEncoder().encode(value).buffer;
}

function createAttachment(overrides: Partial<ConfluenceAttachment> = {}): ConfluenceAttachment {
  return {
    id: "att-html",
    pageId: "100",
    pageTitle: "Root",
    title: "prototype.html",
    mediaType: "text/html",
    fileSize: 42,
    downloadLink: "/wiki/download/attachments/100/prototype.html?version=3",
    versionNumber: 3,
    ...overrides,
  };
}

describe("fetchConfluencePageAttachments", () => {
  it("fetches every current attachment for a page regardless of media type", async () => {
    const requestedUrls: string[] = [];
    const requestedHeaders: Array<Record<string, string>> = [];
    const transport: ConfluenceRequestTransport = (request) => {
      requestedUrls.push(request.url);
      requestedHeaders.push(request.headers as Record<string, string>);

      return Promise.resolve({
        status: 200,
        json: {
          results: [
            {
              id: "att-html",
              status: "current",
              title: "nav-prototype_6.html",
              pageId: "100",
              mediaType: "text/html",
              fileSize: 1234,
              downloadLink: "/wiki/download/attachments/100/nav-prototype_6.html?version=2",
              version: { number: 2 },
            },
            {
              id: "att-pdf",
              status: "current",
              title: "decision.pdf",
              pageId: "100",
              mediaType: "application/pdf",
              fileSize: 99,
              downloadLink: "/wiki/download/attachments/100/decision.pdf?version=1",
              version: { number: 1 },
            },
            {
              id: "att-archived-html",
              status: "archived",
              title: "old-prototype.html",
              pageId: "100",
              mediaType: "text/html",
              fileSize: 88,
              downloadLink: "/wiki/download/attachments/100/old-prototype.html?version=1",
              version: { number: 1 },
            },
          ],
          _links: {},
        },
      });
    };

    const result = await fetchConfluencePageAttachments(createSettings(), "100", "Home Navigation", transport);

    expect(requestedUrls).toEqual([
      "https://selta.atlassian.net/wiki/api/v2/pages/100/attachments?limit=250&status=current",
    ]);
    expect(requestedHeaders).toEqual([
      {
        Accept: "application/json",
        Authorization: "Basic b3duZXJAZXhhbXBsZS5jb206c2VjcmV0LXRva2Vu",
      },
    ]);
    expect(result).toEqual({
      attachments: [
        {
          id: "att-html",
          pageId: "100",
          pageTitle: "Home Navigation",
          title: "nav-prototype_6.html",
          mediaType: "text/html",
          fileSize: 1234,
          downloadLink: "https://selta.atlassian.net/wiki/download/attachments/100/nav-prototype_6.html?version=2",
          versionNumber: 2,
        },
        {
          id: "att-pdf",
          pageId: "100",
          pageTitle: "Home Navigation",
          title: "decision.pdf",
          mediaType: "application/pdf",
          fileSize: 99,
          downloadLink: "https://selta.atlassian.net/wiki/download/attachments/100/decision.pdf?version=1",
          versionNumber: 1,
        },
      ],
      issues: [],
    });
  });

  it("resolves attachment download links against the Confluence response base", async () => {
    const transport: ConfluenceRequestTransport = () =>
      Promise.resolve({
        status: 200,
        json: {
          results: [
            {
              id: "att-html",
              status: "current",
              title: "prototype.html",
              pageId: "100",
              mediaType: "text/html",
              fileSize: 42,
              downloadLink: "/download/attachments/100/prototype.html?version=3",
              version: { number: 3 },
            },
          ],
          _links: { base: "https://selta.atlassian.net/wiki" },
        },
      });

    const result = await fetchConfluencePageAttachments(createSettings(), "100", "Root", transport);

    expect(result.attachments).toEqual([
      {
        id: "att-html",
        pageId: "100",
        pageTitle: "Root",
        title: "prototype.html",
        mediaType: "text/html",
        fileSize: 42,
        downloadLink: "https://selta.atlassian.net/wiki/download/attachments/100/prototype.html?version=3",
        versionNumber: 3,
      },
    ]);
    expect(result.issues).toEqual([]);
  });

  it("skips attachments over the 50MB limit and records a file-too-large issue", async () => {
    const transport: ConfluenceRequestTransport = () =>
      Promise.resolve({
        status: 200,
        json: {
          results: [
            {
              id: "att-limit",
              status: "current",
              title: "exact-limit.zip",
              pageId: "100",
              mediaType: "application/zip",
              fileSize: MAX_ATTACHMENT_DOWNLOAD_BYTES,
              downloadLink: "/wiki/download/attachments/100/exact-limit.zip",
              version: { number: 1 },
            },
            {
              id: "att-large",
              status: "current",
              title: "recording.mp4",
              pageId: "100",
              mediaType: "video/mp4",
              fileSize: MAX_ATTACHMENT_DOWNLOAD_BYTES + 1,
              downloadLink: "/wiki/download/attachments/100/recording.mp4",
              version: { number: 4 },
            },
          ],
          _links: {},
        },
      });

    const result = await fetchConfluencePageAttachments(createSettings(), "100", "Root", transport);

    expect(MAX_ATTACHMENT_DOWNLOAD_BYTES).toBe(50 * 1024 * 1024);
    expect(result.attachments.map((attachment) => attachment.title)).toEqual(["exact-limit.zip"]);
    expect(result.issues).toEqual([
      {
        pageId: "100",
        pageTitle: "Root",
        attachmentId: "att-large",
        attachmentTitle: "recording.mp4",
        reason: "file-too-large",
        message: `Confluence 첨부가 다운로드 상한 50MB를 넘어 저장하지 않았습니다. attachment=recording.mp4 size=${MAX_ATTACHMENT_DOWNLOAD_BYTES + 1}`,
      },
    ]);
  });

  it("follows JSON next links while fetching page attachments", async () => {
    const requestedUrls: string[] = [];
    const transport: ConfluenceRequestTransport = (request) => {
      requestedUrls.push(request.url);

      if (request.url.endsWith("cursor=next-page")) {
        return Promise.resolve({
          status: 200,
          json: {
            results: [
              {
                id: "att-second",
                status: "current",
                title: "second.html",
                pageId: "100",
                mediaType: "text/html",
                downloadLink: "/wiki/download/attachments/100/second.html",
                version: { number: 1 },
              },
            ],
            _links: {},
          },
        });
      }

      return Promise.resolve({
        status: 200,
        json: {
          results: [],
          _links: { next: "/wiki/api/v2/pages/100/attachments?cursor=next-page" },
        },
      });
    };

    const result = await fetchConfluencePageAttachments(createSettings(), "100", "Root", transport);

    expect(requestedUrls).toEqual([
      "https://selta.atlassian.net/wiki/api/v2/pages/100/attachments?limit=250&status=current",
      "https://selta.atlassian.net/wiki/api/v2/pages/100/attachments?cursor=next-page",
    ]);
    expect(result.attachments.map((attachment) => attachment.title)).toEqual(["second.html"]);
    expect(result.issues).toEqual([]);
  });

  it("records an issue when the attachments next link is malformed", async () => {
    const transport: ConfluenceRequestTransport = () =>
      Promise.resolve({
        status: 200,
        json: {
          results: [],
          _links: { next: "https://[not-a-url" },
        },
      });

    const result = await fetchConfluencePageAttachments(createSettings(), "100", "Root", transport);

    expect(result).toEqual({
      attachments: [],
      issues: [
        {
          pageId: "100",
          pageTitle: "Root",
          attachmentId: null,
          attachmentTitle: null,
          reason: "invalid-response",
          message: "Confluence 첨부 목록의 다음 페이지 링크 형식이 올바르지 않습니다.",
        },
      ],
    });
  });

  it("records an issue when attachment pagination repeats a URL", async () => {
    const requestedUrls: string[] = [];
    const transport: ConfluenceRequestTransport = (request) => {
      requestedUrls.push(request.url);

      if (requestedUrls.length > 1) {
        return Promise.reject(new Error("duplicate URL should be rejected before requesting again"));
      }

      return Promise.resolve({
        status: 200,
        json: {
          results: [],
          _links: { next: "/wiki/api/v2/pages/100/attachments?limit=250&status=current" },
        },
      });
    };

    const result = await fetchConfluencePageAttachments(createSettings(), "100", "Root", transport);

    expect(requestedUrls).toEqual([
      "https://selta.atlassian.net/wiki/api/v2/pages/100/attachments?limit=250&status=current",
    ]);
    expect(result).toEqual({
      attachments: [],
      issues: [
        {
          pageId: "100",
          pageTitle: "Root",
          attachmentId: null,
          attachmentTitle: null,
          reason: "invalid-response",
          message: "Confluence 첨부 목록의 다음 페이지 링크가 이미 처리된 URL을 가리킵니다.",
        },
      ],
    });
  });

  it("records an issue when attachment fetching returns a non-200 response", async () => {
    const transport: ConfluenceRequestTransport = () =>
      Promise.resolve({
        status: 503,
        json: { message: "Service unavailable" },
      });

    const result = await fetchConfluencePageAttachments(createSettings(), "100", "Root", transport);

    expect(result).toEqual({
      attachments: [],
      issues: [
        {
          pageId: "100",
          pageTitle: "Root",
          attachmentId: null,
          attachmentTitle: null,
          reason: "api-error",
          message: "Confluence 첨부 목록 조회 중 API 오류가 발생했습니다. HTTP 503",
        },
      ],
    });
  });

  it("records an issue when attachment fetching returns invalid JSON", async () => {
    const transport: ConfluenceRequestTransport = () =>
      Promise.resolve({
        status: 200,
        json: { results: "not-an-array" },
      });

    const result = await fetchConfluencePageAttachments(createSettings(), "100", "Root", transport);

    expect(result).toEqual({
      attachments: [],
      issues: [
        {
          pageId: "100",
          pageTitle: "Root",
          attachmentId: null,
          attachmentTitle: null,
          reason: "invalid-response",
          message: "Confluence 첨부 목록 응답 형식이 올바르지 않습니다.",
        },
      ],
    });
  });

  it("records an issue when attachment fetching fails with a network error", async () => {
    const transport: ConfluenceRequestTransport = () => Promise.reject(new Error("offline"));

    const result = await fetchConfluencePageAttachments(createSettings(), "100", "Root", transport);

    expect(result).toEqual({
      attachments: [],
      issues: [
        {
          pageId: "100",
          pageTitle: "Root",
          attachmentId: null,
          attachmentTitle: null,
          reason: "network-error",
          message: "네트워크 오류로 Confluence 첨부 목록을 조회할 수 없습니다.",
        },
      ],
    });
  });
});

describe("downloadConfluenceAttachment", () => {
  it("downloads an attachment with Confluence basic auth", async () => {
    const attachment = createAttachment();
    const requestedUrls: string[] = [];
    const requestedHeaders: Array<Record<string, string>> = [];
    const transport: ConfluenceRequestTransport = (request) => {
      requestedUrls.push(request.url);
      requestedHeaders.push(request.headers as Record<string, string>);

      return Promise.resolve({
        status: 200,
        json: null,
        text: "<html><body>Prototype</body></html>",
        arrayBuffer: encodeText("<html><body>Prototype</body></html>"),
      });
    };

    const result = await downloadConfluenceAttachment(createSettings(), attachment, transport);

    expect(requestedUrls).toEqual([
      "https://selta.atlassian.net/wiki/rest/api/content/100/child/attachment/att-html/download?version=3",
    ]);
    expect(requestedHeaders).toEqual([
      {
        Accept: "*/*",
        Authorization: "Basic b3duZXJAZXhhbXBsZS5jb206c2VjcmV0LXRva2Vu",
      },
    ]);
    expect(result).toEqual({ ok: true, bytes: new Uint8Array(encodeText("<html><body>Prototype</body></html>")) });
  });

  it("keeps binary attachment bytes without text decoding", async () => {
    const attachment = createAttachment({ title: "diagram.png", mediaType: "image/png" });
    const pngBytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0xfe, 0x00, 0x80]);
    const transport: ConfluenceRequestTransport = () =>
      Promise.resolve({
        status: 200,
        json: null,
        text: new TextDecoder().decode(pngBytes),
        arrayBuffer: pngBytes.slice().buffer,
      });

    const result = await downloadConfluenceAttachment(createSettings(), attachment, transport);

    expect(result).toEqual({ ok: true, bytes: pngBytes });
  });

  it("records an issue instead of decoding text when the download response has no byte body", async () => {
    const attachment = createAttachment();
    const transport: ConfluenceRequestTransport = () =>
      Promise.resolve({
        status: 200,
        json: null,
        text: "<html><body>Text only</body></html>",
      });

    const result = await downloadConfluenceAttachment(createSettings(), attachment, transport);

    expect(result).toEqual({
      ok: false,
      issue: {
        pageId: "100",
        pageTitle: "Root",
        attachmentId: "att-html",
        attachmentTitle: "prototype.html",
        reason: "invalid-response",
        message: "Confluence 첨부 다운로드 응답 본문이 비어 있습니다.",
      },
    });
  });

  it("records a file-too-large issue when the downloaded body exceeds the size limit", async () => {
    const attachment = createAttachment({ fileSize: null });
    const transport: ConfluenceRequestTransport = () =>
      Promise.resolve({
        status: 200,
        json: null,
        arrayBuffer: new ArrayBuffer(MAX_ATTACHMENT_DOWNLOAD_BYTES + 1),
      });

    const result = await downloadConfluenceAttachment(createSettings(), attachment, transport);

    expect(result).toEqual({
      ok: false,
      issue: {
        pageId: "100",
        pageTitle: "Root",
        attachmentId: "att-html",
        attachmentTitle: "prototype.html",
        reason: "file-too-large",
        message: `Confluence 첨부가 다운로드 상한 50MB를 넘어 저장하지 않았습니다. attachment=prototype.html size=${MAX_ATTACHMENT_DOWNLOAD_BYTES + 1}`,
      },
    });
  });

  it("records an issue when attachment download returns a non-200 response", async () => {
    const attachment = createAttachment();
    const requestedUrls: string[] = [];
    const transport: ConfluenceRequestTransport = () =>
      Promise.resolve({
        status: 404,
        json: { message: "Not found" },
      });

    const trackingTransport: ConfluenceRequestTransport = (request) => {
      requestedUrls.push(request.url);

      return transport(request);
    };

    const result = await downloadConfluenceAttachment(createSettings(), attachment, trackingTransport);

    expect(requestedUrls).toEqual([
      "https://selta.atlassian.net/wiki/rest/api/content/100/child/attachment/att-html/download?version=3",
    ]);
    expect(result).toEqual({
      ok: false,
      issue: {
        pageId: "100",
        pageTitle: "Root",
        attachmentId: "att-html",
        attachmentTitle: "prototype.html",
        reason: "api-error",
        message: "Confluence 첨부 다운로드 중 API 오류가 발생했습니다. HTTP 404 attachment=prototype.html downloadLink=/wiki/download/attachments/100/prototype.html?version=3 resolvedUrl=https://selta.atlassian.net/wiki/rest/api/content/100/child/attachment/att-html/download?version=3",
      },
    });
  });

  it("records an issue when attachment download returns no body", async () => {
    const attachment = createAttachment();
    const transport: ConfluenceRequestTransport = () =>
      Promise.resolve({
        status: 200,
        json: null,
      });

    const result = await downloadConfluenceAttachment(createSettings(), attachment, transport);

    expect(result).toEqual({
      ok: false,
      issue: {
        pageId: "100",
        pageTitle: "Root",
        attachmentId: "att-html",
        attachmentTitle: "prototype.html",
        reason: "invalid-response",
        message: "Confluence 첨부 다운로드 응답 본문이 비어 있습니다.",
      },
    });
  });

  it("records an issue when attachment download fails with a network error", async () => {
    const attachment = createAttachment();
    const transport: ConfluenceRequestTransport = () => Promise.reject(new Error("offline"));

    const result = await downloadConfluenceAttachment(createSettings(), attachment, transport);

    expect(result).toEqual({
      ok: false,
      issue: {
        pageId: "100",
        pageTitle: "Root",
        attachmentId: "att-html",
        attachmentTitle: "prototype.html",
        reason: "network-error",
        message: "네트워크 오류로 Confluence 첨부를 다운로드할 수 없습니다. attachment=prototype.html cause=offline",
      },
    });
  });

  it("downloads through the REST endpoint even when the web download link is cross-origin", async () => {
    const attachment = createAttachment({
      fileSize: null,
      downloadLink: "https://evil.example.com/prototype.html",
      versionNumber: null,
    });
    const requestedUrls: string[] = [];
    const transport: ConfluenceRequestTransport = (request) => {
      requestedUrls.push(request.url);

      return Promise.resolve({
        status: 200,
        json: null,
        arrayBuffer: encodeText("<html><body>Prototype</body></html>"),
      });
    };

    const result = await downloadConfluenceAttachment(createSettings(), attachment, transport);

    expect(requestedUrls).toEqual(["https://selta.atlassian.net/wiki/rest/api/content/100/child/attachment/att-html/download"]);
    expect(result).toEqual({ ok: true, bytes: new Uint8Array(encodeText("<html><body>Prototype</body></html>")) });
  });
});
