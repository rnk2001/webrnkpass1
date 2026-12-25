import fs from "node:fs";
import { initializeApp, cert } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

const serviceAccount = JSON.parse(
  fs.readFileSync("./serviceAccountKey.json", "utf8")
);

initializeApp({
  credential: cert(serviceAccount),
});

const auth = getAuth();

const assignments = [
  { uid: "9AeXrhbVVPhb1SBRxry5TlAAPYI2", role: "member" },
  { uid: "ZEYnw3JbHafCFe1w38CmN8rEV593", role: "admin" },
];

for (const item of assignments) {
  await auth.setCustomUserClaims(item.uid, { role: item.role });
  console.log(`Updated role=${item.role} for ${item.uid}`);
}