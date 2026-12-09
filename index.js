const express = require('express');
const { chromium } = require('playwright');

const app = express();
const PORT = process.env.PORT || 8080;

app.use(express.json());

// --- Memory Cache Singkat (TTL dalam milidetik) ---
const cacheStore = new Map();
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 menit (default)
const EPISODE_CACHE_TTL_MS = 3 * 60 * 1000; // 3 menit untuk data episode

function getCache(key) {
    const entry = cacheStore.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
        cacheStore.delete(key);
        return null;
    }
    return entry.data;
}

function setCache(key, data, ttlMs = CACHE_TTL_MS) {
    cacheStore.set(key, {
        data,
        expiresAt: Date.now() + ttlMs
    });
}

// --- Reuse Single Chromium Instance ---
let sharedBrowser = null;
let browserLaunchingPromise = null;

async function getBrowser() {
    if (sharedBrowser && sharedBrowser.isConnected()) {
        return sharedBrowser;
    }
    if (browserLaunchingPromise) {
        return browserLaunchingPromise;
    }

    browserLaunchingPromise = chromium.launch({
        headless: true,
        args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-dev-shm-usage',
            '--disable-gpu',
            '--no-zygote'
        ]
    }).then((browser) => {
        sharedBrowser = browser;
        browserLaunchingPromise = null;
        browser.on('disconnected', () => {
            sharedBrowser = null;
        });
        return browser;
    }).catch((err) => {
        browserLaunchingPromise = null;
        throw err;
    });

    return browserLaunchingPromise;
}

async function withPage(fn) {
    const browser = await getBrowser();
    const context = await browser.newContext({
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'
    });
    const page = await context.newPage();
    page.setDefaultTimeout(25000);

    await page.route('**/*', (route) => {
        const type = route.request().resourceType();
        if (type === 'image' || type === 'media' || type === 'font') {
            return route.abort();
        }
        return route.continue();
    });

    try {
        return await fn(page);
    } finally {
        await context.close().catch(() => {});
    }
}

app.get('/', (req, res) => {
    res.json({
        status: "success",
        message: "AniXpapi Samehadaku Source is running successfully!",
        endpoints: [
            "/api/anime/latest",
            "/api/anime/list",
            "/api/anime/schedule",
            "/api/anime/popular",
            "/api/anime/detail?url=...",
            "/api/anime/episode?url=..."
        ]
    });
});

// 1. Endpoint: Anime Terbaru (Samehadaku)
app.get('/api/anime/latest', async (req, res) => {
    try {
        const pageNum = req.query.page || 1;
        const cacheKey = `latest:${pageNum}`;
        const cached = getCache(cacheKey);
        if (cached) {
            return res.json({ ...cached, cached: true });
        }

        const targetUrl = pageNum > 1
            ? `https://v2.samehadaku.how/anime-terbaru/page/${pageNum}/`
            : 'https://v2.samehadaku.how/anime-terbaru/';

        const latestAnime = await withPage(async (page) => {
            await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });

            return page.evaluate(() => {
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
                            items.push({ title, episode, link, image });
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
                                items.push({ title: text, episode, link: href, image });
                            }
                        }
                    });
                }

                return items;
            });
        });

        const payload = {
            status: "success",
            source_url: targetUrl,
            total_items: latestAnime.length,
            data: latestAnime
        };
        setCache(cacheKey, payload);
        res.json({ ...payload, cached: false });
    } catch (error) {
        res.status(500).json({ status: "error", message: error.message });
    }
});

