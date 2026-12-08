const express = require('express');
const { chromium } = require('playwright');

const app = express();
const PORT = process.env.PORT || 8080;

app.use(express.json());

app.get('/', (req, res) => {
    res.json({ 
        status: "success", 
        message: "AniXpapi Samehadaku Source is running successfully!",
        endpoints: [
            "/api/anime/latest",
            "/api/anime/list",
            "/api/anime/schedule",
            "/api/anime/popular",
            "/api/anime/detail?url=..."
        ]
    });
});

// 1. Endpoint: Anime Terbaru (Samehadaku)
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
            const elements = document.querySelectorAll('.post-show li, article, .venz li, .excstl li');
            
            elements.forEach(el => {
                const aTag = el.querySelector('h2 a, h3 a, .thumb a, a');
                const titleTag = el.querySelector('h2 a, h3 a, .entry-title a, .title a') || aTag;
                const imgTag = el.querySelector('img');
                const epTag = el.querySelector('.epx, .tinfo span, span, .episode');
                
                if (aTag && aTag.href) {
                    const link = aTag.href;
                    const title = titleTag ? titleTag.innerText.replace(/\s+/g, ' ').trim() : '';
                    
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

// 3. Endpoint: Jadwal Rilis (Berdasarkan Inspect .animepost & .ltseps)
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
            document.querySelectorAll('.animepost').forEach(el => {
                const aTag = el.querySelector('a.series, .animposx > a, a');
                const imgTag = el.querySelector('img');
                const titleTag = el.querySelector('.title h2, .title, h2');
                const timeTag = el.querySelector('.ltseps');

                const link = aTag ? aTag.href : '';
                const title = titleTag ? titleTag.innerText.replace(/\s+/g, ' ').trim() : (aTag ? aTag.getAttribute('title') : '');
                const image = imgTag ? (imgTag.getAttribute('src') || imgTag.getAttribute('data-src') || '') : '';
                const time = timeTag ? timeTag.innerText.replace(/\s+/g, ' ').trim() : '';

                if (title && link && !items.some(i => i.link === link)) {
                    items.push({ title, link, image, time });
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

// 4. Endpoint: Top Popular Anime (Top 10 Minggu Ini)
app.get('/api/anime/popular', async (req, res) => {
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
        const targetUrl = 'https://v2.samehadaku.how/';

        await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });

        const popularAnime = await page.evaluate(() => {
            const items = [];
            document.querySelectorAll('.topten-animesu a.series, a.series').forEach(aTag => {
                const link = aTag.href || '';
                
                const titleTag = aTag.querySelector('.judul');
                const title = titleTag ? titleTag.innerText.replace(/\s+/g, ' ').trim() : (aTag.getAttribute('title') || '');
                
                const imgTag = aTag.querySelector('img');
                let image = '';
                if (imgTag) {
                    image = imgTag.getAttribute('src') || 
                            imgTag.getAttribute('data-src') || 
                            imgTag.getAttribute('data-lazy-src') || '';
                }

                const ratingTag = aTag.querySelector('.rating');
                const rating = ratingTag ? ratingTag.innerText.replace(/\s+/g, ' ').trim() : '';

                const rankTag = aTag.querySelector('.is-topten');
                const rank = rankTag ? rankTag.innerText.replace(/\s+/g, ' ').trim() : '';

                if (title && link && !items.some(i => i.link === link)) {
                    items.push({
                        title,
                        link,
                        image,
                        rating,
                        rank
                    });
                }
            });
            return items;
        });

        await browser.close();

        res.json({
            status: "success",
            source_url: targetUrl,
            total_items: popularAnime.length,
            data: popularAnime
        });
    } catch (error) {
        if (browser) await browser.close();
        res.status(500).json({ status: "error", message: error.message });
    }
});

// 5. Endpoint: Detail Anime (Banner, Sinopsis, Genre, Daftar Episode)
app.get('/api/anime/detail', async (req, res) => {
    const animeUrl = req.query.url;
    if (!animeUrl) {
        return res.status(400).json({ status: "error", message: "Parameter URL anime diperlukan (contoh: /api/anime/detail?url=...)" });
    }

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
        await page.goto(animeUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });

        const detailData = await page.evaluate(() => {
            const cleanText = (el) => (el && el.innerText ? el.innerText.replace(/\s+/g, ' ').trim() : '');

            const isSocialOrShare = (text = '', href = '') => {
                const lowerText = text.toLowerCase();
                const lowerHref = href.toLowerCase();
                return (
                    lowerHref.includes('whatsapp') ||
                    lowerHref.includes('t.me') ||
                    lowerHref.includes('telegram') ||
                    lowerHref.includes('facebook.com') ||
                    lowerHref.includes('sharer.php') ||
                    lowerHref.includes('intent/tweet') ||
                    lowerText === 'whatsapp' ||
                    lowerText === 'telegram' ||
                    lowerText === 'facebook' ||
                    lowerText.includes('share')
                );
            };

            const titleEl = document.querySelector('h1.entry-title, h1');
            const title = cleanText(titleEl);

            const imgEl = document.querySelector('.thumb img, .infoanime img, .animposx img, img.object-cover');
            let banner = '';
            if (imgEl) {
                banner = imgEl.getAttribute('src') || imgEl.getAttribute('data-src') || imgEl.getAttribute('data-lazy-src') || '';
            }

            // Sinopsis: ambil paragraf di area sinopsis / deskripsi anime
            const synopsisCandidates = document.querySelectorAll('.sinopsis p, .desc p, .entry-content p, .sinopsis, .desc');
            const synopsisParts = [];
            synopsisCandidates.forEach(el => {
                const text = cleanText(el);
                if (
                    text &&
                    text.length > 25 &&
                    !isSocialOrShare(text, '') &&
                    !synopsisParts.some(existing => existing.includes(text) || text.includes(existing))
                ) {
                    synopsisParts.push(text);
                }
            });

            let synopsis = synopsisParts.join('\n\n');
            if (!synopsis) {
                const metaDesc = document.querySelector('meta[name="description"], meta[property="og:description"]');
                if (metaDesc) {
                    synopsis = (metaDesc.getAttribute('content') || '').trim();
                }
            }

            // Genre: batasi ke area genre/info anime agar tidak menyedot tag navigasi/footer
            const genres = [];
            document.querySelectorAll('.genre-info a, .spe span a, .infoanime .genre a').forEach(a => {
                const g = cleanText(a);
                if (g && !isSocialOrShare(g, a.href || '') && !genres.includes(g)) {
                    genres.push(g);
                }
            });

            // Daftar Episode: ambil link episode asli dan buang tombol share (WhatsApp, Telegram, Facebook)
            const episodes = [];
            const epSelectors = '.episodelist ul li, .lister ul li, .episode-list li, ul.episodios li, a[href*="-episode-"]';
            document.querySelectorAll(epSelectors).forEach(el => {
                const isAnchor = el.tagName === 'A';
                const aTag = isAnchor ? el : el.querySelector('a');
                if (!aTag || !aTag.href) return;

                const epLink = aTag.href;
                if (!epLink.includes('-episode-')) return;

                const rowContainer = isAnchor ? (el.closest('li, div.flex, div') || el) : el;
                const epTitle = cleanText(aTag) || cleanText(rowContainer);

                if (!epTitle || isSocialOrShare(epTitle, epLink)) return;

                const dateEl = rowContainer.querySelector('span.date, .date, span:last-child');
                const date = dateEl && dateEl !== aTag && !isSocialOrShare(cleanText(dateEl), '') ? cleanText(dateEl) : '';

                if (!episodes.some(e => e.link === epLink)) {
                    episodes.push({
                        title: epTitle,
                        link: epLink,
                        date
                    });
                }
            });

            return {
                title,
                banner,
                synopsis,
                genres,
                episodes
            };
        });

        await browser.close();

        res.json({
            status: "success",
            source_url: animeUrl,
            data: detailData
        });
    } catch (error) {
        if (browser) await browser.close();
        res.status(500).json({ status: "error", message: error.message });
    }
});
