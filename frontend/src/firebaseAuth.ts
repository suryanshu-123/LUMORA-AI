import { Capacitor } from '@capacitor/core'
import { FirebaseAuthentication } from '@capacitor-firebase/authentication'
import { initializeApp } from 'firebase/app'
import {
  browserLocalPersistence,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  setPersistence,
  signInWithPopup,
  signOut as webSignOut,
  type User as WebUser,
} from 'firebase/auth'

export type AuthUser = {
  uid: string
  displayName: string | null
  email: string | null
  photoUrl: string | null
}

const native = Capacitor.isNativePlatform()
const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
}
const webConfigured = Object.values(config).every((value) => typeof value === 'string' && value.length > 0)
const webAuth = !native && webConfigured ? getAuth(initializeApp(config)) : null

function fromWebUser(user: WebUser): AuthUser {
  return { uid: user.uid, displayName: user.displayName, email: user.email, photoUrl: user.photoURL }
}

export async function signInWithGoogle(): Promise<void> {
  if (native) {
    // Credential Manager currently surfaces some Android account reauth failures
    // as a generic [16] cancellation. Use the plugin's native Google Sign-In
    // intent on Android; Firebase still validates the returned Google ID token.
    const options = Capacitor.getPlatform() === 'android'
      ? { useCredentialManager: false }
      : undefined
    await FirebaseAuthentication.signInWithGoogle(options)
    return
  }
  if (!webAuth) throw new Error('Web sign-in is not configured. Set the VITE_FIREBASE_* values and rebuild.')
  await setPersistence(webAuth, browserLocalPersistence)
  await signInWithPopup(webAuth, new GoogleAuthProvider())
}

export async function signOut(): Promise<void> {
  if (native) await FirebaseAuthentication.signOut()
  else if (webAuth) await webSignOut(webAuth)
}

export async function getIdToken(): Promise<string> {
  if (native) {
    const result = await FirebaseAuthentication.getIdToken()
    if (!result.token) throw new Error('Could not obtain a Firebase sign-in token.')
    return result.token
  }
  const user = webAuth?.currentUser
  if (!user) throw new Error('Your sign-in session expired. Please sign in again.')
  return user.getIdToken()
}

export async function observeAuth(
  callback: (user: AuthUser | null) => void,
): Promise<() => void> {
  if (native) {
    const listener = await FirebaseAuthentication.addListener('authStateChange', ({ user }) => {
      callback(user ? { uid: user.uid, displayName: user.displayName, email: user.email, photoUrl: user.photoUrl } : null)
    })
    const current = await FirebaseAuthentication.getCurrentUser()
    callback(current.user ? { uid: current.user.uid, displayName: current.user.displayName, email: current.user.email, photoUrl: current.user.photoUrl } : null)
    return () => { void listener.remove() }
  }
  if (!webAuth) {
    callback(null)
    return () => undefined
  }
  return onAuthStateChanged(webAuth, (user) => callback(user ? fromWebUser(user) : null))
}

export const isWebAuthConfigured = native || webConfigured
