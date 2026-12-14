// =============================================================
// 列印測試頁（index.html）的畫面邏輯。
// 列印流程都在 SDK 的 InvoicePrinter，這裡只處理畫面：按鈕、確認視窗、提示訊息、測試參數。
// 在自己的頁面引用 SDK 時，可參考本檔的寫法（最精簡的範例見 examples/minimal.html）。
// =============================================================

import {
    InvoicePrinter, detectPlatform, listProfiles, getProfile,
    buildText, buildCalibration, buildQrTest, buildRasterDiagnostic, invoicePeriod, imageToRaster, toHex
} from '../src/index.js';
import { PRINT_API, DEMO_LOGIN, DEFAULT_PROFILE, loadInvoiceData } from './config.js';
import { renderPlatformNotice } from './platform-notice.js';

const Platform = detectPlatform();
const $ = id => document.getElementById(id);
const connectBLEBtn = $('connectBLEBtn');
const connectSerialBtn = $('connectSerialBtn');
const profileSelect = $('profileSelect');
const printButtons = [$('printInvoiceBtn'), $('printTextBtn'), $('printCalibrationBtn'), $('printQrTestBtn'), $('printDiagnosticBtn')];

let busy = false;       // 列印中鎖住所有列印按鈕，避免連點重複送出
let logoCanvas = null;  // 裁切後的 Logo，列印時依機型寬度轉點陣
let invoice = null;     // 由 loadInvoiceData()（app/config.js）載入

// ---------- UI Helpers ----------
function showToast(message, type = 'info') {
    const toast = document.createElement('div');
    const bgClass = type === 'success' ? 'bg-green-500' : type === 'error' ? 'bg-red-500' : 'bg-blue-500';
    const iconClass = type === 'success' ? 'fa-check-circle' : type === 'error' ? 'fa-times-circle' : 'fa-info-circle';
    toast.className = `${bgClass} text-white px-4 py-3 rounded-lg shadow-lg flex items-center gap-3 transition-all duration-300 translate-y-10 opacity-0`;
    toast.innerHTML = `<i class="fas ${iconClass}"></i><span></span>`;
    toast.querySelector('span').textContent = message;
    $('toastContainer').appendChild(toast);
    requestAnimationFrame(() => toast.classList.remove('translate-y-10', 'opacity-0'));
    setTimeout(() => {
        toast.classList.add('opacity-0');
        setTimeout(() => toast.remove(), 300);
    }, type === 'error' ? 6000 : 3000);
}

// 自製確認視窗（不使用 confirm()，避免部分 App 內嵌瀏覽器不顯示）
function askConfirm(message, okText = '確定', cancelText = '取消') {
    return new Promise(resolve => {
        $('confirmMessage').textContent = message;
        $('confirmOkBtn').textContent = okText;
        $('confirmCancelBtn').textContent = cancelText;
        $('confirmModal').classList.replace('hidden', 'flex');
        const done = result => {
            $('confirmModal').classList.replace('flex', 'hidden');
            $('confirmOkBtn').onclick = $('confirmCancelBtn').onclick = null;
            resolve(result);
        };
        $('confirmOkBtn').onclick = () => done(true);
        $('confirmCancelBtn').onclick = () => done(false);
    });
}

function updateStatus() {
    const on = printer.connected;
    const transport = printer.transport;
    $('statusBadge').className = `self-end inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-sm font-medium ${on ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`;
    $('statusDot').className = `inline-flex rounded-full h-2.5 w-2.5 ${on ? 'bg-green-500' : 'bg-red-500'}`;
    $('statusText').textContent = on ? `已連線 ${transport.deviceName || ''}` : '未連線';
    connectBLEBtn.innerHTML = on && transport.type === 'ble' ? '<i class="fas fa-unlink"></i> 斷開藍牙' : '<i class="fab fa-bluetooth-b"></i> 藍牙連線';
    connectSerialBtn.innerHTML = on && transport.type === 'serial' ? '<i class="fas fa-unlink"></i> 斷開 USB' : '<i class="fas fa-plug"></i> USB 連線';
    connectBLEBtn.style.display = Platform.hasBluetooth && !(on && transport.type === 'serial') ? '' : 'none';
    connectSerialBtn.style.display = Platform.hasSerial && !(on && transport.type === 'ble') ? '' : 'none';
}

