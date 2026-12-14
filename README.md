# 電子發票證明聯 網頁列印 SDK

手機或電腦開啟網頁，就能透過**藍牙（Web Bluetooth）**或 **USB（Web Serial）**連接熱感印表機，列印符合財政部格式的電子發票證明聯。不需要安裝 App 或驅動程式。

- 純前端 ES module，沒有外部相依，也不需要建置工具
- 線上展示：**https://astrolexa.github.io/invoice-printer-demo/**（沒有印表機也能開啟，可查看介面與範例發票資料）

<p>
  <img src="docs/images/ui.jpg" width="48%" alt="列印頁介面">
  <img src="docs/images/prints.jpg" width="48%" alt="實際印出的證明聯">
</p>

## 要解決的問題

門市的電腦、平板、手機各不相同，熱感印表機也有多種廠牌。傳統做法要在每台裝置安裝驅動程式或廠商 App。這個專案改用瀏覽器原生的 Web Bluetooth／Web Serial API，由網頁直接把 ESC/POS 指令送到印表機。後端只提供發票資料（JSON），版面、條碼和 QR Code 都在前端產生。

## 架構

```mermaid
flowchart LR
    subgraph Backend[既有系統後端]
        A[發票資料 API<br/>JSON]
        B[列印紀錄 API<br/>防止重複列印]
    end
    subgraph Browser[瀏覽器（本 SDK）]
        C[InvoicePrinter<br/>列印流程]
        D[invoice-template<br/>財政部證明聯版面]
        E[ReceiptBuilder<br/>ESC/POS 指令產生]
        F[printer-profiles<br/>機型設定]
        G[transports<br/>BLE / Serial 分段傳送]
    end
    P[(熱感印表機)]

    A -- 發票 JSON --> C
    C <--> B
    C --> D --> E
    F -. 紙寬、字數、點陣指令 .-> E
    F -. 分段大小、傳輸通道 .-> G
    E -- bytes --> G -- 藍牙 / USB --> P
```

| 模組 | 職責 |
|---|---|
| `src/invoice-printer.js` | 列印流程：資料檢核 → 登記列印 → 送出 → 使用者確認 → 回報結果 |
| `src/invoice-template.js` | 證明聯版面：字軌號碼、期別、一維條碼（Code 39）、左右 QR Code、明細 |
| `src/escpos.js` | `ReceiptBuilder`：文字（GBK 編碼）、對齊、字級、點陣圖、QR 點陣化 |
| `src/printer-profiles.js` | 機型設定檔，可用 `registerProfile()` 擴充，不必修改原始碼 |
| `src/transports.js` | Web Bluetooth／Web Serial 連線、分段寫入、斷線重連 |
| `src/print-job-api.js` | 列印紀錄 API 用戶端，規格見 [docs/API.md](docs/API.md) |

## 列印流程與防止重複列印

紙本證明聯不能重複發出，所以「是否允許列印」由後端判斷，前端只依回應顯示畫面。

```mermaid
sequenceDiagram
    actor U as 門市人員
    participant W as 列印頁（SDK）
    participant API as 列印紀錄 API
    participant P as 印表機

    U->>W: 按「列印發票」
    W->>W: validateInvoice() 檢核資料
    W->>API: POST /print-jobs（original）
    alt 已列印過（409）
        API-->>W: 409 Conflict
        W->>U: 詢問是否補印
        U->>W: 確認
        W->>API: POST /print-jobs（reprint）
    end
    API-->>W: 201 jobId
    W->>P: ESC/POS 分段傳送
    W->>API: PATCH status=sent
    W->>U: 詢問是否正確印出
    U->>W: 是 / 否
    W->>API: PATCH status=confirmed / failed
```

補印時紙上會加印「補印」字樣。`baseUrl` 留空時為展示模式，「已列印」狀態只保存在頁面記憶體中。

## 設計重點

**1. 把機型差異抽成設定檔**

各機型的紙寬、每行字數、藍牙分段大小、點陣指令都不同。這些差異全部放在 `printer-profiles.js`，流程與版面程式不需要針對機型寫判斷式。連線時會依藍牙裝置名稱自動套用對應的設定。