// 2. Endpoint: Daftar Anime (Dengan Pagination Page 1..27, Tipe, Skor, & Genre)
app.get('/api/anime/list', async (req, res) => {
    try {
        const pageNum = Math.max(1, parseInt(req.query.page, 10) || 1);
        const cacheKey = `list:page:${pageNum}`;
        const cached = getCache(cacheKey);
        if (cached) {
            return res.json({ ...cached, cached: true });
        }

        const targetUrl = pageNum > 1
            ? `https://v2.samehadaku.how/daftar-anime-2/page/${pageNum}/`
            : 'https://v2.samehadaku.how/daftar-anime-2/';

        const animeList = await withPage(async (page) => {
            await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });

            return page.evaluate(() => {
                const clean = (el) => (el && el.innerText ? el.innerText.replace(/\s+/g, ' ').trim() : '');
                const items = [];

                document.querySelectorAll('.anime-grid article.animepost, .relat article.animepost, article.animepost').forEach(el => {
                    const aTag = el.querySelector('.animposx > a.armasa, .animposx > a, a');
                    const link = aTag ? aTag.href : '';
                    if (!link || !link.includes('/anime/')) return;

                    const titleEl = el.querySelector('.data .title h2, .stooltip .title h4, h2, h4');
                    const title = clean(titleEl) || (aTag ? (aTag.getAttribute('title') || '').replace(/\s+/g, ' ').trim() : '');

                    const imgTag = el.querySelector('.animposx img, img');
                    let image = '';
                    if (imgTag) {
                        image = imgTag.getAttribute('src') ||
                            imgTag.getAttribute('data-src') ||
                            imgTag.getAttribute('data-lazy-src') || '';
                    }

                    const typeEl = el.querySelector('.animposx .type, .stooltip .type-badge, .data .type');
                    const type = clean(typeEl);

                    const scoreEl = el.querySelector('.animposx .score, .stooltip .skor');
                    const score = clean(scoreEl);

                    const genres = [];
                    el.querySelectorAll('.stooltip .genres a, .genres a').forEach(gEl => {
                        const gText = clean(gEl);
                        if (gText && !genres.includes(gText)) {
                            genres.push(gText);
                        }
                    });

                    if (title && link && !items.some(i => i.link === link)) {
                        items.push({
                            title,
                            link,
                            image,
                            type,
                            score,
                            genres
                        });
                    }
                });

                return items;
            });
        });

        const totalPages = 27;
        const payload = {
            status: "success",
            page: pageNum,
            total_pages: totalPages,
            has_next_page: pageNum < totalPages && animeList.length > 0,
            source_url: targetUrl,
            total_items: animeList.length,
            data: animeList
        };
        setCache(cacheKey, payload);
        res.json({ ...payload, cached: false });
    } catch (error) {
        res.status(500).json({ status: "error", message: error.message });
    }
});

