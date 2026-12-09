import { parseHTML } from "linkedom";

export interface UnsupportedConfluenceMacroWarning {
  type: "unsupported-macro";
  name: string;
}

// 원문 내용을 Markdown으로 옮기지 못하고 안내나 대체 본문으로 남긴 콘텐츠다(예: 다른 페이지를 참조하는 동기화 블록).
export interface UnsupportedConfluenceContentWarning {
  type: "unsupported-content";
  name: string;
}

export type ConfluenceStorageToMarkdownWarning = UnsupportedConfluenceMacroWarning | UnsupportedConfluenceContentWarning;

export interface ConfluenceStorageToMarkdownResult {
  markdown: string;
  warnings: ConfluenceStorageToMarkdownWarning[];
}

export interface ConfluenceStorageToMarkdownOptions {
  resolvePageLinkTarget?: (contentTitle: string) => string;
  resolveJiraIssueUrl?: (issueKey: string) => string | null;
  resolveAttachmentLinkTarget?: (attachmentFileName: string) => string | null;
  resolvePageUrl?: (pageId: string) => string | null;
}

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;
const COMMENT_NODE = 8;
const DEFAULT_EXPAND_TITLE = "Click here to expand...";
const WHITEBOARD_LINK_LABEL = "Confluence 화이트보드";
// storage에는 사용자 account-id만 있어 이름을 알 수 없는 멘션 자리에 쓴다.
const USER_MENTION_PLACEHOLDER = "사용자";
const ATTACHMENT_IMAGE_NOTICE_PREFIX = "Confluence attachment image:";
const SYNC_BLOCK_NOTICE_PREFIX = "> [!info] Confluence 동기화 블록: 내용은";
// 참조형 동기화 블록의 resource-id는 `confluence-page/<원본 pageId>/<블록 id>` 형식이다.
const SYNC_BLOCK_SOURCE_PAGE_ID_PATTERN = /^confluence-page\/(\d+)\//u;
// Confluence 안내 상자 macro 이름과 같은 뜻의 Obsidian 콜아웃 종류다.
const CALLOUT_TYPE_BY_MACRO_NAME: Readonly<Record<string, string>> = {
  info: "info",
  note: "note",
  warning: "warning",
  tip: "tip",
};
// 원문에 내용이 없고 Obsidian 개요 창·폴더가 같은 역할을 하는 자동 생성 macro다.
const GENERATED_NAVIGATION_MACRO_NAMES = new Set(["toc", "pagetree"]);
// htmlparser2가 닫는 태그 없이 끝나는 요소로 다루는 태그다. 이 태그에 닫는 태그를 붙이면 </br>가 줄바꿈을 한 번 더 만든다.
const VOID_TAG_NAMES = new Set([
  "area",
  "base",
  "basefont",
  "br",
  "col",
  "command",
  "embed",
  "frame",
  "hr",
  "image",
  "img",
  "input",
  "keygen",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);
// 속성값을 따옴표 단위로 읽어 값 안의 `/>`를 태그 끝으로 오인하지 않는다.
const SELF_CLOSING_TAG_PATTERN =
  /<([a-zA-Z][\w:.-]*)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*\/>/g;
// CDATA와 주석 안의 글자는 태그가 아니므로 정규화하지 않는다.
const CDATA_OR_COMMENT_PATTERN = /(<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->)/;
// 인라인 서식 종류별 Markdown 구분자와, 구분자가 짝을 이루지 못하는 자리에서 대신 쓰는 HTML 태그다.
// 렌더 중에는 사용 영역 문자(openMarker·closeMarker)로 자리만 표시하고, 전체 Markdown이 완성된 뒤 앞뒤 글자를 보고 확정한다.
interface InlineFormat {
  openMarker: string;
  closeMarker: string;
  markdownDelimiter: string;
  htmlTagName: string;
}

const INLINE_FORMATS = {
  strong: { openMarker: "\uE000", closeMarker: "\uE001", markdownDelimiter: "**", htmlTagName: "b" },
  emphasis: { openMarker: "\uE002", closeMarker: "\uE003", markdownDelimiter: "*", htmlTagName: "i" },
  strikethrough: { openMarker: "\uE004", closeMarker: "\uE005", markdownDelimiter: "~~", htmlTagName: "s" },
  highlight: { openMarker: "\uE006", closeMarker: "\uE007", markdownDelimiter: "==", htmlTagName: "mark" },
} satisfies Record<string, InlineFormat>;
const INLINE_FORMAT_LIST: readonly InlineFormat[] = Object.values(INLINE_FORMATS);
const INLINE_FORMAT_MARKER_PATTERN = /[\uE000-\uE007]/gu;
const INLINE_FORMAT_BY_TAG_NAME: Readonly<Record<string, InlineFormat>> = {
  strong: INLINE_FORMATS.strong,
  b: INLINE_FORMATS.strong,
  em: INLINE_FORMATS.emphasis,
  i: INLINE_FORMATS.emphasis,
  del: INLINE_FORMATS.strikethrough,
  s: INLINE_FORMATS.strikethrough,
};
// 배경색이 없다는 뜻의 CSS 값이다.
const EMPTY_BACKGROUND_COLOR_VALUES = new Set(["transparent", "inherit", "initial", "none", "unset"]);
// CommonMark 짝 판정에서 구두점으로 보는 문자(유니코드 구두점·기호)와 공백 문자다.
const PUNCTUATION_CHARACTER_PATTERN = /[\p{P}\p{S}]/u;
const WHITESPACE_CHARACTER_PATTERN = /[\s\p{Zs}]/u;
// HTML이 허용하는 colspan 최댓값이다. 잘못된 큰 값이 표를 부풀리지 않게 막는다.
const MAX_TABLE_COLUMN_SPAN = 1000;
// 블록 자리에 나와도 앞뒤 글자와 한 문단으로 묶어야 하는 인라인 요소다.
const INLINE_TAG_NAMES = new Set([
  "a",
  "ac:emoticon",
  "ac:inline-comment-marker",
  "ac:link",
  "b",
  "br",
  "code",
  "del",
  "em",
  "i",
  "s",
  "span",
  "strong",
  "sub",
  "sup",
  "time",
  "u",
]);
// Obsidian 위키링크에서 경로로 쓸 수 없는 문자다. 경로에 있으면 정확한 경로의 Markdown 링크로 렌더한다.
const WIKI_LINK_UNSAFE_PATH_CHARACTERS = /[[\]#^|]/u;

export function convertConfluenceStorageToMarkdown(
  storageValue: string,
  options: ConfluenceStorageToMarkdownOptions = {},
): ConfluenceStorageToMarkdownResult {
  const { document } = parseHTML(`<main>${normalizeSelfClosingTags(storageValue)}</main>`);
  const root = document.querySelector("main");
  const warnings: ConfluenceStorageToMarkdownWarning[] = [];

  if (!root) {
    return { markdown: "", warnings };
  }

  const markdown = resolveInlineFormatMarkers(renderBlockChildren(root, warnings, options).trim());

  return { markdown, warnings };
}

// HTML 파서는 `<h3/>`·`<p/>` 같은 자기닫힘을 열린 태그로 읽어 뒤 내용을 삼킨다. 파싱 전에 `<h3></h3>`로 바꾼다.
function normalizeSelfClosingTags(storageValue: string): string {
  return storageValue
    .split(CDATA_OR_COMMENT_PATTERN)
    .map((part, index) => (index % 2 === 1 ? part : expandSelfClosingTags(part)))
    .join("");
}

function expandSelfClosingTags(markup: string): string {
  return markup.replace(SELF_CLOSING_TAG_PATTERN, (match: string, tagName: string, attributes: string) =>
    VOID_TAG_NAMES.has(tagName.toLowerCase()) ? match : `<${tagName}${attributes}></${tagName}>`,
  );
}

function renderBlockNode(
  node: ChildNode,
  warnings: ConfluenceStorageToMarkdownWarning[],
  options: ConfluenceStorageToMarkdownOptions,
): string {
  if (node.nodeType === TEXT_NODE) {
    return normalizeWhitespace(node.textContent ?? "").trim();
  }

  if (!isElement(node)) {
    return "";
  }

  const tagName = getNormalizedTagName(node);

  if (isHeadingTagName(tagName)) {
    const headingLevel = Number(tagName.slice(1));
    const headingText = renderInlineChildren(node, warnings, options).trim();
    // 내용 없는 제목은 Obsidian에 빈 제목 줄로 보이므로 내지 않는다.
    return headingText.length === 0 ? "" : `${"#".repeat(headingLevel)} ${headingText}`;
  }

  if (tagName === "p") {
    return renderInlineChildren(node, warnings, options).trim();
  }

  if (tagName === "ul" || tagName === "ol") {
    return renderList(node, tagName === "ol", warnings, options);
  }

  if (tagName === "table") {
    return renderTable(node, warnings, options);
  }

  if (tagName === "ac:image") {
    return renderConfluenceImage(node, warnings, options, "block");
  }

  if (tagName === "ac:structured-macro") {
    return renderStructuredMacro(node, warnings, options);
  }

  if (tagName === "pre") {
    return renderFencedCodeBlock(getNodeTextContent(node).trim(), "");
  }

  if (tagName === "hr") {
    return "---";
  }

  if (tagName === "blockquote") {
    const quotedMarkdown = renderBlockChildren(node, warnings, options).trim();
    return quotedMarkdown.length === 0 ? "" : quoteMarkdownLines(quotedMarkdown);
  }

  if (tagName === "ac:adf-extension") {
    return renderAdfExtension(node, warnings, options);
  }

  return renderBlockChildren(node, warnings, options);
}

// ADF 확장 중 동기화 블록을 처리한다. 본문형은 본문만, 참조형은 원본 페이지 안내를 남긴다.
function renderAdfExtension(
  extensionElement: Element,
  warnings: ConfluenceStorageToMarkdownWarning[],
  options: ConfluenceStorageToMarkdownOptions,
): string {
  const adfNode = findFirstChildElementByTagName(extensionElement, "ac:adf-node");
  const nodeType = (adfNode?.getAttribute("type") ?? "").trim();

  if (adfNode !== null && nodeType === "bodied-sync-block") {
    const contentElement = findFirstChildElementByTagName(adfNode, "ac:adf-content");
    return contentElement === null ? "" : renderBlockChildren(contentElement, warnings, options);
  }

  warnings.push({ type: "unsupported-content", name: nodeType.length === 0 ? "adf-extension" : nodeType });

  if (adfNode !== null && nodeType === "sync-block") {
    return renderSyncBlockReference(adfNode, options);
  }

  // 그 밖의 확장은 Confluence가 함께 저장한 대체 본문을 보여 준다.
  const fallbackElement = findFirstChildElementByTagName(extensionElement, "ac:adf-fallback");
  return fallbackElement === null ? "" : renderBlockChildren(fallbackElement, warnings, options);
}

function renderSyncBlockReference(adfNode: Element, options: ConfluenceStorageToMarkdownOptions): string {
  const resourceId = findAdfAttributeValue(adfNode, "resource-id");
  const sourcePageId = resourceId.match(SYNC_BLOCK_SOURCE_PAGE_ID_PATTERN)?.[1] ?? "";

  if (sourcePageId.length === 0) {
    return `${SYNC_BLOCK_NOTICE_PREFIX} 다른 페이지에 있습니다`;
  }

  const sourcePageUrl = options.resolvePageUrl?.(sourcePageId)?.trim() ?? "";

  return sourcePageUrl.length === 0
    ? `${SYNC_BLOCK_NOTICE_PREFIX} 원본 페이지(ID ${sourcePageId})에 있습니다`
    : `${SYNC_BLOCK_NOTICE_PREFIX} ${renderMarkdownLink("원본 페이지", sourcePageUrl)}에 있습니다`;
}

function findAdfAttributeValue(adfNode: Element, key: string): string {
  const attributeElement = getElementChildren(adfNode).find(
    (childElement) => getNormalizedTagName(childElement) === "ac:adf-attribute" && childElement.getAttribute("key") === key,
  );
  return attributeElement === undefined ? "" : getNodeTextContent(attributeElement).trim();
}

function renderInlineNode(
  node: ChildNode,
  warnings: ConfluenceStorageToMarkdownWarning[],
  options: ConfluenceStorageToMarkdownOptions,
): string {
  if (node.nodeType === TEXT_NODE) {
    return normalizeWhitespace(node.textContent ?? "");
  }

  if (node.nodeType === COMMENT_NODE) {
    return extractCommentText(node.nodeValue ?? "") ?? "";
  }

  if (!isElement(node)) {
    return "";
  }

  const tagName = getNormalizedTagName(node);

  if (tagName === "a") {
    const label = renderInlineChildren(node, warnings, options).trim() || (node.getAttribute("href") ?? "").trim();
    const href = (node.getAttribute("href") ?? "").trim();
    return href.length > 0 ? renderMarkdownLink(label, href) : label;
  }

  if (tagName === "ac:link") {
    return renderConfluenceLink(node, warnings, options);
  }

  if (tagName === "ac:structured-macro") {
    return renderStructuredMacro(node, warnings, options);
  }

  if (tagName === "ac:image") {
    return renderConfluenceImage(node, warnings, options, "inline");
  }

  if (tagName === "time") {
    return (node.getAttribute("datetime") ?? "").trim();
  }

  if (tagName === "ac:emoticon") {
    return renderEmoticon(node);
  }

  if (tagName === "br") {
    return "\n";
  }

  if (tagName === "code") {
    return renderInlineCode(getNodeTextContent(node));
  }

  const inlineFormat = findInlineFormat(node, tagName);

  if (inlineFormat !== null) {
    return wrapWithInlineFormatMarkers(renderInlineChildren(node, warnings, options), inlineFormat);
  }

  return renderInlineChildren(node, warnings, options);
}

// 이모지 대체 문자 → 짧은 이름 → macro 이름 순으로 남긴다.
function renderEmoticon(emoticonElement: Element): string {
  const fallback = (emoticonElement.getAttribute("ac:emoji-fallback") ?? "").trim();
  const shortName = (emoticonElement.getAttribute("ac:emoji-shortname") ?? "").trim();
  const name = (emoticonElement.getAttribute("ac:name") ?? "").trim();

  return fallback || shortName || (name.length === 0 ? "" : `:${name}:`);
}

function findInlineFormat(element: Element, tagName: string): InlineFormat | null {
  if (tagName === "span") {
    return hasBackgroundColor(element) ? INLINE_FORMATS.highlight : null;
  }

  const inlineFormat = INLINE_FORMAT_BY_TAG_NAME[tagName];

  if (inlineFormat === undefined) {
    return null;
  }

  // 제목은 이미 강조돼 있으므로 제목 안의 굵게는 벗긴다.
  return inlineFormat === INLINE_FORMATS.strong && hasHeadingAncestor(element) ? null : inlineFormat;
}

function hasBackgroundColor(element: Element): boolean {
  const backgroundColorMatch = (element.getAttribute("style") ?? "").match(/background-color\s*:\s*([^;]+)/i);
  const backgroundColor = backgroundColorMatch?.[1]?.trim().toLowerCase() ?? "";
  return backgroundColor.length > 0 && !EMPTY_BACKGROUND_COLOR_VALUES.has(backgroundColor);
}

function hasHeadingAncestor(element: Element): boolean {
  for (let ancestor = element.parentElement; ancestor !== null; ancestor = ancestor.parentElement) {
    if (isHeadingTagName(getNormalizedTagName(ancestor))) {
      return true;
    }
  }

  return false;
}

// 앞뒤 공백은 표식 밖으로 빼고, 내용이 비면 표식을 붙이지 않는다.
function wrapWithInlineFormatMarkers(content: string, inlineFormat: InlineFormat): string {
  const leadingWhitespace = content.match(/^\s*/)?.[0] ?? "";
  const trailingWhitespace = content.slice(leadingWhitespace.length).match(/\s*$/)?.[0] ?? "";
  const core = content.slice(leadingWhitespace.length, content.length - trailingWhitespace.length);

  if (core.length === 0) {
    return content;
  }

  return `${leadingWhitespace}${inlineFormat.openMarker}${core}${inlineFormat.closeMarker}${trailingWhitespace}`;
}

function stripInlineFormatMarkers(value: string): string {
  return value.replace(INLINE_FORMAT_MARKER_PATTERN, "");
}

// 서식 표식을 Markdown 구분자로 확정한다. 앞뒤 글자 때문에 구분자가 짝을 이루지 못하는 자리는 HTML 태그로 쓴다.
// 바깥 서식부터 정하므로, 안쪽 서식은 이미 정해진 바깥 구분자와 이어 붙는지 보고 판단한다.
function resolveInlineFormatMarkers(markdown: string): string {
  const characters = Array.from(mergeAdjacentInlineFormats(markdown));
  const resolvedCharacters: (string | null)[] = characters.map((character) =>
    findInlineFormatByMarker(character) === null ? character : null,
  );
  const openMarkerStack: { index: number; inlineFormat: InlineFormat }[] = [];
  const markerPairs: { openIndex: number; closeIndex: number; inlineFormat: InlineFormat }[] = [];

  characters.forEach((character, index) => {
    const inlineFormat = findInlineFormatByMarker(character);

    if (inlineFormat === null) {
      return;
    }

    if (character === inlineFormat.openMarker) {
      openMarkerStack.push({ index, inlineFormat });
      return;
    }

    const openMarker = openMarkerStack.pop();

    if (openMarker !== undefined && openMarker.inlineFormat === inlineFormat) {
      markerPairs.push({ openIndex: openMarker.index, closeIndex: index, inlineFormat });
    }
  });

  for (const markerPair of markerPairs.sort((left, right) => left.openIndex - right.openIndex)) {
    const useMarkdownDelimiter = canUseMarkdownDelimiter(characters, resolvedCharacters, markerPair);
    const { markdownDelimiter, htmlTagName } = markerPair.inlineFormat;
    resolvedCharacters[markerPair.openIndex] = useMarkdownDelimiter ? markdownDelimiter : `<${htmlTagName}>`;
    resolvedCharacters[markerPair.closeIndex] = useMarkdownDelimiter ? markdownDelimiter : `</${htmlTagName}>`;
  }

  // 짝이 없는 표식은 남기지 않는다.
  return resolvedCharacters.map((character) => character ?? "").join("");
}

function mergeAdjacentInlineFormats(markdown: string): string {
  return INLINE_FORMAT_LIST.reduce(
    (merged, inlineFormat) => merged.split(`${inlineFormat.closeMarker}${inlineFormat.openMarker}`).join(""),
    markdown,
  );
}

function findInlineFormatByMarker(character: string): InlineFormat | null {
  return INLINE_FORMAT_LIST.find(
    (inlineFormat) => inlineFormat.openMarker === character || inlineFormat.closeMarker === character,
  ) ?? null;
}

// CommonMark 짝 판정: 여는 구분자는 left-flanking, 닫는 구분자는 right-flanking이어야 한다.
// 같은 문자의 구분자·글자와 맞닿으면 구분자 묶음이 합쳐져 뜻이 바뀌므로 HTML 태그를 쓴다.
function canUseMarkdownDelimiter(
  characters: readonly string[],
  resolvedCharacters: readonly (string | null)[],
  markerPair: { openIndex: number; closeIndex: number; inlineFormat: InlineFormat },
): boolean {
  const delimiterCharacter = markerPair.inlineFormat.markdownDelimiter[0];
  const describe = (index: number, side: "before" | "after") =>
    describeNeighborCharacter(characters, resolvedCharacters, index, side);
  const neighbors = [
    describe(markerPair.openIndex - 1, "before"),
    describe(markerPair.openIndex + 1, "after"),
    describe(markerPair.closeIndex - 1, "before"),
    describe(markerPair.closeIndex + 1, "after"),
  ];

  if (neighbors.some((neighbor) => neighbor.character === delimiterCharacter)) {
    return false;
  }

  const [beforeOpen, afterOpen, beforeClose, afterClose] = neighbors.map((neighbor) => neighbor.kind);
  const isLeftFlanking = afterOpen !== "whitespace" && (afterOpen !== "punctuation" || beforeOpen !== "other");
  const isRightFlanking = beforeClose !== "whitespace" && (beforeClose !== "punctuation" || afterClose !== "other");

  return isLeftFlanking && isRightFlanking;
}

// 이웃 글자의 종류를 돌려준다. 아직 정하지 않은 서식 표식은 `*`·`<` 어느 쪽이 되든 구두점이다.
function describeNeighborCharacter(
  characters: readonly string[],
  resolvedCharacters: readonly (string | null)[],
  index: number,
  side: "before" | "after",
): { kind: "whitespace" | "punctuation" | "other"; character: string | null } {
  if (index < 0 || index >= characters.length) {
    return { kind: "whitespace", character: null };
  }

  const resolved = resolvedCharacters[index];

  if (resolved === null || resolved === "") {
    return { kind: "punctuation", character: null };
  }

  const character = side === "before" ? (Array.from(resolved).at(-1) ?? "") : (Array.from(resolved)[0] ?? "");

  if (WHITESPACE_CHARACTER_PATTERN.test(character)) {
    return { kind: "whitespace", character };
  }

  return { kind: PUNCTUATION_CHARACTER_PATTERN.test(character) ? "punctuation" : "other", character };
}

function renderInlineChildren(
  element: Element,
  warnings: ConfluenceStorageToMarkdownWarning[],
  options: ConfluenceStorageToMarkdownOptions,
): string {
  return renderInlineNodes(getChildNodes(element), warnings, options);
}

function renderInlineNodes(
  nodes: ChildNode[],
  warnings: ConfluenceStorageToMarkdownWarning[],
  options: ConfluenceStorageToMarkdownOptions,
): string {
  return nodes
    .map((node) => renderInlineNode(node, warnings, options))
    .join("")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/[ \t]{2,}/g, " ");
}

function renderList(
  listElement: Element,
  isOrdered: boolean,
  warnings: ConfluenceStorageToMarkdownWarning[],
  options: ConfluenceStorageToMarkdownOptions,
): string {
  let itemNumber = 1;

  return getElementChildren(listElement)
    .filter((childElement) => getNormalizedTagName(childElement) === "li")
    .map((listItem) => {
      const marker = isOrdered ? `${itemNumber++}.` : "-";
      const itemContent = renderListItemContent(listItem, warnings, options);
      // 이어지는 줄은 표식 너비(`1. `는 3칸, `- `는 2칸)만큼 들여써야 같은 항목의 하위로 읽힌다.
      return `${marker} ${indentContinuationLines(itemContent, marker.length + 1)}`.trimEnd();
    })
    .join("\n");
}

function renderListItemContent(
  listItem: Element,
  warnings: ConfluenceStorageToMarkdownWarning[],
  options: ConfluenceStorageToMarkdownOptions,
): string {
  const inlineParts: string[] = [];
  const blockParts: string[] = [];

  for (const childNode of getChildNodes(listItem)) {
    if (isElement(childNode) && ["ul", "ol"].includes(getNormalizedTagName(childNode))) {
      blockParts.push(renderBlockNode(childNode, warnings, options));
      continue;
    }

    if (isElement(childNode) && getNormalizedTagName(childNode) === "hr") {
      // 목록 항목 안에서는 앞 줄과 붙어 `---`가 제목 밑줄로 읽히므로 `***`로 쓴다.
      blockParts.push("***");
      continue;
    }

    if (isElement(childNode) && isBlockTagName(getNormalizedTagName(childNode))) {
      blockParts.push(renderBlockNode(childNode, warnings, options));
      continue;
    }

    inlineParts.push(renderInlineNode(childNode, warnings, options));
  }

  return [inlineParts.join("").trim(), ...blockParts]
    .filter((part) => part.length > 0)
    .join("\n");
}

function renderStructuredMacro(
  macroElement: Element,
  warnings: ConfluenceStorageToMarkdownWarning[],
  options: ConfluenceStorageToMarkdownOptions,
): string {
  const macroName = (macroElement.getAttribute("ac:name") ?? "unknown").trim() || "unknown";

  if (macroName === "jira") {
    return renderJiraMacro(macroElement, options);
  }

  if (macroName === "view-file") {
    return renderViewFileMacro(macroElement, options);
  }

  if (macroName === "code") {
    const language = findMacroParameterValue(macroElement, "language");
    const codeBody = findFirstChildElementByTagName(macroElement, "ac:plain-text-body")
      ?? findFirstChildElementByTagName(macroElement, "ac:rich-text-body");
    const code = codeBody ? getNodeTextContent(codeBody).trim() : "";

    return renderFencedCodeBlock(code, sanitizeCodeFenceInfo(language));
  }

  if (macroName === "expand") {
    return renderExpandMacro(macroElement, warnings, options);
  }

  const calloutType = CALLOUT_TYPE_BY_MACRO_NAME[macroName];

  if (calloutType !== undefined) {
    return renderCalloutMacro(macroElement, calloutType, warnings, options);
  }

  if (macroName === "status") {
    const statusTitle = normalizeWhitespace(findMacroParameterValue(macroElement, "title")).trim();
    return statusTitle.length === 0 ? "" : renderInlineCode(statusTitle);
  }

  if (GENERATED_NAVIGATION_MACRO_NAMES.has(macroName)) {
    return "";
  }

  if (macroName === "native-embed:whiteboard") {
    const whiteboardUrl = findMacroParameterValue(macroElement, "url");
    return whiteboardUrl.length === 0
      ? `> [!note] ${WHITEBOARD_LINK_LABEL}`
      : renderMarkdownLink(WHITEBOARD_LINK_LABEL, whiteboardUrl);
  }

  warnings.push({ type: "unsupported-macro", name: macroName });
  return `> [!warning] Confluence macro not converted: ${macroName}`;
}

function renderJiraMacro(
  macroElement: Element,
  options: ConfluenceStorageToMarkdownOptions,
): string {
  const issueKey = findMacroParameterValue(macroElement, "key");

  if (issueKey.length === 0) {
    return "> [!note] Confluence Jira issue";
  }

  const issueUrl = options.resolveJiraIssueUrl?.(issueKey) ?? null;

  return issueUrl !== null && issueUrl.length > 0
    ? `[${escapeMarkdownLinkLabel(issueKey)}](${issueUrl})`
    : issueKey;
}

function renderExpandMacro(
  macroElement: Element,
  warnings: ConfluenceStorageToMarkdownWarning[],
  options: ConfluenceStorageToMarkdownOptions,
): string {
  const normalizedTitle = normalizeWhitespace(findMacroParameterValue(macroElement, "title")).trim();
  const title = normalizedTitle.length === 0 ? DEFAULT_EXPAND_TITLE : normalizedTitle;

  return renderMacroBodyCallout(`> [!note]- ${title}`, macroElement, warnings, options);
}

function renderCalloutMacro(
  macroElement: Element,
  calloutType: string,
  warnings: ConfluenceStorageToMarkdownWarning[],
  options: ConfluenceStorageToMarkdownOptions,
): string {
  const title = normalizeWhitespace(findMacroParameterValue(macroElement, "title")).trim();
  const calloutHeader = title.length === 0 ? `> [!${calloutType}]` : `> [!${calloutType}] ${title}`;

  return renderMacroBodyCallout(calloutHeader, macroElement, warnings, options);
}

// macro 본문(ac:rich-text-body)을 콜아웃 머리줄 아래 인용 줄로 붙인다. 본문이 비면 머리줄만 남긴다.
function renderMacroBodyCallout(
  calloutHeader: string,
  macroElement: Element,
  warnings: ConfluenceStorageToMarkdownWarning[],
  options: ConfluenceStorageToMarkdownOptions,
): string {
  const bodyElement = findFirstChildElementByTagName(macroElement, "ac:rich-text-body");
  const bodyMarkdown = bodyElement === null ? "" : renderBlockChildren(bodyElement, warnings, options).trim();

  if (bodyMarkdown.length === 0) {
    return calloutHeader;
  }

  return `${calloutHeader}\n${quoteMarkdownLines(bodyMarkdown)}`;
}

function renderBlockChildren(
  element: Element,
  warnings: ConfluenceStorageToMarkdownWarning[],
  options: ConfluenceStorageToMarkdownOptions,
): string {
  return renderChildBlocks(element, warnings, options, renderBlockNode).join("\n\n");
}

type BlockNodeRenderer = (
  node: ChildNode,
  warnings: ConfluenceStorageToMarkdownWarning[],
  options: ConfluenceStorageToMarkdownOptions,
) => string;

// 블록 자리에 연달아 나온 글자·링크 같은 인라인 노드는 한 문단으로 묶어 인라인 규칙으로 렌더한다.
function renderChildBlocks(
  element: Element,
  warnings: ConfluenceStorageToMarkdownWarning[],
  options: ConfluenceStorageToMarkdownOptions,
  renderBlock: BlockNodeRenderer,
): string[] {
  const blocks: string[] = [];
  let inlineRun: ChildNode[] = [];

  const flushInlineRun = () => {
    if (inlineRun.length > 0) {
      blocks.push(renderInlineNodes(inlineRun, warnings, options).trim());
      inlineRun = [];
    }
  };

  for (const node of getChildNodes(element)) {
    if (isInlineNode(node)) {
      inlineRun.push(node);
      continue;
    }

    flushInlineRun();
    blocks.push(renderBlock(node, warnings, options));
  }

  flushInlineRun();

  return blocks.filter((block) => block.length > 0);
}

function isInlineNode(node: ChildNode): boolean {
  if (node.nodeType === TEXT_NODE || node.nodeType === COMMENT_NODE) {
    return true;
  }

  return isElement(node) && INLINE_TAG_NAMES.has(getNormalizedTagName(node));
}

function quoteMarkdownLines(markdown: string): string {
  return markdown
    .split("\n")
    .map((line) => (line.length === 0 ? ">" : `> ${line}`))
    .join("\n");
}

function renderViewFileMacro(
  macroElement: Element,
  options: ConfluenceStorageToMarkdownOptions,
): string {
  const attachmentFileName = (
    findFirstDescendantElementByTagName(macroElement, "ri:attachment")?.getAttribute("ri:filename")
    ?? findMacroParameterValue(macroElement, "name")
    ?? ""
  ).trim();

  if (attachmentFileName.length === 0) {
    return "> [!note] Confluence attachment viewer";
  }

  const attachmentLinkTarget = options.resolveAttachmentLinkTarget?.(attachmentFileName)?.trim() ?? "";

  if (attachmentLinkTarget.length > 0) {
    return renderVaultFileLink(attachmentLinkTarget, attachmentFileName);
  }

  return `> [!note] Confluence attachment viewer: ${attachmentFileName}`;
}

// vault 안 파일 링크. 경로에 위키링크로 쓸 수 없는 문자가 있으면 정확한 경로의 Markdown 링크로 쓴다.
function renderVaultFileLink(vaultPath: string, label: string): string {
  return canUseWikiLinkPath(vaultPath)
    ? `[[${escapeObsidianWikiLinkPart(vaultPath)}|${escapeObsidianWikiLinkPart(stripInlineFormatMarkers(label))}]]`
    : renderVaultPathMarkdownLink(label, vaultPath);
}

function canUseWikiLinkPath(vaultPath: string): boolean {
  return !WIKI_LINK_UNSAFE_PATH_CHARACTERS.test(vaultPath);
}

function renderVaultPathMarkdownLink(label: string, vaultPath: string): string {
  return `[${escapeMarkdownLinkLabel(normalizeLinkLabel(label))}](${encodeVaultPathLinkDestination(vaultPath)})`;
}

function renderVaultPathMarkdownImage(label: string, vaultPath: string): string {
  return `!${renderVaultPathMarkdownLink(label, vaultPath)}`;
}

function normalizeLinkLabel(label: string): string {
  return label.replace(/[\r\n]+/g, " ").trim();
}

// Obsidian은 <...> 안의 경로를 그대로 꺼낸 뒤 decodeURI로 풀어 vault 경로를 찾는다.
// 그래서 공백·대괄호는 그대로 두고, <...> 안에 둘 수 없는 문자와 %만 퍼센트 인코딩한다.
function encodeVaultPathLinkDestination(vaultPath: string): string {
  const encodedPath = vaultPath
    .replace(/%/g, "%25")
    .replace(/</g, "%3C")
    .replace(/>/g, "%3E")
    .replace(/\\/g, "%5C")
    .replace(/\r/g, "%0D")
    .replace(/\n/g, "%0A");

  return `<${encodedPath}>`;
}

function escapeObsidianWikiLinkPart(value: string): string {
  return value
    .replace(/[[\]\r\n]/g, " ")
    .replace(/\|/g, "¦")
    .replace(/\s+/g, " ")
    .trim();
}

function renderTable(
  tableElement: Element,
  warnings: ConfluenceStorageToMarkdownWarning[],
  options: ConfluenceStorageToMarkdownOptions,
): string {
  const rows = collectTableRows(tableElement);

  if (rows.length === 0) {
    return "";
  }

  const grid = buildTableGrid(rows, (cell) => escapeMarkdownTableCell(renderTableCellContent(cell, warnings, options)));
  const columnCount = Math.max(...grid.map((rowValues) => rowValues.length));

  if (columnCount === 0) {
    return "";
  }

  const [headerValues = [], ...bodyRows] = grid;
  const header = renderMarkdownTableRow(headerValues, columnCount);
  const separator = renderMarkdownTableSeparator(columnCount);
  const body = bodyRows.map((rowValues) => renderMarkdownTableRow(rowValues, columnCount));

  return [header, separator, ...body].join("\n");
}

// rowspan·colspan으로 병합된 칸은 병합된 모든 자리에 같은 값을 반복한다. 빈칸으로 두면 "값 없음"으로 읽힌다.
function buildTableGrid(rows: Element[], renderCell: (cell: Element) => string): string[][] {
  const grid: (string | undefined)[][] = rows.map(() => []);

  rows.forEach((row, rowIndex) => {
    const rowValues = grid[rowIndex] ?? [];
    let columnIndex = 0;

    for (const cell of getElementChildren(row).filter((child) => isTableCellTagName(getNormalizedTagName(child)))) {
      while (rowValues[columnIndex] !== undefined) {
        columnIndex += 1;
      }

      const value = renderCell(cell);
      const rowSpan = Math.min(readTableCellSpan(cell, "rowspan"), rows.length - rowIndex);
      const columnSpan = Math.min(readTableCellSpan(cell, "colspan"), MAX_TABLE_COLUMN_SPAN);

      for (let rowOffset = 0; rowOffset < rowSpan; rowOffset += 1) {
        const spannedRowValues = grid[rowIndex + rowOffset] ?? [];

        for (let columnOffset = 0; columnOffset < columnSpan; columnOffset += 1) {
          spannedRowValues[columnIndex + columnOffset] = value;
        }
      }

      columnIndex += columnSpan;
    }
  });

  return grid.map((rowValues) => Array.from({ length: rowValues.length }, (_, index) => rowValues[index] ?? ""));
}

function readTableCellSpan(cell: Element, attributeName: "rowspan" | "colspan"): number {
  const span = Number.parseInt(cell.getAttribute(attributeName) ?? "", 10);
  return Number.isFinite(span) && span >= 1 ? span : 1;
}

// 칸 안의 블록은 줄바꿈으로 구분하고(표 행에서는 <br>), 표 칸에서 쓸 수 없는 제목·구분선·인용 문법은 칸 전용 규칙으로 바꾼다.
function renderTableCellContent(
  cellElement: Element,
  warnings: ConfluenceStorageToMarkdownWarning[],
  options: ConfluenceStorageToMarkdownOptions,
): string {
  return renderChildBlocks(cellElement, warnings, options, renderTableCellBlockNode).join("\n");
}

function renderTableCellBlockNode(
  node: ChildNode,
  warnings: ConfluenceStorageToMarkdownWarning[],
  options: ConfluenceStorageToMarkdownOptions,
): string {
  if (!isElement(node)) {
    return renderBlockNode(node, warnings, options);
  }

  const tagName = getNormalizedTagName(node);

  if (isHeadingTagName(tagName)) {
    return wrapWithInlineFormatMarkers(renderInlineChildren(node, warnings, options).trim(), INLINE_FORMATS.strong);
  }

  if (tagName === "hr") {
    return "";
  }

  if (tagName === "blockquote") {
    return renderTableCellContent(node, warnings, options);
  }

  return renderBlockNode(node, warnings, options);
}

function collectTableRows(element: Element): Element[] {
  const rows: Element[] = [];

  for (const childElement of getElementChildren(element)) {
    const tagName = getNormalizedTagName(childElement);

    if (tagName === "tr") {
      rows.push(childElement);
      continue;
    }

    if (["thead", "tbody", "tfoot"].includes(tagName)) {
      rows.push(...collectTableRows(childElement));
    }
  }

  return rows;
}

function renderMarkdownTableRow(rowValues: string[], columnCount: number): string {
  const values = Array.from({ length: columnCount }, (_, index) => rowValues[index] ?? "");
  return `| ${values.join(" | ")} |`;
}

function renderMarkdownTableSeparator(columnCount: number): string {
  return `| ${Array.from({ length: columnCount }, () => "---").join(" | ")} |`;
}

function escapeMarkdownTableCell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\n/g, "<br>");
}

