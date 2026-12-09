import type { RequestUrlParam } from "obsidian";
import {
  classifyConfluenceHttpFailure,
  createConfluenceNetworkFailure,
  type ConfluenceApiFailureReason
} from "./apiFailure";
import { buildBasicAuthorizationHeader, buildConfluenceApiUrl } from "./authentication";
import type { ConfluenceRequestResult, ConfluenceRequestTransport } from "./requestTransport";
import type { ConfluenceSyncSettings } from "../settings/defaultSettings";

export type ConfluencePageFailureReason = ConfluenceApiFailureReason;

export interface ConfluencePageFailure {
  ok: false;
  reason: ConfluencePageFailureReason;
  message: string;
}

export interface ConfluencePageForPull {
  pageId: string;
  title: string;
  parentId: string | null;
  versionNumber: number;
  bodyStorageValue: string;
}

export type ConfluencePagePullResult =
  | {
      ok: true;
      page: ConfluencePageForPull;
    }
  | ConfluencePageFailure;

interface PageForPullApiResponse {
  id: string;
  title: string;
  parentId?: string | null;
  version: {
    number: number;
  };
  body: {
    storage: {
      value: string;
    };
  };
}

function createAuthorizationHeader(settings: ConfluenceSyncSettings): string {
  return buildBasicAuthorizationHeader(settings.userEmail, settings.apiToken);
}

function createPageForPullRequest(settings: ConfluenceSyncSettings, pageId: string): RequestUrlParam {
  return {
    url: `${buildConfluenceApiUrl(
      settings.confluenceBaseUrl,
      `/wiki/api/v2/pages/${encodeURIComponent(pageId)}`
    )}?body-format=storage`,
    method: "GET",
    headers: {
      Accept: "application/json",
      Authorization: createAuthorizationHeader(settings)
    }
  };
}

function buildFailure(
  reason: ConfluencePageFailureReason,
  message: string
): ConfluencePageFailure {
  return { ok: false, reason, message };
}

function classifyPageReadHttpFailure(status: number): ConfluencePageFailure {
  const failure = classifyConfluenceHttpFailure(status, {
    notFoundMessage: "Confluence 페이지를 찾을 수 없습니다."
  });

  return buildFailure(failure.reason, failure.message);
}

async function requestConfluence(
  transport: ConfluenceRequestTransport,
  request: RequestUrlParam,
  networkErrorMessage: string
): Promise<ConfluenceRequestResult | ConfluencePageFailure> {
  try {
    return await transport(request);
  } catch {
    const failure = createConfluenceNetworkFailure(networkErrorMessage);

    return buildFailure(failure.reason, failure.message);
  }
}

function isPageFailure(value: ConfluenceRequestResult | ConfluencePageFailure): value is ConfluencePageFailure {
  return "ok" in value && value.ok === false;
}

function isPageForPullApiResponse(value: unknown): value is PageForPullApiResponse {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const response = value as {
    id?: unknown;
    title?: unknown;
    parentId?: unknown;
    version?: {
      number?: unknown;
    } | null;
    body?: {
      storage?: {
        value?: unknown;
      } | null;
    } | null;
  };

  return (
    typeof response.id === "string" &&
    response.id.length > 0 &&
    typeof response.title === "string" &&
    response.title.length > 0 &&
    (response.parentId === undefined || response.parentId === null || typeof response.parentId === "string") &&
    typeof response.version === "object" &&
    response.version !== null &&
    typeof response.version.number === "number" &&
    Number.isInteger(response.version.number) &&
    response.version.number > 0 &&
    typeof response.body === "object" &&
    response.body !== null &&
    typeof response.body.storage === "object" &&
    response.body.storage !== null &&
    typeof response.body.storage.value === "string"
  );
}

function parsePageForPullResponse(json: unknown): ConfluencePagePullResult {
  if (!isPageForPullApiResponse(json)) {
    return buildFailure("invalid-response", "Confluence 페이지 storage 본문 응답 형식이 올바르지 않습니다.");
  }

  return {
    ok: true,
    page: {
      pageId: json.id,
      title: json.title,
      parentId: json.parentId ?? null,
      versionNumber: json.version.number,
      bodyStorageValue: json.body.storage.value
    }
  };
}

export async function fetchConfluencePageForPull(
  settings: ConfluenceSyncSettings,
  pageId: string,
  transport: ConfluenceRequestTransport
): Promise<ConfluencePagePullResult> {
  const response = await requestConfluence(
    transport,
    createPageForPullRequest(settings, pageId),
    "네트워크 오류로 Confluence 페이지 본문을 조회할 수 없습니다."
  );

  if (isPageFailure(response)) {
    return response;
  }

  if (response.status !== 200) {
    return classifyPageReadHttpFailure(response.status);
  }

  return parsePageForPullResponse(response.json);
}
