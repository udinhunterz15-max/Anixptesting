const express = require('express');
const { chromium } = require('playwright');

const app = express();
const PORT = process.env.PORT || 8080;

app.use(express.json());

app.get('/', (req, res) => {
    res.json({ 
        status: "success", 
        message: "AniXpapi Multi-Source is running successfully!",
        endpoints: [
            "/api/anime/latest",
            "/api/anime/list",
            "/api/anime/schedule",
            "/api/anime/combined"
        ]
    });
});

// 1. Endpoint: Anime Terbaru (Samehadaku) - Diperbaiki untuk menangkap gambar dengan akurat
app.get('/api/anime/latest', async (req, res) => {
    let browser;
    try {
        browser = await chromium.launch({ 
            headless: true,
            args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
        });
        const context = await browser.newContext({
            userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'
        });
        const page = await context.newPage();
        
        const pageNum = req.query.page || 1;
        const targetUrl = pageNum > 1 ? `https://v2.samehadaku.how/anime-terbaru/page/${pageNum}/` : 'https://v2.samehadaku.how/anime-terbaru/';

        await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });

        const latestAnime = await page.evaluate(() => {
            const items = [];
            // Targetkan kontainer elemen list/article terbaru di Samehadaku
            const elements = document.querySelectorAll('.post-show li, article, .venz li, .excstl li');
            
            elements.forEach(el => {
                const aTag = el.querySelector('h2 a, h3 a, .thumb a, a');
                const titleTag = el.querySelector('h2 a, h3 a, .entry-title a, .title a') || aTag;
                const imgTag = el.querySelector('img');
                const epTag = el.querySelector('.epx, .tinfo span, span, .episode');
                
                if (aTag && aTag.href) {
                    const link = aTag.href;
                    const title = titleTag ? titleTag.innerText.replace(/\s+/g, ' ').trim() : '';
                    
                    // Ambil gambar dengan mengecek berbagai atribut lazy load (src, data-src, data-lazy-src)
                    let image = '';
                    if (imgTag) {
                        image = imgTag.getAttribute('src') || 
                                imgTag.getAttribute('data-src') || 
                                imgTag.getAttribute('data-lazy-src') || 
                                imgTag.getAttribute('srcset') || '';
                        
                        if (image && image.includes(',')) {
                            image = image.split(',')[0].trim().split(' ')[0];
                        }
                    }
                    
                    const episode = epTag ? epTag.innerText.replace(/\s+/g, ' ').trim() : '';

                    if (title && link && !items.some(i => i.link === link)) {
                        items.push({ 
                            title, 
                            episode,
                            link,
                            image 
                        });
                    }
                }
            });

            // Fallback jika elemen spesifik tidak tertangkap
            if (items.length === 0) {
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
                        let image = '';
                        if (imgTag) {
                            image = imgTag.getAttribute('src') || imgTag.getAttribute('data-src') || imgTag.getAttribute('data-lazy-src') || '';
                        }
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
            }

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
        browser = await chromium.launch({ 
            headless: true,
            args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
        });
        const context = await browser.newContext({
            userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'
        });
        const page = await context.newPage();
        const targetUrl = 'https://v2.samehadaku.how/daftar-anime-2/';
        await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });

        const animeList = await page.evaluate(() => {
            const items = [];
            document.querySelectorAll('.anime-list li, .relat li, .lister li, .venz li, article, li').forEach(el => {
                const aTag = el.querySelector('a');
                const imgTag = el.querySelector('img');
                if (aTag && aTag.href && aTag.href.includes('/anime/')) {
                    const title = aTag.innerText.replace(/\s+/g, ' ').trim();
                    const link = aTag.href;
                    const image = imgTag ? (imgTag.getAttribute('src') || imgTag.getAttribute('data-src') || imgTag.getAttribute('data-lazy-src') || '') : '';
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
            source_url: targetUrl,
            total_items: animeList.length,
            data: animeList
        });
    } catch (error) {
        if (browser) await browser.close();
        res.status(500).json({ status: "error", message: error.message });
    }
});

// 3. Endpoint: Jadwal Rilis
app.get('/api/anime/schedule', async (req, res) => {
    let browser;
    try {
        browser = await chromium.launch({ 
            headless: true,
            args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
        });
        const context = await browser.newContext({
            userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'
        });
        const page = await context.newPage();
        const targetUrl = 'https://v2.samehadaku.how/jadwal-rilis/';
        await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });

        const scheduleData = await page.evaluate(() => {
            const items = [];
            document.querySelectorAll('article, .spe, .animelist, .schedule-item, .bixbox, .animepost').forEach(el => {
                const aTag = el.querySelector('h2 a, h3 a, a');
                const imgTag = el.querySelector('img');
                if (aTag && aTag.href) {
                    const title = aTag.innerText.replace(/\s+/g, ' ').trim();
                    const link = aTag.href;
                    const image = imgTag ? (imgTag.getAttribute('src') || imgTag.getAttribute('data-src') || imgTag.getAttribute('data-lazy-src') || '') : '';
                    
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
            source_url: targetUrl,
            total_items: scheduleData.length,
            data: scheduleData
        });
    } catch (error) {
        if (browser) await browser.close();
        res.status(500).json({ status: "error", message: error.message });
    }
});

// 4. Endpoint Gabungan Multi-Source (Anime + Donghua / Samehadaku + Anichin)
async function scrapeSiteGeneric(browser, name, url) {
    const context = await browser.newContext({
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        viewport: { width: 1280, height: 800 },
        locale: 'id-ID'
    });
    const page = await context.newPage();
    try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 35000 });
        await page.waitForTimeout(3000);

        const pageTitle = await page.title();
        const items = await page.evaluate(() => {
            const list = [];
            document.querySelectorAll('a').forEach(aTag => {
                const text = aTag.innerText ? aTag.innerText.replace(/\s+/g, ' ').trim() : '';
                const href = aTag.href || '';
                
                if (text && href && text.length > 2) {
                    const container = aTag.closest('div, article, li, h3') || aTag;
                    const imgTag = container.querySelector('img');
                    const image = imgTag ? (imgTag.getAttribute('src') || imgTag.getAttribute('data-src') || imgTag.getAttribute('data-lazy-src') || '') : '';

                    list.push({ title: text, link: href, image: image });
                }
            });
            return list;
        });

        await context.close();
        return { category: name, source: url, status: "success", page_title: pageTitle, total_items: items.length, data: items };
    } catch (error) {
        await context.close();
        return { category: name, source: url, status: "error", message: error.message, total_items: 0, data: [] };
    }
}

app.get('/api/anime/combined', async (req, res) => {
    let browser;
    try {
        browser = await chromium.launch({ 
            headless: true,
            args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
        });

        const targets = [
            { name: "Anime (Samehadaku)", url: 'https://v2.samehadaku.how/' },
            { name: "Donghua (Anichin)", url: 'https://anichin.my/' }
        ];

        const results = await Promise.all(targets.map(t => scrapeSiteGenerics = scrapeSiteGeneric(browser, t.name, t.url)));

        await browser.close();

        res.json({
            status: "success",
            description: "Gabungan Data Multi-Source (Anime & Donghua)",
            sources_checked: targets.length,
            results: results
        });
    } catch (error) {
        if (browser) await browser.close();
        res.status(500).json({ status: "error", message: error.message });
    }
});

app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server is running on port ${PORT}`);
});
