// test-anichin-pw.js
const { chromium } = require("playwright");

const BASE_URL = "https://anichin.moe/";

function decodeMirrorOption(rawValue = "") {
  const trimmed = rawValue.trim();
  if (!trimmed) return null;

  try {
    const decodedHtml = Buffer.from(trimmed, "base64").toString("utf8").trim();
    const srcMatch = decodedHtml.match(/src=["']([^"']+)["']/i);
    return {
      embed_url: srcMatch ? srcMatch[1] : null,
      decoded_html: decodedHtml,
    };
  } catch (err) {
    return { error: err.message };
  }
}

async function run() {
  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
        "--disable-gpu",
      ],
    });

    const context = await browser.newContext({
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      locale: "id-ID",
    });

    const page = await context.newPage();
    page.setDefaultTimeout(30000);

    // Blokir resource berat agar lebih cepat, tapi izinkan script/XHR/HTML/CSS
    await page.route("**/*", (route) => {
      const type = route.request().resourceType();
      if (type === "image" || type === "media" || type === "font") {
        return route.abort();
      }
      return route.continue();
    });

    console.log("Membuka:", BASE_URL);
    await page.goto(BASE_URL, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(2000);

    const pageTitle = await page.title();
    const bodyText = await page.locator("body").innerText().catch(() => "");
    const looksLikeChallenge =
      pageTitle.toLowerCase().includes("just a moment") ||
      bodyText.includes("Checking your browser") ||
      bodyText.includes("DDoS protection by");

    console.log("Title:", pageTitle);
    console.log("Terlihat challenge/blokir?:", looksLikeChallenge);

    const latestItems = await page.evaluate(() => {
      const cards = Array.from(
        document.querySelectorAll(".listupd.normal article.bs, .bixbox article.bs")
      );

      return cards.map((card) => {
        const anchor = card.querySelector(".bsx > a, a");
        const href = anchor ? anchor.getAttribute("href") : null;
        const absUrl = href ? new URL(href, window.location.origin).toString() : null;

        const img = card.querySelector(".limit img, img");
        const rawSrc = img
          ? img.getAttribute("src") || img.getAttribute("data-src")
          : null;
        const bannerUrl = rawSrc
          ? new URL(rawSrc, window.location.origin).toString()
          : null;

        const typeEl = card.querySelector(".typez");
        const rawType = typeEl ? typeEl.textContent.trim().toLowerCase() : "donghua";

        const epEl = card.querySelector(".epx");
        const episodeLabel = epEl ? epEl.textContent.trim() : null;
        const numMatch = episodeLabel ? episodeLabel.match(/(\d+(?:\.\d+)?)/) : null;

        const ttEl = card.querySelector(".tt");
        let seriesTitle = null;
        if (ttEl) {
          const clone = ttEl.cloneNode(true);
          clone.querySelectorAll("h2, span").forEach((el) => el.remove());
          seriesTitle = clone.textContent.replace(/\s+/g, " ").trim() || null;
        }

        const h2El = card.querySelector(".tt h2, h2");
        const episodeTitle = h2El ? h2El.textContent.replace(/\s+/g, " ").trim() : null;

        return {
          kind: rawType.includes("anime") ? "anime" : "donghua",
          source: "anichin",
          series_title: seriesTitle || episodeTitle,
          episode_title: episodeTitle,
          episode_number: numMatch ? Number(numMatch[1]) : null,
          episode_label: episodeLabel,
          episode_url: absUrl,
          banner_url: bannerUrl,
        };
      });
    });

    console.log("Jumlah kartu rilisan terbaca:", latestItems.length);
    console.log("Contoh 5 item pertama:");
    console.log(JSON.stringify(latestItems.slice(0, 5), null, 2));

    // Uji 1 episode pertama untuk cek select.mirror
    const firstWithUrl = latestItems.find((item) => item.episode_url);
    if (firstWithUrl) {
      console.log("\nMembuka halaman episode pertama:", firstWithUrl.episode_url);
      await page.goto(firstWithUrl.episode_url, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(2000);

      const rawOptions = await page.evaluate(() => {
        const select = document.querySelector("select.mirror");
        if (!select) return [];
        return Array.from(select.querySelectorAll("option")).map((opt) => ({
          server: opt.textContent.trim(),
          value: (opt.getAttribute("value") || "").trim(),
        }));
      });

      const mirrors = rawOptions
        .map((opt) => {
          const decoded = decodeMirrorOption(opt.value);
          return {
            server: opt.server || "Server",
            embed_url: decoded ? decoded.embed_url : null,
            has_value: Boolean(opt.value),
          };
        })
        .filter((m) => m.has_value);

      console.log("Jumlah opsi mirror ditemukan:", mirrors.length);
      console.log(JSON.stringify(mirrors, null, 2));
    }
  } catch (err) {
    console.error("Error saat menjalankan Playwright:", err);
  } finally {
    if (browser) {
      await browser.close();
    }
  }
}

run();
