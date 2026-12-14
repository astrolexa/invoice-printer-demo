# 列印紀錄 API 規格（防止重複列印）

前端會在列印流程的固定時間點呼叫這兩支 API。**是否允許列印、紀錄怎麼保存，都由後端決定**；前端只依照回應顯示畫面。

設定位置：`new InvoicePrinter({ printApi: { baseUrl, getHeaders, timeoutMs } })`；使用現成列印頁時為 `app/config.js` 的 `PRINT_API`

```js
const PRINT_API = {
    baseUrl: 'https://your-backend.example.com/api',   // 留空 = 展示模式，不呼叫後端
    getHeaders: () => ({ 'Authorization': 'Bearer ' + yourToken }),
    timeoutMs: 8000
};
```

前端呼叫的網址就是 `baseUrl` 加上下面的路徑。請在後端設定 CORS，允許前端網域的 `POST`、`PATCH`，以及 `Content-Type`、`Authorization` 這兩個 header。

---

## 流程

```
使用者按「列印發票」
  │
  ├─ POST /print-jobs (copyType=original)
  │     ├─ 200/201 → 繼續
  │     └─ 409     → 前端詢問「要補印嗎？」
  │                    └─ 確認 → POST /print-jobs (copyType=reprint)，紙上加印「補印」
  │
  ├─ 前端把資料送到印表機
  │     ├─ 送完        → PATCH status=sent
  │     └─ 中途斷線     → PATCH status=unknown，前端不會自動重送
  │
  └─ 前端詢問使用者「是否已正確印出？」
        ├─ 是 → PATCH status=confirmed
        └─ 否 → PATCH status=failed
```

---

## POST `/print-jobs`

列印前呼叫，由後端判斷這張發票能不能印。

**Request**

```json
{
  "invoiceNo": "AB12345678",
  "copyType": "original",
  "printerModel": "H22H-92A0",
  "clientJobId": "5f0c6a2e-8a51-4c43-9c1e-1b1f0d1e2a3b"
}
```

| 欄位 | 說明 |
|---|---|
| `invoiceNo` | 發票號碼（10 碼，不含 `-`） |
| `copyType` | `original` = 第一次列印；`reprint` = 使用者確認要補印 |
| `printerModel` | 機型代碼，對應 `src/printer-profiles.js` |
| `clientJobId` | 前端每次按下列印時產生的 UUID。網路重送時這個值相同，後端可以用它避免重複建立紀錄 |

**Response**

| HTTP | 意義 | Body |
|---|---|---|
| 200 / 201 | 允許列印 | `{ "jobId": "J20261023-0001" }` |
| 409 | 已印過，`original` 不允許 | `{ "reason": "ALREADY_PRINTED", "lastPrintedAt": "2026-10-23T10:00:00+08:00" }` |
| 其他 | 錯誤，前端顯示「列印失敗」，不會列印 | 任意 |

建議的後端判斷規則：
- `original`：這張發票沒有任何狀態為 `sent`、`confirmed`、`unknown` 的紀錄，才允許。
- `reprint`：依營運規定決定是否允許，例如限制次數或需要特定權限。不允許時回 409 或 403。
- 要考慮兩支手機同時列印同一張發票的情況，建議在資料庫層用唯一鍵或交易鎖處理。

---

## PATCH `/print-jobs/{jobId}`

回報列印狀態。前端呼叫失敗**不會**擋住列印流程，只會在 console 留下警告。

**Request**

```json
{ "status": "sent", "errorCode": null }
```

| status | 時機 | 代表 |
|---|---|---|
| `sent` | 資料已完整送到印表機 | 印表機已收到資料，**不代表已印出** |
| `confirmed` | 使用者按「已印出」 | 確認印出 |
| `failed` | 使用者按「沒有印出」 | 確認沒有印出 |
| `unknown` | 傳送中途斷線或失敗 | 可能印了一半，也可能沒印；需要有人查看紙本 |

| errorCode | 說明 |
|---|---|
| `BLE_DISCONNECTED` | 傳送中途藍牙斷線 |
| `WRITE_FAILED` | 其他寫入錯誤 |
| `USER_REPORTED` | 使用者回報沒有印出 |

**Response**：`200` 或 `204`，前端不讀取內容。

---

## 前端已處理的保護措施

- 列印期間鎖住所有列印按鈕，避免連點。
- 送出失敗一律回報 `unknown`，不會自動重送。
- console 只記錄 `jobId`、狀態和錯誤代碼，不記錄發票明細。

## 需要由後端處理的部分

- 帳號驗證：前端的登入畫面只是測試用（帳密寫在 `app/config.js`，看原始碼就能取得；SDK 本身沒有登入功能）。正式上線請將 `DEMO_LOGIN.enabled` 設為 `false`，改由既有系統驗證，並透過 `getHeaders()` 帶上 token。
- 發票資料：測試頁預設使用 `sampleInvoice()` 範例資料。串接時，請改成從後端取得資料，整理成相同格式（INTEGRATION.md 第 6 節）後交給 `printer.printInvoice()`。
