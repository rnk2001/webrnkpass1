import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection, addDoc, getDocs, query, where, updateDoc, deleteDoc, doc, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { auth, db } from "./firebase-client.js";
import { uploadToDrive, fetchDriveFile, deleteDriveFile } from "./drive-bridge.js";

const CATEGORIES = ["ทั้งหมด", "รูปภาพ", "เอกสาร", "สัญญา / ใบเสร็จ", "อื่นๆ"];
const $ = (id) => document.getElementById(id);

let currentUser = null;
let currentRole = "member";
let activeView = "home";
let categoryFilter = "all";
let searchText = "";
let editingFile = null;
let files = [];
let users = [];
let pendingFile = null;

function toast(msg) {
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  $("toastWrap").appendChild(el);
  setTimeout(() => el.remove(), 2800);
}

function base64ToBlob(base64, mimeType) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mimeType || "application/octet-stream" });
}

function renderClock() {
  const now = new Date();
  $("clockNow").textContent = now.toLocaleTimeString("th-TH", { hour12: false });
  $("dateNow").textContent = now.toLocaleDateString("th-TH", { dateStyle: "full" });
}

function renderCalendar() {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const firstDay = new Date(y, m, 1).getDay();
  const days = new Date(y, m + 1, 0).getDate();

  $("calTitle").textContent = now.toLocaleDateString("th-TH", { month: "long", year: "numeric" });
  const grid = $("calGrid");
  grid.innerHTML = "";
  ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"].forEach((d) => {
    const h = document.createElement("div");
    h.className = "cal-cell";
    h.style.color = "var(--muted)";
    h.textContent = d;
    grid.appendChild(h);
  });
  for (let i = 0; i < firstDay; i++) grid.appendChild(document.createElement("div"));
  for (let d = 1; d <= days; d++) {
    const c = document.createElement("div");
    c.className = `cal-cell ${d === now.getDate() ? "cal-today" : ""}`;
    c.textContent = d;
    grid.appendChild(c);
  }
}

function renderSidebar() {
  $("userEmail").textContent = `${currentUser.email} (${currentRole})`;
  $("navDashboard").style.display = currentRole === "admin" ? "flex" : "none";

  document.querySelectorAll("[data-view]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.view === activeView);
  });

  const box = $("categoryFilters");
  box.innerHTML = "";
  CATEGORIES.forEach((cat) => {
    const key = cat === "ทั้งหมด" ? "all" : cat;
    const btn = document.createElement("button");
    btn.className = `nav-btn ${categoryFilter === key ? "active" : ""}`;
    btn.innerHTML = `<span class="label">${cat}</span>`;
    btn.onclick = () => {
      categoryFilter = key;
      activeView = "files";
      render();
    };
    box.appendChild(btn);
  });
}

function renderHome() {
  const totalKB = files.reduce((s, f) => s + (Number(f.sizeKB) || 0), 0);
  $("statFiles").textContent = `${files.length} ไฟล์`;
  $("statStorage").textContent = `${(totalKB / 1024).toFixed(2)} MB (Drive)`;
}

function renderFiles() {
  const q = searchText.trim().toLowerCase();
  const rows = files.filter((f) => {
    const okCat = categoryFilter === "all" || f.category === categoryFilter;
    const okQ = !q || (f.name || "").toLowerCase().includes(q) || (f.category || "").toLowerCase().includes(q);
    return okCat && okQ;
  });

  $("filesTbody").innerHTML = rows.map((f) => `
    <tr>
      <td>${f.createdAt?.toDate ? f.createdAt.toDate().toISOString().slice(0, 10) : "-"}</td>
      <td><strong>${f.name}</strong> <span class="badge">${f.category}</span></td>
      <td>${f.sizeKB || 0} KB</td>
      <td style="white-space:nowrap;">
        <button class="btn" data-act="preview" data-id="${f.id}">ดูตัวอย่าง</button>
        <button class="btn" data-act="download" data-id="${f.id}">ดาวน์โหลด</button>
        <button class="btn" data-act="edit" data-id="${f.id}">แก้ไข</button>
        <button class="btn btn-danger" data-act="del" data-id="${f.id}">ลบ</button>
      </td>
    </tr>
  `).join("") || `<tr><td colspan="4" style="color:var(--muted);text-align:center;">ยังไม่มีไฟล์</td></tr>`;

  $("editPanel").style.display = editingFile ? "block" : "none";
  if (editingFile) {
    $("editName").value = editingFile.name;
    $("editCategory").value = editingFile.category;
  }
}

function renderDashboard() {
  if (currentRole !== "admin") return;
  $("usersTbody").innerHTML = users.map((u) => `
    <tr>
      <td>${u.name || "-"}</td>
      <td>${u.email || "-"}</td>
      <td><span class="badge">${u.role || "member"}</span></td>
      <td>${u.status || "ใช้งานอยู่"}</td>
    </tr>
  `).join("") || `<tr><td colspan="4" style="color:var(--muted);text-align:center;">ไม่มีข้อมูลผู้ใช้</td></tr>`;
}

