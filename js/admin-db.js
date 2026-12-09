/* ============================================================
   Exile Cheats — the database calls the staff tools (js/admin.js)
   use. On the real site: Firestore and Storage, signed in as the
   dashboard's account; the Firestore and Storage rules decide what
   each staff member may read and change. In preview mode
   (localhost with ?preview=1): js/admin-preview-db.js, which keeps
   everything in this browser tab and never goes online.
   ============================================================ */
import { isPreview } from './forum-data.js';

async function realBackend() {
  // The same Firebase app the dashboard signs in with (js/forum-data-firebase.js): the rules
  // must see the staff member's account on every read and write.
  const [signedIn, firestore, storage] = await Promise.all([
    import('./forum-data-firebase.js'),
    import('https://www.gstatic.com/firebasejs/11.1.0/firebase-firestore.js'),
    import('https://www.gstatic.com/firebasejs/11.1.0/firebase-storage.js')
  ]);
  const app = signedIn.signedInApp;
  return {
    db: firestore.getFirestore(app), app,
    collection: firestore.collection, doc: firestore.doc, getDoc: firestore.getDoc, getDocs: firestore.getDocs,
    setDoc: firestore.setDoc, updateDoc: firestore.updateDoc, deleteDoc: firestore.deleteDoc,
    query: firestore.query, orderBy: firestore.orderBy, limit: firestore.limit, serverTimestamp: firestore.serverTimestamp,
    where: firestore.where, onSnapshot: firestore.onSnapshot,
    writeBatch: firestore.writeBatch, runTransaction: firestore.runTransaction, startAfter: firestore.startAfter,
    getStorage: storage.getStorage, ref: storage.ref,
    uploadBytesResumable: storage.uploadBytesResumable, deleteObject: storage.deleteObject
  };
}

const backend = isPreview ? await import('./admin-preview-db.js') : await realBackend();

export const {
  db, app, collection, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc,
  query, orderBy, limit, serverTimestamp, writeBatch, runTransaction, startAfter,
  getStorage, ref, uploadBytesResumable, deleteObject
} = backend;
