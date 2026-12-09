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
      <ac:structured-macro ac:name="chart">
        <ac:parameter ac:name="title">Done</ac:parameter>
      </ac:structured-macro>
    `);

    expect(result).toEqual({
      markdown: "> [!warning] Confluence macro not converted: chart",
      warnings: [{ type: "unsupported-macro", name: "chart" }],
    });
  });

  it("keeps unsupported inline macros visible and returns warnings", () => {
    const result = convertConfluenceStorageToMarkdown(`
      <p>상태 <ac:structured-macro ac:name="chart"><ac:parameter ac:name="title">Done</ac:parameter></ac:structured-macro></p>
    `);

    expect(result).toEqual({
      markdown: "상태 > [!warning] Confluence macro not converted: chart",
      warnings: [{ type: "unsupported-macro", name: "chart" }],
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

  describe("lists", () => {
    it("indents nested lists under ordered items by the ordered marker width", () => {
      const result = convertConfluenceStorageToMarkdown(
        "<ol><li>상위<ol><li>하위<ul><li>손자</li></ul></li></ol></li><li>다음</li></ol>",
      );

      expect(result.markdown).toBe(["1. 상위", "   1. 하위", "      - 손자", "2. 다음"].join("\n"));
    });

    it("indents continuation lines of two-digit ordered items by four spaces", () => {
      const items = Array.from({ length: 10 }, (_, index) => `<li>항목${index + 1}</li>`).join("");
      const result = convertConfluenceStorageToMarkdown(`<ol>${items.replace("항목10", "항목10<ul><li>하위</li></ul>")}</ol>`);

      expect(result.markdown.split("\n").slice(-2)).toEqual(["10. 항목10", "    - 하위"]);
    });

    it("keeps two-space indentation under bullet items", () => {
      const result = convertConfluenceStorageToMarkdown("<ul><li>상위<ul><li>하위</li></ul></li></ul>");

      expect(result.markdown).toBe("- 상위\n  - 하위");
    });
  });

  describe("self-closing tags", () => {
    it("does not let an empty self-closing heading swallow the following headings and tables", () => {
      const result = convertConfluenceStorageToMarkdown(
        "<h2>앞 제목</h2><h3/><h1>뒤 제목</h1><table><tbody><tr><th>열</th></tr><tr><td>값</td></tr></tbody></table>",
      );

      expect(result).toEqual({
        markdown: ["## 앞 제목", "", "# 뒤 제목", "", "| 열 |", "| --- |", "| 값 |"].join("\n"),
        warnings: [],
      });
    });

    it("keeps blocks after a self-closing paragraph as separate blocks", () => {
      const result = convertConfluenceStorageToMarkdown([
        "<p>앞 문단</p><p />",
        '<ac:structured-macro ac:name="code"><ac:plain-text-body><![CDATA[if (a) {\n    run();\n}]]></ac:plain-text-body></ac:structured-macro>',
        '<p/><ac:image ac:src="https://example.com/a.png"><ri:url ri:value="https://example.com/a.png" /></ac:image>',
      ].join(""));

      expect(result).toEqual({
        markdown: [
          "앞 문단",
          "",
          "```",
          "if (a) {",
          "    run();",
          "}",
          "```",
          "",
          "![image](https://example.com/a.png)",
        ].join("\n"),
        warnings: [],
      });
    });

    it("leaves self-closing tag text inside CDATA untouched", () => {
      const result = convertConfluenceStorageToMarkdown(
        '<ac:structured-macro ac:name="code"><ac:plain-text-body><![CDATA[<p/><h3 />]]></ac:plain-text-body></ac:structured-macro>',
      );

      expect(result.markdown).toBe("```\n<p/><h3 />\n```");
    });

    it("does not duplicate line breaks for self-closing void tags", () => {
      const result = convertConfluenceStorageToMarkdown("<p>첫째<br/>둘째<BR/>셋째<br /></p>");

      expect(result.markdown).toBe("첫째\n둘째\n셋째");
    });

    it("does not break on quoted attribute values that contain slash and angle bracket", () => {
      const result = convertConfluenceStorageToMarkdown('<p data-x="a/>b" /><h1>제목</h1>');

      expect(result.markdown).toBe("# 제목");
    });

    it("keeps code bodies after empty self-closing macro parameters", () => {
      const result = convertConfluenceStorageToMarkdown(
        '<ac:structured-macro ac:name="code"><ac:parameter ac:name="language" /><ac:plain-text-body><![CDATA[x = 1]]></ac:plain-text-body></ac:structured-macro>',
      );

      expect(result.markdown).toBe("```\nx = 1\n```");
    });

    it("keeps link labels after self-closing resource identifiers", () => {
      const result = convertConfluenceStorageToMarkdown(
        '<p><ac:link><ri:page ri:content-title="원문"/><ac:link-body>라벨</ac:link-body></ac:link></p>',
      );

      expect(result.markdown).toBe("[[원문|라벨]]");
    });

    it("does not output empty headings", () => {
      const result = convertConfluenceStorageToMarkdown("<h2>제목</h2><h3>  </h3><p>본문</p>");

      expect(result.markdown).toBe("## 제목\n\n본문");
    });
  });

  describe("inline content in block positions", () => {
    it("groups top-level links and text into one paragraph", () => {
      const result = convertConfluenceStorageToMarkdown(
        '<p>앞</p><a href="https://example.com/view?a=1&amp;b=2">문서</a> 참고<h2>다음</h2>',
      );

      expect(result.markdown).toBe("앞\n\n[문서](https://example.com/view?a=1&b=2) 참고\n\n## 다음");
    });

    it("keeps top-level links after a self-closing paragraph", () => {
      const result = convertConfluenceStorageToMarkdown(
        '<p>앞</p><p/><a href="https://example.com/view?a=1&amp;b=2">https://example.com/view?a=1&amp;b=2</a>',
      );

      expect(result.markdown).toBe("앞\n\n[https://example.com/view?a=1&b=2](https://example.com/view?a=1&b=2)");
    });

    it("keeps images wrapped by links as linked images", () => {
      const result = convertConfluenceStorageToMarkdown(
        '<a href="https://example.com/app"><ac:image ac:src="https://example.com/i.png"><ri:url ri:value="https://example.com/i.png" /></ac:image></a>',
      );

      expect(result.markdown).toBe("[![image](https://example.com/i.png)](https://example.com/app)");
    });

    it("escapes link labels that mix an image with text", () => {
      const result = convertConfluenceStorageToMarkdown(
        '<p><a href="https://example.com/app"><ac:image ac:src="https://example.com/i.png"><ri:url ri:value="https://example.com/i.png" /></ac:image> 앱 [열기]</a></p>',
      );

      expect(result.markdown).toBe("[!\\[image\\](https://example.com/i.png) 앱 \\[열기\\]](https://example.com/app)");
    });

    it("groups top-level Confluence links with surrounding text", () => {
      const result = convertConfluenceStorageToMarkdown(
        '<h2>제목</h2>참고: <ac:link><ri:url ri:value="https://example.com/spec" /><ac:link-body>Spec</ac:link-body></ac:link> 확인',
      );

      expect(result.markdown).toBe("## 제목\n\n참고: [Spec](https://example.com/spec) 확인");
    });
  });

  describe("callout macros", () => {
    it.each([
      ["info", "info"],
      ["note", "note"],
      ["warning", "warning"],
      ["tip", "tip"],
    ])("converts %s macros to Obsidian callouts with the title and body", (macroName, calloutType) => {
      const result = convertConfluenceStorageToMarkdown(`
        <ac:structured-macro ac:name="${macroName}">
          <ac:parameter ac:name="title">안내 제목</ac:parameter>
          <ac:rich-text-body><p>첫 문단</p><ul><li>항목</li></ul></ac:rich-text-body>
        </ac:structured-macro>
      `);

      expect(result).toEqual({
        markdown: [`> [!${calloutType}] 안내 제목`, "> 첫 문단", ">", "> - 항목"].join("\n"),
        warnings: [],
      });
    });

    it("converts callout macros without a title", () => {
      const result = convertConfluenceStorageToMarkdown(
        '<ac:structured-macro ac:name="info"><ac:rich-text-body><p>요약본입니다.</p></ac:rich-text-body></ac:structured-macro>',
      );

      expect(result).toEqual({ markdown: "> [!info]\n> 요약본입니다.", warnings: [] });
    });

    it("keeps empty callout macros as callout headers", () => {
      const result = convertConfluenceStorageToMarkdown('<ac:structured-macro ac:name="note" />');

      expect(result).toEqual({ markdown: "> [!note]", warnings: [] });
    });

    it("nests callout macros inside expand macros", () => {
      const result = convertConfluenceStorageToMarkdown(`
        <ac:structured-macro ac:name="expand">
          <ac:parameter ac:name="title">자세히</ac:parameter>
          <ac:rich-text-body>
            <ac:structured-macro ac:name="note"><ac:rich-text-body><p>임시 작성</p></ac:rich-text-body></ac:structured-macro>
          </ac:rich-text-body>
        </ac:structured-macro>
      `);

      expect(result).toEqual({ markdown: "> [!note]- 자세히\n> > [!note]\n> > 임시 작성", warnings: [] });
    });
  });

  describe("status, generated and embed macros", () => {
    it("keeps status macro titles as inline code", () => {
      const result = convertConfluenceStorageToMarkdown(`
        <h2>2.2 Export <ac:structured-macro ac:name="status"><ac:parameter ac:name="colour">Green</ac:parameter><ac:parameter ac:name="title">도메인 리뷰 완료(기획 반영 중)</ac:parameter></ac:structured-macro></h2>
      `);

      expect(result).toEqual({ markdown: "## 2.2 Export `도메인 리뷰 완료(기획 반영 중)`", warnings: [] });
    });

    it("drops status macros without a title", () => {
      const result = convertConfluenceStorageToMarkdown(
        '<p>상태 <ac:structured-macro ac:name="status"><ac:parameter ac:name="colour">Grey</ac:parameter></ac:structured-macro></p>',
      );

      expect(result).toEqual({ markdown: "상태", warnings: [] });
    });

    it("omits table of contents and page tree macros without warnings", () => {
      const result = convertConfluenceStorageToMarkdown(`
        <p>앞</p>
        <ac:structured-macro ac:name="toc"><ac:parameter ac:name="maxLevel">3</ac:parameter></ac:structured-macro>
        <ac:structured-macro ac:name="pagetree"><ac:parameter ac:name="root">@self</ac:parameter></ac:structured-macro>
        <p>뒤</p>
      `);

      expect(result).toEqual({ markdown: "앞\n\n뒤", warnings: [] });
    });

    it("links whiteboard embeds to the Confluence original", () => {
      const result = convertConfluenceStorageToMarkdown(`
        <ac:structured-macro ac:name="native-embed:whiteboard">
          <ac:parameter ac:name="url">https://example.atlassian.net/wiki/spaces/SAFE/whiteboard/331153513</ac:parameter>
        </ac:structured-macro>
      `);

      expect(result).toEqual({
        markdown: "[Confluence 화이트보드](https://example.atlassian.net/wiki/spaces/SAFE/whiteboard/331153513)",
        warnings: [],
      });
    });

    it("keeps whiteboard embeds without a URL as a note", () => {
      const result = convertConfluenceStorageToMarkdown('<ac:structured-macro ac:name="native-embed:whiteboard" />');

      expect(result).toEqual({ markdown: "> [!note] Confluence 화이트보드", warnings: [] });
    });
  });

  describe("inline formatting", () => {
    it.each([
      ["<strong>굵게</strong> <b>굵게2</b>", "**굵게** **굵게2**"],
      ["<em>기울임</em> <i>기울임2</i>", "*기울임* *기울임2*"],
      ["<del>취소</del> <s>취소2</s>", "~~취소~~ ~~취소2~~"],
      ["앞<strong> 굵게 </strong>뒤", "앞 **굵게** 뒤"],
      ["a<strong> </strong>b<em></em>c", "a bc"],
      ["<strong>버전</strong><strong>공통</strong>", "**버전공통**"],
      ["<strong><a href=\"https://example.com\">링크</a></strong>", "**[링크](https://example.com)**"],
      ["가 <strong><em>둘다</em></strong> 나", "가 **<i>둘다</i>** 나"],
      ["<em>a</em><strong>b</strong>", "*a*<b>b</b>"],
      ["<u>밑줄</u> 글자", "밑줄 글자"],
    ])("converts %s", (paragraphHtml, expectedMarkdown) => {
      const result = convertConfluenceStorageToMarkdown(`<p>${paragraphHtml}</p>`);

      expect(result).toEqual({ markdown: expectedMarkdown, warnings: [] });
    });

    it.each([
      ["고도화 <strong>(9.4 참고)</strong>단", "고도화 <b>(9.4 참고)</b>단"],
      ["항목<del>(삭제)</del>끝", "항목<s>(삭제)</s>끝"],
      ["설명<em>(선택)</em>값", "설명<i>(선택)</i>값"],
      ["5*<em>3</em>", "5*<i>3</i>"],
    ])("uses HTML tags where Markdown delimiters would not pair: %s", (paragraphHtml, expectedMarkdown) => {
      const result = convertConfluenceStorageToMarkdown(`<p>${paragraphHtml}</p>`);

      expect(result.markdown).toBe(expectedMarkdown);
    });

    it("drops bold inside headings and keeps other formatting", () => {
      const result = convertConfluenceStorageToMarkdown("<h2><strong>제목</strong> <em>부제</em></h2>");

      expect(result.markdown).toBe("## 제목 *부제*");
    });

    it("drops formatting inside wikilink labels", () => {
      const result = convertConfluenceStorageToMarkdown(
        '<p><ac:link><ri:page ri:content-title="문서" /><ac:link-body><strong>문서</strong></ac:link-body></ac:link> <ac:link><ri:page ri:content-title="문서" /><ac:link-body>다른 <em>이름</em></ac:link-body></ac:link></p>',
      );

      expect(result.markdown).toBe("[[문서]] [[문서|다른 이름]]");
    });

    it("keeps formatting inside table cells", () => {
      const result = convertConfluenceStorageToMarkdown(
        "<table><tbody><tr><th><strong>열</strong></th></tr><tr><td><del>지운 값</del></td></tr></tbody></table>",
      );

      expect(result.markdown).toBe("| **열** |\n| --- |\n| ~~지운 값~~ |");
    });

    it("marks background-colored text as highlight and drops text color", () => {
      const result = convertConfluenceStorageToMarkdown(
        '<p><span style="background-color: rgb(255,213,210);">범위 (고도화)</span> <span style="color: rgb(151,160,175);">회색</span> 가<span style="background-color: #fff0b3;">(고도화)</span>나</p>',
      );

      expect(result.markdown).toBe("==범위 (고도화)== 회색 가<mark>(고도화)</mark>나");
    });

    it("highlights background color nested inside a text color span", () => {
      const result = convertConfluenceStorageToMarkdown(
        '<p><span style="color: rgb(151,160,175);"><span style="background-color: rgb(220,223,228);">조회 기능:</span></span> 설명</p>',
      );

      expect(result.markdown).toBe("==조회 기능:== 설명");
    });
  });

  describe("tables", () => {
    const convertTable = (rowsHtml: string) => convertConfluenceStorageToMarkdown(`<table><tbody>${rowsHtml}</tbody></table>`).markdown;

    it("repeats row-spanned values in every spanned row", () => {
      expect(convertTable(
        '<tr><th>구분</th><th>값</th></tr><tr><td rowspan="2">A</td><td>1</td></tr><tr><td>2</td></tr>',
      )).toBe(["| 구분 | 값 |", "| --- | --- |", "| A | 1 |", "| A | 2 |"].join("\n"));
    });

    it("repeats column-spanned values in every spanned column", () => {
      expect(convertTable(
        '<tr><th>a</th><th>b</th><th>c</th></tr><tr><td colspan="2">합침</td><td>3</td></tr>',
      )).toBe(["| a | b | c |", "| --- | --- | --- |", "| 합침 | 합침 | 3 |"].join("\n"));
    });

    it("fills header groups that mix row and column spans", () => {
      expect(convertTable([
        '<tr><th rowspan="2">항목</th><th colspan="2">기간</th></tr>',
        "<tr><th>시작</th><th>끝</th></tr>",
        "<tr><td>X</td><td>1</td><td>2</td></tr>",
      ].join(""))).toBe([
        "| 항목 | 기간 | 기간 |",
        "| --- | --- | --- |",
        "| 항목 | 시작 | 끝 |",
        "| X | 1 | 2 |",
      ].join("\n"));
    });

    it("clips row spans past the last row and treats invalid spans as one cell", () => {
      expect(convertTable(
        '<tr><th colspan="0">a</th><th colspan="x">b</th></tr><tr><td rowspan="5">c</td><td>d</td></tr>',
      )).toBe(["| a | b |", "| --- | --- |", "| c | d |"].join("\n"));
    });

    it("separates paragraphs and lists inside cells with line breaks", () => {
      expect(convertTable([
        "<tr><th>설명</th><th>규칙</th></tr>",
        "<tr><td><p>첫째</p><p></p><p>둘째</p></td>",
        "<td><p>기준</p><ul><li>가<ul><li>가-1</li></ul></li><li>나 | 다</li></ul></td></tr>",
      ].join(""))).toBe([
        "| 설명 | 규칙 |",
        "| --- | --- |",
        "| 첫째<br>둘째 | 기준<br>- 가<br>  - 가-1<br>- 나 \\| 다 |",
      ].join("\n"));
    });

    it("renders headings in cells as bold text and drops rules and quote markers", () => {
      expect(convertTable([
        "<tr><th>내용</th></tr>",
        "<tr><td><h3><strong>예외</strong> 항목</h3><hr /><blockquote><p>인용 문장</p></blockquote><p>본문</p></td></tr>",
      ].join(""))).toBe(["| 내용 |", "| --- |", "| **예외 항목**<br>인용 문장<br>본문 |"].join("\n"));
    });

    it("groups inline content placed directly in cells", () => {
      expect(convertTable(
        "<tr><th>내용</th></tr><tr><td><strong>굵게</strong> 글자<p>문단</p></td></tr>",
      )).toBe(["| 내용 |", "| --- |", "| **굵게** 글자<br>문단 |"].join("\n"));
    });
  });

  describe("rules, quotes and sync blocks", () => {
    it("converts horizontal rules and block quotes", () => {
      const result = convertConfluenceStorageToMarkdown(
        "<p>앞</p><hr /><blockquote><p>첫 인용</p><ul><li>항목</li></ul></blockquote><p>뒤</p>",
      );

      expect(result).toEqual({ markdown: "앞\n\n---\n\n> 첫 인용\n>\n> - 항목\n\n뒤", warnings: [] });
    });

    it("uses a thematic break that cannot become a heading underline inside list items", () => {
      const result = convertConfluenceStorageToMarkdown("<ul><li>항목<hr /></li></ul>");

      expect(result.markdown).toBe("- 항목\n  ***");
    });

    it("drops empty block quotes", () => {
      expect(convertConfluenceStorageToMarkdown("<blockquote> </blockquote><p>본문</p>").markdown).toBe("본문");
    });

    it("renders only the body of bodied sync blocks", () => {
      const result = convertConfluenceStorageToMarkdown([
        '<ac:adf-extension><ac:adf-node type="bodied-sync-block">',
        '<ac:adf-attribute key="resource-id">ea7f7861-4281-4aec-996e-4f9bad6c89bb</ac:adf-attribute>',
        '<ac:adf-attribute key="local-id">1b1e630b-4877-4c2d-84a8-b8f3cd928d23</ac:adf-attribute>',
        "<ac:adf-content><h2>공통 필드</h2><p>본문</p></ac:adf-content>",
        "</ac:adf-node><ac:adf-fallback><h2>공통 필드</h2><p>본문</p></ac:adf-fallback></ac:adf-extension>",
      ].join(""));

      expect(result).toEqual({ markdown: "## 공통 필드\n\n본문", warnings: [] });
    });

    it("links reference sync blocks to the source page and warns", () => {
      const storage = [
        '<p />',
        '<ac:adf-extension><ac:adf-node type="sync-block">',
        '<ac:adf-attribute key="resource-id">confluence-page/23068711/c6c7cb9e-d620-4f0e-99df-5bf8f9f6753b</ac:adf-attribute>',
        '<ac:adf-attribute key="local-id">4893c0d5-af2e-4919-9526-7f910757f9dd</ac:adf-attribute>',
        '<ac:adf-mark key="breakout"><ac:adf-attribute key="mode">wide</ac:adf-attribute><ac:adf-attribute key="width">4000</ac:adf-attribute></ac:adf-mark>',
        "</ac:adf-node><ac:adf-fallback><p>Sync Block</p></ac:adf-fallback></ac:adf-extension>",
      ].join("");

      expect(convertConfluenceStorageToMarkdown(storage, {
        resolvePageUrl: (pageId) => `https://example.atlassian.net/wiki/pages/viewpage.action?pageId=${pageId}`,
      })).toEqual({
        markdown: "> [!info] Confluence 동기화 블록: 내용은 [원본 페이지](https://example.atlassian.net/wiki/pages/viewpage.action?pageId=23068711)에 있습니다",
        warnings: [{ type: "unsupported-content", name: "sync-block" }],
      });
      expect(convertConfluenceStorageToMarkdown(storage).markdown).toBe(
        "> [!info] Confluence 동기화 블록: 내용은 원본 페이지(ID 23068711)에 있습니다",
      );
    });

    it("renders the fallback of other ADF extensions and warns", () => {
      const result = convertConfluenceStorageToMarkdown(
        '<ac:adf-extension><ac:adf-node type="decision-list"><ac:adf-attribute key="local-id">x</ac:adf-attribute></ac:adf-node><ac:adf-fallback><p>결정 사항</p></ac:adf-fallback></ac:adf-extension>',
      );

      expect(result).toEqual({
        markdown: "결정 사항",
        warnings: [{ type: "unsupported-content", name: "decision-list" }],
      });
    });
  });

  describe("mentions, dates, emoticons, images and attachment links", () => {
    it("keeps user mentions as placeholders or their link body", () => {
      const result = convertConfluenceStorageToMarkdown(
        '<p>담당: <ac:link><ri:user ri:account-id="712020:abc" /></ac:link>, <ac:link><ri:user ri:account-id="712020:def" /><ac:link-body>홍길동</ac:link-body></ac:link></p>',
      );

      expect(result).toEqual({ markdown: "담당: @사용자, @홍길동", warnings: [] });
    });

    it("keeps time values", () => {
      expect(convertConfluenceStorageToMarkdown('<p>마감 <time datetime="2026-12-04" /> 까지</p>').markdown).toBe(
        "마감 2026-12-04 까지",
      );
    });

    it("keeps emoticon fallbacks", () => {
      const result = convertConfluenceStorageToMarkdown([
        '<p><ac:emoticon ac:name="blue-star" ac:emoji-shortname=":star:" ac:emoji-fallback="⭐" /> 중요</p>',
        '<p><ac:emoticon ac:name="blue-star" ac:emoji-shortname=":star:" /> 짧은 이름</p>',
        '<p><ac:emoticon ac:name="tick" /> 이름만</p>',
      ].join(""));

      expect(result.markdown).toBe("⭐ 중요\n\n:star: 짧은 이름\n\n:tick: 이름만");
    });

    it("uses image alt text as the image label", () => {
      const result = convertConfluenceStorageToMarkdown(
        '<ac:image ac:alt="icon" ac:src="https://example.com/i.png"><ri:url ri:value="https://example.com/i.png" /></ac:image>',
      );

      expect(result.markdown).toBe("![icon](https://example.com/i.png)");
    });

    it("links attachment links to downloaded attachments", () => {
      const storage = [
        '<p><ac:link><ri:attachment ri:filename="proto.html" /><ac:plain-text-link-body><![CDATA[계약 종료 프로토타입]]></ac:plain-text-link-body></ac:link></p>',
        '<p><ac:link><ri:attachment ri:filename="[v2] spec.pdf" /></ac:link></p>',
      ].join("");

      expect(convertConfluenceStorageToMarkdown(storage, {
        resolveAttachmentLinkTarget: (fileName) => `confluence/Root/Root.assets/${fileName}`,
      }).markdown).toBe([
        "[[confluence/Root/Root.assets/proto.html|계약 종료 프로토타입]]",
        "",
        "[\\[v2\\] spec.pdf](<confluence/Root/Root.assets/[v2] spec.pdf>)",
      ].join("\n"));
      expect(convertConfluenceStorageToMarkdown(storage).markdown).toBe("계약 종료 프로토타입\n\n[v2] spec.pdf");
    });

    it("leaves a notice and a warning for attachment images when no attachment resolver is given", () => {
      const result = convertConfluenceStorageToMarkdown(
        '<ac:image><ri:attachment ri:filename="diagram.png" /></ac:image><p>앞 <ac:image><ri:attachment ri:filename="icon.svg" /></ac:image> 뒤</p>',
      );

      expect(result).toEqual({
        markdown: "> [!note] Confluence attachment image: diagram.png\n\n앞 (Confluence attachment image: icon.svg) 뒤",
        warnings: [
          { type: "unsupported-content", name: "attachment-image" },
          { type: "unsupported-content", name: "attachment-image" },
        ],
      });
    });
  });
});