function escapeMarkdownLinkLabel(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/[[\]]/g, (character) => `\\${character}`);
}

function escapeMarkdownLinkDestination(value: string): string {
  return value
    .replace(/[\r\n]+/g, " ")
    .trim()
    .replace(/ /g, "%20")
    .replace(/\)/g, "\\)");
}

function renderMarkdownLink(label: string, destination: string): string {
  // 라벨이 이미지 하나면 이미지 문법이 깨지지 않도록 이스케이프하지 않고 링크로 감싼다.
  const renderedLabel = isMarkdownImage(label) ? label : escapeMarkdownLinkLabel(label);
  return `[${renderedLabel}](${escapeMarkdownLinkDestination(destination)})`;
}

function isMarkdownImage(value: string): boolean {
  return /^!\[(?:\\.|[^\]\\\n])*\]\((?:<[^>\n]*>|(?:\\.|[^)\\\s])*)\)$|^!\[\[[^\]\n]*\]\]$/.test(value);
}

function renderMarkdownImage(label: string, destination: string): string {
  return `![${escapeMarkdownLinkLabel(label)}](${escapeMarkdownLinkDestination(destination)})`;
}

function renderFencedCodeBlock(code: string, infoString: string): string {
  const fence = "`".repeat(Math.max(3, getLongestBacktickRunLength(code) + 1));
  return `${fence}${infoString}\n${code}\n${fence}`;
}

