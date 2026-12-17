import type { CdpSession } from "../cdp/client.ts";
export interface ChallengeDetection {
    detected: boolean;
    challenge?: "cloudflare_turnstile" | "recaptcha" | "hcaptcha" | "arkose_funcaptcha" | "akamai_bot_manager" | "datadome" | "captcha_interstitial";
    reason?: string;
    url?: string;
}
/**
 * In headless mode only, synchronize User-Agent + Sec-CH-UA Client Hints so
 * `HeadlessChrome/X` never leaks in HTTP headers or navigator.userAgentData.
 * In GUI mode, Helium/Chrome already provides authentic UA & Client Hints natively.
 */
export declare function applyHeadlessStealth(session: CdpSession, rawUserAgent: string): Promise<void>;
/**
 * Policy-safe CAPTCHA / anti-bot wall detector.
 * NEVER attempts to solve or bypass challenges — immediately surfaces
 * `{ status: "needs_human" }` so the user can complete verification manually.
 */
export declare function detectChallenge(input: {
    url: string;
    title: string;
    frameUrls?: string[];
    bodySnippet?: string;
}): ChallengeDetection;
