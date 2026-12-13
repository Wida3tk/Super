import "server-only";

import fs from "node:fs";
import path from "node:path";
import type { Assets } from "./templates";

const ASSET_DIR = path.join(process.cwd(), "src/lib/agreements/assets");
let cached: Assets | null = null;

/** Fonts, logo and stamp as data URLs, read once per instance. */
export function loadAssets(): Assets {
  if (cached) return cached;
  const b64 = (name: string) => fs.readFileSync(path.join(ASSET_DIR, name)).toString("base64");
  const face = (subset: string, weight: number, range: string) =>
    `@font-face{font-family:P;font-weight:${weight};unicode-range:${range};src:url(data:font/woff2;base64,${b64(`${subset}-${weight}.woff2`)}) format("woff2")}`;
  const AR = "U+0600-06FF,U+0750-077F,U+0870-08FF,U+FB50-FDFF,U+FE70-FEFF,U+200C-200E,U+2010-2011,U+204F,U+2E41";
  const LAT = "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215";
  const fontCss = [400, 600, 700].flatMap((w) => [face("arabic", w, AR), face("latin", w, LAT)]).join("");
  cached = { fontCss, logo: `data:image/png;base64,${b64("logo.png")}`, stamp: `data:image/png;base64,${b64("stamp.png")}` };
  return cached;
}

async function launch() {
  const puppeteer = (await import("puppeteer-core")).default;
  // Local runs and tests point at an installed Chromium; Vercel uses the bundled serverless build.
  const local = process.env.CHROMIUM_EXECUTABLE_PATH;
  if (local) return puppeteer.launch({ executablePath: local, headless: true, args: ["--no-sandbox"] });
  const chromium = (await import("@sparticuz/chromium")).default;
  return puppeteer.launch({ executablePath: await chromium.executablePath(), headless: true, args: chromium.args });
}

/** Renders HTML to an A4 PDF. A header/footer turns on running page chrome (used by the agreement). */
export async function htmlToPdf(html: string, chrome?: { header: string; footer: string }): Promise<Uint8Array> {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready);
    return await page.pdf({
      format: "A4",
      printBackground: true,
      preferCSSPageSize: true,
      ...(chrome ? { displayHeaderFooter: true, headerTemplate: chrome.header, footerTemplate: chrome.footer } : {}),
    });
  } finally {
    await browser.close();
  }
}
