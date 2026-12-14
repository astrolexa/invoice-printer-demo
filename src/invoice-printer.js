// =============================================================
// InvoicePrinter：既有頁面主要使用的類別
// 包裝「連線 → 詢問後端可否列印 → 產生 ESC/POS → 送出 → 回報狀態」整個流程，
// 畫面（確認視窗、提示訊息）由既有頁面透過 callback 自行實作。
// =============================================================

import { getProfile, findProfileByName } from './printer-profiles.js';
import { BleTransport, SerialTransport } from './transports.js';
import { createPrintJobApi } from './print-job-api.js';
import { buildInvoice } from './invoice-template.js';

const REQUIRED_FIELDS = ['sellerName', 'invoiceNo', 'invoiceDate', 'invoiceTime', 'randomCode', 'totalAmount', 'sellerId', 'qrLeft', 'qrRight'];

// 檢查發票資料（格式見 docs/INTEGRATION.md 第 6 節），回傳錯誤訊息陣列，空陣列 = 通過
export function validateInvoice(inv) {
    if (!inv || typeof inv !== 'object') return ['發票資料不是物件'];
    const errors = REQUIRED_FIELDS.filter(k => inv[k] == null || inv[k] === '').map(k => `缺少欄位 ${k}`);
    if (inv.invoiceNo && !/^[A-Z]{2}\d{8}$/.test(inv.invoiceNo)) errors.push('invoiceNo 應為 2 個大寫英文 + 8 碼數字（不含 -）');
    if (inv.invoiceDate && !/^\d{4}-\d{2}-\d{2}$/.test(inv.invoiceDate)) errors.push('invoiceDate 應為 YYYY-MM-DD');
    if (inv.invoiceTime && !/^\d{2}:\d{2}:\d{2}$/.test(inv.invoiceTime)) errors.push('invoiceTime 應為 HH:mm:ss');
    if (inv.randomCode && !/^\d{4}$/.test(inv.randomCode)) errors.push('randomCode 應為 4 碼數字');
    if (inv.qrRight && !String(inv.qrRight).startsWith('**')) errors.push('qrRight 應以 ** 開頭');
    if (inv.items != null && !Array.isArray(inv.items)) errors.push('items 應為陣列');
    return errors;
}

export class InvoicePrinter {
    // options（皆為選填）：
    //   profile          機型 key，預設 'H22H-92A0'
    //   profileOverrides 臨時覆蓋機型參數（格式同機型設定）
    //   autoDetectProfile 藍牙連線後依裝置名稱自動切換機型，預設 true
    //   printApi         { baseUrl, getHeaders, timeoutMs }，列印紀錄 API；不填 = 展示模式
    //   confirmReprint   async ({ invoiceNo, lastPrintedAt }) => boolean，已印過時詢問是否補印。不填 = 不補印
    //   confirmPrinted   async ({ invoiceNo }) => boolean，送出後詢問是否已正確印出。不填 = 視為已印出
    //   onDisconnect     () => void，印表機斷線
    //   onData           (Uint8Array) => void，印表機回傳的資料（例如背夾機掃到的條碼）
    //   onProfileDetected (key) => void，連線後自動切換了機型
    constructor(options = {}) {
        this.options = options;
        this.profileKey = options.profile || 'H22H-92A0';
        this.profileOverrides = options.profileOverrides || null;
        this.jobApi = createPrintJobApi(options.printApi);
        this.transport = null;
        this.busy = false;
    }

    // 目前使用的完整機型設定
    get profile() {
        return getProfile(this.profileKey, this.profileOverrides);
    }

    setProfile(key, overrides = null) {
        this.profileKey = key;
        this.profileOverrides = overrides;
    }

    get connected() {
        return !!(this.transport && this.transport.connected);
    }

    // 'ble' 或 'serial'。必須在使用者點擊按鈕的事件中呼叫（瀏覽器規定）。
    // 使用者關閉選擇視窗時會丟出 name = 'NotFoundError' 的錯誤
    async connect(type = 'ble') {
        if (this.connected) await this.disconnect();
        const t = type === 'serial' ? new SerialTransport() : new BleTransport();
        t.onData = bytes => this.options.onData && this.options.onData(bytes);
        await t.connect(this.profile);
        t.onDisconnect = () => this.options.onDisconnect && this.options.onDisconnect();
        this.transport = t;
        const detected = this.options.autoDetectProfile === false ? null : findProfileByName(t.deviceName);
        if (detected && detected !== this.profileKey) {
            this.setProfile(detected);
            if (this.options.onProfileDetected) this.options.onProfileDetected(detected);
        }
        return { type: t.type, deviceName: t.deviceName, profile: this.profileKey };
    }

