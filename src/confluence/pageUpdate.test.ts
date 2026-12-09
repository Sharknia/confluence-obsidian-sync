import { describe, expect, it } from "vitest";
import type { RequestUrlParam } from "obsidian";
import { fetchConfluencePageForPull } from "./pageUpdate";
import type { ConfluenceRequestResult, ConfluenceRequestTransport } from "./requestTransport";
import { DEFAULT_CONFLUENCE_SYNC_SETTINGS, type ConfluenceSyncSettings } from "../settings/defaultSettings";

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

function createSequencedTransport(responses: Array<ConfluenceRequestResult | Error>): {
  requests: RequestUrlParam[];
  transport: ConfluenceRequestTransport;
} {
  const requests: RequestUrlParam[] = [];

  return {
    requests,
    transport: (request) => {
      requests.push(request);
      const response = responses.shift();

      if (response === undefined) {
        return Promise.reject(new Error("Unexpected request"));
      }

      if (response instanceof Error) {
        return Promise.reject(response);
      }

      return Promise.resolve(response);
    }
  };
}

describe("fetchConfluencePageForPull", () => {
  it("fetches page version and storage body for current page pull", async () => {
    const { requests, transport } = createSequencedTransport([
      {
        status: 200,
        json: {
          id: "100",
          title: "Root",
          parentId: "50",
          version: { number: 4 },
          body: { storage: { value: "<p>Hello</p>" } }
        }
      }
    ]);

    const result = await fetchConfluencePageForPull(createSettings(), "100", transport);

    expect(result).toEqual({
      ok: true,
      page: {
        pageId: "100",
        title: "Root",
        parentId: "50",
        versionNumber: 4,
        bodyStorageValue: "<p>Hello</p>"
      }
    });
    expect(requests[0]?.url).toBe("https://selta.atlassian.net/wiki/api/v2/pages/100?body-format=storage");
    expect(requests[0]?.method).toBe("GET");
  });

  it("returns invalid-response when storage body is missing", async () => {
    const { transport } = createSequencedTransport([
      { status: 200, json: { id: "100", title: "Root", version: { number: 4 }, body: {} } }
    ]);

    const result = await fetchConfluencePageForPull(createSettings(), "100", transport);

    expect(result).toEqual({
      ok: false,
      reason: "invalid-response",
      message: "Confluence 페이지 storage 본문 응답 형식이 올바르지 않습니다."
    });
  });

  it.each([
    {
      status: 401,
      reason: "authentication-failed",
      message: "인증에 실패했습니다. Atlassian 이메일과 API token을 확인하세요."
    },
    {
      status: 403,
      reason: "permission-denied",
      message: "Confluence 페이지에 접근할 권한이 없습니다. 페이지 권한을 확인하세요."
    },
    {
      status: 404,
      reason: "not-found",
      message: "Confluence 페이지를 찾을 수 없습니다."
    },
    {
      status: 429,
      reason: "rate-limited",
      message: "Confluence API rate limit에 도달했습니다. 잠시 후 다시 시도하세요. HTTP 429"
    },
    {
      status: 500,
      reason: "api-error",
      message: "Confluence API 오류가 발생했습니다. HTTP 500"
    }
  ])("classifies HTTP $status as $reason", async ({ status, reason, message }) => {
    const { transport } = createSequencedTransport([{ status, json: {} }]);

    const result = await fetchConfluencePageForPull(createSettings(), "100", transport);

    expect(result).toEqual({ ok: false, reason, message });
  });

  it("returns network-error when the request fails before receiving a response", async () => {
    const { transport } = createSequencedTransport([new Error("No route to host")]);

    const result = await fetchConfluencePageForPull(createSettings(), "100", transport);

    expect(result).toEqual({
      ok: false,
      reason: "network-error",
      message: "네트워크 오류로 Confluence 페이지 본문을 조회할 수 없습니다."
    });
  });
});
