// =============================================================
// 列印頁（index.html）的設定檔
// 只有使用本專案現成的列印頁時才需要；在自己的頁面引用 SDK 時，這些設定改為傳給 new InvoicePrinter()
// =============================================================

import { sampleInvoice } from '../src/index.js';

// 列印紀錄 API（防止重複列印），規格見 docs/API.md
// baseUrl 留空 = 展示模式：不呼叫後端，只在本頁記憶體中模擬「已列印」判斷
export const PRINT_API = {
    baseUrl: '',
    // 依既有系統的驗證方式回傳 headers，例如：
    // getHeaders: () => ({ 'Authorization': 'Bearer ' + localStorage.getItem('token') })
    getHeaders: () => ({}),
    timeoutMs: 8000
};

// 測試用登入畫面（帳密寫在前端，看原始碼就能取得，只適合測試期間擋住路人）。
// 公開展示版關閉；正式環境應由既有系統驗證。
export const DEMO_LOGIN = {
    enabled: false,
    username: 'test',
    password: '123',
    expiryMs: 2 * 60 * 60 * 1000   // 登入有效 2 小時
};

// 發票資料來源（格式見 docs/INTEGRATION.md 的 InvoiceData）
// 既有系統用「https://列印網址/?invoiceNo=AB12345678」開啟本頁，
// 本頁再以 url（{invoiceNo} 會被替換）向後端取得 JSON。
// url 留空，或網址沒有 invoiceNo 參數 = 使用範例資料（展示 / 測試用）
export const INVOICE_API = {
    url: ''   // 例：'https://your-backend.example.com/api/invoices/{invoiceNo}/print-data'
};

export async function loadInvoiceData() {
    const no = new URLSearchParams(location.search).get('invoiceNo');
    if (!INVOICE_API.url || !no) return sampleInvoice();
    const res = await fetch(INVOICE_API.url.replace('{invoiceNo}', encodeURIComponent(no)), {
        headers: PRINT_API.getHeaders()
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
}

// 預設機型（對應 src/printer-profiles.js 的 key）。
// 連線時若藍牙名稱符合某機型的 namePrefix，會自動切換。
export const DEFAULT_PROFILE = 'H22H-92A0';

// iOS 只能用 Bluefy 瀏覽器使用藍牙（Apple 不開放 Safari / Chrome 使用藍牙）
export const BLUEFY = {
    appStoreUrl: 'https://apps.apple.com/app/id1492822055',
    // Bluefy 官方未公開 URL scheme。若實測確認可用，填入前綴（例如 'xxx://'），
    // 頁面會多出「直接用 Bluefy 開啟」按鈕，網址會接在前綴後面。
    openUrlPrefix: ''
};
