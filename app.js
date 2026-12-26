import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection, addDoc, getDocs, query, where, updateDoc, deleteDoc, doc, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { auth, db } from "./js/firebase-client.js";
import { uploadToDrive, fetchDriveFile, deleteDriveFile } from "./js/drive-bridge.js";

const CATEGORIES = ["ทั้งหมด", "รูปภาพ", "เอกสาร", "สัญญา / ใบเสร็จ", "อื่นๆ"];
const MAX_CACHED_PREVIEWS = 8;
const $ = (id) => document.getElementById(id);

let currentUser = null;
let currentRole = "member";
let activeView = "files";
let categoryFilter = "all";
let searchText = "";
let editingFile = null;
let files = [];
let users = [];
let pendingFile = null;
const previewUrlCache = new Map();

function toast(msg) {
  const el = document.createElement("div");
  el.className = "px-4 py-2.5 rounded-xl bg-slate-900 text-white text-xs shadow-lg border border-white/10";
  el.textContent = msg;
  $("toastWrap").appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

function setUploadProgress(pct) {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  $("upload-progress").style.width = `${clamped}%`;
  $("upload-percent").textContent = `${clamped}%`;
}

function setPendingFile(file) {
  pendingFile = file || null;
  if (!pendingFile) {
    $("upload-name").value = "";
    $("upload-file-meta").textContent = "รองรับ JPG, PNG, WebP, PDF, DOCX, TXT";
    return;
  }
  $("upload-name").value = pendingFile.name;
  const kb = Math.max(1, Math.round(pendingFile.size / 1024));
  $("upload-file-meta").textContent = `${pendingFile.name} · ${kb} KB`;
}

function base64ToBlob(base64, mimeType) {
  const raw = String(base64 || "");
  const clean = (raw.includes(",") ? raw.split(",")[1] : raw).replace(/\s+/g, "");
  if (!clean) throw new Error("ไม่พบข้อมูลไฟล์จาก Google Drive");
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mimeType || "application/octet-stream" });
}

function cachePreviewUrl(key, url) {
  if (!key || !url) return;
  if (previewUrlCache.has(key)) {
    const oldUrl = previewUrlCache.get(key);
    previewUrlCache.delete(key);
    previewUrlCache.set(key, url);
    if (oldUrl !== url) setTimeout(() => URL.revokeObjectURL(oldUrl), 1500);
    return;
  }
  previewUrlCache.set(key, url);
  while (previewUrlCache.size > MAX_CACHED_PREVIEWS) {
    const oldestKey = previewUrlCache.keys().next().value;
    const oldestUrl = previewUrlCache.get(oldestKey);
    previewUrlCache.delete(oldestKey);
    if (oldestUrl) URL.revokeObjectURL(oldestUrl);
  }
}

function removeCachedPreviewUrl(key) {
  if (!key || !previewUrlCache.has(key)) return;
  const url = previewUrlCache.get(key);
  previewUrlCache.delete(key);
  if (url) URL.revokeObjectURL(url);
}

function clearPreviewCache() {
  previewUrlCache.forEach((url) => {
    if (url) URL.revokeObjectURL(url);
  });
  previewUrlCache.clear();
}

async function getAuthToken(forceRefresh = false) {
  return currentUser.getIdToken(forceRefresh);
}