```js
registerProfile('MY-58MM', {
  label: '自訂 58mm 機型',
  namePrefix: ['MY58'],                       // 依藍牙名稱自動套用
  dotsPerLine: 384, charsPerLine: 32,         // 58mm 紙
  ble: { chunkSize: 100, chunkDelayMs: 20 },  // 分段傳送，避免緩衝區溢位
  print: {
    rasterCommand: 'escstar',                 // 部分韌體處理 GS v 0 有誤，改用 ESC *
    lengthScale: 1.06                         // 走紙誤差校正
  }
});
```

**2. 用實機測試找出規格文件沒寫的問題**

以下問題都只在實機上出現，修正方式都寫回機型設定，而不是寫在程式裡的特例：

| 現象 | 原因 | 處理 |
|---|---|---|
| QR Code 中間錯位、夾雜亂碼 | 某機型韌體處理 `GS v 0` 點陣指令有誤 | 該機型改用 `ESC *` |
| 改用 `ESC *` 後，另一台的 QR 被垂直拉長 | 不同韌體對 `ESC *` 的解讀不同 | 點陣指令改為機型設定 |
| iOS 上不列印，印表機回傳 `ERROR` | 藍牙模組有多個可寫入通道，iOS 選到 AT 設定通道；Bluefy 回報的 UUID 為大寫縮寫 | 統一 UUID 格式比對，設定檔可指定列印通道 |
| 50mm 量得 53mm | 印表機走紙誤差 6% | 新增走紙校正比例 |
| 手機讀一維條碼偶爾讀錯 | 58mm 紙上 Code 39 最細線寬只有 0.125mm | 條碼高度由 6mm 加到 10mm |
| 藍牙傳送點陣時 QR 損壞 | 印表機緩衝區溢位 | 分段傳送，每段之間暫停 |

**3. 新機型先印校正頁**

校正頁會印出刻度、每行字數測試、條碼線寬與 QR 尺寸，量測後填回設定檔即可支援新機型。

<p>
  <img src="docs/images/measure.jpg" width="32%" alt="以鋼尺量測版面">
  <img src="docs/images/qr-58mm.jpg" width="32%" alt="QR Code 列印品質">
  <img src="docs/images/reprint-confirm.jpg" width="32%" alt="補印確認">
</p>

## 相容性測試結果

| 印表機 | Windows | Android | iOS（Bluefy） | 結論 |
|---|---|---|---|---|
| 58mm 攜帶型（BLE） | ✅ | ✅ | ✅ | 相容，格式量測與條碼可讀皆通過 |
| 57mm 便攜式（BLE） | ✅ | ✅ | ✅ | 相容 |
| 57mm 背夾式掃描列印一體機（BLE） | ✅ | ✅ | ✅ | 相容 |
| 80mm Wi‑Fi 機型 | — | — | — | 版面相容；BLE 只用於設定 Wi‑Fi，網頁無法直接連線 |
| 標籤機 | 可連線 | — | — | 不相容：不接受 ESC/POS 與 TSPL，只能使用廠商 App |

- iPhone／iPad 必須使用 [Bluefy](https://apps.apple.com/app/id1492822055) 瀏覽器（Apple 不開放 Safari、Chrome 使用藍牙）。頁面會自動偵測並顯示說明。
- 網頁必須在 HTTPS 或 localhost 下執行，瀏覽器才會開放藍牙與 USB。

## 在自己的頁面使用

```html
<script type="module">
  import { InvoicePrinter } from './src/index.js';

  const printer = new InvoicePrinter({
    printApi: { baseUrl: 'https://api.example.com', getHeaders: () => ({ Authorization: 'Bearer ' + token }) },
    confirmReprint: async () => confirm('這張發票已列印過，要補印嗎？'),
    confirmPrinted: async () => confirm('發票是否已正確印出？')
  });

  connectBtn.onclick = () => printer.connect('ble');        // USB 用 'serial'
  printBtn.onclick = async () => {
    const result = await printer.printInvoice(invoiceData); // confirmed / failed / unknown / cancelled / rejected
  };
</script>
```

完整範例見 [examples/minimal.html](examples/minimal.html)。

## 本機執行

```bash
npx serve
```

用 Chrome 或 Edge 開啟終端機顯示的 `http://localhost:3000`。

## 檔案結構

```
src/            SDK（入口為 src/index.js）
  vendor/       GBK 編碼、QR Code 產生（第三方，MIT）
app/            展示頁的程式與設定
examples/       最精簡的 SDK 使用範例
docs/API.md     列印紀錄 API 規格
```

## 說明

此為公開展示版，範例發票資料（範例商店、統編 12345678）皆為虛構。第三方元件授權見 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
