/** 圖磚快取的名稱與本機儲存狀態。獨立成一個檔案：工具列只要這些，不必把整個地圖程式庫一起載入 */
export const TILE_CACHE = 'tiles-v2';

/** 本機儲存狀態（顯示在圖層選單底部，方便確認瀏覽器有沒有把資料留住） */
export async function storageStatus() {
  let tiles = 0;
  try {
    if (typeof caches !== 'undefined') tiles = (await (await caches.open(TILE_CACHE)).keys()).length;
  } catch {
    /* 略過 */
  }
  const persisted = (await navigator.storage?.persisted?.().catch(() => false)) ?? false;
  const est = await navigator.storage?.estimate?.().catch(() => undefined);
  return { tiles, persisted, mb: est?.usage ? Math.round(est.usage / 1048576) : 0 };
}