// 3. Endpoint: Jadwal Rilis (Dengan Label Hari & Jam Tayang)
app.get('/api/anime/schedule', async (req, res) => {
    try {
        const cacheKey = 'schedule:weekly';
        const cached = getCache(cacheKey);
        if (cached) {
            return res.json({ ...cached, cached: true });
        }

        const targetUrl = 'https://v2.samehadaku.how/jadwal-rilis/';
        const scheduleData = await withPage(async (page) => {
            await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });

            return page.evaluate(() => {
                const dayMap = {
                    monday: { id: 'monday', label: 'Senin', short: 'Sen' },
                    tuesday: { id: 'tuesday', label: 'Selasa', short: 'Sel' },
                    wednesday: { id: 'wednesday', label: 'Rabu', short: 'Rab' },
                    thursday: { id: 'thursday', label: 'Kamis', short: 'Kam' },
                    friday: { id: 'friday', label: 'Jumat', short: 'Jum' },
                    saturday: { id: 'saturday', label: 'Sabtu', short: 'Sab' },
                    sunday: { id: 'sunday', label: 'Minggu', short: 'Min' }
                };

                const items = [];
                const dayContainers = document.querySelectorAll('[x-show*="activeDay"]');

                const extractItemsFromContainer = (container, dayInfo) => {
                    container.querySelectorAll('.animepost').forEach(el => {
                        const aTag = el.querySelector('a.series, .animposx > a, a');
                        const imgTag = el.querySelector('img');
                        const titleTag = el.querySelector('.title h2, .title, h2');
                        const timeTag = el.querySelector('.ltseps');

                        const link = aTag ? aTag.href : '';
                        const title = titleTag
                            ? titleTag.innerText.replace(/\s+/g, ' ').trim()
                            : (aTag ? (aTag.getAttribute('title') || '').replace(/\s+/g, ' ').trim() : '');
                        const image = imgTag
                            ? (imgTag.getAttribute('src') || imgTag.getAttribute('data-src') || imgTag.getAttribute('data-lazy-src') || '')
                            : '';
                        const time = timeTag ? timeTag.innerText.replace(/\s+/g, ' ').trim() : '';

                        const uniqueKey = `${dayInfo ? dayInfo.id : 'unknown'}|${link}`;
                        if (title && link && !items.some(i => `${i.day_id}|${i.link}` === uniqueKey)) {
                            items.push({
                                title,
                                link,
                                image,
                                time,
                                day: dayInfo ? dayInfo.label : '',
                                day_id: dayInfo ? dayInfo.id : '',
                                day_short: dayInfo ? dayInfo.short : ''
                            });
                        }
                    });
                };

                if (dayContainers.length > 0) {
                    dayContainers.forEach(container => {
                        const xShow = (container.getAttribute('x-show') || '').toLowerCase();
                        const matchedKey = Object.keys(dayMap).find(k => xShow.includes(`'${k}'`) || xShow.includes(`"${k}"`) || xShow.includes(k));
                        extractItemsFromContainer(container, matchedKey ? dayMap[matchedKey] : null);
                    });
                }

                // Fallback jika struktur x-show tidak ditemukan
                if (items.length === 0) {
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
                            items.push({ title, link, image, time, day: '', day_id: '', day_short: '' });
                        }
                    });
                }

                return items;
            });
        });

        const payload = {
            status: "success",
            source_url: targetUrl,
            total_items: scheduleData.length,
            data: scheduleData
        };
        setCache(cacheKey, payload);
        res.json({ ...payload, cached: false });
    } catch (error) {
        res.status(500).json({ status: "error", message: error.message });
    }
});

// 4. Endpoint: Top Popular Anime (Top 10 Minggu Ini)
app.get('/api/anime/popular', async (req, res) => {
    try {
        const cacheKey = 'popular:weekly';
        const cached = getCache(cacheKey);
        if (cached) {
            return res.json({ ...cached, cached: true });
        }

        const targetUrl = 'https://v2.samehadaku.how/';
        const popularAnime = await withPage(async (page) => {
            await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });

            return page.evaluate(() => {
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
                        items.push({ title, link, image, rating, rank });
                    }
                });
                return items;
            });
        });

        const payload = {
            status: "success",
            source_url: targetUrl,
            total_items: popularAnime.length,
            data: popularAnime
        };
        setCache(cacheKey, payload);
        res.json({ ...payload, cached: false });
    } catch (error) {
        res.status(500).json({ status: "error", message: error.message });
    }
});

