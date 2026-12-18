import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { SiteCreditFooter } from "../src/components/SiteCreditFooter";

describe("SiteCreditFooter", () => {
  it("renders the approved credit with nofollow GekkoTech link", () => {
    const html = renderToStaticMarkup(<SiteCreditFooter />);
    expect(html).toContain("© 2026 Kruispad");
    expect(html).toContain("Supported by");
    expect(html).toContain("GekkoTech");
    expect(html).toContain('href="https://gekkotech.co.za"');
    expect(html).toContain('rel="nofollow noopener"');
    expect(html).toContain('target="_blank"');
  });
});

describe("index.html SEO footer", () => {
  it("includes a static crawler footer outside #root", () => {
    const indexHtml = readFileSync(resolve(__dirname, "../index.html"), "utf8");
    expect(indexHtml).toContain('id="site-credit-seo"');
    expect(indexHtml).toContain("© 2026 Kruispad");
    expect(indexHtml).toContain("Supported by");
    expect(indexHtml).toContain('href="https://gekkotech.co.za"');
    expect(indexHtml).toContain('rel="nofollow noopener"');
    expect(indexHtml).toContain('target="_blank"');
    // Static sibling of #root (not inside it) so crawlers see credit before React.
    const rootIdx = indexHtml.indexOf('id="root"');
    const seoIdx = indexHtml.indexOf('id="site-credit-seo"');
    expect(rootIdx).toBeGreaterThan(-1);
    expect(seoIdx).toBeGreaterThan(rootIdx);
  });
});