function renderInlineCode(code: string): string {
  const delimiter = "`".repeat(Math.max(1, getLongestBacktickRunLength(code) + 1));
  const needsPadding = /^[` ]|[` ]$/.test(code);
  return needsPadding ? `${delimiter} ${code} ${delimiter}` : `${delimiter}${code}${delimiter}`;
}

function sanitizeCodeFenceInfo(value: string): string {
  return value.replace(/[\r\n`]/g, "").trim();
}

function getLongestBacktickRunLength(value: string): number {
  return Math.max(0, ...Array.from(value.matchAll(/`+/g), (match) => match[0].length));
}

function renderConfluenceLink(
  linkElement: Element,
  warnings: ConfluenceStorageToMarkdownWarning[],
  options: ConfluenceStorageToMarkdownOptions,
): string {
  const linkBody = findFirstDescendantElementByTagName(linkElement, "ac:link-body")
    ?? findFirstDescendantElementByTagName(linkElement, "ac:plain-text-link-body");
  const linkedPage = findFirstChildElementByTagName(linkElement, "ri:page");
  const linkedUrl = findFirstChildElementByTagName(linkElement, "ri:url");
  const linkedUser = findFirstChildElementByTagName(linkElement, "ri:user");
  const linkedAttachment = findFirstChildElementByTagName(linkElement, "ri:attachment");
  const pageTitle = (linkedPage?.getAttribute("ri:content-title") ?? "").trim();
  const url = (linkedUrl?.getAttribute("ri:value") ?? "").trim();
  const bodyLabel = linkBody ? renderInlineChildren(linkBody, warnings, options).trim() : "";
  const label = bodyLabel || pageTitle || url;

  if (linkedUser !== null) {
    const mentionName = stripInlineFormatMarkers(bodyLabel).replace(/^@/u, "") || USER_MENTION_PLACEHOLDER;
    return `@${mentionName}`;
  }

  if (linkedAttachment !== null) {
    return renderAttachmentLink(linkedAttachment, bodyLabel, options);
  }

  if (pageTitle.length > 0) {
    return renderConfluencePageLink(pageTitle, stripInlineFormatMarkers(label), options);
  }

  if (url.length > 0) {
    return label.length > 0 ? renderMarkdownLink(label, url) : url;
  }

  return label;
}

