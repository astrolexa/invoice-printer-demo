// =============================================================
// ESC/POS 指令產生器
// 文字與一維條碼一律以「文字 + 指令」傳送；QR Code 依機型設定（預設由前端依資料產生點陣，
// 才能符合財政部「兩個 QR 左右並列」的規定）。
// 每次 build() 都會回傳 stats，統計文字、指令、點陣各佔多少 bytes，以及推算的列印長度。
// =============================================================

import GBK from './vendor/gbk.js';
import qrcode from './vendor/qrcode-generator.js';

export const ESC = 0x1B, GS = 0x1D, FS = 0x1C;
export const DOTS_PER_MM = 8; // 203 dpi

export function encodeText(text) {
    // 熱感機的中文字庫是 GBK，直接送 UTF-8 會變亂碼
    return new Uint8Array(GBK.encode(text));
}

// 顯示寬度：中文等全形字算 2，半形算 1
export function textWidth(str) {
    let w = 0;
    for (const ch of str) w += ch.charCodeAt(0) > 0xFF ? 2 : 1;
    return w;
}

export class ReceiptBuilder {
    constructor(profile) {
        this.profile = profile;
        this.chunks = [];
        this.stats = { textBytes: 0, commandBytes: 0, rasterBytes: 0, rasterSources: [], warnings: [] };
        this.width = profile.charsPerLine; // 目前字型與放大倍率下，每行可容納的半形字數
        this.heightMul = 1;
        this.y = 0;                        // 推算的已列印高度（點）
        this.offset = 0;                   // 目前累積的 bytes，用於標記暫停位置
        this.pauses = [];                  // [{ offset, ms }]：送到 offset 時暫停 ms，讓印表機消化緩衝區
    }

    _push(bytes) {
        this.chunks.push(bytes);
        this.offset += bytes.length;
    }

    _cmd(bytes) {
        this._push(Uint8Array.from(bytes));
        this.stats.commandBytes += bytes.length;
        return this;
    }

    _raster(header, payload, source) {
        this._push(Uint8Array.from(header));
        this._push(payload);
        const pauseMs = this.profile.print.rasterBandPauseMs;
        if (pauseMs) this.pauses.push({ offset: this.offset, ms: pauseMs });
        this.stats.commandBytes += header.length;
        this.stats.rasterBytes += payload.length;
        if (!this.stats.rasterSources.includes(source)) this.stats.rasterSources.push(source);
        return this;
    }

    _lineHeight() {
        const charHeight = (this.profile.print.font === 'B' ? 17 : 24) * this.heightMul;
        return Math.max(this.profile.print.lineSpacing || 30, charHeight);
    }

    init() {
        const pr = this.profile.print;
        this._cmd([ESC, 0x40]);                       // 初始化
        this._cmd([FS, 0x26]);                        // 進入中文模式
        this._cmd([ESC, 0x4D, pr.font === 'B' ? 1 : 0]);
        if (pr.lineSpacing != null) this._cmd([ESC, 0x33, pr.lineSpacing]);
        if (pr.leftMargin) this._cmd([GS, 0x4C, pr.leftMargin % 256, Math.floor(pr.leftMargin / 256)]);
        if (pr.extraInit && pr.extraInit.length) this._cmd(pr.extraInit);
        // Font B 字寬 9 點，每行字數依點數換算
        this.baseWidth = pr.font === 'B' ? Math.floor(this.profile.dotsPerLine / 9) : this.profile.charsPerLine;
        this.width = this.baseWidth;
        return this;
    }

    align(where) {
        return this._cmd([ESC, 0x61, { left: 0, center: 1, right: 2 }[where]]);
    }

    // 字元放大，w / h 為 1~8 倍
    size(w = 1, h = w) {
        this.width = Math.floor(this.baseWidth / w);
        this.heightMul = h;
        return this._cmd([GS, 0x21, ((w - 1) << 4) | (h - 1)]);
    }