function setBusy(value) {
    busy = value;
    printButtons.forEach(b => b.disabled = value);
}

// 測試用參數：覆蓋機型設定，存在此裝置的 localStorage
function loadOverrides(key) {
    try { return JSON.parse(localStorage.getItem('profileOverrides:' + key)) || null; } catch (e) { return null; }
}

// 選單或測試參數變更時，同步到 printer
function applyProfile() {
    printer.setProfile(profileSelect.value, loadOverrides(profileSelect.value));
}

function currentProfile() {
    return printer.profile;
}

function renderTuning() {
    const p = currentProfile();
    $('tuneActive').classList.toggle('hidden', !loadOverrides(p.key));
    $('tuneChunkSize').value = p.ble.chunkSize;
    $('tuneChunkDelay').value = p.ble.chunkDelayMs;
    $('tuneWithResponse').checked = !!p.ble.withResponse;
    $('tuneRasterCmd').value = p.print.rasterCommand || 'escstar';
    $('tuneBandRows').value = p.print.rasterBandRows;
    $('tuneBandPause').value = p.print.rasterBandPauseMs;
    $('tuneProofAdjust').value = p.print.proofAdjustDots;
    $('tuneScale').value = p.print.lengthScale || 1;
}

$('tuneSaveBtn').addEventListener('click', () => {
    const o = {
        ble: {
            chunkSize: parseInt($('tuneChunkSize').value) || 100,
            chunkDelayMs: parseInt($('tuneChunkDelay').value) || 0,
            withResponse: $('tuneWithResponse').checked
        },
        print: {
            rasterCommand: $('tuneRasterCmd').value,
            rasterBandRows: parseInt($('tuneBandRows').value) || 24,
            rasterBandPauseMs: parseInt($('tuneBandPause').value) || 0,
            proofAdjustDots: parseInt($('tuneProofAdjust').value) || 0,
            lengthScale: parseFloat($('tuneScale').value) || 1
        }
    };
    try { localStorage.setItem('profileOverrides:' + profileSelect.value, JSON.stringify(o)); } catch (e) { }
    applyProfile();
    renderTuning();
    showToast('已套用測試參數', 'success');
});

$('tuneResetBtn').addEventListener('click', () => {
    try { localStorage.removeItem('profileOverrides:' + profileSelect.value); } catch (e) { }
    applyProfile();
    renderTuning();
    showToast('已還原機型預設', 'info');
});

function renderInvoicePreview() {
    const no = invoice.invoiceNo.slice(0, 2) + '-' + invoice.invoiceNo.slice(2);
    const lines = [
        invoice.sellerName, '電子發票證明聯', invoicePeriod(invoice.invoiceDate).text, no,
        `${invoice.invoiceDate} ${invoice.invoiceTime}`,
        `隨機碼 ${invoice.randomCode}  總計 ${invoice.totalAmount}`, `賣方 ${invoice.sellerId}`,
        '[Code39 一維條碼]', '[QR Code] [QR Code]', '--- 交易明細 ---'
    ];
    $('invoicePreview').innerHTML = '';
    lines.forEach(t => {
        const li = document.createElement('li');
        li.textContent = t;
        $('invoicePreview').appendChild(li);
    });
}