// 위키링크 라벨은 Markdown 서식을 렌더하지 않으므로 서식 표식을 뺀 라벨을 받는다.
function renderConfluencePageLink(
  pageTitle: string,
  label: string,
  options: ConfluenceStorageToMarkdownOptions,
): string {
  const linkTarget = options.resolvePageLinkTarget?.(pageTitle) ?? pageTitle;

  if (!canUseWikiLinkPath(linkTarget)) {
    return renderVaultPathMarkdownLink(label, `${linkTarget}.md`);
  }

  const escapedLinkTarget = escapeObsidianWikiLinkPart(linkTarget);
  const escapedLabel = escapeObsidianWikiLinkPart(label);
  return label === pageTitle ? `[[${escapedLinkTarget}]]` : `[[${escapedLinkTarget}|${escapedLabel}]]`;
}

// 첨부 링크는 받은 첨부 파일로 연결하고, 연결할 파일이 없으면 라벨(없으면 파일명)만 남긴다.
function renderAttachmentLink(
  attachmentElement: Element,
  bodyLabel: string,
  options: ConfluenceStorageToMarkdownOptions,
): string {
  const attachmentFileName = (attachmentElement.getAttribute("ri:filename") ?? "").trim();
  const label = bodyLabel || attachmentFileName;
  // 다른 페이지의 첨부를 가리키는 링크는 현재 페이지 첨부와 이름이 같아도 연결하지 않는다.
  const isCurrentPageAttachment = getElementChildren(attachmentElement).length === 0;
  const attachmentLinkTarget = isCurrentPageAttachment && attachmentFileName.length > 0
    ? options.resolveAttachmentLinkTarget?.(attachmentFileName)?.trim() ?? ""
    : "";

  return attachmentLinkTarget.length === 0 ? label : renderVaultFileLink(attachmentLinkTarget, label);
}

