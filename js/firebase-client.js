import { initializeApp, getApps } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// แก้เป็นค่า public config ของโปรเจกต์ Firebase คุณ
const firebaseConfig = {
  apiKey: "AIzaSyDjFIKqvsDBGIPj6eKq2bN1qZ6RD4wOQvM",
  authDomain: "dbrnk2001.firebaseapp.com",
  projectId: "dbrnk2001",
  storageBucket: "dbrnk2001.firebasestorage.app",
  appId: "1:370156229238:web:a69c4016b8e3a592298557",
};

const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const db = getFirestore(app);