function render() {
  if (activeView === "dashboard" && currentRole !== "admin") activeView = "home";
  renderSidebar();
  renderHome();
  renderFiles();
  renderDashboard();
  $("viewHome").style.display = activeView === "home" ? "block" : "none";
  $("viewFiles").style.display = activeView === "files" ? "block" : "none";
  $("viewDashboard").style.display = activeView === "dashboard" ? "block" : "none";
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

// Events
document.querySelectorAll("[data-view]").forEach((btn) => {
  btn.addEventListener("click", () => {
    activeView = btn.dataset.view;
    $("sidebar").classList.remove("open");
    $("backdrop").classList.remove("open");
    render();
  });
});

$("openDrawer").addEventListener("click", () => {
  $("sidebar").classList.add("open");
  $("backdrop").classList.add("open");
});
$("backdrop").addEventListener("click", () => {
  $("sidebar").classList.remove("open");
  $("backdrop").classList.remove("open");
});
$("toggleSidebar").addEventListener("click", () => $("sidebar").classList.toggle("collapsed"));
$("logoutBtn").addEventListener("click", async () => {
  sessionStorage.removeItem("saledash_session");
  await signOut(auth);
  window.location.replace("./index.html");
});

$("searchInput").addEventListener("input", (e) => {
  searchText = e.target.value;
  renderFiles();
});

$("filesTbody").addEventListener("click", async (e) => {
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
    $("deleteText").textContent = `ยืนยันลบ "${row.name}" ออกจาก Google Drive และรายการหรือไม่?`;
    $("deleteModal").showModal();
    return;
  }

  try {
    const idToken = await currentUser.getIdToken(true);
    const driveData = await fetchDriveFile({ idToken, fileId: row.driveFileId });
    const blob = base64ToBlob(driveData.base64Data, driveData.mimeType);
    const url = URL.createObjectURL(blob);

    if (act === "download") {
      const a = document.createElement("a");
      a.href = url;
      a.download = row.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast("ดาวน์โหลดไฟล์แล้ว");
    } else if (act === "preview") {
      if ((driveData.mimeType || "").startsWith("image/")) {
        $("previewBody").innerHTML = `<img src="${url}" alt="${row.name}" style="max-width:100%;border-radius:8px;" />`;
      } else if (driveData.mimeType === "application/pdf") {
        $("previewBody").innerHTML = `<iframe src="${url}" style="width:100%;height:420px;border:0;"></iframe>`;
      } else {
        const text = await blob.text();
        $("previewBody").innerHTML = `<pre style="white-space:pre-wrap;background:#f8fafc;padding:12px;border-radius:8px;">${text.slice(0, 4000)}</pre>`;
      }
      $("previewModal").showModal();
    }
  } catch (err) {
    toast(err.message || "เกิดข้อผิดพลาด");
  }
});

$("saveEditBtn").addEventListener("click", async () => {
  if (!editingFile) return;
  const newName = $("editName").value.trim() || editingFile.name;
  const newCat = $("editCategory").value;
  await updateDoc(doc(db, "files", editingFile.id), { name: newName, category: newCat });
  await writeAudit("update_metadata", editingFile.id, editingFile.driveFileId);
  editingFile = null;
  await loadData();
  render();
  toast("อัปเดตข้อมูลไฟล์แล้ว");
});

$("cancelEditBtn").addEventListener("click", () => {
  editingFile = null;
  renderFiles();
});

$("openUploadBtn").addEventListener("click", () => {
  pendingFile = null;
  $("uploadName").value = "";
  $("uploadProgress").style.width = "0%";
  $("uploadModal").showModal();
});

const dz = $("dropzone");
dz.addEventListener("click", () => $("filePicker").click());
dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("drag"); });
dz.addEventListener("dragleave", () => dz.classList.remove("drag"));
dz.addEventListener("drop", (e) => {
  e.preventDefault();
  dz.classList.remove("drag");
  pendingFile = e.dataTransfer.files?.[0] || null;
  if (pendingFile) $("uploadName").value = pendingFile.name;
});
$("filePicker").addEventListener("change", (e) => {
  pendingFile = e.target.files?.[0] || null;
  if (pendingFile) $("uploadName").value = pendingFile.name;
});

$("confirmUploadBtn").addEventListener("click", async () => {
  if (!pendingFile) return toast("กรุณาเลือกไฟล์ก่อน");
  const btn = $("confirmUploadBtn");
  btn.disabled = true;
  $("uploadProgress").style.width = "40%";
  try {
    const idToken = await currentUser.getIdToken(true);
    const customName = $("uploadName").value.trim() || pendingFile.name;
    const namedFile = new File([pendingFile], customName, { type: pendingFile.type });
    const category = $("uploadCategory").value;

    const driveRes = await uploadToDrive({ idToken, file: namedFile, category });
    $("uploadProgress").style.width = "80%";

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

    $("uploadProgress").style.width = "100%";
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

$("confirmDeleteBtn").addEventListener("click", async () => {
  const id = $("deleteModal").dataset.id;
  const row = files.find((f) => f.id === id);
  if (!row) return;
  const btn = $("confirmDeleteBtn");
  btn.disabled = true;
  try {
    const idToken = await currentUser.getIdToken(true);
    await deleteDriveFile({ idToken, fileId: row.driveFileId, ownerUid: row.ownerUid });
    await deleteDoc(doc(db, "files", row.id));
    await writeAudit("delete", row.id, row.driveFileId);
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