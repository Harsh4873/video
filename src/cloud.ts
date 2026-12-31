import { getApps, initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  browserLocalPersistence,
  getAuth,
  getRedirectResult,
  onAuthStateChanged,
  setPersistence,
  signInWithPopup,
  signInWithRedirect,
  signOut as firebaseSignOut,
  type User,
} from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import { createCredentialStore, type CredentialStore } from './credential-store.ts';
import { OWNER_VAULT_APP_NAME, OwnerVaultAccessError, resolveOwnerVault } from './owner-vault.ts';

const firebaseConfig = {
  apiKey: 'AIzaSyATQK7NHNXIshlJIy7xT17z8Kr8fUWatLs',
  authDomain: 'pickledgerpro.firebaseapp.com',
  projectId: 'pickledgerpro',
  storageBucket: 'pickledgerpro.firebasestorage.app',
  messagingSenderId: '285462656063',
  appId: '1:285462656063:web:caa084d1daf04e04eab48a',
};

export interface AuthState {
  state: 'connecting' | 'signed-out' | 'signed-in' | 'error';
  store: CredentialStore | null;
  email: string;
  error: string;
}

const app = getApps().find((item) => item.name === OWNER_VAULT_APP_NAME)
  ?? initializeApp(firebaseConfig, OWNER_VAULT_APP_NAME);
const auth = getAuth(app);
const authPersistenceReady = setPersistence(auth, browserLocalPersistence);
const firestore = getFirestore(app);
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

let activeSession: AbortController | null = null;
let revision = 0;
let lastError = '';

function abortSession(): void {
  activeSession?.abort();
  activeSession = null;
}

function describeSignInError(error: unknown): string {
  const code = (error as { code?: string } | null)?.code ?? '';
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') return '';
  if (code === 'auth/unauthorized-domain') return 'This domain is not authorized for Google Sign-In.';
  if (code === 'auth/network-request-failed') return 'Could not reach Google Sign-In. Check your connection.';
  return error instanceof Error ? error.message : 'Google Sign-In failed.';
}

export function startAccountSync(onChange: (state: AuthState) => void): () => void {
  onChange({ state: 'connecting', store: null, email: '', error: '' });

  const handleUser = async (user: User | null) => {
    const currentRevision = ++revision;
    abortSession();
    if (!user) {
      onChange({ state: lastError ? 'error' : 'signed-out', store: null, email: '', error: lastError });
      lastError = '';
      return;
    }
    const controller = new AbortController();
    activeSession = controller;
    onChange({ state: 'connecting', store: null, email: user.email ?? '', error: '' });
    try {
      await resolveOwnerVault(firestore, user);
      if (currentRevision !== revision || controller.signal.aborted) return;
      const credentialStore = createCredentialStore(
        firebaseConfig.projectId,
        user,
        controller.signal,
        () => currentRevision === revision && auth.currentUser?.uid === user.uid,
      );
      onChange({ state: 'signed-in', store: credentialStore, email: user.email ?? '', error: '' });
    } catch (error) {
      if (currentRevision !== revision || controller.signal.aborted) return;
      const message = error instanceof OwnerVaultAccessError
        ? error.message
        : error instanceof Error
          ? error.message
          : 'Could not verify this Google account.';
      onChange({ state: 'error', store: null, email: user.email ?? '', error: message });
    }
  };

  void authPersistenceReady
    .then(() => getRedirectResult(auth))
    .catch((error) => {
      const msg = describeSignInError(error);
      if (msg) lastError = msg;
    });

  return onAuthStateChanged(auth, (user) => {
    void handleUser(user);
  });
}

export async function signInWithGoogle(): Promise<string> {
  lastError = '';
  try {
    await authPersistenceReady;
    await signInWithPopup(auth, googleProvider);
    return '';
  } catch (error) {
    const code = (error as { code?: string } | null)?.code ?? '';
    if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
      await signInWithRedirect(auth, googleProvider);
      return '';
    }
    return describeSignInError(error);
  }
}

export async function signOutAccount(): Promise<void> {
  lastError = '';
  abortSession();
  await firebaseSignOut(auth);
}
