import { signInWithEmailAndPassword } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { auth } from "./firebase-client.js";

const form = document.getElementById("loginForm");
const pw = document.getElementById("password");
const togglePw = document.getElementById("togglePw");
const err = document.getElementById("loginErr");

togglePw.addEventListener("click", () => {
  const hidden = pw.type === "password";
  pw.type = hidden ? "text" : "password";
  togglePw.textContent = hidden ? "ซ่อน" : "ดู";
});

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  err.textContent = "";

  const email = document.getElementById("email").value.trim();
  const password = pw.value;
  if (!email || !password) {
    err.textContent = "กรุณากรอกอีเมลและรหัสผ่าน";
    return;
  }

  const btn = form.querySelector('button[type="submit"]');
  btn.disabled = true;
  try {
    const cred = await signInWithEmailAndPassword(auth, email, password);
    const tokenResult = await cred.user.getIdTokenResult(true);
    const role = tokenResult.claims.role || (tokenResult.claims.admin ? "admin" : "member");
    sessionStorage.setItem(
      "saledash_session",
      JSON.stringify({ uid: cred.user.uid, email: cred.user.email, role })
    );
    window.location.href = "./app.html";
  } catch (error) {
    const code = error?.code || "";
    if (
      code === "auth/invalid-credential" ||
      code === "auth/wrong-password" ||
      code === "auth/user-not-found"
    ) {
      err.textContent = "อีเมลหรือรหัสผ่านไม่ถูกต้อง";
    } else if (code === "auth/unauthorized-domain") {
      err.textContent = "โดเมนนี้ยังไม่ได้รับอนุญาตใน Firebase Authentication";
    } else if (code === "auth/too-many-requests") {
      err.textContent = "พยายามเข้าสู่ระบบหลายครั้งเกินไป กรุณารอสักครู่";
    } else {
      err.textContent = `เข้าสู่ระบบไม่สำเร็จ (${code || "unknown"})`;
    }
  } finally {
    btn.disabled = false;
  }
});