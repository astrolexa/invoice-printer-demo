// =============================================================
// 平台偵測：iOS 必須用 Bluefy 開啟本網站才能使用藍牙
// canPrint = 此瀏覽器可以用藍牙或 USB 連接印表機
// =============================================================

// 回傳目前瀏覽器能用的連線方式；iOS 只有 Bluefy 這類 Web BLE 瀏覽器能用藍牙
export function detectPlatform() {
    const ua = navigator.userAgent;
    // iPadOS 13 以後預設回報為 Mac，用觸控點數區分
    const isIOS = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    const isMac = !isIOS && /Macintosh/.test(ua);
    const hasBluetooth = 'bluetooth' in navigator;
    const hasSerial = 'serial' in navigator;
    // iOS 上唯一能用藍牙的就是 Bluefy 這類 Web BLE 瀏覽器
    const isBluefy = isIOS && (hasBluetooth || /Bluefy/i.test(ua));

    return { isIOS, isMac, hasBluetooth, hasSerial, isBluefy, canPrint: hasBluetooth || hasSerial };
}
