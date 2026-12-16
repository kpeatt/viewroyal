// Social preview image layout, built as a plain element tree for satori.
//
// We used to hand workers-og an HTML string. Its HTML parser turns every text
// chunk from HTMLRewriter into its own child node, and a title with an escaped
// character (&amp;, &#039;, ...) comes through as several chunks. satori then
// throws "Expected <div> to have explicit display: flex ... if it has more than
// one child node", after the 200 headers were already sent, so crawlers got a
// broken image and nothing could be cached. Passing the tree directly skips the
// parser (and the need to escape text) entirely.

export interface OgElement {
  type: string;
  props: {
    style?: Record<string, string | number>;
    children?: OgChild | OgChild[];
  };
}
export type OgChild = OgElement | string;

export interface OgImageInput {
  title: string;
  subtitle: string;
  type: string;
}

const MAX_TITLE_LENGTH = 140;
const MAX_SUBTITLE_LENGTH = 120;

export function typeLabel(type: string): string {
  switch (type) {
    case "meeting":
      return "Council Meeting";
    case "person":
      return "Council Member";
    case "search":
      return "Search Result";
    case "bylaw":
      return "Bylaw";
    case "matter":
      return "Council Matter";
    case "election":
      return "Election";
    default:
      return "ViewRoyal.ai";
  }
}

function clip(text: string, max: number): string {
  const trimmed = text.replace(/\s+/g, " ").trim();
  return trimmed.length > max ? `${trimmed.slice(0, max - 1).trimEnd()}…` : trimmed;
}

/** Reads title, subtitle and type from the og-image URL's query string. */
export function readOgImageInput(url: URL): OgImageInput {
  return {
    title: clip(url.searchParams.get("title") || "ViewRoyal.ai", MAX_TITLE_LENGTH) ||
      "ViewRoyal.ai",
    subtitle: clip(url.searchParams.get("subtitle") || "", MAX_SUBTITLE_LENGTH),
    type: url.searchParams.get("type") || "default",
  };
}

function div(
  style: Record<string, string | number>,
  children: OgChild | OgChild[],
): OgElement {
  // Every box is a flex container, so satori never rejects one for having
  // more than one child.
  return { type: "div", props: { style: { display: "flex", ...style }, children } };
}

export function buildOgImageElement({ title, subtitle, type }: OgImageInput): OgElement {
  const fontSize = title.length > 60 ? 42 : 56;

  const top: OgChild[] = [
    div({ alignItems: "center", gap: 12 }, [
      div(
        {
          background: "#2563eb",
          color: "white",
          fontSize: 14,
          fontWeight: 800,
          padding: "6px 16px",
          borderRadius: 9999,
          textTransform: "uppercase",
          letterSpacing: "0.1em",
        },
        typeLabel(type),
      ),
    ]),
    div(
      {
        color: "white",
        fontSize,
        fontWeight: 900,
        lineHeight: 1.1,
        maxWidth: 1000,
        overflow: "hidden",
      },
      title,
    ),
  ];
  if (subtitle) {
    top.push(div({ color: "#a1a1aa", fontSize: 24, fontWeight: 600 }, subtitle));
  }

  return div(
    {
      flexDirection: "column",
      width: 1200,
      height: 630,
      background: "linear-gradient(135deg, #18181b 0%, #27272a 100%)",
      padding: 60,
      justifyContent: "space-between",
    },
    [
      div({ flexDirection: "column", gap: 16 }, top),
      div({ alignItems: "center", justifyContent: "space-between" }, [
        div({ alignItems: "center", gap: 12 }, [
          div({ color: "#3b82f6", fontSize: 28, fontWeight: 900 }, "ViewRoyal.ai"),
          div(
            { color: "#52525b", fontSize: 18, fontWeight: 500 },
            "Council Meeting Intelligence",
          ),
        ]),
      ]),
    ],
  );
}
