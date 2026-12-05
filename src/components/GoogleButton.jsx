/**
 * GoogleButton.jsx: "Sign in with Google" (Google Identity Services).
 *
 * Shown only with the backend and VITE_GOOGLE_CLIENT_ID (GOOGLE_ON). Google's script is loaded the
 * first time the button is shown. Google gives the page an ID token, which the backend checks
 * (/auth/google); a new email gets an End User account.
 */
import { useEffect, useRef, useState } from 'react';
import { GOOGLE_CLIENT_ID, GOOGLE_ON, googleLogin } from '../lib/auth.js';

const SCRIPT = 'https://accounts.google.com/gsi/client';
let loading = null;

/** Load Google's sign-in script once. */
function loadScript() {
  if (window.google && window.google.accounts) return Promise.resolve();
  if (!loading)
    loading = new Promise((resolve, reject) => {
      const el = document.createElement('script');
      el.src = SCRIPT;
      el.async = true;
      el.onload = resolve;
      el.onerror = () => {
        loading = null;
        reject(new Error('Could not load Google sign-in.'));
      };
      document.head.appendChild(el);
    });
  return loading;
}

/**
 * The Google button. onDone(result) receives { ok, session } or { ok: false, msg }; text is
 * 'signin_with' or 'signup_with'.
 */
export default function GoogleButton({ onDone, text = 'signin_with' }) {
  const box = useRef(null),
    done = useRef(onDone),
    [err, setErr] = useState('');
  done.current = onDone;
  useEffect(() => {
    if (!GOOGLE_ON) return;
    let alive = true;
    loadScript()
      .then(() => {
        if (!alive || !box.current) return;
        const id = window.google.accounts.id;
        id.initialize({
          client_id: GOOGLE_CLIENT_ID,
          callback: async ({ credential }) => done.current(await googleLogin(credential)),
          ux_mode: 'popup'
        });
        id.renderButton(box.current, {
          theme: 'outline',
          size: 'large',
          text,
          shape: 'pill',
          width: Math.min(360, box.current.offsetWidth || 320)
        });
      })
      .catch(e => alive && setErr(e.message));
    return () => {
      alive = false;
    };
  }, [text]);
  if (!GOOGLE_ON) return null;
  return (
    <div className="gsi">
      <div className="gsi-or">
        <span>or</span>
      </div>
      <div ref={box} className="gsi-btn" />
      {err && <p className="ferr">{err}</p>}
    </div>
  );
}
