# 第三方元件授權

SDK（`src/`）內含以下第三方程式，皆為 MIT 授權。為了不依賴 CDN、可直接 `import`，原檔的 UMD 包裝改為 ES module 匯出，程式內容未修改。

| 檔案 | 元件 | 版本 | 授權 | 來源 |
|---|---|---|---|---|
| `src/vendor/gbk.js` | GBK.js（中文 GBK 編碼） | 0.3.0 | MIT | https://github.com/cnwhy/GBK.js |
| `src/vendor/qrcode-generator.js` | QR Code Generator（Copyright (c) 2009 Kazuhiko Arase） | 1.4.4 | MIT | https://github.com/kazuhikoarase/qrcode-generator |

列印測試頁（`index.html`）另由 CDN 載入 Tailwind CSS、Font Awesome、Cropper.js，僅用於測試頁畫面與 Logo 裁切，SDK 不需要。
