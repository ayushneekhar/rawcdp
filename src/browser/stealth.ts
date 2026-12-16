import { arch, platform, release } from "node:os";
import type { CdpSession } from "../cdp/client.ts";

export interface ChallengeDetection {
  detected: boolean;
  challenge?:
    | "cloudflare_turnstile"
    | "recaptcha"
    | "hcaptcha"
    | "arkose_funcaptcha"
    | "akamai_bot_manager"
    | "datadome"
    | "captcha_interstitial";
  reason?: string;
  url?: string;
}

/**
 * In headless mode only, synchronize User-Agent + Sec-CH-UA Client Hints so
 * `HeadlessChrome/X` never leaks in HTTP headers or navigator.userAgentData.
 * In GUI mode, Helium/Chrome already provides authentic UA & Client Hints natively.
 */
export async function applyHeadlessStealth(
  session: CdpSession,
  rawUserAgent: string
): Promise<void> {
  if (!rawUserAgent.includes("HeadlessChrome/")) return;

  const userAgent = rawUserAgent.replace(/HeadlessChrome\//g, "Chrome/");
  const match = userAgent.match(/Chrome\/(\d+)\.(\d+)\.(\d+)\.(\d+)/);
  const major = match?.[1] ?? "130";
  const fullVersion = match ? `${match[1]}.${match[2]}.${match[3]}.${match[4]}` : `${major}.0.0.0`;

  const osPlat = platform();
  const uaPlatform =
    osPlat === "darwin" ? "macOS" : osPlat === "win32" ? "Windows" : "Linux";
  const uaArch = arch() === "arm64" ? "arm" : "x86";
  const platformVersion = release().split("-")[0] ?? "6.0.0";

  await session.send("Emulation.setUserAgentOverride", {
    userAgent,
    acceptLanguage: "en-US,en;q=0.9",
    platform: osPlat === "darwin" ? "MacIntel" : osPlat === "win32" ? "Win32" : "Linux x86_64",
    userAgentMetadata: {
      brands: [
        { brand: "Not:A-Brand", version: "8" },
        { brand: "Chromium", version: major },
        { brand: "Google Chrome", version: major },
      ],
      fullVersionList: [
        { brand: "Not:A-Brand", version: "8.0.0.0" },
        { brand: "Chromium", version: fullVersion },
        { brand: "Google Chrome", version: fullVersion },
      ],
      fullVersion,
      platform: uaPlatform,
      platformVersion,
      architecture: uaArch,
      model: "",
      mobile: false,
      bitness: "64",
      wow64: false,
    },
  });
}

/**
 * Policy-safe CAPTCHA / anti-bot wall detector.
 * NEVER attempts to solve or bypass challenges — immediately surfaces
 * `{ status: "needs_human" }` so the user can complete verification manually.
 */
export function detectChallenge(input: {
  url: string;
  title: string;
  frameUrls?: string[];
  bodySnippet?: string;
}): ChallengeDetection {
  const url = input.url || "";
  const title = (input.title || "").trim();
  const titleLower = title.toLowerCase();
  const frames = (input.frameUrls ?? []).map((u) => u.toLowerCase());
  const body = (input.bodySnippet ?? "").toLowerCase();

  // 1. Cloudflare Turnstile / Managed Challenge
  if (
    frames.some((u) => u.includes("challenges.cloudflare.com")) ||
    url.toLowerCase().includes("/cdn-cgi/challenge-platform") ||
    (titleLower === "just a moment..." &&
      (body.includes("cloudflare") ||
        body.includes("verify you are human") ||
        body.includes("checking if the site connection is secure"))) ||
    (titleLower.includes("attention required") && body.includes("cloudflare"))
  ) {
    return {
      detected: true,
      challenge: "cloudflare_turnstile",
      reason: "Cloudflare human verification / Turnstile challenge detected",
      url,
    };
  }

  // 2. DataDome
  if (
    frames.some(
      (u) => u.includes("captcha-delivery.com") || u.includes("geo.captcha-delivery.com")
    ) ||
    body.includes("datadome")
  ) {
    return {
      detected: true,
      challenge: "datadome",
      reason: "DataDome verification challenge detected",
      url,
    };
  }

  // 3. Arkose Labs / FunCaptcha
  if (
    frames.some((u) => u.includes("arkoselabs.com") || u.includes("funcaptcha.com"))
  ) {
    return {
      detected: true,
      challenge: "arkose_funcaptcha",
      reason: "Arkose Labs / FunCaptcha challenge detected",
      url,
    };
  }

  // 4. hCaptcha (only when blocking challenge iframe or challenge page)
  if (
    frames.some(
      (u) =>
        u.includes("hcaptcha.com/captcha") ||
        u.includes("newassets.hcaptcha.com/captcha")
    ) &&
    (body.includes("verify you are human") ||
      body.includes("hcaptcha") ||
      body.length < 1800)
  ) {
    return {
      detected: true,
      challenge: "hcaptcha",
      reason: "hCaptcha verification challenge detected",
      url,
    };
  }

  // 5. Google reCAPTCHA interstitial / challenge bframe
  if (
    frames.some(
      (u) =>
        (u.includes("google.com/recaptcha") || u.includes("recaptcha.net/recaptcha")) &&
        (u.includes("/bframe") || u.includes("/anchor"))
    ) &&
    (titleLower.includes("sorry") ||
      body.includes("unusual traffic") ||
      body.includes("i'm not a robot") ||
      body.includes("verify you are human") ||
      body.length < 1500)
  ) {
    return {
      detected: true,
      challenge: "recaptcha",
      reason: "reCAPTCHA human verification challenge detected",
      url,
    };
  }

  // 6. Akamai Bot Manager block
  if (
    (titleLower === "access denied" || titleLower.includes("access denied")) &&
    (body.includes("reference #") || body.includes("errors.edgesuite.net"))
  ) {
    return {
      detected: true,
      challenge: "akamai_bot_manager",
      reason: "Akamai Bot Manager access challenge / block detected",
      url,
    };
  }

  // 7. Generic interstitial challenge pages (e.g. Amazon/Flipkart robot check)
  if (
    (titleLower.includes("robot check") ||
      titleLower.includes("enter the characters you see") ||
      titleLower.includes("human verification") ||
      body.includes("type the characters you see in this image") ||
      body.includes("enter the characters you see below")) &&
    body.length < 3000
  ) {
    return {
      detected: true,
      challenge: "captcha_interstitial",
      reason: "CAPTCHA human verification interstitial detected",
      url,
    };
  }

  return { detected: false };
}
