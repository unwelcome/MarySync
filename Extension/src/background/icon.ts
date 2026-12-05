const iconPath = "icons/MarySyncLogo.png";
const iconRequests = new Map<number, symbol>();
let activeIcon: Promise<Record<number, ImageData>> | null = null;

async function roomIcon() {
  const response = await fetch(chrome.runtime.getURL(iconPath));
  const logo = await createImageBitmap(await response.blob());
  const imageData: Record<number, ImageData> = {};
  for (const size of [16, 24, 32, 48]) {
    const canvas = new OffscreenCanvas(size, size);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Не удалось создать изображение значка.");
    context.fillStyle = "#d8f6dd";
    context.beginPath();
    context.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
    context.fill();
    context.imageSmoothingQuality = "high";
    context.drawImage(logo, 0, 0, size, size);
    imageData[size] = context.getImageData(0, 0, size, size);
  }
  logo.close();
  return imageData;
}

export async function setRoomIcon(tabId: number, active: boolean) {
  const request = Symbol();
  iconRequests.set(tabId, request);
  try {
    const icon = active ? { imageData: await (activeIcon ??= roomIcon()) } : { path: iconPath };
    if (iconRequests.get(tabId) === request) await chrome.action.setIcon({ tabId, ...icon });
  } catch {
    if (active) activeIcon = null;
  } finally {
    if (iconRequests.get(tabId) === request) iconRequests.delete(tabId);
  }
}
