import React from 'react'

type Props = { onGoogleSignIn: () => void; busy: boolean; error: string }

export default function LoginScreen({ onGoogleSignIn, busy, error }: Props) {
  return (
    <main className="login-screen">
      <section className="login-card" aria-labelledby="login-title">
        <div className="login-mark" aria-hidden="true">L</div>
        <p className="login-eyebrow">YOUR INTELLIGENCE. YOUR WORLD.</p>
        <h1 id="login-title">Welcome to <span>LUMORA AI</span></h1>
        <p className="login-description">Sign in to continue to your private AI workspace and conversations.</p>
        <button className="google-signin-button" onClick={onGoogleSignIn} disabled={busy}>
          <span className="google-g" aria-hidden="true">G</span>
          {busy ? 'Connecting securely…' : 'Continue with Google'}
        </button>
        {error && <p className="auth-error" role="alert">{error}</p>}
        <p className="login-footnote">Your conversations stay associated with your account on this device.</p>
      </section>
    </main>
  )
}