async function fetchDriveFileWithRetry(fileId) {
  const idToken = await getAuthToken(false);
  try {
    return await fetchDriveFile({ idToken, fileId });
  } catch {
    const freshToken = await getAuthToken(true);
    return await fetchDriveFile({ idToken: freshToken, fileId });
  }
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getUploadDaysInCurrentMonth() {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const days = new Set();
  files.forEach((f) => {
    const dt = f.createdAt?.toDate ? f.createdAt.toDate() : null;
    if (dt && dt.getFullYear() === y && dt.getMonth() === m) {
      days.add(dt.getDate());
    }
  });
  return days;
}

function renderClock() {
  const now = new Date();
  $("clock-now").textContent = now.toLocaleTimeString("th-TH", { timeZone: "Asia/Bangkok", hour12: false });
  $("date-now").textContent = now.toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok", dateStyle: "full" });
}

function renderCalendar() {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const firstDay = new Date(y, m, 1).getDay();
  const days = new Date(y, m + 1, 0).getDate();
  const uploadDays = getUploadDaysInCurrentMonth();

  $("cal-title").textContent = now.toLocaleDateString("th-TH", { month: "long", year: "numeric" });
  const grid = $("cal-grid");
  grid.innerHTML = "";
  ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"].forEach((d) => {
    const h = document.createElement("div");
    h.className = "py-1 text-slate-400";
    h.textContent = d;
    grid.appendChild(h);
  });
  for (let i = 0; i < firstDay; i++) grid.appendChild(document.createElement("div"));
  for (let d = 1; d <= days; d++) {
    const isToday = d === now.getDate();
    const hasUpload = uploadDays.has(d);
    const c = document.createElement("div");
    c.className = `py-1.5 rounded-lg ${isToday ? "bg-ultramarine text-white font-semibold" : "text-slate-700"}`;
    c.innerHTML = `<div>${d}</div>${hasUpload ? `<div class="cal-upload-dot" style="${isToday ? "background:#fff" : ""}"></div>` : ""}`;
    grid.appendChild(c);
  }
}

function renderSidebar() {
  $("user-info").textContent = `${currentUser.email} (${currentRole})`;
  $("nav-dashboard").style.display = currentRole === "admin" ? "flex" : "none";

  const isCollapsed = $("sidebar").classList.contains("w-20");

  document.querySelectorAll("[data-view]").forEach((btn) => {
    const active = btn.dataset.view === activeView;
    const isDashboard = btn.dataset.view === "dashboard";
    const alignClass = isCollapsed
      ? "justify-center px-2"
      : isDashboard
        ? "justify-between px-3"
        : "justify-start px-3";
    btn.className = `w-full flex items-center gap-3 ${alignClass} py-2.5 rounded-xl text-sm font-medium ${
      active ? "bg-ultramarine-soft text-ultramarine" : "text-slate-700 hover:bg-canvas"
    }`;
  });

  const pills = $("category-pills");
  pills.innerHTML = "";
  CATEGORIES.forEach((cat) => {
    const key = cat === "ทั้งหมด" ? "all" : cat;
    const count = key === "all" ? files.length : files.filter((f) => f.category === cat).length;
    const active = categoryFilter === key;

    const pill = document.createElement("button");
    pill.type = "button";
    pill.className = `px-3 py-1.5 rounded-full text-xs font-medium border transition ${
      active
        ? "bg-ultramarine-soft text-ultramarine border-ultramarine/25"
        : "bg-white text-slate-600 border-hairline hover:bg-canvas"
    }`;
    pill.textContent = `${cat} (${count})`;
    pill.onclick = () => {
      categoryFilter = key;
      activeView = "files";
      render();
    };
    pills.appendChild(pill);
  });
}

function renderHome() {
  const totalKB = files.reduce((s, f) => s + (Number(f.sizeKB) || 0), 0);
  const usedCats = new Set(files.map((f) => f.category).filter(Boolean)).size;
  $("stat-files").textContent = `${files.length} ไฟล์`;
  $("stat-storage").textContent = `${(totalKB / 1024).toFixed(2)} MB (Drive)`;
  $("stat-categories").textContent = `${usedCats} หมวด`;
}