// 顯示本次傳送的資料組成：證明發票內容是以文字資料傳送，而不是整張圖片
function renderStats(stats, bytes) {
    const box = $('dataStats');
    box.innerHTML = '';
    const add = (text, cls = '') => {
        const div = document.createElement('div');
        div.className = cls;
        div.textContent = text;
        box.appendChild(div);
    };
    add(`共 ${stats.totalBytes} bytes：文字 ${stats.textBytes} ・ 指令 ${stats.commandBytes} ・ 點陣 ${stats.rasterBytes}`
        + (stats.rasterSources.length ? `（${stats.rasterSources.join('、')}）` : ''));
    if (stats.qr) add(`QR：V${stats.qr.version}（${stats.qr.modules}x${stats.qr.modules} 格），邊長約 ${stats.qr.sizeMm}mm`);
    add(`推算列印長度約 ${stats.lengthMm}mm`);
    stats.warnings.forEach(w => add('⚠ ' + w, 'text-amber-600'));
    $('dataHex').textContent = toHex(bytes);
}

// ---------- 機型選擇 ----------
for (const { key, label } of listProfiles()) {
    const opt = document.createElement('option');
    opt.value = key;
    opt.textContent = label;
    profileSelect.appendChild(opt);
}
try {
    profileSelect.value = localStorage.getItem('printerProfile') || DEFAULT_PROFILE;
} catch (e) { /* 無痕模式等情況可能無法存取 */ }
if (!profileSelect.value) profileSelect.value = DEFAULT_PROFILE;
profileSelect.addEventListener('change', () => {
    try { localStorage.setItem('printerProfile', profileSelect.value); } catch (e) { }
    applyProfile();
    if (logoCanvas) applyThreshold();
    renderTuning();
});

// ---------- 掃描結果：背夾機等內建掃描器的機型，掃到的條碼由藍牙回傳 ----------
let scanBuffer = [], scanTimer = null;
function onPrinterData(bytes) {
    scanBuffer.push(...bytes);
    clearTimeout(scanTimer);
    scanTimer = setTimeout(flushScan, 300);   // 一次掃描可能分好幾段送來
}
function flushScan() {
    const text = new TextDecoder('utf-8').decode(Uint8Array.from(scanBuffer)).trim();
    scanBuffer = [];
    if (!text) return;
    const row = document.createElement('div');
    row.textContent = `${new Date().toLocaleTimeString()}  [${text.length} 字] ${text}`;
    $('scanResults').prepend(row);
    $('scanBox').classList.remove('hidden');
    showToast('收到掃描結果', 'success');
}

// ---------- 印表機 ----------
const printer = new InvoicePrinter({
    printApi: PRINT_API,
    confirmReprint: ({ lastPrintedAt }) => {
        const when = lastPrintedAt ? `（上次列印：${new Date(lastPrintedAt).toLocaleString('zh-TW')}）` : '';
        return askConfirm(`這張發票已經列印過${when}。要補印嗎？補印聯會註記「補印」。`, '補印', '取消');
    },
    confirmPrinted: () => askConfirm('發票是否已正確印出？', '已印出', '沒有印出'),
    onDisconnect: () => {
        updateStatus();
        showToast('印表機已斷線', 'error');
    },
    onData: onPrinterData,
    // 藍牙名稱符合其他機型的 namePrefix 時，SDK 會自動切換機型
    onProfileDetected: key => {
        profileSelect.value = key;
        profileSelect.dispatchEvent(new Event('change'));
        showToast(`已自動選擇機型：${getProfile(key).label}`, 'info');
    }
});
applyProfile();

