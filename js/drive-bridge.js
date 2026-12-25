export const DRIVE_BRIDGE_URL = "https://script.google.com/macros/s/AKfycbz9B_T4nBaHez0Pfe7oVW9Jlc3o59s7uimtvGhZIDtskQE0nWnrNBzq4NHCjLEUhT0QSA/exec";

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result || "");
      resolve(raw.split(",")[1] || "");
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function callBridge(payload) {
  if (!DRIVE_BRIDGE_URL || DRIVE_BRIDGE_URL.includes("YOUR_DEPLOYMENT_ID")) {
    throw new Error("ยังไม่ได้ตั้งค่า DRIVE_BRIDGE_URL ใน js/drive-bridge.js");
  }
  const res = await fetch(DRIVE_BRIDGE_URL, {
    method: "POST",
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`Bridge ตอบกลับไม่ใช่ JSON (HTTP ${res.status}): ${text.slice(0, 120)}`);
  }
  if (!res.ok || !data.ok) {
    throw new Error(data.error || "เรียก Google Drive Bridge ไม่สำเร็จ");
  }
  return data;
}

export async function uploadToDrive({ idToken, file, category }) {
  const base64Data = await fileToBase64(file);
  return callBridge({
    action: "upload",
    idToken,
    fileName: file.name,
    mimeType: file.type || "application/octet-stream",
    base64Data,
    category,
  });
}

export async function fetchDriveFile({ idToken, fileId }) {
  return callBridge({ action: "fetchBase64", idToken, fileId });
}

export async function deleteDriveFile({ idToken, fileId, ownerUid }) {
  return callBridge({ action: "delete", idToken, fileId, ownerUid });
}