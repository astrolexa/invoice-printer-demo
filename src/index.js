// =============================================================
// invoice-printer：電子發票證明聯 藍牙 / USB 列印 SDK
// 既有頁面只需要 import 這個檔案：
//   import { InvoicePrinter } from './invoice-printer/src/index.js';
// 使用方式見 examples/minimal.html 與 docs/INTEGRATION.md
// =============================================================

export const VERSION = '1.0.0';

// 高階：連線與發票列印流程
export { InvoicePrinter, validateInvoice } from './invoice-printer.js';

// 機型設定
export { BASE_PROFILE, PRINTER_PROFILES, getProfile, registerProfile, listProfiles, findProfileByName } from './printer-profiles.js';

// 版面：發票證明聯、校正與測試頁、範例資料
export { buildInvoice, buildText, buildCalibration, buildQrTest, buildRasterDiagnostic, invoicePeriod, sampleInvoice } from './invoice-template.js';

// 低階：自訂版面、Logo 點陣、除錯
export { ReceiptBuilder, imageToRaster, toHex, encodeText, textWidth, DOTS_PER_MM } from './escpos.js';
export { BleTransport, SerialTransport } from './transports.js';
export { createPrintJobApi } from './print-job-api.js';
export { detectPlatform } from './platform.js';
