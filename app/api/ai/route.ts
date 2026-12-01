import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const maxDuration = 120;

interface AIRequest {
  prompt: string;
  system?: string;
  maxTokens?: number;
  useWebSearch?: boolean;
  /**
   * Enables Claude's web_fetch tool (plus web_search) so the model can pull
   * specific URLs — used by the Marketing Audit to fetch the property
   * website, Apartments.com listing, etc. Requires the web-fetch beta header.
   */
  webFetch?: boolean;
  /**
   * Image URLs to include for a vision assessment (e.g. grading the quality of
   * a property's gallery photos). Downloaded server-side and sent as base64 (URL
   * block only as a fallback). Capped server-side. Not combined with webFetch.
   */
  images?: string[];
}

// claude-sonnet-4-5 was retired 11/30/2026 (every audit failed with "model not found").
// Its replacement is claude-sonnet-5-5. An ANTHROPIC_MODEL override naming a retired
// model is ignored so a stale Railway variable can't take the app down again.
const DEFAULT_MODEL = "claude-sonnet-5-5";
const RETIRED_MODEL = /^claude-(?:sonnet-4-5|sonnet-4-2025|opus-4-1|opus-4-2025|3-|2)/;
const MODEL =
  process.env.ANTHROPIC_MODEL && !RETIRED_MODEL.test(process.env.ANTHROPIC_MODEL)
    ? process.env.ANTHROPIC_MODEL
    : DEFAULT_MODEL;

/** Image type from the file's first bytes (only the formats the API accepts). */
function sniffImageType(b: Uint8Array): string | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return "image/gif";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  return null;
}

const MAX_IMAGE_BYTES = 4_500_000; // API limit is 5 MB per image

async function downloadImage(url: string): Promise<{ data: string; mediaType: string } | null> {
  const asBlock = (buf: ArrayBuffer) => {
    const bytes = new Uint8Array(buf);
    const mediaType = sniffImageType(bytes);
    if (!mediaType || bytes.length < 1000 || bytes.length > MAX_IMAGE_BYTES) return null;
    return { data: Buffer.from(bytes).toString("base64"), mediaType };
  };
  try {
    const r = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
        Accept: "image/webp,image/png,image/jpeg,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        // Image CDNs (Akamai on apartments.com) commonly expect the page as referer.
        Referer: (() => {
          try {
            return new URL(url).origin.replace(/\/\/images\d*\./, "//www.") + "/";
          } catch {
            return "";
          }
        })(),
      },
      signal: AbortSignal.timeout(15000),
    });
    if (r.ok) {
      const b = asBlock(await r.arrayBuffer());
      if (b) return b;
    }
  } catch {
    /* try the unblock service */
  }
  const token = process.env.BRIGHTDATA_API_TOKEN;
  const zone = process.env.BRIGHTDATA_ZONE;
  if (!token || !zone) return null;
  try {
    const r = await fetch("https://api.brightdata.com/request", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ zone, url, format: "raw" }),
      signal: AbortSignal.timeout(30000),
    });
    return r.ok ? asBlock(await r.arrayBuffer()) : null;
  } catch {
    return null;
  }
}