function renderConfluenceImage(
  imageElement: Element,
  warnings: ConfluenceStorageToMarkdownWarning[],
  options: ConfluenceStorageToMarkdownOptions,
  placement: "block" | "inline",
): string {
  const attachmentImageEmbed = renderAttachmentImageEmbed(imageElement, warnings, options, placement);

  if (attachmentImageEmbed !== null) {
    return attachmentImageEmbed;
  }

  const imageUrl =
    (imageElement.getAttribute("ac:src") ?? "").trim() ||
    (findFirstDescendantElementByTagName(imageElement, "ri:url")?.getAttribute("ri:value") ?? "").trim();

  if (imageUrl.length === 0) {
    return "";
  }

  const altText = normalizeLinkLabel(imageElement.getAttribute("ac:alt") ?? "");
  return renderMarkdownImage(altText.length === 0 ? "image" : altText, imageUrl);
}

function renderAttachmentImageEmbed(
  imageElement: Element,
  warnings: ConfluenceStorageToMarkdownWarning[],
  options: ConfluenceStorageToMarkdownOptions,
  placement: "block" | "inline",
): string | null {
  const attachmentElement = findFirstChildElementByTagName(imageElement, "ri:attachment");

  // 다른 페이지의 첨부를 가리키는 이미지는 현재 페이지 첨부와 이름이 같아도 연결하지 않는다.
  if (attachmentElement === null || getElementChildren(attachmentElement).length > 0) {
    return null;
  }

  const attachmentFileName = (attachmentElement.getAttribute("ri:filename") ?? "").trim();

  if (attachmentFileName.length === 0) {
    return null;
  }

  if (options.resolveAttachmentLinkTarget === undefined) {
    // 첨부를 받지 않는 Pull(Pull Current Page)은 이미지 자리를 비우지 않고 안내를 남긴다.
    warnings.push({ type: "unsupported-content", name: "attachment-image" });
    const notice = `${ATTACHMENT_IMAGE_NOTICE_PREFIX} ${attachmentFileName}`;
    return placement === "block" ? `> [!note] ${notice}` : `(${notice})`;
  }

  const attachmentLinkTarget = options.resolveAttachmentLinkTarget(attachmentFileName)?.trim() ?? "";

  if (attachmentLinkTarget.length === 0) {
    return null;
  }

  return canUseWikiLinkPath(attachmentLinkTarget)
    ? `![[${escapeObsidianWikiLinkPart(attachmentLinkTarget)}]]`
    : renderVaultPathMarkdownImage(attachmentFileName, attachmentLinkTarget);
}

