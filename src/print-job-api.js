// =============================================================
// 列印紀錄 API（防止重複列印）
// 前端只在固定時間點呼叫；是否允許列印、紀錄保存都由後端決定。規格見 docs/API.md
// baseUrl 留空時為展示模式，只在本頁記憶體中模擬。
// =============================================================

function uuid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
        const r = crypto.getRandomValues(new Uint8Array(1))[0] & 15;
        return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });
}

// options：
//   baseUrl     列印紀錄 API 網址，留空 = 展示模式
//   getHeaders  回傳驗證 headers 的函式，例如 () => ({ Authorization: 'Bearer ' + token })
//   timeoutMs   逾時（毫秒）
export function createPrintJobApi({ baseUrl = '', getHeaders = () => ({}), timeoutMs = 8000 } = {}) {
    const demoPrinted = new Map(); // 展示模式用：invoiceNo -> 列印次數

    async function request(method, path, body) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), timeoutMs);
        try {
            const res = await fetch(baseUrl.replace(/\/$/, '') + path, {
                method,
                headers: { 'Content-Type': 'application/json', ...getHeaders() },
                body: JSON.stringify(body),
                signal: ctrl.signal
            });
            const data = await res.json().catch(() => ({}));
            return { status: res.status, data };
        } finally {
            clearTimeout(timer);
        }
    }

    // 列印前呼叫。回傳 { allowed, jobId, reason, lastPrintedAt }
    async function createJob({ invoiceNo, copyType, printerModel }) {
        const clientJobId = uuid();
        if (!baseUrl) {
            const count = demoPrinted.get(invoiceNo) || 0;
            if (count > 0 && copyType === 'original') {
                return { allowed: false, reason: 'ALREADY_PRINTED' };
            }
            return { allowed: true, jobId: clientJobId, demo: true };
        }
        const { status, data } = await request('POST', '/print-jobs', { invoiceNo, copyType, printerModel, clientJobId });
        if (status === 200 || status === 201) return { allowed: true, ...data };
        if (status === 409) return { allowed: false, reason: data.reason || 'ALREADY_PRINTED', lastPrintedAt: data.lastPrintedAt };
        throw new Error(`列印紀錄 API 錯誤 (HTTP ${status})`);
    }

    // 回報狀態：sent / confirmed / unknown / failed
    // 回報失敗不擋列印流程，只記錄在 console（不含發票內容）
    async function updateJob(job, status, errorCode, invoiceNo) {
        if (job.demo) {
            // 結果未知也視為可能已印出，之後要走補印流程
            if (status !== 'failed') demoPrinted.set(invoiceNo, 1);
            console.info('[print-job]', job.jobId, status, errorCode || '');
            return;
        }
        try {
            await request('PATCH', `/print-jobs/${encodeURIComponent(job.jobId)}`, { status, errorCode: errorCode || null });
        } catch (e) {
            console.warn('[print-job] 狀態回報失敗', job.jobId, status, e.name);
        }
    }

    return { createJob, updateJob, demo: !baseUrl };
}