// 5. Endpoint: Detail Anime (Banner, Sinopsis, Genre, Daftar Episode)
app.get('/api/anime/detail', async (req, res) => {
    const animeUrl = req.query.url;
    if (!animeUrl) {
        return res.status(400).json({
            status: "error",
            message: "Parameter URL anime diperlukan (contoh: /api/anime/detail?url=...)"
        });
    }

    try {
        const cacheKey = `detail:${animeUrl}`;
        const cached = getCache(cacheKey);
        if (cached) {
            return res.json({ ...cached, cached: true });
        }

        const detailData = await withPage(async (page) => {
            await page.goto(animeUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });

            return page.evaluate(() => {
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
        });

        const payload = {
            status: "success",
            source_url: animeUrl,
            data: detailData
        };
        setCache(cacheKey, payload);
        res.json({ ...payload, cached: false });
    } catch (error) {
        res.status(500).json({ status: "error", message: error.message });
    }
});

// 6. Endpoint: Episode Player & Sumber VIP HD / Icefile
app.get('/api/anime/episode', async (req, res) => {
    const episodeUrl = req.query.url;
    if (!episodeUrl) {
        return res.status(400).json({
            status: "error",
            message: "Parameter URL episode diperlukan (contoh: /api/anime/episode?url=...)"
        });
    }

    try {
        const cacheKey = `episode:${episodeUrl}`;
        const cached = getCache(cacheKey);
        if (cached) {
            return res.json({ ...cached, cached: true });
        }

        const episodeData = await withPage(async (page) => {
            await page.goto(episodeUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
            await page.waitForSelector('#embed_holder iframe, #pembed iframe, .player-embed iframe, #player-frame-wrapper iframe, iframe', {
                timeout: 12000
            }).catch(() => {});

            return page.evaluate(() => {
                const clean = (el) => (el && el.innerText ? el.innerText.replace(/\s+/g, ' ').trim() : '');

                const titleEl = document.querySelector('h1.entry-title, .entry-title, h1');
                const title = clean(titleEl);

                // Ambil iframe embed utama secara dinamis (mendukung berbagai domain seperti sametv.online, filedon.co, dll.)
                const iframeEl = document.querySelector(
                    '#player-frame-wrapper iframe, #pembed iframe, .player-embed iframe, #embed_holder iframe, .player-area iframe, iframe[src*="embed"]'
                ) || document.querySelector('iframe');

                let embedUrl = '';
                if (iframeEl) {
                    embedUrl = (iframeEl.getAttribute('src') || iframeEl.getAttribute('data-src') || '').trim();
                    if (embedUrl.startsWith('//')) {
                        embedUrl = `https:${embedUrl}`;
                    }
                }

                // Cari link Icefile / VIP HD jika tersedia di halaman episode
                let icefileUrl = '';
                const downloads = [];

                document.querySelectorAll('a[href]').forEach(a => {
                    const href = (a.getAttribute('href') || '').trim();
                    const label = clean(a);
                    const row = a.closest('tr, li, .download-eps, .pencenter, div') || a.parentElement;
                    const rowText = clean(row);

                    if (href.includes('icefile')) {
                        if (!icefileUrl) {
                            icefileUrl = href;
                        }
                        downloads.push({
                            provider: 'Icefile',
                            label: label || rowText || 'VIP HD',
                            url: href
                        });
                    } else if (
                        (label.toLowerCase().includes('vip hd') || rowText.toLowerCase().includes('vip hd')) &&
                        href.startsWith('http') &&
                        !href.includes('samehadaku.')
                    ) {
                        downloads.push({
                            provider: 'VIP HD',
                            label: label || rowText || 'VIP HD',
                            url: href
                        });
                    }
                });

                // Navigasi Prev / Next Episode jika tersedia
                let prevEpisode = '';
                let nextEpisode = '';
                document.querySelectorAll('.video-nav a, .naveps a, a[rel="prev"], a[rel="next"]').forEach(a => {
                    const href = a.href || '';
                    const text = clean(a).toLowerCase();
                    if (!href || !href.includes('-episode-')) return;
                    if (a.getAttribute('rel') === 'prev' || text.includes('prev') || text.includes('sebelum')) {
                        prevEpisode = href;
                    } else if (a.getAttribute('rel') === 'next' || text.includes('next') || text.includes('selanjut')) {
                        nextEpisode = href;
                    }
                });

                // Prioritas player: utamakan embed_url di WebView, atau icefile_url jika tersedia
                const playerUrl = embedUrl || icefileUrl;

                return {
                    title,
                    player_url: playerUrl,
                    embed_url: embedUrl,
                    icefile_url: icefileUrl,
                    prev_episode: prevEpisode,
                    next_episode: nextEpisode,
                    downloads
                };
            });
        });

        const payload = {
            status: "success",
            source_url: episodeUrl,
            data: episodeData
        };
        setCache(cacheKey, payload, EPISODE_CACHE_TTL_MS);
        res.json({ ...payload, cached: false });
    } catch (error) {
        res.status(500).json({ status: "error", message: error.message });
    }
});

app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server is running on port ${PORT}`);
});
