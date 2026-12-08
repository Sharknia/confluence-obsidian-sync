import { buildBasicAuthorizationHeader, buildConfluenceApiUrl, getConfluenceApiBaseUrl } from "./authentication";
import type { ConfluenceSyncSettings } from "../settings/defaultSettings";
import type { ConfluenceRequestResult, ConfluenceRequestTransport } from "./requestTransport";

const ATTACHMENTS_PAGE_LIMIT = 250;

// 첨부 1개당 받을 수 있는 최대 크기다. 넘는 첨부는 받지 않고 Pull 리포트에 경고로 남긴다.
export const MAX_ATTACHMENT_DOWNLOAD_BYTES = 50 * 1024 * 1024;
const MAX_ATTACHMENT_DOWNLOAD_LABEL = "50MB";

export type ConfluenceAttachmentIssueReason =
  | "network-error"
  | "api-error"
  | "invalid-response"
  | "invalid-download-link"
  | "file-too-large";

export interface ConfluenceAttachmentIssue {
  pageId: string;
  pageTitle: string;
  attachmentId: string | null;
  attachmentTitle: string | null;
  reason: ConfluenceAttachmentIssueReason;
  message: string;
}

export interface ConfluenceAttachment {
  id: string;
  pageId: string;
  pageTitle: string;
  title: string;
  mediaType: string | null;
  fileSize: number | null;
  downloadLink: string;
  versionNumber: number | null;
}

export interface FetchConfluencePageAttachmentsResult {
  attachments: ConfluenceAttachment[];
  issues: ConfluenceAttachmentIssue[];
}

export type DownloadConfluenceAttachmentResult =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; issue: ConfluenceAttachmentIssue };

interface AttachmentsApiResponse {
  results?: unknown;
  _links?: {
    next?: unknown;
    base?: unknown;
  } | null;
}

interface AttachmentApiResult {
  id?: unknown;
  status?: unknown;
  title?: unknown;
  pageId?: unknown;
  mediaType?: unknown;
  fileSize?: unknown;
  downloadLink?: unknown;
  version?: {
    number?: unknown;
  } | null;
}

export async function fetchConfluencePageAttachments(
  settings: ConfluenceSyncSettings,
  pageId: string,
  pageTitle: string,
  transport: ConfluenceRequestTransport
): Promise<FetchConfluencePageAttachmentsResult> {
  const attachments: ConfluenceAttachment[] = [];
  const issues: ConfluenceAttachmentIssue[] = [];
  const requestedUrls = new Set<string>();
  const initialSearchParams = new URLSearchParams({
    limit: String(ATTACHMENTS_PAGE_LIMIT),
    status: "current"
  });
  let nextUrl: string | null = buildConfluenceApiUrl(
    settings.confluenceBaseUrl,
    `/wiki/api/v2/pages/${encodeURIComponent(pageId)}/attachments?${initialSearchParams.toString()}`
  );

  while (nextUrl !== null) {
    requestedUrls.add(nextUrl);

    const response = await requestConfluence(transport, {
      url: nextUrl,
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: buildBasicAuthorizationHeader(settings.userEmail, settings.apiToken)
      }
    });

    if (response instanceof Error) {
      issues.push(createIssue(pageId, pageTitle, null, null, "network-error", "네트워크 오류로 Confluence 첨부 목록을 조회할 수 없습니다."));
      break;
    }

    if (response.status !== 200) {
      issues.push(createIssue(pageId, pageTitle, null, null, "api-error", `Confluence 첨부 목록 조회 중 API 오류가 발생했습니다. HTTP ${response.status}`));
      break;
    }

    if (!isAttachmentsApiResponse(response.json) || !Array.isArray(response.json.results)) {
      issues.push(createIssue(pageId, pageTitle, null, null, "invalid-response", "Confluence 첨부 목록 응답 형식이 올바르지 않습니다."));
      break;
    }

    const responseBaseUrl = readBaseLink(response.json) ?? settings.confluenceBaseUrl;

    for (const rawAttachment of response.json.results) {
      const attachment = toAttachment(rawAttachment, pageTitle, responseBaseUrl);

      if (attachment === null) {
        continue;
      }

      // 목록의 크기가 상한을 넘으면 다운로드 요청 자체를 보내지 않는다.
      if (attachment.fileSize !== null && attachment.fileSize > MAX_ATTACHMENT_DOWNLOAD_BYTES) {
        issues.push(createFileTooLargeIssue(attachment, attachment.fileSize));
        continue;
      }

      attachments.push(attachment);
    }

    const rawNextLink = readNextLink(response.json);

    if (rawNextLink === null) {
      nextUrl = null;
      continue;
    }

    const resolvedNextUrl = resolveSameOriginUrl(settings.confluenceBaseUrl, rawNextLink);

    if (resolvedNextUrl === null) {
      issues.push(createIssue(pageId, pageTitle, null, null, "invalid-response", "Confluence 첨부 목록의 다음 페이지 링크 형식이 올바르지 않습니다."));
      break;
    }

    if (requestedUrls.has(resolvedNextUrl)) {
      issues.push(createIssue(pageId, pageTitle, null, null, "invalid-response", "Confluence 첨부 목록의 다음 페이지 링크가 이미 처리된 URL을 가리킵니다."));
      break;
    }

    nextUrl = resolvedNextUrl;
  }

  return { attachments, issues };
}

