import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import {
  DESKTOP_VIEWPORT,
  MOBILE_VIEWPORT,
  type ScreenshotDeviceType,
} from "@pagepilot/contracts";
import { createBrowserSsrfGuard } from "./browser-security.js";
import type { DnsResolver } from "../fetch/resolver.js";

export const HARDENED_CHROMIUM_LAUNCH_ARGS = [
  "--no-sandbox",
  "--disable-setuid-sandbox",
  "--disable-dev-shm-usage",
  "--disable-background-networking",
  "--disable-gpu",
  "--disable-features=IsolateOrigins,site-per-process",
] as const;

export const MOBILE_USER_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1";

export interface LaunchBrowserOptions {
  channel?: string;
  args?: string[];
}

/**
 * Launches a sandboxed Chromium instance with security args and graceful
 * installed Chrome/Edge binary fallback.
 * Single source of truth for browser lifecycle across capture and accessibility.
 */
export async function launchHardenedBrowser(
  options: LaunchBrowserOptions = {}
): Promise<Browser> {
  const launchArgs = options.args ?? [...HARDENED_CHROMIUM_LAUNCH_ARGS];
  const requestedChannel =
    options.channel ?? process.env.PLAYWRIGHT_CHROMIUM_CHANNEL;

  if (requestedChannel) {
    return chromium.launch({
      headless: true,
      channel: requestedChannel,
      args: launchArgs,
    });
  }

  try {
    return await chromium.launch({
      headless: true,
      args: launchArgs,
    });
  } catch (launchErr: any) {
    const errMsg = launchErr?.message || "";
    if (
      errMsg.includes("Executable doesn't exist") ||
      errMsg.includes("playwright install")
    ) {
      try {
        return await chromium.launch({
          headless: true,
          channel: "chrome",
          args: launchArgs,
        });
      } catch {
        return await chromium.launch({
          headless: true,
          channel: "msedge",
          args: launchArgs,
        });
      }
    }
    throw launchErr;
  }
}

export interface SandboxedPageOptions {
  deviceType?: ScreenshotDeviceType;
  dnsResolver?: DnsResolver;
}

/**
 * Creates and hardens a new page within the given browser context:
 * 1. Auto-dismisses popups and dialogs
 * 2. Attaches strict SSRF request interceptor (createBrowserSsrfGuard)
 * 3. Applies viewport size and mobile user agent
 */
export async function createSandboxedPage(
  context: BrowserContext,
  options: SandboxedPageOptions = {}
): Promise<Page> {
  const page = await context.newPage();

  // Auto-dismiss unexpected popups and dialogs
  page.on("popup", (popup: Page) => {
    popup.close().catch(() => {});
  });
  page.on("dialog", (dialog) => {
    dialog.dismiss().catch(() => {});
  });

  // Attach strict SSRF request interceptor
  const ssrfGuard = createBrowserSsrfGuard({
    dnsResolver: options.dnsResolver,
  });
  await page.route("**/*", ssrfGuard);

  const deviceType = options.deviceType ?? "desktop";
  const viewport = deviceType === "desktop" ? DESKTOP_VIEWPORT : MOBILE_VIEWPORT;

  await page.setViewportSize({
    width: viewport.width,
    height: viewport.height,
  });

  if (deviceType === "mobile") {
    await page.setExtraHTTPHeaders({
      "User-Agent": MOBILE_USER_AGENT,
    });
  }

  return page;
}
