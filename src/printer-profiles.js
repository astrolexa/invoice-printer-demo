// =============================================================
// 機型設定檔：不同機型共用同一套程式，只改這裡的數值
// 頁面選單選到哪一台（或藍牙名稱自動判斷），就套用該機型的設定
// 新增機型時建議用 registerProfile()，不必修改本檔（見 docs/INTEGRATION.md 第 11 節）
// 標示「待實測」的數值，請用頁面上的「列印校正頁」確認後再修改
//
// 實測結果（2026-10-24）
// | 機型     | 點陣指令 | 走紙比例 | 備註                                     |
// | H22H     | ESC *    | 1.06     | GS v 0 會把 QR 點陣誤印成文字             |
// | 背夾機   | GS v 0   | 待量測   | ESC * 會把 QR 垂直拉長                    |
// | 便攜式57 | 待測     | 待量測   |                                          |
// | GP-C200  | GS v 0   | —        | 兩種指令都正常；WiFi 機型，網頁無法直連    |
// =============================================================

// 所有機型共用的預設值，個別機型只需寫出不同的欄位
export const BASE_PROFILE = {
    label: '',
    namePrefix: [],          // 藍牙裝置名稱前綴，連線時用來自動判斷機型
    dotsPerLine: 384,        // 每行點數：58mm 紙 = 384，80mm 紙 = 576
    charsPerLine: 32,        // Font A 半形字數（中文算 2 個）：384 點 = 32，576 點 = 48
    serial: { baudRate: 9600 },
    ble: {
        serviceUUID: null,           // 已知的話填入，可加快連線；null = 自動尋找
        characteristicUUID: null,
        chunkSize: 100,              // 每次寫入的 bytes，太大會掉資料
        chunkDelayMs: 20,            // 每次寫入的間隔，掉字時調大
        withResponse: true           // true = 等印表機確認收到再送下一段（較慢但不掉資料）
    },
    // 發票兩個 QR Code 的列印方式：
    //   raster = 前端依資料產生 QR 點陣，左右並列（符合財政部「左右並列、大小一致」規定）
    //   native = 印表機內建 QR 指令，只能上下排列，不符合規定，僅供測試
    qrMode: 'raster',
    cut: false,              // 有切刀才設 true
    print: {
        font: 'A',               // A = 12x24 點，B = 9x17 點（字較小，每行字數較多）
        lineSpacing: 32,         // 行距（點，8 點 = 1mm）。固定數值才能推算證明聯長度
        leftMargin: 0,           // 左邊界（點）
        qrModuleSize: 4,         // QR 每格點數上限。V6（41 格）x 4 點 = 20.5mm（規定 15mm 以上）；紙寬不夠時自動縮小
        qrMinVersion: 6,         // 財政部規定左方 QR 至少 V6
        qrErrorLevel: 'L',       // 財政部規定 L 以上
        rasterCommand: 'escstar', // 點陣指令：escstar = ESC *（逐行 24 點，相容性最好）；gsv0 = GS v 0（整塊，H22H 實測會錯位）
        rasterBandRows: 24,      // 點陣每段列數。印表機緩衝區小時，QR 會被其他文字插入或錯位，請調小
        rasterBandPauseMs: 150,  // 每段點陣送出後暫停，等印表機印完再送，避免緩衝區溢位（QR 出現亂碼時調大）
        barcodeModuleWidth: 1,   // Code39 最細線寬（點）。58mm 紙設 2 會超出紙寬，印不出來
        barcodeHeight: 80,       // Code39 高度（點），規定 0.5 公分以上 = 40 點以上。10mm 較好掃（證明聯尚有約 20mm 空間）
        proofLengthMm: 90,       // 證明聯上半部（QR 以上）長度，規定 9 公分 ±3%
        lengthScale: 1,          // 走紙校正比例 = 校正頁 [5] 實際量測 mm / 50
        proofAdjustDots: 0,      // 校正比例套用後仍有落差時微調（正數 = 加長）
        feedLinesAfter: 4,       // 列印結束後走紙行數（沒有切刀時方便撕紙）
        extraInit: []            // 廠商專用指令（例如列印濃度），以 byte 陣列填入
    }
};

export const PRINTER_PROFILES = {
    'H22H-92A0': {
        label: 'H22H-92A0（58mm 攜帶型）',
        namePrefix: ['H22H'],    // 待實測：以實際藍牙名稱為準
        print: {
            rasterCommand: 'escstar', // 實測：GS v 0 會錯位，ESC * 正常
            lengthScale: 1.06         // 實測：校正頁 [5] 量得 53mm
        }
    },

    'BACKCLIP-SCANNER': {
        label: '背夾式打印掃描一體機（57mm）',
        namePrefix: ['Barcode+Printer'],
        ble: {
            chunkDelayMs: 30,         // 規格書：緩衝區只有 8K，QR 點陣較大，送慢一點
            // 列印資料通道（ISSC）。另有 FF82 等 AT 設定通道，寫到那裡會回傳 ERROR 且不列印
            characteristicUUID: '49535343-8841-43f4-a8d4-ecbe34729bb3'
        },
        print: {
            rasterCommand: 'gsv0'     // 實測：ESC * 會把 QR 垂直拉長，GS v 0 正常
        }
    },

    'PORTABLE-57': {
        label: '便攜式熱敏打印機（57mm）',
        namePrefix: []           // 待實測：填入自檢頁上的藍牙名稱
    },

    'GP-C200': {
        label: '佳博 GP-C200（80mm，WiFi／USB）',
        dotsPerLine: 576,
        charsPerLine: 48,
        cut: true,
        print: { rasterCommand: 'gsv0', feedLinesAfter: 3 }
    },

    'PUQU-TQ': {
        label: '璞趣 PUQU TQ30/TQ80（標籤機，未確認相容）',
        namePrefix: ['TQ-'],
        ble: { serviceUUID: '0000ae30-0000-1000-8000-00805f9b34fb', characteristicUUID: '0000ae01-0000-1000-8000-00805f9b34fb' },
        dotsPerLine: 576,
        charsPerLine: 48
    }
};

// 取得合併預設值後的完整設定。
// overrides：臨時覆蓋部分欄位（例如測試頁的調整參數），格式同機型設定，ble / print 只需寫要改的欄位
export function getProfile(key, overrides = null) {
    const p = PRINTER_PROFILES[key] || {};
    const o = overrides || {};
    return {
        ...BASE_PROFILE,
        ...p,
        ...o,
        key,
        serial: { ...BASE_PROFILE.serial, ...p.serial, ...o.serial },
        ble: { ...BASE_PROFILE.ble, ...p.ble, ...o.ble },
        print: { ...BASE_PROFILE.print, ...p.print, ...o.print }
    };
}

// 新增或覆蓋機型，不必修改本檔。只需寫出跟 BASE_PROFILE 不同的欄位
export function registerProfile(key, profile) {
    PRINTER_PROFILES[key] = profile;
}

// 所有機型的 key 與顯示名稱，用於建立選單
export function listProfiles() {
    return Object.keys(PRINTER_PROFILES).map(key => ({ key, label: getProfile(key).label || key }));
}

// 依藍牙名稱找機型，找不到回傳 null
export function findProfileByName(deviceName) {
    if (!deviceName) return null;
    for (const [key, p] of Object.entries(PRINTER_PROFILES)) {
        if ((p.namePrefix || []).some(prefix => deviceName.startsWith(prefix))) return key;
    }
    return null;
}
