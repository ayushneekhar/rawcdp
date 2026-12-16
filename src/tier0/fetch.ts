import type { BrowserLifecycle } from "../browser/lifecycle.ts";
import { detectChallenge } from "../browser/stealth.ts";
import { executeAct, executeInspect, type ToolResult } from "../page/actions.ts";
import { projectJson } from "../page/network.ts";
import { getCookiesForUrl, type CookieEntry } from "./cookies.ts";

export interface BrowserFetchInput {
  url: string;
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  headers?: Record<string, string>;
  body?: string | Record<string, unknown>;
  use_cookies?: boolean;
  format?: "auto" | "json" | "markdown" | "text" | "raw";
  pick?: string;
  max_items?: number;
  escalate?: boolean;
  max_chars?: number;
}

function htmlToCompactText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<(h[1-6])[^>]*>([\s\S]*?)<\/\1>/gi, "\n# $2\n")
    .replace(/<(li)[^>]*>([\s\S]*?)<\/\1>/gi, "\n- $2")
    .replace(/<(p|div|br|tr)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function deriveSiteCsrfHeaders(url: URL, cookies: CookieEntry[]): Record<string, string> {
  const extra: Record<string, string> = {};
  const host = url.hostname.toLowerCase();

  // LinkedIn Voyager CSRF header from JSESSIONID cookie
  if (host.endsWith("linkedin.com")) {
    const jsid = cookies.find((c) => c.name === "JSESSIONID")?.value;
    if (jsid) {
      extra["csrf-token"] = jsid.replace(/^"|"$/g, "");
      extra["x-restli-protocol-version"] = "2.0.0";
    }
  }
  // X / Twitter GraphQL CSRF header from ct0 cookie
  if (host.endsWith("x.com") || host.endsWith("twitter.com")) {
    const ct0 = cookies.find((c) => c.name === "ct0")?.value;
    if (ct0) {
      extra["x-csrf-token"] = ct0;
    }
  }
  return extra;
}

/**
 * Modular Tier-0 zero-browser HTTP fetch with Chromium cookie-bridge,
 * site CSRF adapters, JSON projection, and optional Tier-1 browser escalation.
 */
export async function executeFetch(
  lifecycle: BrowserLifecycle,
  input: BrowserFetchInput,
  mcpSessionId?: string
): Promise<ToolResult> {
  const t0 = performance.now();
  const maxChars = input.max_chars ?? 6000;
  const method = input.method ?? "GET";

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(input.url);
    if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
      return { text: `Error: Unsupported protocol ${parsedUrl.protocol}`, isError: true };
    }
  } catch {
    return { text: `Error: Invalid URL "${input.url}"`, isError: true };
  }

  const headers: Record<string, string> = {
    "user-agent":
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36",
    accept: "application/json, text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
    "accept-language": "en-US,en;q=0.9",
  };

  let cookieCount = 0;
  if (input.use_cookies !== false) {
    const cookies = await getCookiesForUrl(input.url, { lifecycle });
    cookieCount = cookies.length;
    if (cookies.length > 0) {
      headers.cookie = cookies.map((c) => `${c.name}=${c.value}`).join("; ");
      Object.assign(headers, deriveSiteCsrfHeaders(parsedUrl, cookies));
    }
  }

  if (input.headers) {
    for (const [k, v] of Object.entries(input.headers)) {
      headers[k.toLowerCase()] = v;
    }
  }

  let bodyPayload: string | undefined;
  if (input.body !== undefined) {
    if (typeof input.body === "string") {
      bodyPayload = input.body;
    } else {
      bodyPayload = JSON.stringify(input.body);
      if (!headers["content-type"]) headers["content-type"] = "application/json";
    }
  }

  try {
    const resp = await fetch(input.url, {
      method,
      headers,
      body: method === "GET" ? undefined : bodyPayload,
      redirect: "follow",
    });

    const contentType = resp.headers.get("content-type") ?? "";
    const cfMitigated = resp.headers.get("cf-mitigated") ?? "";
    const rawText = await resp.text();
    const titleMatch = rawText.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = titleMatch?.[1]?.trim() ?? "";

    const challenge = detectChallenge({
      url: resp.url || input.url,
      title,
      bodySnippet: rawText.slice(0, 1500),
    });

    const needsEscalation =
      cfMitigated.includes("challenge") ||
      challenge.detected ||
      resp.status === 403 ||
      resp.status === 429;

    if (needsEscalation) {
      if (input.escalate && method === "GET") {
        const actRes = await executeAct(
          lifecycle,
          { steps: [{ op: "goto", url: input.url }], return: "none" },
          mcpSessionId
        );
        if (actRes.isError) return actRes;
        return executeInspect(
          lifecycle,
          { view: input.format === "markdown" ? "markdown" : "text", max_chars: maxChars },
          mcpSessionId
        );
      }
      return {
        text: JSON.stringify(
          {
            status: "needs_browser_escalation",
            http_status: resp.status,
            challenge: challenge.detected ? challenge.challenge : undefined,
            elapsed_ms: Math.round(performance.now() - t0),
            cookies_sent: cookieCount,
            hint: "Use browser_act goto or pass escalate:true to load in full Chromium.",
          },
          null,
          2
        ),
      };
    }

    const fmt = input.format ?? "auto";
    const isJson =
      fmt === "json" ||
      contentType.toLowerCase().includes("json") ||
      (fmt === "auto" && (rawText.trimStart().startsWith("{") || rawText.trimStart().startsWith("[")));

    let bodyOut: string;
    if (isJson) {
      try {
        const parsed = JSON.parse(rawText);
        const projected = input.pick ? projectJson(parsed, input.pick, input.max_items ?? 25) : parsed;
        bodyOut = JSON.stringify(projected, null, 2);
      } catch {
        bodyOut = rawText;
      }
    } else if (fmt === "raw") {
      bodyOut = rawText;
    } else {
      bodyOut = htmlToCompactText(rawText);
    }

    if (bodyOut.length > maxChars) {
      bodyOut = `${bodyOut.slice(0, maxChars - 30)}\n... (truncated at ${maxChars} chars)`;
    }

    const header = `TIER-0 ${resp.status} ${method} ${resp.url || input.url} (${Math.round(performance.now() - t0)}ms, cookies=${cookieCount}, 0MB browser)`;
    return { text: `${header}\n${bodyOut}` };
  } catch (err) {
    return {
      text: `ERROR: Tier-0 fetch failed: ${err instanceof Error ? err.message : String(err)}`,
      isError: true,
    };
  }
}