    bold(on = true) {
        return this._cmd([ESC, 0x45, on ? 1 : 0]);
    }

    text(str) {
        const bytes = encodeText(str);
        this._push(bytes);
        this.stats.textBytes += bytes.length;
        this.y += (str.split('\n').length - 1) * this._lineHeight();
        return this;
    }

    line(str = '') {
        return this.text(str + '\n');
    }

    divider(ch = '-') {
        return this.line(ch.repeat(this.width));
    }

    // 左右兩欄，右欄靠右對齊
    row(left, right) {
        const space = Math.max(1, this.width - textWidth(left) - textWidth(right));
        return this.line(left + ' '.repeat(space) + right);
    }

    feed(lines = 1) {
        this.y += lines * this._lineHeight();
        return this._cmd([ESC, 0x64, lines]);
    }

    // 以點為單位走紙
    feedDots(dots) {
        this.y += dots;
        for (let left = dots; left > 0; left -= 255) this._cmd([ESC, 0x4A, Math.min(255, left)]);
        return this;
    }

    // 走紙補到指定長度（用於證明聯上半部須為 9 公分）
    padTo(totalDots) {
        if (this.y > totalDots) {
            this.stats.warnings.push(`內容長度約 ${(this.y / DOTS_PER_MM).toFixed(1)}mm，超過 ${(totalDots / DOTS_PER_MM).toFixed(1)}mm`);
            return this;
        }
        return this.feedDots(totalDots - this.y);
    }

    cut() {
        this.feed(this.profile.print.feedLinesAfter);
        return this.profile.cut ? this._cmd([GS, 0x56, 0x42, 0x00]) : this;
    }

    // Code39 一維條碼（電子發票證明聯使用）
    barcode39(data) {
        const pr = this.profile.print;
        const bytes = Array.from(new TextEncoder().encode(data));
        // 估算寬度：每字約 13 個最細線寬 + 間隔，加上起訖符號 *
        const estDots = (bytes.length + 2) * 16 * pr.barcodeModuleWidth;
        if (estDots > this.profile.dotsPerLine) {
            this.stats.warnings.push(`Code39 估計寬 ${estDots} 點，超過紙寬 ${this.profile.dotsPerLine} 點，可能印不出來`);
        }
        this._cmd([GS, 0x77, pr.barcodeModuleWidth]);   // 線寬
        this._cmd([GS, 0x68, pr.barcodeHeight]);        // 高度
        this._cmd([GS, 0x48, 0]);                       // 不印人眼可讀文字
        this.y += pr.barcodeHeight;
        return this._cmd([GS, 0x6B, 69, bytes.length, ...bytes]);
    }

    qr(data) {
        return this.qrPair(data, null);
    }

    // 一張或兩張 QR Code。
    // raster：前端產生點陣，兩張時左右並列、上緣對齊、大小一致（電子發票證明聯格式）。
    // native：用印表機內建指令，兩張時只能上下排列（不符合證明聯規定）。
    qrPair(left, right) {
        const pr = this.profile.print;
        const datas = [left, right].filter(Boolean);
        if (this.profile.qrMode === 'raster') {
            const matrices = qrMatrices(datas, pr.qrErrorLevel, pr.qrMinVersion);
            const r = rasterizeQrs(matrices, this.profile);
            this.stats.warnings.push(...r.warnings);
            this.stats.qr = { version: matrices[0].version, modules: matrices[0].n, sizeMm: r.sizeMm };
            this.y += r.height;
            return this._rasterBands(r.widthBytes, r.height, r.payload, 'QR Code');
        }
        if (datas.length > 1) this.stats.warnings.push('native 模式的兩個 QR 為上下排列，不符合證明聯「左右並列」規定');
        for (const data of datas) {
            this._nativeQr(data);
            this.line();
        }
        return this;
    }