export async function POST(req: NextRequest) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      {
        error:
          "ANTHROPIC_API_KEY is not set. Add it to .env.local and restart the dev server.",
      },
      { status: 500 }
    );
  }

  let body: AIRequest;
  try {
    body = (await req.json()) as AIRequest;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!body.prompt || typeof body.prompt !== "string") {
    return NextResponse.json(
      { error: "Missing or invalid 'prompt' field" },
      { status: 400 }
    );
  }

  // When image URLs are supplied, send a multimodal user message (image blocks
  // first, then the text prompt) so the model can grade the photos it sees.
  const imageUrls = Array.isArray(body.images)
    ? body.images.filter((u) => typeof u === "string" && /^https?:\/\//i.test(u)).slice(0, 8)
    : [];
  // Download the images HERE and send the bytes. Anthropic's own URL fetcher is
  // refused by some CDNs (every Apartments.com gallery image returned "Unable to
  // download the file", so the listing's photos were never graded). A URL block is
  // only the fallback when we can't download one ourselves.
  const downloaded = await Promise.all(imageUrls.map((url) => downloadImage(url)));
  const okImages = downloaded.filter((d): d is { data: string; mediaType: string } => !!d).slice(0, 6);
  // Send only the images we actually got: one dead link used to fail the whole call.
  // URL blocks only when none downloaded (some CDNs do let Anthropic fetch them).
  const imageBlocks = okImages.length
    ? okImages.map((img) => ({ type: "image", source: { type: "base64", media_type: img.mediaType, data: img.data } }))
    : imageUrls.slice(0, 6).map((url) => ({ type: "image", source: { type: "url", url } }));
  const userContent = imageUrls.length > 0 ? [...imageBlocks, { type: "text", text: body.prompt }] : body.prompt;

  const payload: Record<string, unknown> = {
    model: MODEL,
    // Sonnet 5.5 thinks adaptively (thinking is part of max_tokens), so give small
    // callers (e.g. the 400-token photo grade) room; billing is for tokens used.
    max_tokens: Math.max(body.maxTokens ?? 1000, 4000),
    // "low" keeps cost and latency close to the old no-thinking behavior.
    output_config: { effort: "low" },
    // If a safety classifier declines, Anthropic retries on a fallback model.
    fallbacks: "default",
    messages: [{ role: "user", content: userContent }],
  };
  if (body.system) payload.system = body.system;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "x-api-key": apiKey,
    "anthropic-version": "2023-06-01",
    "anthropic-beta": "server-side-fallback-2026-07-01",
  };
  if (body.webFetch) {
    // web_fetch lets Claude pull specific URLs; pair it with web_search so it
    // can still find the listing if a URL is missing. web_fetch is a beta tool.
    payload.tools = [
      { type: "web_search_20250305", name: "web_search" },
      { type: "web_fetch_20250910", name: "web_fetch", max_uses: 20 },
    ];
    // Basic web_fetch kept on purpose: it returns the full fetched page, which the
    // Apartments.com backup reader parses (the 2026 variant filters it).
    headers["anthropic-beta"] = "web-fetch-2025-09-10,server-side-fallback-2026-07-01";
  } else if (body.useWebSearch) {
    payload.tools = [{ type: "web_search_20250305", name: "web_search" }];
  }

  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });

  const data = await r.json();
  if (!r.ok) {
    return NextResponse.json(
      {
        error:
          (data?.error?.message || `Anthropic API error (status ${r.status})`) +
          (imageUrls.length && !okImages.length ? ` (none of the ${imageUrls.length} images could be downloaded by our server)` : ""),
      },
      { status: r.status }
    );
  }

  // Callers read the reply's text blocks (some read content[0]). Sonnet 5.5 can open
  // with thinking blocks, so drop them; this route never replays a conversation.
  if (Array.isArray(data?.content)) {
    data.content = data.content.filter((b: any) => b?.type !== "thinking" && b?.type !== "redacted_thinking");
  }
  // A declined request (stop_reason "refusal") has no usable text: report it as an error.
  if (data?.stop_reason === "refusal" && !(data.content || []).some((b: any) => b?.type === "text" && b.text)) {
    return NextResponse.json({ error: "The AI declined this request (safety filter). Re-run; if it repeats, tell CRES." }, { status: 422 });
  }

  // Attach cost estimate. Sonnet 5.5 pricing: $2/M input, $10/M output, $10/1000 web searches.
  const usage = data?.usage || {};
  const inputTokens =
    (usage.input_tokens || 0) +
    (usage.cache_creation_input_tokens || 0) +
    (usage.cache_read_input_tokens || 0) * 0.1;
  const outputTokens = usage.output_tokens || 0;
  const webSearches =
    usage.server_tool_use?.web_search_requests ||
    (Array.isArray(data?.content)
      ? data.content.filter((b: any) => b?.type === "server_tool_use" && b?.name === "web_search").length
      : 0);
  const cost =
    (inputTokens / 1_000_000) * 2 +
    (outputTokens / 1_000_000) * 10 +
    (webSearches / 1000) * 10;

  return NextResponse.json({
    ...data,
    _meta: {
      cost,
      input_tokens: usage.input_tokens || 0,
      output_tokens: outputTokens,
      web_searches: webSearches,
      source: "anthropic",
    },
  });
}
