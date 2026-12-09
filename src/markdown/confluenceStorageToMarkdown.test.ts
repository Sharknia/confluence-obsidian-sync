import { describe, expect, it } from "vitest";

import { convertConfluenceStorageToMarkdown } from "./confluenceStorageToMarkdown";

describe("convertConfluenceStorageToMarkdown", () => {
  it("converts common Confluence storage blocks to Markdown", () => {
    const result = convertConfluenceStorageToMarkdown(`
      <h1>Project Plan</h1>
      <p>Read the <a href="https://example.com/spec">spec</a>.</p>
      <ul>
        <li>First item</li>
        <li>Second item</li>
      </ul>
      <ol>
        <li>Step one</li>
        <li>Step two</li>
      </ol>
    `);

    expect(result).toEqual({
      markdown: [
        "# Project Plan",
        "",
        "Read the [spec](https://example.com/spec).",
        "",
        "- First item",
        "- Second item",
        "",
        "1. Step one",
        "2. Step two",
      ].join("\n"),
      warnings: [],
    });
  });

  it("converts sampled Confluence page links to Obsidian wikilinks", () => {
    const result = convertConfluenceStorageToMarkdown(`
      <p>
        참고:
        <ac:link ac:local-id="10bd6237cc2b" ac:card-appearance="inline">
          <ri:page ri:content-title="Multi-Org 구조 및 관련 정책" ri:version-at-save="13" />
          <ac:link-body>Multi-Org 구조 및 관련 정책</ac:link-body>
        </ac:link>
      </p>
    `);

    expect(result).toEqual({
      markdown: "참고: [[Multi-Org 구조 및 관련 정책]]",
      warnings: [],
    });
  });

  it("uses a page link target resolver when converting Confluence page links", () => {
    const result = convertConfluenceStorageToMarkdown(
      `
        <p>
          <ac:link>
            <ri:page ri:content-title="Team: API / Sync?" />
            <ac:link-body>API Sync</ac:link-body>
          </ac:link>
        </p>
      `,
      {
        resolvePageLinkTarget: (contentTitle) => (contentTitle === "Team: API / Sync?" ? "Team API Sync" : contentTitle),
      },
    );

    expect(result).toEqual({
      markdown: "[[Team API Sync|API Sync]]",
      warnings: [],
    });
  });

  it("renders page links whose target has wikilink-unsafe characters as exact-path Markdown links", () => {
    const result = convertConfluenceStorageToMarkdown(
      `
        <p>
          <ac:link>
            <ri:page ri:content-title="Team | API] Sync" />
            <ac:link-body>API |
              Sync]</ac:link-body>
          </ac:link>
        </p>
      `,
      {
        resolvePageLinkTarget: () => `Docs | Team]
API`,
      },
    );

    expect(result).toEqual({
      markdown: "[API | Sync\\]](<Docs | Team]%0AAPI.md>)",
      warnings: [],
    });
  });

  it("links pages under bracketed folders with the exact vault path instead of a wikilink", () => {
    const result = convertConfluenceStorageToMarkdown(
      `
        <p>
          <ac:link><ri:page ri:content-title="[R2] 감사 로그 기획서" /></ac:link>
          <ac:link><ri:page ri:content-title="일반 문서" /></ac:link>
        </p>
      `,
      {
        resolvePageLinkTarget: (contentTitle) =>
          contentTitle === "일반 문서"
            ? "confluence/기획/일반 문서"
            : `confluence/기획/[Safety DB] 상위기획서/${contentTitle}`,
      },
    );

    expect(result).toEqual({
      markdown:
        "[\\[R2\\] 감사 로그 기획서](<confluence/기획/[Safety DB] 상위기획서/[R2] 감사 로그 기획서.md>) [[confluence/기획/일반 문서]]",
      warnings: [],
    });
  });

  it("links and embeds attachments under wikilink-unsafe paths as exact-path Markdown links", () => {
    const result = convertConfluenceStorageToMarkdown(
      `
        <ac:structured-macro ac:name="view-file">
          <ac:parameter ac:name="name"><ri:attachment ri:filename="[v2] spec^1.pdf" /></ac:parameter>
        </ac:structured-macro>
        <ac:image><ri:attachment ri:filename="image-20261203-045136.png" /></ac:image>
      `,
      {
        resolveAttachmentLinkTarget: (attachmentFileName) =>
          `confluence/02. 상위 기획서/[Safety DB] 상위기획서 - Export.assets/${attachmentFileName}`,
      },
    );

    expect(result).toEqual({
      markdown: [
        "[\\[v2\\] spec^1.pdf](<confluence/02. 상위 기획서/[Safety DB] 상위기획서 - Export.assets/[v2] spec^1.pdf>)",
        "![image-20261203-045136.png](<confluence/02. 상위 기획서/[Safety DB] 상위기획서 - Export.assets/image-20261203-045136.png>)",
      ].join("\n\n"),
      warnings: [],
    });
  });

  it("percent-encodes characters that cannot appear inside an angle-bracket link destination", () => {
    const result = convertConfluenceStorageToMarkdown(
      `<ac:image><ri:attachment ri:filename="chart.png" /></ac:image>`,
      { resolveAttachmentLinkTarget: () => "confluence/[A] 100% <draft>\\notes\r\n/chart.png" },
    );

    expect(result).toEqual({
      markdown: "![chart.png](<confluence/[A] 100%25 %3Cdraft%3E%5Cnotes%0D%0A/chart.png>)",
      warnings: [],
    });
  });

  it("converts Confluence URL links to Markdown links", () => {
    const result = convertConfluenceStorageToMarkdown(`
      <p>
        <ac:link>
          <ri:url ri:value="https://example.com/spec" />
          <ac:link-body>Spec</ac:link-body>
        </ac:link>
      </p>
    `);

    expect(result).toEqual({
      markdown: "[Spec](https://example.com/spec)",
      warnings: [],
    });
  });

  it("converts Confluence plain text link bodies to Markdown links", () => {
    const result = convertConfluenceStorageToMarkdown(`
      <p>
        <ac:link>
          <ri:url ri:value="https://example.com/plain" />
          <ac:plain-text-link-body><![CDATA[Plain Spec]]></ac:plain-text-link-body>
        </ac:link>
      </p>
    `);

    expect(result).toEqual({
      markdown: "[Plain Spec](https://example.com/plain)",
      warnings: [],
    });
  });

  it("escapes Markdown link labels and destinations when converting URL links", () => {
    const result = convertConfluenceStorageToMarkdown(`
      <p>
        <a href="https://example.com/a b)c
d">A [ref] link</a>
        <ac:link>
          <ri:url ri:value="https://example.com/spec draft).html" />
          <ac:link-body>Spec [draft]</ac:link-body>
        </ac:link>
      </p>
    `);

    expect(result).toEqual({
      markdown: "[A \\[ref\\] link](https://example.com/a%20b\\)c%20d) [Spec \\[draft\\]](https://example.com/spec%20draft\\).html)",
      warnings: [],
    });
  });

  it("escapes backslashes before brackets in Markdown link labels", () => {
    const result = convertConfluenceStorageToMarkdown(
      '<p><a href="https://example.com/spec">Path \\[draft]</a></p>',
    );

    expect(result).toEqual({
      markdown: String.raw`[Path \\\[draft\]](https://example.com/spec)`,
      warnings: [],
    });
  });

  it("converts sampled Confluence URL images to Markdown images", () => {
    const result = convertConfluenceStorageToMarkdown(`
      <ac:image ac:align="center" ac:layout="center" ac:original-height="310" ac:original-width="915" ac:width="756" ac:src="https://example.com/image.png">
        <ri:url ri:value="https://example.com/image.png" />
      </ac:image>
    `);

    expect(result).toEqual({
      markdown: "![image](https://example.com/image.png)",
      warnings: [],
    });
  });

  it("escapes Markdown image destinations when converting URL images", () => {
    const result = convertConfluenceStorageToMarkdown(`
      <ac:image ac:src="https://example.com/image draft).png">
        <ri:url ri:value="https://example.com/image draft).png" />
      </ac:image>
    `);

    expect(result).toEqual({
      markdown: "![image](https://example.com/image%20draft\\).png)",
      warnings: [],
    });
  });

  it("converts inline Confluence images inside paragraphs", () => {
    const result = convertConfluenceStorageToMarkdown(`
      <p>Before <ac:image ac:src="https://example.com/inline.png"><ri:url ri:value="https://example.com/inline.png" /></ac:image> After</p>
    `);

    expect(result).toEqual({
      markdown: "Before ![image](https://example.com/inline.png) After",
      warnings: [],
    });
  });

  it("embeds downloaded page attachment images as Obsidian embeds", () => {
    const resolvedFileNames: string[] = [];
    const result = convertConfluenceStorageToMarkdown(
      `
      <ac:image ac:width="400"><ri:attachment ri:filename="diagram.png" /></ac:image>
      <p>Inline <ac:image><ri:attachment ri:filename="icon.svg" /></ac:image> image</p>
    `,
      {
        resolveAttachmentLinkTarget: (attachmentFileName) => {
          resolvedFileNames.push(attachmentFileName);
          return `confluence/Root/Root.assets/${attachmentFileName}`;
        },
      },
    );

    expect(resolvedFileNames).toEqual(["diagram.png", "icon.svg"]);
    expect(result).toEqual({
      markdown: "![[confluence/Root/Root.assets/diagram.png]]\n\nInline ![[confluence/Root/Root.assets/icon.svg]] image",
      warnings: [],
    });
  });

  it("does not resolve attachment images that belong to another page or were not downloaded", () => {
    const resolvedFileNames: string[] = [];
    const result = convertConfluenceStorageToMarkdown(
      `
      <ac:image><ri:attachment ri:filename="shared.png"><ri:page ri:content-title="Other Page" /></ri:attachment></ac:image>
      <ac:image><ri:attachment ri:filename="missing.png" /></ac:image>
    `,
      {
        resolveAttachmentLinkTarget: (attachmentFileName) => {
          resolvedFileNames.push(attachmentFileName);
          return null;
        },
      },
    );

    expect(resolvedFileNames).toEqual(["missing.png"]);
    expect(result).toEqual({ markdown: "", warnings: [] });
  });

  it("converts Confluence code macros to fenced code blocks", () => {
    const result = convertConfluenceStorageToMarkdown(`
      <ac:structured-macro ac:name="code">
        <ac:parameter ac:name="language">typescript</ac:parameter>
        <ac:plain-text-body><![CDATA[const answer = 42;
console.log(answer);]]></ac:plain-text-body>
      </ac:structured-macro>
    `);

    expect(result).toEqual({
      markdown: "```typescript\nconst answer = 42;\nconsole.log(answer);\n```",
      warnings: [],
    });
  });

  it("uses safe code fences and sanitizes code macro languages", () => {
    const result = convertConfluenceStorageToMarkdown([
      '<ac:structured-macro ac:name="code">',
      '<ac:parameter ac:name="language">ts\na\na`</ac:parameter>',
      '<ac:plain-text-body><![CDATA[before',
      '```ts',
      'after]]></ac:plain-text-body>',
      '</ac:structured-macro>',
    ].join("\n"));

    expect(result).toEqual({
      markdown: "````tsaa\nbefore\n```ts\nafter\n````",
      warnings: [],
    });
  });

  it("uses safe code fences for pre blocks", () => {
    const result = convertConfluenceStorageToMarkdown(["<pre>before", "```", "after</pre>"].join("\n"));

    expect(result).toEqual({
      markdown: "````\nbefore\n```\nafter\n````",
      warnings: [],
    });
  });

  it("uses safe inline code delimiters", () => {
    const result = convertConfluenceStorageToMarkdown(`<p>Run <code>a \` b</code> now.</p>`);

    expect(result).toEqual({
      markdown: "Run ``a ` b`` now.",
      warnings: [],
    });
  });

  it("pads inline code when content edges could merge with delimiters", () => {
    const result = convertConfluenceStorageToMarkdown([
      "<p>",
      "<code>`starts</code>",
      " ",
      "<code>ends`</code>",
      " ",
      "<code> spaced </code>",
      "</p>",
    ].join(""));

    expect(result).toEqual({
      markdown: "`` `starts `` `` ends` `` ` spaced `",
      warnings: [],
    });
  });

  it("converts Jira macros to issue links when a resolver is provided", () => {
    const result = convertConfluenceStorageToMarkdown(
      `
        <p>
          관련 이슈:
          <ac:structured-macro ac:name="jira">
            <ac:parameter ac:name="key">IS-1251</ac:parameter>
            <ac:parameter ac:name="server">System Jira</ac:parameter>
          </ac:structured-macro>
        </p>
      `,
      {
        resolveJiraIssueUrl: (issueKey) => `https://selta.atlassian.net/browse/${issueKey}`,
      },
    );

    expect(result).toEqual({
      markdown: "관련 이슈: [IS-1251](https://selta.atlassian.net/browse/IS-1251)",
      warnings: [],
    });
  });

  it("converts Confluence expand macros to foldable Obsidian callouts", () => {
    const result = convertConfluenceStorageToMarkdown(`
      <ac:structured-macro ac:name="expand">
        <ac:parameter ac:name="title">More details</ac:parameter>
        <ac:rich-text-body>
          <p>First paragraph</p>
          <ul>
            <li>One</li>
            <li>Two</li>
          </ul>
        </ac:rich-text-body>
      </ac:structured-macro>
    `);

    expect(result).toEqual({
      markdown: [
        "> [!note]- More details",
        "> First paragraph",
        ">",
        "> - One",
        "> - Two",
      ].join("\n"),
      warnings: [],
    });
  });

  it("uses the Confluence expand default title when the title is blank", () => {
    const result = convertConfluenceStorageToMarkdown(`
      <ac:structured-macro ac:name="expand">
        <ac:parameter ac:name="title">   </ac:parameter>
        <ac:rich-text-body>
          <p>Hidden body</p>
        </ac:rich-text-body>
      </ac:structured-macro>
    `);

    expect(result).toEqual({
      markdown: [
        "> [!note]- Click here to expand...",
        "> Hidden body",
      ].join("\n"),
      warnings: [],
    });
  });

  it("normalizes Confluence expand titles before rendering callout headers", () => {
    const result = convertConfluenceStorageToMarkdown(`
      <ac:structured-macro ac:name="expand">
        <ac:parameter ac:name="title">  More
   details	 now  </ac:parameter>
        <ac:rich-text-body>
          <p>Hidden body</p>
        </ac:rich-text-body>
      </ac:structured-macro>
    `);

    expect(result).toEqual({
      markdown: [
        "> [!note]- More details now",
        "> Hidden body",
      ].join("\n"),
      warnings: [],
    });
  });

  it("uses the Confluence expand default title when the title parameter is missing", () => {
    const result = convertConfluenceStorageToMarkdown(`
      <ac:structured-macro ac:name="expand">
        <ac:rich-text-body>
          <p>Hidden body</p>
        </ac:rich-text-body>
      </ac:structured-macro>
    `);

    expect(result).toEqual({
      markdown: [
        "> [!note]- Click here to expand...",
        "> Hidden body",
      ].join("\n"),
      warnings: [],
    });
  });

  it("keeps empty Confluence expand macros as foldable callout headers", () => {
    const result = convertConfluenceStorageToMarkdown(`
      <ac:structured-macro ac:name="expand">
        <ac:parameter ac:name="title">Empty details</ac:parameter>
      </ac:structured-macro>
    `);

    expect(result).toEqual({
      markdown: "> [!note]- Empty details",
      warnings: [],
    });
  });

  it("keeps Confluence expand macros with blank rich text bodies as foldable callout headers", () => {
    const result = convertConfluenceStorageToMarkdown(`
      <ac:structured-macro ac:name="expand">
        <ac:parameter ac:name="title">Blank body</ac:parameter>
        <ac:rich-text-body>   </ac:rich-text-body>
      </ac:structured-macro>
    `);

    expect(result).toEqual({
      markdown: "> [!note]- Blank body",
      warnings: [],
    });
  });

  it("preserves nested Confluence expand macros as nested foldable callouts", () => {
    const result = convertConfluenceStorageToMarkdown(`
      <ac:structured-macro ac:name="expand">
        <ac:parameter ac:name="title">Outer</ac:parameter>
        <ac:rich-text-body>
          <p>Outer body</p>
          <ac:structured-macro ac:name="expand">
            <ac:parameter ac:name="title">Inner</ac:parameter>
            <ac:rich-text-body>
              <p>Inner body</p>
            </ac:rich-text-body>
          </ac:structured-macro>
        </ac:rich-text-body>
      </ac:structured-macro>
    `);

    expect(result).toEqual({
      markdown: [
        "> [!note]- Outer",
        "> Outer body",
        ">",
        "> > [!note]- Inner",
        "> > Inner body",
      ].join("\n"),
      warnings: [],
    });
  });

  it("keeps Confluence view-file macros as notes when no local attachment resolver is provided", () => {
    const result = convertConfluenceStorageToMarkdown(`
      <ac:structured-macro ac:name="view-file">
        <ac:parameter ac:name="name">
          <ri:attachment ri:filename="nav-prototype_6.html" ri:version-at-save="2" />
        </ac:parameter>
      </ac:structured-macro>
    `);

    expect(result).toEqual({
      markdown: "> [!note] Confluence attachment viewer: nav-prototype_6.html",
      warnings: [],
    });
  });

  it("converts Confluence view-file macros to Obsidian links when a local attachment resolver is provided", () => {
    const result = convertConfluenceStorageToMarkdown(
      `
        <ac:structured-macro ac:name="view-file">
          <ac:parameter ac:name="name">
            <ri:attachment ri:filename="nav-prototype_6.html" ri:version-at-save="2" />
          </ac:parameter>
        </ac:structured-macro>
      `,
      {
        resolveAttachmentLinkTarget: (attachmentFileName) =>
          attachmentFileName === "nav-prototype_6.html"
            ? "confluence/Root/Home Navigation.assets/nav-prototype_6.html"
            : null,
      },
    );

    expect(result).toEqual({
      markdown: "[[confluence/Root/Home Navigation.assets/nav-prototype_6.html|nav-prototype_6.html]]",
      warnings: [],
    });
  });

  it("converts basic tables and escapes pipes inside cells", () => {
    const result = convertConfluenceStorageToMarkdown(`
      <table>
        <tbody>
          <tr><th>Name</th><th>Value</th></tr>
          <tr><td>Alpha | Beta</td><td>Ready</td></tr>
        </tbody>
      </table>
    `);

    expect(result).toEqual({
      markdown: ["| Name | Value |", "| --- | --- |", "| Alpha \\| Beta | Ready |"].join("\n"),
      warnings: [],
    });
  });

  it("keeps unsupported macros visible and returns warnings", () => {
    const result = convertConfluenceStorageToMarkdown(`
      <ac:structured-macro ac:name="status">
        <ac:parameter ac:name="title">Done</ac:parameter>
      </ac:structured-macro>
    `);

    expect(result).toEqual({
      markdown: "> [!warning] Confluence macro not converted: status",
      warnings: [{ type: "unsupported-macro", name: "status" }],
    });
  });

  it("keeps unsupported inline macros visible and returns warnings", () => {
    const result = convertConfluenceStorageToMarkdown(`
      <p>상태 <ac:structured-macro ac:name="status"><ac:parameter ac:name="title">Done</ac:parameter></ac:structured-macro></p>
    `);

    expect(result).toEqual({
      markdown: "상태 > [!warning] Confluence macro not converted: status",
      warnings: [{ type: "unsupported-macro", name: "status" }],
    });
  });

  it("ignores regular HTML comments while preserving CDATA code bodies", () => {
    const paragraphResult = convertConfluenceStorageToMarkdown("<p>a<!--hidden-->b</p>");
    const codeResult = convertConfluenceStorageToMarkdown(`
      <ac:structured-macro ac:name="code">
        <ac:plain-text-body><![CDATA[const value = "<keep>";]]></ac:plain-text-body>
      </ac:structured-macro>
    `);

    expect(paragraphResult.markdown).toBe("ab");
    expect(codeResult.markdown).toBe("```\nconst value = \"<keep>\";\n```");
  });
});
