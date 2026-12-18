import { describe, it, expect } from "vitest";
import {
  buildOgImageElement,
  readOgImageInput,
  type OgChild,
  type OgElement,
} from "../../app/lib/og-image-template";

function walk(node: OgChild, visit: (el: OgElement) => void) {
  if (typeof node === "string") return;
  visit(node);
  const children = node.props.children;
  for (const child of Array.isArray(children) ? children : children ? [children] : []) {
    walk(child, visit);
  }
}

function textOf(node: OgChild): string[] {
  if (typeof node === "string") return [node];
  const children = node.props.children;
  return (Array.isArray(children) ? children : children ? [children] : []).flatMap(textOf);
}

describe("readOgImageInput", () => {
  it("reads title, subtitle and type", () => {
    const input = readOgImageInput(
      new URL("https://viewroyal.ai/api/og-image?title=Budget&subtitle=Jan+5&type=meeting"),
    );
    expect(input).toEqual({ title: "Budget", subtitle: "Jan 5", type: "meeting" });
  });

  it("falls back to defaults", () => {
    const input = readOgImageInput(new URL("https://viewroyal.ai/api/og-image"));
    expect(input).toEqual({ title: "ViewRoyal.ai", subtitle: "", type: "default" });
  });

  it("clips very long titles", () => {
    const input = readOgImageInput(
      new URL(`https://viewroyal.ai/api/og-image?title=${"a".repeat(500)}`),
    );
    expect(input.title.length).toBeLessThanOrEqual(140);
    expect(input.title.endsWith("…")).toBe(true);
  });
});

describe("buildOgImageElement", () => {
  const tricky = {
    title: `Mayor & Council's "Plan" <2027> – Q&A`,
    subtitle: "Completed & adopted",
    type: "matter",
  };

  it("makes every box a flex container so satori accepts multiple children", () => {
    walk(buildOgImageElement(tricky), (el) => {
      expect(el.props.style?.display).toBe("flex");
    });
  });

  it("keeps special characters as plain text, unescaped", () => {
    const text = textOf(buildOgImageElement(tricky));
    expect(text).toContain(tricky.title);
    expect(text).toContain(tricky.subtitle);
    expect(text.join(" ")).not.toMatch(/&amp;|&#0?39;|&quot;|&lt;/);
  });

  it("leaves out the subtitle row when there is none", () => {
    const text = textOf(buildOgImageElement({ ...tricky, subtitle: "" }));
    expect(text).toEqual(["Council Matter", tricky.title, "ViewRoyal.ai", "Council Meeting Intelligence"]);
  });

  it("uses a smaller font for long titles", () => {
    const sizes: number[] = [];
    walk(buildOgImageElement({ ...tricky, title: "x".repeat(80) }), (el) => {
      if (el.props.style?.fontWeight === 900 && el.props.style?.color === "white") {
        sizes.push(el.props.style.fontSize as number);
      }
    });
    expect(sizes).toEqual([42]);
  });
});