// ---------- 連線 ----------
async function toggleConnection(type) {
    if (printer.connected) {
        await printer.disconnect();
        updateStatus();
        showToast('已斷開連線', 'info');
        return;
    }
    try {
        if (type === 'ble') showToast('請在彈出視窗中選擇您的印表機', 'info');
        await printer.connect(type);
        updateStatus();
        const t = printer.transport;
        if (t.type === 'ble') {
            // 列出藍牙通道，換機型或 iOS 列印異常時用來確認寫入的通道
            $('connInfo').textContent = `藍牙寫入通道：${t.characteristic.uuid}
可寫入通道（${t.writableUuids.length}）：${t.writableUuids.join('、')}`;
            $('connInfo').style.whiteSpace = 'pre-line';
            $('connInfo').classList.remove('hidden');
        }
        showToast('印表機連線成功', 'success');
    } catch (err) {
        console.error('連線錯誤:', err.name, err.message);
        if (/No Services/i.test(err.message)) showToast('連線失敗：這台印表機的藍牙服務不在支援清單，請用 nRF Connect 查出服務 UUID 後填入機型設定檔 serviceUUID', 'error');
        else if (err.name !== 'NotFoundError') showToast('連線失敗：' + err.message, 'error');
    }
}

connectBLEBtn.addEventListener('click', () => toggleConnection('ble'));
connectSerialBtn.addEventListener('click', () => toggleConnection('serial'));

function requireConnection() {
    if (printer.connected) return true;
    showToast('請先連接印表機', 'error');
    return false;
}

// ---------- 發票列印（含防止重複列印，流程見 src/invoice-printer.js） ----------
async function printInvoice() {
    if (busy || !requireConnection()) return;
    if (!invoice) return showToast('發票資料尚未載入', 'error');
    setBusy(true);
    try {
        const logo = logoCanvas ? imageToRaster(logoCanvas, parseInt($('thresholdSlider').value), currentProfile().dotsPerLine) : null;
        const result = await printer.printInvoice(invoice, { logo });
        if (result.stats) renderStats(result.stats, result.bytes);
        if (result.status === 'rejected') showToast('後端不允許補印這張發票', 'error');
        else if (result.status === 'unknown') showToast('傳送中斷，列印結果未知。請先檢查紙本，若未印出再按列印走補印流程。', 'error');
        else if (result.status === 'confirmed') showToast('列印完成', 'success');
        else if (result.status === 'failed') showToast('已記錄為列印失敗，可再按列印走補印流程', 'info');
    } catch (err) {
        console.error('列印錯誤:', err.name, err.message);
        showToast('列印失敗：' + err.message, 'error');
    } finally {
        setBusy(false);
    }
}

async function printSimple(build, okMessage) {
    if (busy || !requireConnection()) return;
    setBusy(true);
    try {
        const built = build(currentProfile());
        renderStats(built.stats, built.bytes);
        await printer.send(built);
        showToast(okMessage, 'success');
    } catch (err) {
        showToast('列印失敗：' + err.message, 'error');
    } finally {
        setBusy(false);
    }
}

$('printInvoiceBtn').addEventListener('click', printInvoice);
$('printTextBtn').addEventListener('click', () => {
    const text = $('textInput').value;
    if (!text) return showToast('請輸入列印內容', 'error');
    printSimple(p => buildText(p, text), '文字已送出');
});
$('printCalibrationBtn').addEventListener('click', () => printSimple(buildCalibration, '校正頁已送出'));
$('printQrTestBtn').addEventListener('click', () => printSimple(buildQrTest, 'QR 測試已送出'));
$('printDiagnosticBtn').addEventListener('click', () => printSimple(buildRasterDiagnostic, '診斷頁已送出'));

// ---------- Logo 裁切 ----------
let cropper = null;

function autoDetectAndApplyCrop(imgElement, cropperInstance) {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const width = imgElement.naturalWidth;
    const height = imgElement.naturalHeight;
    if (width === 0 || height === 0) return;
    canvas.width = width;
    canvas.height = height;
    ctx.drawImage(imgElement, 0, 0);
    const data = ctx.getImageData(0, 0, width, height).data;

    let minX = width, maxX = 0, minY = height, maxY = 0, found = false;
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const idx = (y * width + x) * 4;
            if (data[idx + 3] === 0) continue;
            // 亮度 200 以下才算內容，忽略白底與淺灰浮水印
            if (0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2] < 200) {
                found = true;
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
            }
        }
    }
    if (found) {
        const SHRINK_PX = 6; // 往內縮去掉細框線
        cropperInstance.setData({
            x: Math.max(0, minX + SHRINK_PX),
            y: Math.max(0, minY + SHRINK_PX),
            width: Math.max(10, (maxX - minX) - SHRINK_PX * 2),
            height: Math.max(10, (maxY - minY) - SHRINK_PX * 2)
        });
        showToast('已自動去框裁切', 'info');
    }
}