export async function downloadConfluenceAttachment(
  settings: ConfluenceSyncSettings,
  attachment: ConfluenceAttachment,
  transport: ConfluenceRequestTransport
): Promise<DownloadConfluenceAttachmentResult> {
  const downloadUrl = buildAttachmentRestDownloadUrl(settings.confluenceBaseUrl, attachment);

  if (downloadUrl === null) {
    return {
      ok: false,
      issue: createAttachmentIssue(
        attachment,
        "invalid-download-link",
        "Confluence 첨부 다운로드 링크가 base URL과 다른 origin을 가리킵니다."
      )
    };
  }

  const response = await requestConfluence(transport, {
    url: downloadUrl,
    method: "GET",
    headers: {
      Accept: "*/*",
      Authorization: buildBasicAuthorizationHeader(settings.userEmail, settings.apiToken)
    }
  });

  if (response instanceof Error) {
    return {
      ok: false,
      issue: createAttachmentIssue(
        attachment,
        "network-error",
        `네트워크 오류로 Confluence 첨부를 다운로드할 수 없습니다. attachment=${attachment.title} cause=${response.message}`
      )
    };
  }

  if (response.status !== 200) {
    return {
      ok: false,
      issue: createAttachmentIssue(
        attachment,
        "api-error",
        `Confluence 첨부 다운로드 중 API 오류가 발생했습니다. HTTP ${response.status} attachment=${attachment.title} downloadLink=${attachment.downloadLink} resolvedUrl=${downloadUrl}`
      )
    };
  }

  const bytes = readResponseBytes(response);

  if (bytes === null) {
    return {
      ok: false,
      issue: createAttachmentIssue(attachment, "invalid-response", "Confluence 첨부 다운로드 응답 본문이 비어 있습니다.")
    };
  }

  // 목록에 크기가 없던 첨부도 저장 전에 같은 상한을 적용한다.
  if (bytes.byteLength > MAX_ATTACHMENT_DOWNLOAD_BYTES) {
    return { ok: false, issue: createFileTooLargeIssue(attachment, bytes.byteLength) };
  }

  return { ok: true, bytes };
}

async function requestConfluence(
  transport: ConfluenceRequestTransport,
  request: Parameters<ConfluenceRequestTransport>[0]
): Promise<ConfluenceRequestResult | Error> {
  try {
    return await transport(request);
  } catch (error) {
    return error instanceof Error ? error : new Error("Confluence request failed");
  }
}

function toAttachment(rawAttachment: unknown, pageTitle: string, responseBaseUrl: string): ConfluenceAttachment | null {
  if (!isAttachmentApiResult(rawAttachment)) {
    return null;
  }

  if (rawAttachment.status !== "current") {
    return null;
  }

  const resolvedDownloadLink = resolveConfluenceContextUrl(responseBaseUrl, rawAttachment.downloadLink);

  if (resolvedDownloadLink === null) {
    return null;
  }

  return {
    id: rawAttachment.id,
    pageId: rawAttachment.pageId,
    pageTitle,
    title: rawAttachment.title,
    mediaType: rawAttachment.mediaType,
    fileSize: rawAttachment.fileSize,
    downloadLink: resolvedDownloadLink,
    versionNumber: rawAttachment.version?.number ?? null
  };
}

