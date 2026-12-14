// =============================================================
// 連線方式：藍牙 (Web Bluetooth) / USB 序列埠 (Web Serial)
// 對外只提供 connect / disconnect / write，列印邏輯不需知道是哪一種
// =============================================================

import { PRINTER_PROFILES } from './printer-profiles.js';

// 常見熱感機的 BLE 服務 UUID；機型設定檔有填 serviceUUID 時會一併加入
export const COMMON_BLE_SERVICES = [
    '000018f0-0000-1000-8000-00805f9b34fb', // Generic Printer
    '49535343-fe7d-4ae5-8fa9-9fafd205e455', // ISSC（便宜熱感機常見）
    'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
    '0000ff00-0000-1000-8000-00805f9b34fb',
    '0000ffe0-0000-1000-8000-00805f9b34fb',
    '0000ae30-0000-1000-8000-00805f9b34fb', // 便宜標籤機 / 迷你熱感機常見
    '0000ae3a-0000-1000-8000-00805f9b34fb', // PUQU TQ 系列另一個服務
    '0000fff0-0000-1000-8000-00805f9b34fb'
];

// 已知的列印資料通道。藍牙模組常另有 AT 設定通道，寫錯通道印表機不會印，還可能回傳 ERROR
// （iOS 列出通道的順序和 Windows/Android 不同，不能只取第一個可寫入的）
export const KNOWN_DATA_CHARACTERISTICS = [
    '49535343-8841-43f4-a8d4-ecbe34729bb3', // ISSC
    'bef8d6c9-9c21-4c9e-b632-bd58c1009f9f', // e7810a71 服務
    '00002af1-0000-1000-8000-00805f9b34fb', // Generic Printer
    '0000ff02-0000-1000-8000-00805f9b34fb',
    '0000ffe1-0000-1000-8000-00805f9b34fb',
    '0000ae01-0000-1000-8000-00805f9b34fb', // ae30 服務
    '0000fff2-0000-1000-8000-00805f9b34fb'  // fff0 服務
];

// UUID 統一成小寫完整格式。Bluefy 回傳大寫，16 位元的還會縮寫成「FF82」
export function normalizeUuid(uuid) {
    const u = String(uuid).toLowerCase();
    if (/^[0-9a-f]{4}$/.test(u)) return `0000${u}-0000-1000-8000-00805f9b34fb`;
    if (/^[0-9a-f]{8}$/.test(u)) return `${u}-0000-1000-8000-00805f9b34fb`;
    return u;
}

export class BleTransport {
    constructor() {
        this.type = 'ble';
        this.device = null;
        this.characteristic = null;
        this.onDisconnect = null;
        this.onData = null;      // 印表機回傳的資料（例如背夾機掃到的條碼）
    }

    get connected() {
        return !!(this.device && this.device.gatt.connected && this.characteristic);
    }

    get deviceName() {
        return this.device ? this.device.name : '';
    }

    async connect(profile) {
        const extra = Object.values(PRINTER_PROFILES).map(p => p.ble && p.ble.serviceUUID).filter(Boolean);
        const device = await navigator.bluetooth.requestDevice({
            acceptAllDevices: true,
            optionalServices: [...new Set([...COMMON_BLE_SERVICES, ...extra])]
        });
        const server = await device.gatt.connect();
        this.characteristic = await this._findWritable(server, profile);
        if (!this.characteristic) {
            device.gatt.disconnect();
            throw new Error('找不到可寫入的通道，這台印表機可能不支援 BLE 列印');
        }
        this.device = device;
        await this._listen(server).catch(() => { });
        device.addEventListener('gattserverdisconnected', () => {
            this.characteristic = null;
            if (this.onDisconnect) this.onDisconnect();
        });
    }

