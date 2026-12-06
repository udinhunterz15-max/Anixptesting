const express = require('express');
const { chromium } = require('playwright');

const app = express();
// Menggunakan port dari Fly.io (default 8080)
const PORT = process.env.PORT || 8080;

app.use(express.json());

app.get('/', (req, res) => {
    res.json({ 
        status: "success", 
        message: "AniXpapi is running successfully!",
        endpoints: [
            "/api/anime/latest",
            "/api/anime/list",
            "/api/anime/schedule"
        ]
    });
});

// 1. Endpoint: Anime Terbaru
app.get('/api/anime/latest', async (req, res) => {
    let browser;
    try {
        browser = await chromium.launch({ headless: true });
        const context = await browser.newContext({
            userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
        });
        const page = await context.newPage();
        
        const pageNum = req.query.page || 1;
        const targetUrl = pageNum > 1 ? `https://v2.samehadaku.how/anime-terbaru/page/${pageNum}/` : 'https://v2.samehadaku.how/anime-terbaru/';

        await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });

        const latestAnime = await page.evaluate(() => {
            const items = [];
            document.querySelectorAll('a').forEach(aTag => {
                const text = aTag.innerText ? aTag.innerText.replace(/\s+/g, ' ').trim() : '';
                const href = aTag.href || '';
                
                const isValid = href.includes('/anime/') && 
                                !href.includes('/genre/') && 
                                !href.includes('/anime-terbaru') &&
                                text.length > 2;

                if (text && href && isValid) {
                    const container = aTag.closest('article, div, li') || aTag;
                    const imgTag = container.querySelector('img');
                    const image = imgTag ? (imgTag.src || imgTag.getAttribute('data-src') || '') : '';
                    
                    const epTag = container.querySelector('.epx, .tinfo span, span');
                    const episode = epTag ? epTag.innerText.replace(/\s+/g, ' ').trim() : '';

                    if (!items.some(i => i.link === href)) {
                        items.push({ 
                            title: text, 
                            episode: episode,
                            link: href,
                            image: image
                        });
                    }
                }
            });
            return items;
        });

        await browser.close();

        res.json({
            status: "success",
            source_url: targetUrl,
            total_items: latestAnime.length,
            data: latestAnime
        });
    } catch (error) {
        if (browser) await browser.close();
        res.status(500).json({ status: "error", message: error.message });
    }
});

// 2. Endpoint: Daftar Anime
app.get('/api/anime/list', async (req, res) => {
    let browser;
    try {
        browser = await chromium.launch({ headless: true });
        const context = await browser.newContext({
            userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
        });
        const page = await context.newPage();
        await page.goto('https://v2.samehadaku.how/daftar-anime-2/', { waitUntil: 'domcontentloaded', timeout: 30000 });

        const animeList = await page.evaluate(() => {
            const items = [];
            document.querySelectorAll('.anime-list li, .relat li, .lister li, .venz li, article, li').forEach(el => {
                const aTag = el.querySelector('a');
                const imgTag = el.querySelector('img');
                if (aTag && aTag.href && aTag.href.includes('/anime/')) {
                    const title = aTag.innerText.replace(/\s+/g, ' ').trim();
                    const link = aTag.href;
                    const image = imgTag ? (imgTag.src || imgTag.getAttribute('data-src') || '') : '';
                    if (title && link && !items.some(i => i.link === link)) {
                        items.push({ title, link, image });
                    }
                }
            });
            return items;
        });

        await browser.close();

        res.json({
            status: "success",
            source_url: "https://v2.samehadaku.how/daftar-anime-2/",
            total_items: animeList.length,
            data: animeList
        });
    } catch (hError) {
        if (browser) await browser.close();
        res.status(500).json({ status: "error", message: hError.message });
    }
});

// 3. Endpoint: Jadwal Rilis
app.get('/api/anime/schedule', async (req, res) => {
    let browser;
    try {
        browser = await chromium.launch({ headless: true });
        const context = await browser.newContext({
            userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
        });
        const page = await context.newPage();
        await page.goto('https://v2.samehadaku.how/jadwal-rilis/', { waitUntil: 'domcontentloaded', timeout: 30000 });

        const scheduleData = await page.evaluate(() => {
            const items = [];
            document.querySelectorAll('article, .spe, .animelist, .schedule-item, .bixbox, .animepost').forEach(el => {
                const aTag = el.querySelector('h2 a, h3 a, a');
                const imgTag = el.querySelector('img');
                if (aTag && aTag.href) {
                    const title = aTag.innerText.replace(/\s+/g, ' ').trim();
                    const link = aTag.href;
                    const image = imgTag ? (imgTag.src || imgTag.getAttribute('data-src') || '') : '';
                    
                    if (title && link && !items.some(i => i.link === link)) {
                        items.push({ title, link, image });
                    }
                }
            });
            return items;
        });

        await browser.close();

        res.json({
            status: "success",
            source_url: "https://v2.samehadaku.how/jadwal-rilis/",
            total_items: scheduleData.length,
            data: scheduleData
        });
    } catch (error) {
        if (browser) await browser.close();
        res.status(500).json({ status: "error", message: error.message });
    }
});

// Wajib menggunakan '0.0.0.0' agar bisa diakses dari proxy eksternal Fly.io
app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server is running on port ${PORT}`);
});
