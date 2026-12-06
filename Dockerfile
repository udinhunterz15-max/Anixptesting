# Menggunakan base image Node.js resmi yang stabil berbasis Debian Slim
FROM node:18-slim

# Menginstal dependensi sistem yang dibutuhkan oleh Playwright / Chromium
RUN apt-get update && apt-get install -y \
    libnss3 \
    libnspr4 \
    libatk1.0-0 \
    libatk-bridge2.0-0 \
    libcups2 \
    libdrm2 \
    libxkbcommon0 \
    libxcomposite1 \
    libxdamage1 \
    libxfixes3 \
    libxrandr2 \
    libgbm1 \
    libpango-1.0-0 \
    libcairo2 \
    libasound2 \
    && rm -rf /var/lib/apt/lists/*

# Menentukan direktori kerja di dalam kontainer
WORKDIR /app

# Menyalin package.json dan package-lock.json terlebih dahulu untuk optimasi cache
COPY package*.json ./

# Menginstal dependensi Node.js (termasuk Playwright)
RUN npm install

# Mengunduh binary browser Chromium agar siap dijalankan oleh Playwright
RUN npx playwright install chromium

# Menyalin seluruh file proyek lainnya
COPY . .

# Membuka port server aplikasi
EXPOSE 3000

# Perintah untuk menjalankan aplikasi
CMD ["node", "index.js"]