    // 選擇順序：機型設定檔指定的 characteristicUUID → 已知的列印資料通道 → 第一個可寫入的
    async _findWritable(server, profile) {
        const all = [];
        for (const service of await this._services(server)) {
            for (const ch of await service.getCharacteristics()) {
                if (ch.properties.write || ch.properties.writeWithoutResponse) all.push(ch);
            }
        }
        this.writableUuids = all.map(ch => ch.uuid);
        const find = uuid => all.find(ch => normalizeUuid(ch.uuid) === normalizeUuid(uuid));
        const wanted = profile && profile.ble.characteristicUUID;
        return (wanted && find(wanted))
            || KNOWN_DATA_CHARACTERISTICS.map(find).find(Boolean)
            || all[0] || null;
    }

    // Windows 剛連上時常還沒讀到服務（No Services），或印表機馬上斷線（NetworkError），稍等重連再試
    async _services(server) {
        for (let i = 0; ; i++) {
            try {
                if (!server.connected) await server.connect();
                return await server.getPrimaryServices();
            } catch (e) {
                if (!['NotFoundError', 'NetworkError'].includes(e.name) || i >= 4) throw e;
                await new Promise(r => setTimeout(r, 800));
            }
        }
    }

    // 訂閱所有可通知的通道，收到資料交給 onData。沒有或失敗都不影響列印
    async _listen(server) {
        for (const service of await this._services(server)) {
            for (const ch of await service.getCharacteristics()) {
                if (!ch.properties.notify && !ch.properties.indicate) continue;
                try {
                    ch.addEventListener('characteristicvaluechanged', e => {
                        const v = e.target.value;
                        if (this.onData) this.onData(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
                    });
                    await ch.startNotifications();
                } catch (e) { }
            }
        }
    }

    async disconnect() {
        if (this.device && this.device.gatt.connected) this.device.gatt.disconnect();
        this.device = null;
        this.characteristic = null;
    }

    async write(bytes, profile, pauses = []) {
        const { chunkSize, chunkDelayMs, withResponse } = profile.ble;
        const ch = this.characteristic;
        // 有回應的寫入會等藍牙模組確認收到
        const useResponse = ch.properties.write && (withResponse || !ch.properties.writeWithoutResponse);
        let p = 0;
        for (let i = 0; i < bytes.length;) {
            if (!this.connected) throw new Error('BLE_DISCONNECTED');
            // 每段不跨過暫停點，送到暫停點時等印表機印完
            const end = Math.min(i + chunkSize, p < pauses.length ? pauses[p].offset : bytes.length);
            const chunk = bytes.slice(i, end);
            i = end;
            // 較舊的實作（例如部分 Bluefy 版本）只有 writeValue
            if (useResponse) await (ch.writeValueWithResponse ? ch.writeValueWithResponse(chunk) : ch.writeValue(chunk));
            else await (ch.writeValueWithoutResponse ? ch.writeValueWithoutResponse(chunk) : ch.writeValue(chunk));
            if (chunkDelayMs) await new Promise(r => setTimeout(r, chunkDelayMs));
            if (p < pauses.length && i === pauses[p].offset) {
                await new Promise(r => setTimeout(r, pauses[p].ms));
                p++;
            }
        }
    }
}

export class SerialTransport {
    constructor() {
        this.type = 'serial';
        this.port = null;
        this.onDisconnect = null;
    }

    get connected() {
        return !!this.port;
    }

    get deviceName() {
        return 'USB';
    }

    async connect(profile) {
        const ports = await navigator.serial.getPorts();
        const port = ports.length ? ports[0] : await navigator.serial.requestPort();
        await port.open({ baudRate: profile.serial.baudRate });
        this.port = port;
        if (!this._listening) {
            this._listening = true;
            navigator.serial.addEventListener('disconnect', e => {
                if (e.target === this.port) {
                    this.port = null;
                    if (this.onDisconnect) this.onDisconnect();
                }
            });
        }
    }

    async disconnect() {
        if (this.port) await this.port.close();
        this.port = null;
    }

    async write(bytes, profile, pauses = []) {
        const writer = this.port.writable.getWriter();
        try {
            let start = 0;
            for (const { offset, ms } of pauses) {
                await writer.write(bytes.slice(start, offset));
                await new Promise(r => setTimeout(r, ms));
                start = offset;
            }
            await writer.write(bytes.slice(start));
        } finally {
            writer.releaseLock();
        }
    }
}