    _nativeQr(data) {
        const pr = this.profile.print;
        const bytes = Array.from(new TextEncoder().encode(data));
        const len = bytes.length + 3;
        const ec = { L: 48, M: 49, Q: 50, H: 51 }[pr.qrErrorLevel] || 48;
        this._cmd([GS, 0x28, 0x6B, 4, 0, 0x31, 0x41, 0x32, 0x00]);           // Model 2
        this._cmd([GS, 0x28, 0x6B, 3, 0, 0x31, 0x43, pr.qrModuleSize]);       // 格子大小
        this._cmd([GS, 0x28, 0x6B, 3, 0, 0x31, 0x45, ec]);                    // 容錯等級
        this._cmd([GS, 0x28, 0x6B, len % 256, Math.floor(len / 256), 0x31, 0x50, 0x30, ...bytes]);
        this.y += 41 * pr.qrModuleSize; // 估計值
        return this._cmd([GS, 0x28, 0x6B, 3, 0, 0x31, 0x51, 0x30]);           // 列印
    }

    // Logo 等圖片（已轉好的點陣資料，見 imageToRaster）
    image(raster) {
        if (!raster) return this;
        this.y += raster.height;
        return this._rasterBands(raster.widthBytes, raster.height, raster.payload, 'Logo');
    }

    // 點陣分段送出，避免小緩衝區（例如背夾式 8K）的機型溢位
    // rasterCommand = 'escstar' 時改用 ESC * 逐行（每行 24 點）送出，部分機型的 GS v 0 會錯位
    _rasterBands(widthBytes, height, payload, source) {
        if (this.profile.print.rasterCommand === 'escstar') return this._rasterEscStar(widthBytes, height, payload, source);
        const bandRows = this.profile.print.rasterBandRows || 24;
        for (let y = 0; y < height; y += bandRows) {
            const rows = Math.min(bandRows, height - y);
            const header = [GS, 0x76, 0x30, 0, widthBytes % 256, Math.floor(widthBytes / 256), rows % 256, Math.floor(rows / 256)];
            this._raster(header, payload.subarray(y * widthBytes, (y + rows) * widthBytes), source);
        }
        return this;
    }

    // ESC * 33（24 點雙密度）：資料為直行排列，每行 3 bytes 代表 24 個垂直點
    _rasterEscStar(widthBytes, height, payload, source) {
        const width = widthBytes * 8;
        const strips = Math.ceil(height / 24);
        this._cmd([ESC, 0x33, 24]);
        for (let s = 0; s < strips; s++) {
            const data = new Uint8Array(width * 3);
            for (let x = 0; x < width; x++) {
                const bit = 0x80 >> (x % 8), col = Math.floor(x / 8);
                for (let k = 0; k < 24; k++) {
                    const y = s * 24 + k;
                    if (y < height && payload[y * widthBytes + col] & bit) data[x * 3 + (k >> 3)] |= 0x80 >> (k % 8);
                }
            }
            const full = new Uint8Array(data.length + 1);
            full.set(data);
            full[data.length] = 0x0A;                 // 換行：印出這一行
            this._raster([ESC, 0x2A, 33, width % 256, Math.floor(width / 256)], full, source);
        }
        this.y += strips * 24 - height;   // 最後一行補滿 24 點
        const pr = this.profile.print;
        if (pr.lineSpacing != null) this._cmd([ESC, 0x33, pr.lineSpacing]);
        return this;
    }

    build() {
        const total = this.chunks.reduce((n, c) => n + c.length, 0);
        const bytes = new Uint8Array(total);
        let offset = 0;
        for (const c of this.chunks) {
            bytes.set(c, offset);
            offset += c.length;
        }
        const lengthMm = Math.round(this.y / DOTS_PER_MM * (this.profile.print.lengthScale || 1));
        return { bytes, pauses: this.pauses, stats: { ...this.stats, totalBytes: total, lengthMm } };
    }
}

// ---------- QR / 點陣工具 ----------