    async disconnect() {
        if (this.transport) await this.transport.disconnect();
        this.transport = null;
    }

    // 送出 build 結果（buildInvoice / buildCalibration 等的回傳值）。不處理列印紀錄
    async send(built) {
        if (!this.connected) throw new Error('NOT_CONNECTED');
        await this.transport.write(built.bytes, this.profile, built.pauses);
        return built;
    }

    // 列印發票證明聯（含防止重複列印）。
    // options.logo：imageToRaster() 的結果，以圖形取代營業人名稱
    // 回傳 { status, reprint, jobId, stats, errorCode }，status：
    //   confirmed  已印出（使用者確認）
    //   failed     使用者回報沒有印出，可再呼叫一次走補印流程
    //   unknown    傳送中斷，結果未知，請使用者檢查紙本；不會自動重送
    //   cancelled  已印過，使用者不補印
    //   rejected   後端不允許列印
    // 連線、資料或 API 錯誤會丟出 Error
    async printInvoice(invoice, { logo = null } = {}) {
        if (this.busy) throw new Error('BUSY');
        if (!this.connected) throw new Error('NOT_CONNECTED');
        const errors = validateInvoice(invoice);
        if (errors.length) throw new Error('發票資料錯誤：' + errors.join('；'));
        this.busy = true;
        const profile = this.profile;
        const meta = { invoiceNo: invoice.invoiceNo, printerModel: profile.key };
        try {
            // 1. 詢問後端能不能印
            let reprint = false;
            let job = await this.jobApi.createJob({ ...meta, copyType: 'original' });
            if (!job.allowed) {
                const ask = this.options.confirmReprint;
                const ok = ask ? await ask({ invoiceNo: meta.invoiceNo, lastPrintedAt: job.lastPrintedAt }) : false;
                if (!ok) return { status: 'cancelled', reprint: false };
                reprint = true;
                job = await this.jobApi.createJob({ ...meta, copyType: 'reprint' });
                if (!job.allowed) return { status: 'rejected', reprint };
            }

            // 2. 由發票資料產生 ESC/POS 指令
            const built = buildInvoice(profile, invoice, { reprint, logo });
            const base = { reprint, jobId: job.jobId, stats: built.stats, bytes: built.bytes };

            // 3. 送出。中途失敗一律視為「結果未知」，不自動重送
            try {
                await this.transport.write(built.bytes, profile, built.pauses);
            } catch (err) {
                const errorCode = err.message === 'BLE_DISCONNECTED' ? 'BLE_DISCONNECTED' : 'WRITE_FAILED';
                await this.jobApi.updateJob(job, 'unknown', errorCode, meta.invoiceNo);
                return { ...base, status: 'unknown', errorCode };
            }
            await this.jobApi.updateJob(job, 'sent', null, meta.invoiceNo);

            // 4. 「已送出」不等於「已印出」，由使用者確認
            const ask = this.options.confirmPrinted;
            const printed = ask ? await ask({ invoiceNo: meta.invoiceNo }) : true;
            await this.jobApi.updateJob(job, printed ? 'confirmed' : 'failed', printed ? null : 'USER_REPORTED', meta.invoiceNo);
            return { ...base, status: printed ? 'confirmed' : 'failed', errorCode: printed ? undefined : 'USER_REPORTED' };
        } finally {
            this.busy = false;
        }
    }

    // 列印其他內容（校正頁、文字等），不經過列印紀錄 API。
    // build：(profile) => built，例如 buildCalibration、p => buildText(p, '測試')
    async print(build) {
        if (this.busy) throw new Error('BUSY');
        if (!this.connected) throw new Error('NOT_CONNECTED');
        this.busy = true;
        try {
            return await this.send(build(this.profile));
        } finally {
            this.busy = false;
        }
    }
}
