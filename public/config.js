// firebase web config. this is fine to have public, thats just how firebase web works.
export const firebaseConfig = {
  apiKey: "AIzaSyBkvBd7fIfTVLVn09sbuVdFNrPWEk8f8mk",
  authDomain: "liinkr.firebaseapp.com",
  projectId: "liinkr",
  storageBucket: "liinkr.firebasestorage.app",
  messagingSenderId: "747794561181",
  appId: "1:747794561181:web:7ccfdc64f1b3bd1a877c74"
};

// my firebase auth uid, NOT my email. uids are opaque and safe to keep in a
// public repo. find yours in firebase console -> authentication -> users, or
// sign in and run `firebase.auth().currentUser.uid` in the browser console.
export const ADMIN_UID = "MODyWf0INhVaRwYnlJ4mLujH5ld2";

// where unknown / dead codes get sent
export const FALLBACK = "https://spencerhedges.com/fwd/";

// on localhost we're running under `firebase emulators:start`, so talk to the
// local auth + firestore emulators instead of prod
export const LOCAL = location.hostname === "localhost" || location.hostname === "127.0.0.1";

// firestore REST bits. the redirect page uses these directly so it doesnt have to
// download the whole firestore sdk just to read one doc
export const DOCS_PATH = "projects/" + firebaseConfig.projectId + "/databases/(default)/documents";
export const FIRESTORE_REST = (LOCAL ? "http://127.0.0.1:8080/v1/" : "https://firestore.googleapis.com/v1/") + DOCS_PATH;
