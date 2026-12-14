// =============================================================
// 電子發票證明聯版面（依財政部「電子發票實施作業要點」附件一 格式一）與校正頁
// 後端提供 InvoiceData（格式見 docs/INTEGRATION.md），交給 buildInvoice() 產生列印資料。
// =============================================================

import { ReceiptBuilder, DOTS_PER_MM, GS } from './escpos.js';

const pad2 = n => String(n).padStart(2, '0');

// 由開立日期推算年期別，例如 2026-10-23 → { text: '115年09-10月', code: '11510' }
export function invoicePeriod(invoiceDate) {
    const [y, m] = invoiceDate.split('-').map(Number);
    const roc = String(y - 1911).padStart(3, '0');
    const endMonth = Math.ceil(m / 2) * 2;
    return { text: `${roc}年${pad2(endMonth - 1)}-${pad2(endMonth)}月`, code: roc + pad2(endMonth) };
}

// 範例資料（展示用）。qrLeft 的加密驗證資訊需要營業人的 AES 金鑰，必須由後端產生，這裡只是佔位。
export function sampleInvoice() {
    const now = new Date();
    const date = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
    const rocDate = String(now.getFullYear() - 1911) + pad2(now.getMonth() + 1) + pad2(now.getDate());
    const items = [
        { name: '經典拿鐵', qty: 1, unitPrice: 120, amount: 120, taxType: 'TX' },
        { name: '提拉米蘇', qty: 1, unitPrice: 150, amount: 150, taxType: 'TX' }
    ];
    const total = 270;
    const hex8 = n => n.toString(16).padStart(8, '0');
    return {
        sellerName: '範例商店',
        invoiceNo: 'AB12345678',
        invoiceDate: date,
        invoiceTime: `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`,
        randomCode: '1234',
        totalAmount: total,
        sellerId: '12345678',
        buyerId: '',
        formatCode: '',
        qrLeft: `AB12345678${rocDate}1234${hex8(0)}${hex8(total)}0000000012345678${'SAMPLE-NOT-ENCRYPTED===='}:**********:2:2:1:經典拿鐵:1:120:`,
        qrRight: '**提拉米蘇:1:150',
        items,
        remark: ''
    };
}

// 電子發票證明聯
// reprint = true 時於一維條碼上方加註「補印」（作業要點附件一 壹、一、(八)）
export function buildInvoice(profile, inv, { reprint = false, logo = null } = {}) {
    const pr = profile.print;
    const b = new ReceiptBuilder(profile).init();
    const period = invoicePeriod(inv.invoiceDate);
    const isB2B = !!inv.buyerId;

    // ---- 證明聯（二維條碼以上），順序不得變更 ----
    b.align('center');
    if (logo) b.image(logo);                                   // 1. 營業人識別標章（圖形）
    else b.line(inv.sellerName);                               //    或文字
    b.size(2).bold().line('電子發票證明聯');                   // 2. 字高 ≥ 5mm
    b.line(period.text);                                       // 3. 年期別（粗體）
    b.line(inv.invoiceNo.slice(0, 2) + '-' + inv.invoiceNo.slice(2)); // 4. 字軌號碼（粗體）
    b.bold(false).size(1);

    b.align('left');
    b.row(`${inv.invoiceDate} ${inv.invoiceTime}`,              // 5. 交易日期時間
        isB2B && inv.formatCode ? `格式 ${inv.formatCode}` : ''); // 10. 格式代號（買方為營業人）
    b.row(`隨機碼 ${inv.randomCode}`, `總計 ${inv.totalAmount}`); // 6. 7.
    b.row(`賣方 ${inv.sellerId}`, isB2B ? `買方 ${inv.buyerId}` : ''); // 8. 9.

    b.align('center');
    if (reprint) b.bold().line('補印').bold(false);
    b.feedDots(8);
    b.barcode39(period.code + inv.invoiceNo + inv.randomCode); // 11. 一維條碼 19 碼
    b.feedDots(16);
    b.qrPair(inv.qrLeft, inv.qrRight);                         // 12. 二維條碼 x2 左右並列

    // 證明聯長度 9 公分（含上下留白）
    const proofEnd = Math.round(pr.proofLengthMm * DOTS_PER_MM / (pr.lengthScale || 1)) + pr.proofAdjustDots;
    if (profile.cut) {
        b.padTo(proofEnd);
    } else {
        // 沒有切刀：在 9 公分處印虛線，作為撕紙與量測的位置（虛線約在該行第 12 點高）
        b.padTo(proofEnd - 12).divider();
    }

    // ---- 交易明細 ----
    // 買受人為非營業人：明細自二維條碼以下裁切；營業人：接續列印不裁切
    if (!inv.items || !inv.items.length) return b.cut().build();
    if (!isB2B && profile.cut) b.cut();

    b.align('left').line('交易明細').divider();
    for (const it of inv.items) {
        b.line(it.name);
        b.row(`  ${it.qty} x ${it.unitPrice}`, `${it.amount} ${it.taxType || 'TX'}`);
    }
    b.divider();
    if (isB2B && inv.salesAmount != null) {
        b.row('銷售額', String(inv.salesAmount));
        b.row('稅額', String(inv.taxAmount));
    }
    b.row('總計', String(inv.totalAmount));
    if (inv.remark) b.line(`備註：${inv.remark}`);
    return b.cut().build();
}

