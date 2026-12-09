import { initializeApp } from "https://www.gstatic.com/firebasejs/11.1.0/firebase-app.js";
import { getFirestore, collection, doc, getDoc, getDocs, setDoc, addDoc, updateDoc, deleteDoc, query, where, orderBy, limit, onSnapshot, serverTimestamp, increment } from "https://www.gstatic.com/firebasejs/11.1.0/firebase-firestore.js";
import { getAuth, signInWithEmailAndPassword, signInAnonymously, onAuthStateChanged, signOut, updatePassword } from "https://www.gstatic.com/firebasejs/11.1.0/firebase-auth.js";

const firebaseConfig = {
  apiKey: "AIzaSyAmAXoVVg5Wzm6UW3ZEh6fh5NAOECsbQ7g",
  authDomain: "exile-d3f11.firebaseapp.com",
  projectId: "exile-d3f11",
  storageBucket: "exile-d3f11.firebasestorage.app",
  messagingSenderId: "120829281785",
  appId: "1:120829281785:web:ef7c61ea608ba4e4a6e928"
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);
const auth = getAuth(app);

// ── Collections ──
const ordersCol = collection(db, "orders");
const licensesCol = collection(db, "licenses");
const statsDoc = doc(db, "site", "stats");

// ── Licenses ──
export async function getLicense(key) {
  const snap = await getDoc(doc(db, "licenses", key));
  return snap.exists() ? snap.data() : null;
}

export async function getLicensesByEmail(email) {
  const q = query(licensesCol, where("email", "==", email));
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

export async function createLicense(key, data) {
  await setDoc(doc(db, "licenses", key), {
    ...data,
    createdAt: serverTimestamp(),
    status: "active"
  });
}

export async function updateLicense(key, data) {
  await updateDoc(doc(db, "licenses", key), data);
}

// ── Orders ──
export async function createOrder(data) {
  const ref = await addDoc(ordersCol, {
    ...data,
    createdAt: serverTimestamp(),
    status: "completed"
  });
  return ref.id;
}

export async function getOrdersByEmail(email) {
  const q = query(ordersCol, where("email", "==", email), orderBy("createdAt", "desc"));
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

export async function getRecentOrders(count = 10) {
  const q = query(ordersCol, orderBy("createdAt", "desc"), limit(count));
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

// ── Site Stats ──
export async function getStats() {
  const snap = await getDoc(statsDoc);
  if (snap.exists()) return snap.data();
  return { uptime: 99.8, detections: 0, activeUsers: 0, totalOrders: 0 };
}

export async function updateStats(data) {
  await setDoc(statsDoc, data, { merge: true });
}

export async function incrementStat(field, value = 1) {
  await updateDoc(statsDoc, { [field]: increment(value) });
}

export function onStatsChange(callback) {
  return onSnapshot(statsDoc, (snap) => {
    if (snap.exists()) callback(snap.data());
  });
}

// ── Exports ──
export { firebaseConfig, db, app, auth, collection, doc, getDoc, getDocs, setDoc, addDoc, updateDoc, deleteDoc, query, where, orderBy, limit, onSnapshot, serverTimestamp, increment, signInWithEmailAndPassword, signInAnonymously, onAuthStateChanged, signOut, updatePassword };