// 產生 QR 矩陣。兩個 QR 使用相同版本（大小一致），且不低於 minVersion。
export function qrMatrices(datas, errorLevel, minVersion = 1) {
    // qrcode-generator 預設只處理 ASCII，改成 UTF-8 以支援中文品名（QR 內中文編碼參數 = 1）
    qrcode.stringToBytes = s => Array.from(new TextEncoder().encode(s));
    const make = (data, version) => {
        const qr = qrcode(version, errorLevel || 'L');
        qr.addData(data, 'Byte');
        qr.make();
        return qr;
    };
    const needed = datas.map(d => (make(d, 0).getModuleCount() - 17) / 4);
    const version = Math.max(minVersion, ...needed);
    return datas.map(d => {
        const qr = make(d, version);
        return { version, n: qr.getModuleCount(), isDark: (r, c) => qr.isDark(r, c) };
    });
}

// 把 1~2 個 QR 矩陣排成一列點陣：左右並列、上緣對齊。
// 留白 = 左邊界、兩個 QR 之間、右邊界，各至少 2mm（中間的留白兩個 QR 共用）。
export function rasterizeQrs(matrices, profile) {
    const widthDots = profile.dotsPerLine;
    const widthBytes = widthDots / 8;
    const count = matrices.length;
    const quietDots = 2 * DOTS_PER_MM; // 規定周圍留白 0.2 公分以上
    const n = matrices[0].n;
    const scale = Math.min(profile.print.qrModuleSize, Math.floor((widthDots - quietDots * (count + 1)) / (n * count)));
    const size = n * scale;
    const gap = Math.floor((widthDots - size * count) / (count + 1)); // 剩餘寬度平均分給留白
    const warnings = [];
    if (scale < 1) throw new Error('QR Code 內容太長，紙寬放不下');
    if (size < 15 * DOTS_PER_MM) warnings.push(`QR Code 邊長 ${(size / DOTS_PER_MM).toFixed(1)}mm，小於規定的 15mm`);

    const payload = new Uint8Array(widthBytes * size);
    matrices.forEach((m, i) => {
        const x0 = gap + i * (size + gap);
        for (let r = 0; r < n; r++) {
            for (let c = 0; c < n; c++) {
                if (!m.isDark(r, c)) continue;
                for (let dy = 0; dy < scale; dy++) {
                    for (let dx = 0; dx < scale; dx++) {
                        const x = x0 + c * scale + dx, y = r * scale + dy;
                        payload[y * widthBytes + (x >> 3)] |= 0x80 >> (x & 7);
                    }
                }
            }
        }
    });
    return { widthBytes, height: size, payload, sizeMm: +(size / DOTS_PER_MM).toFixed(1), warnings };
}

// 圖片轉黑白點陣（Logo 用），同時回傳預覽圖
export function imageToRaster(sourceCanvas, threshold, maxWidth) {
    let width = sourceCanvas.width;
    let height = sourceCanvas.height;
    if (width > maxWidth) {
        height = Math.round(height * maxWidth / width);
        width = maxWidth;
    }
    width = Math.ceil(width / 8) * 8;

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(sourceCanvas, 0, 0, width, height);

    const img = ctx.getImageData(0, 0, width, height);
    const d = img.data;
    const widthBytes = width / 8;
    const payload = new Uint8Array(widthBytes * height);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const i = (y * width + x) * 4;
            const black = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2] < threshold;
            d[i] = d[i + 1] = d[i + 2] = black ? 0 : 255;
            d[i + 3] = 255;
            if (black) payload[y * widthBytes + (x >> 3)] |= 0x80 >> (x & 7);
        }
    }
    ctx.putImageData(img, 0, 0);
    return { widthBytes, height, payload, previewDataUrl: canvas.toDataURL('image/png') };
}

// 前 n 個 bytes 的十六進位表示，用於「檢視傳送資料」
export function toHex(bytes, max = 512) {
    const parts = [];
    for (let i = 0; i < Math.min(bytes.length, max); i++) parts.push(bytes[i].toString(16).padStart(2, '0'));
    return parts.join(' ') + (bytes.length > max ? ` …（共 ${bytes.length} bytes）` : '');
}
