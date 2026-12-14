// =============================================================
// 測試頁用：依平台顯示提示（iOS 引導改用 Bluefy、不支援的瀏覽器）
// 自己的頁面可參考此處，或用 detectPlatform() 自行設計提示
// =============================================================

import { detectPlatform } from '../src/index.js';
import { BLUEFY } from './config.js';

const Platform = detectPlatform();

async function copyText(text) {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch (e) {
        // 舊版 iOS 的備援做法
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ta.setSelectionRange(0, text.length);
        const ok = document.execCommand('copy');
        ta.remove();
        return ok;
    }
}

// 依平台顯示對應的提示區塊，回傳是否可以列印
export function renderPlatformNotice(container, showToast) {
    const url = location.href;

    if (Platform.isIOS && !Platform.isBluefy) {
        const direct = BLUEFY.openUrlPrefix
            ? `<a href="${BLUEFY.openUrlPrefix}${url}" class="block text-center bg-blue-600 text-white rounded-xl py-3 font-medium">直接用 Bluefy 開啟</a>`
            : '';
        container.innerHTML = `
            <div class="glass-panel rounded-2xl p-5 border-l-4 border-blue-500 space-y-3">
                <p class="font-bold text-dark"><i class="fab fa-apple"></i> iPhone / iPad 請改用 Bluefy 開啟</p>
                <p class="text-sm text-slate-600">Apple 不允許 Safari、Chrome 使用藍牙，需透過免費的 Bluefy 瀏覽器才能連接印表機。</p>
                <ol class="text-sm text-slate-600 list-decimal pl-5 space-y-1">
                    <li>按「複製網址」</li>
                    <li>按「開啟 Bluefy」（未安裝會進入 App Store，已安裝則顯示「打開」）</li>
                    <li>在 Bluefy 網址列貼上並前往（Bluefy 也會提示開啟剛複製的連結）</li>
                </ol>
                ${direct}
                <div class="grid grid-cols-2 gap-3">
                    <button id="copyUrlBtn" class="bg-slate-800 text-white rounded-xl py-3 font-medium"><i class="fas fa-copy"></i> 複製網址</button>
                    <a href="${BLUEFY.appStoreUrl}" class="block text-center bg-primary text-white rounded-xl py-3 font-medium"><i class="fab fa-bluetooth-b"></i> 開啟 Bluefy</a>
                </div>
            </div>`;
        container.querySelector('#copyUrlBtn').addEventListener('click', async () => {
            showToast(await copyText(url) ? '已複製網址' : '複製失敗，請手動複製網址列', 'info');
        });
        return false;
    }

    if (!Platform.hasBluetooth && !Platform.hasSerial) {
        const hint = Platform.isMac
            ? 'Mac 請使用新版 Google Chrome 或 Microsoft Edge 開啟本網站（Safari 不支援藍牙）。'
            : '請使用 Google Chrome 或 Microsoft Edge 開啟本網站。';
        container.innerHTML = `
            <div class="glass-panel rounded-xl p-4 bg-yellow-50 border-l-4 border-yellow-400 text-yellow-800">
                <p class="text-sm font-medium"><i class="fas fa-exclamation-triangle"></i> 此瀏覽器無法連接印表機</p>
                <p class="text-xs mt-1">${hint}</p>
            </div>`;
        return false;
    }
    return true;
}