$('logoInput').addEventListener('change', e => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = event => {
        $('cropperImage').src = event.target.result;
        $('cropperModal').classList.replace('hidden', 'flex');
        if (cropper) cropper.destroy();
        cropper = new Cropper($('cropperImage'), {
            viewMode: 1,
            dragMode: 'crop',
            autoCropArea: 0.9,
            restore: false,
            toggleDragModeOnDblclick: false,
            ready: () => autoDetectAndApplyCrop($('cropperImage'), cropper)
        });
    };
    reader.readAsDataURL(file);
});

function closeCropper() {
    $('cropperModal').classList.replace('flex', 'hidden');
    if (cropper) cropper.destroy();
    if (!logoCanvas) $('logoInput').value = '';
}

$('closeCropperBtn').addEventListener('click', closeCropper);
$('cancelCropBtn').addEventListener('click', closeCropper);
$('confirmCropBtn').addEventListener('click', () => {
    if (!cropper) return;
    logoCanvas = cropper.getCroppedCanvas({ fillColor: '#fff', imageSmoothingQuality: 'high' });
    closeCropper();
    $('logoPreviewContainer').classList.replace('hidden', 'flex');
    applyThreshold();
});

$('thresholdSlider').addEventListener('input', e => {
    $('thresholdValue').textContent = e.target.value;
    if (logoCanvas) applyThreshold();
});

$('removeLogoBtn').addEventListener('click', () => {
    logoCanvas = null;
    $('logoInput').value = '';
    $('logoPreviewContainer').classList.replace('flex', 'hidden');
});

function applyThreshold() {
    const r = imageToRaster(logoCanvas, parseInt($('thresholdSlider').value), currentProfile().dotsPerLine);
    $('logoPreview').src = r.previewDataUrl;
}

// ---------- 測試用登入 ----------
let loginAt = 0; // 無痕模式無法使用 localStorage 時的備援

function checkLogin() {
    if (!DEMO_LOGIN.enabled) return;
    let loginTime = loginAt;
    try { loginTime = Math.max(loginTime, parseInt(localStorage.getItem('pos_login_time')) || 0); } catch (e) { }
    const valid = Date.now() - loginTime < DEMO_LOGIN.expiryMs;
    $('loginOverlay').classList.toggle('hidden', valid);
    $('loginOverlay').classList.toggle('flex', !valid);
}

function doLogin() {
    if ($('loginUsername').value.trim() === DEMO_LOGIN.username && $('loginPassword').value === DEMO_LOGIN.password) {
        loginAt = Date.now();
        try { localStorage.setItem('pos_login_time', String(loginAt)); } catch (e) { }
        $('loginOverlay').classList.replace('flex', 'hidden');
        showToast('登入成功', 'success');
    } else {
        showToast('帳號或密碼錯誤', 'error');
    }
}

$('loginBtn').addEventListener('click', doLogin);
$('loginPassword').addEventListener('keydown', e => { if (e.key === 'Enter') doLogin(); });
checkLogin();
setInterval(checkLogin, 60000);

// ---------- 初始化 ----------
renderTuning();
loadInvoiceData()
    .then(data => {
        invoice = data;
        renderInvoicePreview();
    })
    .catch(err => showToast('發票資料載入失敗：' + err.message, 'error'));
if (!renderPlatformNotice($('platformNotice'), showToast)) setBusy(true);
updateStatus();
