import { chromium } from 'playwright';
import pg from 'pg';

const { Pool } = pg;
const URL = 'https://animexin.dev/';
const PRINT_JSON = process.argv.includes('--json');

async function scrapeHome() {
  const browser = await chromium.launch({ headless: true });

  try {
    const page = await browser.newPage({
      userAgent:
        'Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
    });

    await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector(
      'article.bs.styleegg, .serieslist.pop.wpop.wpop-alltime ul li, .section .serieslist ul li',
      { timeout: 20000 }
    );

    const data = await page.evaluate(() => {
      const cleanText = (el) => el?.textContent?.replace(/\s+/g, ' ').trim() || null;

      const getImageUrl = (imgEl) =>
        imgEl?.getAttribute('data-src')?.trim() ||
        imgEl?.getAttribute('data-lazy-src')?.trim() ||
        imgEl?.currentSrc?.trim() ||
        imgEl?.getAttribute('src')?.trim() ||
        null;

      // 1. Latest Release: section, title, episode, url, thumbnail
      const parseLatestCard = (article) => {
        const linkEl = article.querySelector('a[itemprop="url"]') || article.querySelector('a[href]');
        const imgEl = article.querySelector('img.ts-post-image') || article.querySelector('img');

        const url = linkEl?.href?.trim() || null;
        const title =
          cleanText(article.querySelector('.eggtitle')) ||
          linkEl?.getAttribute('title')?.trim() ||
          cleanText(article.querySelector('h2[itemprop="headline"]')) ||
          null;
        const episode = cleanText(article.querySelector('.eggepisode')) || null;
        const thumbnail = getImageUrl(imgEl);

        return {
          section: 'latest',
          title,
          episode,
          rating: null,
          url,
          thumbnail,
        };
      };

      const latestContainer = document.querySelector('.listupd.normal');
      const latestCards = latestContainer
        ? Array.from(latestContainer.querySelectorAll('article.bs.styleegg'))
        : Array.from(document.querySelectorAll('article.bs.styleegg'));

      const latestItems = latestCards
        .map(parseLatestCard)
        .filter((item) => Boolean(item.url && item.title));

      // 2. Top Donghua (Alltime): section, title, rating, url, thumbnail
      const alltimeContainer =
        document.querySelector('.serieslist.pop.wpop.wpop-alltime ul') ||
        document.querySelector('.serieslist.pop .wpop-alltime ul') ||
        document.querySelector('.serieslist.pop ul');

      const alltimeLis = alltimeContainer ? Array.from(alltimeContainer.querySelectorAll('li')) : [];

      const topAllItems = alltimeLis
        .slice(0, 10)
        .map((li) => {
          const linkEl =
            li.querySelector('.leftseries h4 a.series') ||
            li.querySelector('.imgseries a.series') ||
            li.querySelector('a[href]');
          const imgEl = li.querySelector('.imgseries img.ts-post-image') || li.querySelector('img');

          const title =
            cleanText(li.querySelector('.leftseries h4 a.series')) ||
            imgEl?.getAttribute('title')?.trim() ||
            null;

          const ratingEl =
            li.querySelector('.rt .rating-prc .numscore') ||
            li.querySelector('.numscore') ||
            li.querySelector('.rt');
          const rawRating = cleanText(ratingEl);
          const ratingMatch = rawRating?.match(/(\d+(?:\.\d+)?)/);
          const rating = ratingMatch ? Number.parseFloat(ratingMatch[1]) : null;

          const url = linkEl?.href?.trim() || null;
          const thumbnail = getImageUrl(imgEl);

          return {
            section: 'top_all',
            title,
            episode: null,
            rating,
            url,
            thumbnail,
          };
        })
        .filter((item) => Boolean(item.url && item.title));

      // 3. New Movie: section, title, url, thumbnail
      const movieSection = Array.from(document.querySelectorAll('.section')).find((sec) => {
        const headingText = cleanText(sec.querySelector('.releases h3, .releases h2, .releases'));
        return headingText?.toLowerCase().includes('movie');
      });

      const movieLis = movieSection
        ? Array.from(movieSection.querySelectorAll('.serieslist ul li'))
        : Array.from(document.querySelectorAll('.section .serieslist ul li'));

      const movieItems = movieLis
        .map((li) => {
          const linkEl =
            li.querySelector('.leftseries h4 a.series') ||
            li.querySelector('.imgseries a.series') ||
            li.querySelector('a[href]');
          const imgEl = li.querySelector('.imgseries img.ts-post-image') || li.querySelector('img');

          const title =
            cleanText(li.querySelector('.leftseries h4 a.series')) ||
            imgEl?.getAttribute('title')?.trim() ||
            null;
          const url = linkEl?.href?.trim() || null;
          const thumbnail = getImageUrl(imgEl);

          return {
            section: 'movie',
            title,
            episode: null,
            rating: null,
            url,
            thumbnail,
          };
        })
        .filter((item) => Boolean(item.url && item.title));

      const combined = [...latestItems, ...topAllItems, ...movieItems];
      const seen = new Set();

      return combined.filter((item) => {
        const key = `${item.section}::${item.url}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    });

    if (PRINT_JSON) {
      console.log(JSON.stringify(data, null, 2));
    }
    console.log(`Total item valid: ${data.length}`);

    if (!process.env.DATABASE_URL) {
      console.log('DATABASE_URL belum diset; lewati proses upsert ke Neon DB.');
      return;
    }

    const pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: { rejectUnauthorized: false },
    });

    const upsertSql = `
      INSERT INTO home_releases (section, title, episode, rating, url, thumbnail, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, NOW())
      ON CONFLICT (section, url)
      DO UPDATE SET
        title = EXCLUDED.title,
        episode = COALESCE(EXCLUDED.episode, home_releases.episode),
        rating = COALESCE(EXCLUDED.rating, home_releases.rating),
        thumbnail = COALESCE(EXCLUDED.thumbnail, home_releases.thumbnail),
        updated_at = NOW();
    `;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const item of data) {
        await client.query(upsertSql, [
          item.section,
          item.title,
          item.episode,
          item.rating,
          item.url,
          item.thumbnail,
        ]);
      }
      await client.query('COMMIT');
      console.log(`Berhasil upsert ${data.length} item ke tabel home_releases.`);
    } catch (dbErr) {
      await client.query('ROLLBACK');
      throw dbErr;
    } finally {
      client.release();
      await pool.end();
    }
  } finally {
    await browser.close();
  }
}

scrapeHome().catch((err) => {
  console.error('Gagal menjalankan scraper:', err);
  process.exit(1);
});