function isAttachmentApiResult(value: unknown): value is {
  id: string;
  status: string;
  title: string;
  pageId: string;
  mediaType: string | null;
  fileSize: number | null;
  downloadLink: string;
  version?: {
    number?: number;
  } | null;
} {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }

  const attachment = value as AttachmentApiResult;
  const mediaType = attachment.mediaType ?? null;
  const fileSize = attachment.fileSize ?? null;
  const versionNumber = attachment.version?.number ?? null;

  if (
    typeof attachment.id !== "string" ||
    typeof attachment.status !== "string" ||
    typeof attachment.title !== "string" ||
    typeof attachment.pageId !== "string" ||
    typeof attachment.downloadLink !== "string"
  ) {
    return false;
  }

  if (mediaType !== null && typeof mediaType !== "string") {
    return false;
  }

  if (fileSize !== null && typeof fileSize !== "number") {
    return false;
  }

  return versionNumber === null || typeof versionNumber === "number";
}

function isAttachmentsApiResponse(value: unknown): value is AttachmentsApiResponse {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readNextLink(response: AttachmentsApiResponse): string | null {
  if (typeof response._links?.next !== "string" || response._links.next.trim().length === 0) {
    return null;
  }

  return response._links.next;
}

function readBaseLink(response: AttachmentsApiResponse): string | null {
  if (typeof response._links?.base !== "string" || response._links.base.trim().length === 0) {
    return null;
  }

  return response._links.base;
}

function resolveSameOriginUrl(baseUrl: string, rawUrl: string): string | null {
  try {
    const apiBaseUrl = getConfluenceApiBaseUrl(baseUrl);
    const parsedUrl = new URL(rawUrl, apiBaseUrl);

    if (parsedUrl.origin !== new URL(apiBaseUrl).origin) {
      return null;
    }

    return parsedUrl.toString();
  } catch {
    return null;
  }
}

function resolveConfluenceContextUrl(baseUrl: string, rawUrl: string): string | null {
  try {
    const normalizedBaseUrl = new URL(baseUrl);
    const parsedRawUrl = new URL(rawUrl, normalizedBaseUrl.origin);

    if (parsedRawUrl.origin !== normalizedBaseUrl.origin) {
      return null;
    }

    const basePath = normalizedBaseUrl.pathname.replace(/\/+$/u, "");
    const rawPath = parsedRawUrl.pathname;

    if (basePath.length > 0 && !rawPath.startsWith(`${basePath}/`) && rawPath !== basePath) {
      parsedRawUrl.pathname = `${basePath}${rawPath.startsWith("/") ? rawPath : `/${rawPath}`}`;
    }

    return parsedRawUrl.toString();
  } catch {
    return null;
  }
}

function buildAttachmentRestDownloadUrl(baseUrl: string, attachment: ConfluenceAttachment): string | null {
  try {
    const downloadUrl = new URL(
      `/wiki/rest/api/content/${encodeURIComponent(attachment.pageId)}/child/attachment/${encodeURIComponent(attachment.id)}/download`,
      getConfluenceApiBaseUrl(baseUrl)
    );

    if (attachment.versionNumber !== null) {
      downloadUrl.searchParams.set("version", String(attachment.versionNumber));
    }

    return downloadUrl.toString();
  } catch {
    return null;
  }
}

function readResponseBytes(response: ConfluenceRequestResult): Uint8Array | null {
  // 바이너리 첨부가 깨지지 않도록 text로 디코딩한 본문은 쓰지 않고 원본 바이트만 사용한다.
  // Obsidian 응답 객체는 다른 realm에서 만들어질 수 있어 instanceof 대신 내부 태그로 확인한다.
  if (Object.prototype.toString.call(response.arrayBuffer) !== "[object ArrayBuffer]") {
    return null;
  }

  return new Uint8Array(response.arrayBuffer as ArrayBuffer);
}

function createFileTooLargeIssue(attachment: ConfluenceAttachment, byteLength: number): ConfluenceAttachmentIssue {
  return createAttachmentIssue(
    attachment,
    "file-too-large",
    `Confluence 첨부가 다운로드 상한 ${MAX_ATTACHMENT_DOWNLOAD_LABEL}를 넘어 저장하지 않았습니다. attachment=${attachment.title} size=${byteLength}`
  );
}

function createAttachmentIssue(
  attachment: ConfluenceAttachment,
  reason: ConfluenceAttachmentIssueReason,
  message: string
): ConfluenceAttachmentIssue {
  return createIssue(attachment.pageId, attachment.pageTitle, attachment.id, attachment.title, reason, message);
}

function createIssue(
  pageId: string,
  pageTitle: string,
  attachmentId: string | null,
  attachmentTitle: string | null,
  reason: ConfluenceAttachmentIssueReason,
  message: string
): ConfluenceAttachmentIssue {
  return { pageId, pageTitle, attachmentId, attachmentTitle, reason, message };
}