function renderFiles() {
  const q = searchText.trim().toLowerCase();
  const rows = files.filter((f) => {
    const okCat = categoryFilter === "all" || f.category === categoryFilter;
    const okQ = !q || (f.name || "").toLowerCase().includes(q) || (f.category || "").toLowerCase().includes(q);
    return okCat && okQ;
  });

  $("files-tbody").innerHTML = rows.map((f) => `
    <tr class="hover:bg-canvas/60">
      <td class="py-3 px-4 text-xs text-slate-500 tabular-nums">${f.createdAt?.toDate ? f.createdAt.toDate().toISOString().slice(0, 10) : "-"}</td>
      <td class="py-3 px-4"><strong>${escapeHtml(f.name)}</strong> <span class="ml-1.5 px-2 py-0.5 rounded-full text-[11px] bg-ultramarine-soft text-ultramarine">${escapeHtml(f.category)}</span></td>
      <td class="py-3 px-4 text-xs text-slate-600 tabular-nums">${f.sizeKB || 0} KB</td>
      <td class="py-3 px-4 text-right whitespace-nowrap space-x-1">
        <button type="button" class="px-2.5 py-1 rounded-lg border border-hairline text-xs hover:bg-canvas" data-act="preview" data-id="${f.id}">ดูตัวอย่าง</button>
        <button type="button" class="px-2.5 py-1 rounded-lg border border-hairline text-xs hover:bg-canvas" data-act="download" data-id="${f.id}">ดาวน์โหลด</button>
        <button type="button" class="px-2.5 py-1 rounded-lg border border-hairline text-xs hover:bg-canvas" data-act="edit" data-id="${f.id}">แก้ไข</button>
        <button type="button" class="px-2.5 py-1 rounded-lg border border-rose-200 text-rose-600 text-xs hover:bg-rose-50" data-act="del" data-id="${f.id}">ลบ</button>
      </td>
    </tr>
  `).join("") || `<tr><td colspan="4" class="py-8 text-center text-slate-400">ยังไม่มีไฟล์</td></tr>`;

  $("edit-panel").classList.toggle("hidden", !editingFile);
  if (editingFile) {
    $("edit-name").value = editingFile.name;
    $("edit-category").value = editingFile.category;
  }
}

function renderDashboard() {
  if (currentRole !== "admin") return;
  $("users-tbody").innerHTML = users.map((u) => {
    const usedMB = Number(u.quotaUsedMB || 0);
    const totalGB = Number(u.quotaTotalGB || 5);
    const pct = Math.min(100, Math.round((usedMB / (totalGB * 1024)) * 100));
    const statusCls = u.status === "พักการใช้งาน"
      ? "bg-amber-50 text-amber-700 border-amber-200"
      : "bg-emerald-50 text-emerald-700 border-emerald-200";
    return `
      <tr class="hover:bg-canvas/60">
        <td class="py-3 px-4 font-medium text-slate-900">${escapeHtml(u.name || "-")}</td>
        <td class="py-3 px-4 text-slate-600">${escapeHtml(u.email || "-")}</td>
        <td class="py-3 px-4"><span class="px-2 py-0.5 rounded-full text-xs bg-ultramarine-soft text-ultramarine">${escapeHtml(u.role || "member")}</span></td>
        <td class="py-3 px-4"><span class="px-2 py-0.5 rounded-full text-xs border ${statusCls}">${escapeHtml(u.status || "ใช้งานอยู่")}</span></td>
        <td class="py-3 px-4">
          <div class="quota-track"><div class="quota-fill" style="width:${pct}%"></div></div>
          <div class="text-[11px] text-slate-500 mt-1 tabular-nums">${usedMB} MB / ${totalGB} GB (${pct}%)</div>
        </td>
      </tr>
    `;
  }).join("") || `<tr><td colspan="5" class="py-8 text-center text-slate-400">ไม่มีข้อมูลผู้ใช้</td></tr>`;
}

function render() {
  if (activeView === "dashboard" && currentRole !== "admin") activeView = "files";
  renderSidebar();
  renderHome();
  renderFiles();
  renderDashboard();
  $("view-home").classList.toggle("hidden", activeView !== "home");
  $("view-files").classList.toggle("hidden", activeView !== "files");
  $("view-dashboard").classList.toggle("hidden", activeView !== "dashboard");
  $("page-title").textContent =
    activeView === "home" ? "หน้าหลัก" : activeView === "dashboard" ? "Dashboard" : "ไฟล์ & เอกสาร";
  $("upload-btn").classList.toggle("hidden", activeView !== "files");
}

async function loadData() {
  const filesRef = collection(db, "files");
  const fq = currentRole === "admin" ? filesRef : query(filesRef, where("ownerUid", "==", currentUser.uid));
  const fSnap = await getDocs(fq);
  files = fSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

  if (currentRole === "admin") {
    const uSnap = await getDocs(collection(db, "users"));
    users = uSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  }
}

async function writeAudit(action, targetId, driveFileId) {
  await addDoc(collection(db, "audit_logs"), {
    action,
    targetId,
    driveFileId: driveFileId || "",
    actorUid: currentUser.uid,
    actorEmail: currentUser.email || "",
    createdAt: serverTimestamp(),
  });
}

