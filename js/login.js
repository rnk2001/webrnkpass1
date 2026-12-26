import { signInWithEmailAndPassword } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { auth } from "./firebase-client.js";

const form = document.getElementById("login-form") || document.getElementById("loginForm");
const pw = document.getElementById("login-password") || document.getElementById("password");
const togglePw = document.getElementById("toggle-pw") || document.getElementById("togglePw");
const eyeOpen = document.getElementById("eye-open");
const eyeClosed = document.getElementById("eye-closed");
const err = document.getElementById("login-error") || document.getElementById("loginErr");

function setError(msg) {
  if (!err) return;
  err.textContent = msg;
  err.classList.toggle("hidden", !msg);
}

if (togglePw && pw) {
  togglePw.addEventListener("click", () => {
    const hidden = pw.type === "password";
    pw.type = hidden ? "text" : "password";
    eyeOpen?.classList.toggle("hidden", hidden);
    eyeClosed?.classList.toggle("hidden", !hidden);
  });
}

form?.addEventListener("submit", async (e) => {
  e.preventDefault();
  setError("");

  const emailEl = document.getElementById("login-email") || document.getElementById("email");
  const email = (emailEl?.value || "").trim();
  const password = pw?.value || "";
  if (!email || !password) {
    setError("กรุณากรอกอีเมลและรหัสผ่าน");
    return;
  }

  const btn = form.querySelector('button[type="submit"]');
  if (btn) btn.disabled = true;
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
      setError("อีเมลหรือรหัสผ่านไม่ถูกต้อง");
    } else if (code === "auth/unauthorized-domain") {
      setError("โดเมนนี้ยังไม่ได้รับอนุญาตใน Firebase Authentication");
    } else if (code === "auth/too-many-requests") {
      setError("พยายามเข้าสู่ระบบหลายครั้งเกินไป กรุณารอสักครู่");
    } else {
      setError(`เข้าสู่ระบบไม่สำเร็จ (${code || "unknown"})`);
    }
  } finally {
    if (btn) btn.disabled = false;
  }
});