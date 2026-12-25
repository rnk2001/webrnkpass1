const ALLOWED_MIME = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
]);

function props_() {
  const p = PropertiesService.getScriptProperties();
  return {
    folderId: p.getProperty("ROOT_FOLDER_ID"),
    projectId: p.getProperty("FIREBASE_PROJECT_ID"),
    maxBytes: Number(p.getProperty("MAX_FILE_BYTES") || 15728640),
  };
}

function verifyIdToken_(idToken) {
  if (!idToken || typeof idToken !== "string") throw new Error("Missing token");
  const parts = idToken.split(".");
  if (parts.length !== 3) throw new Error("Malformed token");
  const payload = JSON.parse(
    Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[1])).getDataAsString("UTF-8")
  );
  const { projectId } = props_();
  const now = Math.floor(Date.now() / 1000);
  if (payload.aud !== projectId) throw new Error("Invalid audience");
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) throw new Error("Invalid issuer");
  if (!payload.exp || payload.exp <= now || !payload.sub) throw new Error("Expired or invalid token");
  return {
    uid: payload.sub,
    email: payload.email || "",
    role: payload.role || (payload.admin ? "admin" : "member"),
  };
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function safeName_(name) {
  return String(name || "file").replace(/[\\/:*?"<>|]/g, "_").slice(0, 140);
}

function assertInFolder_(file, folderId) {
  const parents = file.getParents();
  while (parents.hasNext()) {
    if (parents.next().getId() === folderId) return;
  }
  throw new Error("File outside root folder");
}

function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents || "{}");
    const user = verifyIdToken_(body.idToken);
    const { folderId, maxBytes } = props_();
    const root = DriveApp.getFolderById(folderId);

    if (body.action === "upload") {
      const mimeType = String(body.mimeType || "");
      if (!ALLOWED_MIME.has(mimeType)) return json_({ ok: false, error: "Unsupported MIME type" });
      const bytes = Utilities.base64Decode(body.base64Data || "");
      if (!bytes.length || bytes.length > maxBytes) return json_({ ok: false, error: "Invalid file size" });

      const name = `${user.uid.slice(0, 8)}_${Date.now()}_${safeName_(body.fileName)}`;
      const file = root.createFile(Utilities.newBlob(bytes, mimeType, name));
      return json_({ ok: true, fileId: file.getId(), sizeKB: Math.max(1, Math.round(bytes.length / 1024)) });
    }

    if (body.action === "fetchBase64") {
      const file = DriveApp.getFileById(body.fileId);
      assertInFolder_(file, folderId);
      const blob = file.getBlob();
      return json_({ ok: true, mimeType: blob.getContentType(), base64Data: Utilities.base64Encode(blob.getBytes()) });
    }

    if (body.action === "delete") {
      if (user.role !== "admin" && body.ownerUid !== user.uid) return json_({ ok: false, error: "Forbidden" });
      const file = DriveApp.getFileById(body.fileId);
      assertInFolder_(file, folderId);
      file.setTrashed(true);
      return json_({ ok: true });
    }

    return json_({ ok: false, error: "Unknown action" });
  } catch (err) {
    return json_({ ok: false, error: err.message || "Error" });
  }
}