document.querySelectorAll("[data-view]").forEach((btn) => {
  btn.addEventListener("click", () => {
    activeView = btn.dataset.view;
    $("sidebar").classList.add("-translate-x-full");
    $("backdrop").classList.add("hidden");
    render();
  });
});

$("menu-btn").addEventListener("click", () => {
  $("sidebar").classList.remove("-translate-x-full");
  $("backdrop").classList.remove("hidden");
});
$("backdrop").addEventListener("click", () => {
  $("sidebar").classList.add("-translate-x-full");
  $("backdrop").classList.add("hidden");
});
$("toggle-sidebar").addEventListener("click", () => {
  const sidebar = $("sidebar");
  const collapsed = sidebar.classList.toggle("w-20");
  sidebar.classList.toggle("w-72", !collapsed);
  sidebar.querySelector(".h-16").classList.toggle("justify-center", collapsed);
  sidebar.querySelector(".h-16").classList.toggle("justify-between", !collapsed);
  sidebar.querySelector(".h-16 > div").classList.toggle("hidden", collapsed);
  document.querySelectorAll(".sidebar-label").forEach((el) => el.classList.toggle("hidden", collapsed));
  $("toggle-sidebar").innerHTML = collapsed
    ? `<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 18l6-6-6-6" stroke-linecap="round" stroke-linejoin="round" /></svg>`
    : `<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 18l-6-6 6-6" stroke-linecap="round" stroke-linejoin="round" /></svg>`;
  renderSidebar();
});
$("logout-btn").addEventListener("click", async () => {
  clearPreviewCache();
  sessionStorage.removeItem("saledash_session");
  await signOut(auth);
  window.location.replace("./index.html");
});

$("search-input").addEventListener("input", (e) => {
  searchText = e.target.value;
  renderFiles();
});

$("files-tbody").addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-act]");
  if (!btn) return;
  const row = files.find((f) => f.id === btn.dataset.id);
  if (!row) return;
  const act = btn.dataset.act;

  if (act === "edit") {
    editingFile = row;
    renderFiles();
    return;
  }

  if (act === "del") {
    $("deleteModal").dataset.id = row.id;
    $("delete-text").textContent = `ยืนยันลบ "${row.name}" ออกจาก Google Drive และรายการหรือไม่?`;
    $("deleteModal").showModal();
    return;
  }

  if (!row.driveFileId) {
    toast("ไฟล์นี้ไม่มี driveFileId ในระบบ");
    return;
  }

  const originalText = btn.textContent;
  btn.disabled = true;
  btn.textContent = act === "preview" ? "กำลังเปิด..." : "กำลังโหลด...";

  let tab = null;
  try {
    if (act === "preview") {
      const cachedUrl = previewUrlCache.get(row.driveFileId);
      if (cachedUrl) {
        const opened = window.open(cachedUrl, "_blank", "noopener");
        if (opened) {
          toast("เปิดในแท็บใหม่แล้ว");
        } else {
          toast("เบราว์เซอร์บล็อกแท็บใหม่ กรุณาอนุญาตป๊อปอัป");
        }
        return;
      }
      tab = window.open("", "_blank", "noopener");
    }

    const driveData = await fetchDriveFileWithRetry(row.driveFileId);
    const blob = base64ToBlob(driveData.base64Data, driveData.mimeType);
    const url = URL.createObjectURL(blob);

    if (act === "download") {
      const a = document.createElement("a");
      a.href = url;
      a.download = row.name || "download";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      toast("ดาวน์โหลดไฟล์แล้ว");
    } else if (act === "preview") {
      cachePreviewUrl(row.driveFileId, url);
      if (tab) {
        tab.location.href = url;
        toast("เปิดในแท็บใหม่แล้ว");
      } else {
        const opened = window.open(url, "_blank", "noopener");
        if (opened) {
          toast("เปิดในแท็บใหม่แล้ว");
        } else {
          toast("เบราว์เซอร์บล็อกแท็บใหม่ กรุณาอนุญาตป๊อปอัป");
        }
      }
    }
  } catch (err) {
    if (tab && !tab.closed) tab.close();
    toast(err?.message || "เกิดข้อผิดพลาดในการดึงไฟล์");
  } finally {
    btn.disabled = false;
    btn.textContent = originalText;
  }
});