function findMacroParameterValue(macroElement: Element, parameterName: string): string {
  for (const childElement of getElementChildren(macroElement)) {
    if (
      getNormalizedTagName(childElement) === "ac:parameter"
      && childElement.getAttribute("ac:name") === parameterName
    ) {
      return getNodeTextContent(childElement).trim();
    }
  }

  return "";
}

function findFirstChildElementByTagName(element: Element, tagName: string): Element | null {
  for (const childElement of getElementChildren(element)) {
    if (getNormalizedTagName(childElement) === tagName) {
      return childElement;
    }
  }

  return null;
}

function findFirstDescendantElementByTagName(element: Element, tagName: string): Element | null {
  for (const childElement of getElementChildren(element)) {
    if (getNormalizedTagName(childElement) === tagName) {
      return childElement;
    }

    const nestedMatch = findFirstDescendantElementByTagName(childElement, tagName);

    if (nestedMatch !== null) {
      return nestedMatch;
    }
  }

  return null;
}

function getNodeTextContent(node: Node): string {
  if (node.nodeType === COMMENT_NODE) {
    return extractCommentText(node.nodeValue ?? "") ?? "";
  }

  return getChildNodes(node).map(getNodeTextContent).join("") || (node.textContent ?? "");
}

function extractCommentText(value: string): string | null {
  const cdataMatch = value.match(/^\[CDATA\[(.*)\]\]$/s);
  return cdataMatch ? cdataMatch[1] : null;
}

function getChildNodes(node: Node): ChildNode[] {
  return Array.from(node.childNodes);
}

function getElementChildren(element: Element): Element[] {
  return getChildNodes(element).filter(isElement);
}

function getNormalizedTagName(element: Element): string {
  return element.tagName.toLowerCase();
}

function isElement(node: Node): node is Element {
  return node.nodeType === ELEMENT_NODE;
}

function isHeadingTagName(tagName: string): boolean {
  return /^h[1-6]$/.test(tagName);
}

function isBlockTagName(tagName: string): boolean {
  return [
    "ac:adf-extension",
    "ac:structured-macro",
    "blockquote",
    "div",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "hr",
    "ol",
    "p",
    "pre",
    "table",
    "ul",
  ].includes(tagName);
}

function isTableCellTagName(tagName: string): boolean {
  return tagName === "td" || tagName === "th";
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, " ");
}

function indentContinuationLines(value: string, indentWidth: number): string {
  return value.replace(/\n/g, `\n${" ".repeat(indentWidth)}`);
}
