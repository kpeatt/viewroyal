import { describe, it, expect } from "vitest";
import { ogImageKey, readOgImageParams } from "../../app/lib/og-image-key";

function params(query: string) {
  return readOgImageParams(new URL(`https://viewroyal.ai/api/og-image?${query}`));
}

describe("readOgImageParams", () => {
  it("reads type, title and subtitle", () => {
    expect(params("title=Regular+Council+Meeting&subtitle=2024-05-14&type=meeting")).toEqual({
      type: "meeting",
      title: "Regular Council Meeting",
      subtitle: "2024-05-14",
    });
  });

  it("fills in defaults", () => {
    expect(params("")).toEqual({ type: "default", title: "ViewRoyal.ai", subtitle: "" });
  });

  it("collapses whitespace", () => {
    expect(params("title=%20A%20%20%0Ab%20").title).toBe("A b");
  });

  it("accepts parameter names left HTML-escaped by crawlers", () => {
    expect(params("title=Tax+Rates+Bylaw&amp;subtitle=Adopted&amp;type=matter")).toEqual({
      type: "matter",
      title: "Tax Rates Bylaw",
      subtitle: "Adopted",
    });
  });
});

describe("ogImageKey", () => {
  // Same vectors as apps/pipeline/tests/core/test_og_images.py, so the
  // site and the pipeline agree on where each image lives.
  it("matches the pipeline's key", async () => {
    expect(
      await ogImageKey({ type: "meeting", title: "Regular Council Meeting", subtitle: "2024-05-14" }),
    ).toBe("og/v1/5ce3cc84da7ba8abf5ff5bd4a4b3d917.png");
    expect(await ogImageKey(params(""))).toBe("og/v1/96772b1d240825b826a67ba96cae15db.png");
  });

  it("keeps special characters as they are", async () => {
    const a = await ogImageKey(params("title=Bylaws+%26+Policies&type=bylaw"));
    const b = await ogImageKey({ type: "bylaw", title: "Bylaws & Policies", subtitle: "" });
    expect(a).toBe(b);
  });
});