// 一般文字
export function buildText(profile, text) {
    return new ReceiptBuilder(profile).init().align('left').line(text).cut().build();
}

// 印在測試頁上的傳輸設定，看照片就知道用哪組參數印的
function rasterLabel(profile) {
    const { chunkSize, chunkDelayMs, withResponse } = profile.ble;
    const cmd = profile.print.rasterCommand === 'escstar' ? 'ESC *' : 'GS v 0';
    return `${cmd} / ${chunkSize}B ${chunkDelayMs}ms 回應${withResponse ? '開' : '關'}`;
}

// 只印 QR（校正頁 [4]），測試點陣傳輸時省紙
export function buildQrTest(profile) {
    const b = new ReceiptBuilder(profile).init();
    b.align('left').line('[QR 測試] ' + rasterLabel(profile));
    b.align('center').qrPair('https://example.com/left-qr-code-sample', '**https://example.com/right');
    return b.cut().build();
}

// 點陣傳輸診斷頁：16 組點陣，每組 16 列，第 n 列的每個 byte 都是同一個值（0x00～0xFF 依序）。
// 傳輸若掉資料，該組會出現錯位，後面的組別標題會變成亂碼或出現「Width Overflow」：
//   - 每次都壞在同一組 → 特定 byte 值被印表機或藍牙模組吃掉
//   - 壞的位置不固定 → 傳輸方式問題（調整 chunkSize、withResponse）
export function buildRasterDiagnostic(profile) {
    const b = new ReceiptBuilder(profile).init();
    const wb = profile.dotsPerLine / 8;
    const hex = n => n.toString(16).toUpperCase().padStart(2, '0');
    b.align('left').line('[傳輸診斷] 16 組應整齊無錯位');
    b.line(rasterLabel(profile));
    for (let g = 0; g < 16; g++) {
        b.line(`第 ${g + 1} 組 0x${hex(g * 16)}-0x${hex(g * 16 + 15)}`);
        const payload = new Uint8Array(wb * 16);
        for (let r = 0; r < 16; r++) payload.fill(g * 16 + r, r * wb, (r + 1) * wb);
        b.y += 16;
        b._rasterBands(wb, 16, payload, '診斷');
    }
    b.line('結束');
    return b.cut().build();
}

// 校正頁：用來決定機型設定檔的 charsPerLine、barcodeModuleWidth、qrModuleSize、proofAdjustDots
export function buildCalibration(profile) {
    const b = new ReceiptBuilder(profile).init();
    const digits = n => Array.from({ length: n }, (_, i) => (i + 1) % 10).join('');

    b.align('center').bold().line(`校正頁 ${profile.key}`).bold(false);
    b.align('left');
    b.line(`每行 ${profile.dotsPerLine} 點 / ${profile.charsPerLine} 字`);
    b.line(`QR 模式 ${profile.qrMode}`);
    b.line(rasterLabel(profile)).divider();

    b.line('[1] 數字應剛好印滿一行：');
    b.line(digits(profile.charsPerLine));
    b.line('中'.repeat(profile.charsPerLine / 2));
    b.divider();

    b.line('[2] 字高：倍高應 >= 5mm');
    b.size(2).bold().line('電子發票').bold(false).size(1);
    b.divider();

    b.line('[3] Code39 線寬 1 / 2');
    b.line('    （線寬 2 在 58mm 紙通常印不完整）');
    for (const w of [1, 2]) {
        b._cmd([GS, 0x77, w]);
        b._cmd([GS, 0x68, profile.print.barcodeHeight]);
        b._cmd([GS, 0x48, 2]);
        const data = Array.from(new TextEncoder().encode('11510AB123456781234'));
        b._cmd([GS, 0x6B, 69, data.length, ...data]).line();
    }
    b.divider();

    b.line('[4] QR 邊長應 >= 15mm、左右並列');
    b.align('center').qrPair('https://example.com/left-qr-code-sample', '**https://example.com/right');
    b.align('left').divider();

    const scale = profile.print.lengthScale || 1;
    b.line('[5] 量測：從此線到下一條線');
    b.line(`    應為 50mm（校正比例 ${scale}）`);
    const start = b.y;
    b.divider('=');
    b.feedDots(Math.round(50 * DOTS_PER_MM / scale) - (b.y - start));
    b.divider('=');
    return b.cut().build();
}