$("save-edit-btn").addEventListener("click", async () => {
  if (!editingFile) return;
  const newName = $("edit-name").value.trim() || editingFile.name;
  const newCat = $("edit-category").value;
  await updateDoc(doc(db, "files", editingFile.id), { name: newName, category: newCat });
  await writeAudit("update_metadata", editingFile.id, editingFile.driveFileId);
  editingFile = null;
  await loadData();
  render();
  toast("อัปเดตข้อมูลไฟล์แล้ว");
});

$("cancel-edit-btn").addEventListener("click", () => {
  editingFile = null;
  renderFiles();
});

$("upload-btn").addEventListener("click", () => {
  setPendingFile(null);
  setUploadProgress(0);
  $("uploadModal").showModal();
});

const dz = $("dropzone");
dz.addEventListener("click", () => $("file-picker").click());
dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("border-ultramarine", "bg-ultramarine-soft/40"); });
dz.addEventListener("dragleave", () => dz.classList.remove("border-ultramarine", "bg-ultramarine-soft/40"));
dz.addEventListener("drop", (e) => {
  e.preventDefault();
  dz.classList.remove("border-ultramarine", "bg-ultramarine-soft/40");
  setPendingFile(e.dataTransfer.files?.[0] || null);
});
$("file-picker").addEventListener("change", (e) => {
  setPendingFile(e.target.files?.[0] || null);
});

$("confirm-upload-btn").addEventListener("click", async () => {
  if (!pendingFile) return toast("กรุณาเลือกไฟล์ก่อน");
  const btn = $("confirm-upload-btn");
  btn.disabled = true;
  setUploadProgress(35);
  try {
    const idToken = await getAuthToken(false);
    const customName = $("upload-name").value.trim() || pendingFile.name;
    const namedFile = new File([pendingFile], customName, { type: pendingFile.type });
    const category = $("upload-category").value;

    const driveRes = await uploadToDrive({ idToken, file: namedFile, category });
    setUploadProgress(75);

    const docRef = await addDoc(collection(db, "files"), {
      name: customName,
      category,
      driveFileId: driveRes.fileId,
      sizeKB: driveRes.sizeKB,
      ownerUid: currentUser.uid,
      ownerEmail: currentUser.email || "",
      createdAt: serverTimestamp(),
    });
    await writeAudit("upload", docRef.id, driveRes.fileId);

    setUploadProgress(100);
    $("uploadModal").close();
    await loadData();
    render();
    toast("อัปโหลดขึ้น Google Drive สำเร็จ");
  } catch (err) {
    toast(err.message || "อัปโหลดไม่สำเร็จ");
  } finally {
    btn.disabled = false;
  }
});

$("confirm-delete-btn").addEventListener("click", async () => {
  const id = $("deleteModal").dataset.id;
  const row = files.find((f) => f.id === id);
  if (!row) return;
  const btn = $("confirm-delete-btn");
  btn.disabled = true;
  try {
    const idToken = await getAuthToken(false);
    await deleteDriveFile({ idToken, fileId: row.driveFileId, ownerUid: row.ownerUid });
    await deleteDoc(doc(db, "files", row.id));
    await writeAudit("delete", row.id, row.driveFileId);
    removeCachedPreviewUrl(row.driveFileId);
    delete $("deleteModal").dataset.id;
    $("deleteModal").close();
    await loadData();
    render();
    toast("ลบไฟล์เรียบร้อย");
  } catch (err) {
    toast(err.message || "ลบไฟล์ไม่สำเร็จ");
  } finally {
    btn.disabled = false;
  }
});

onAuthStateChanged(auth, async (user) => {
  if (!user) {
    clearPreviewCache();
    window.location.replace("./index.html");
    return;
  }
  currentUser = user;
  const tokenResult = await user.getIdTokenResult();
  currentRole = tokenResult.claims.role || (tokenResult.claims.admin ? "admin" : "member");
  renderClock();
  renderCalendar();
  setInterval(renderClock, 1000);
  await loadData();
  render();
});