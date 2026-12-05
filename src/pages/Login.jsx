/**
 * Login.jsx: the log in page, and AuthFrame, the layout it shares with the sign up page.
 *
 * Checks the account (lib/auth.js) and sends each role to its own dashboard. With the backend: Google
 * sign-in and a forgotten password reset with an emailed code (ForgotPassword). Without it the demo
 * buttons fill in the three demo accounts.
 */
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Logo, useTitle } from '../components/ui.jsx';
import GoogleButton from '../components/GoogleButton.jsx';
import { BASE } from '../lib/data.js';
import {
  login,
  logout,
  useSession,
  HOME,
  ROLES,
  DEMO_PASSWORD,
  EMAIL_RE,
  API_ON,
  forgotPassword,
  resetPassword,
  passwordProblem
} from '../lib/auth.js';

/** Two-column frame for the log in and sign up pages: picture and slogan beside the form. */
export function AuthFrame({ title, text, children }) {
  return (
    <div className="auth2">
      <div className="aimg">
        <Link className="brand" to="/" style={{ padding: 0 }}>
          <Logo />
          Terralyt
        </Link>
        <div>
          <h2>{title}</h2>
          <p style={{ color: '#cdbd9f' }}>{text}</p>
        </div>
      </div>
      <div className="af">
        <div>{children}</div>
      </div>
    </div>
  );
}

/**
 * Forgotten password with the backend: step 1 emails a code, step 2 takes the code and a new
 * password. The answer is the same whether or not the email has an account.
 */
function ForgotPassword({ email: start, onDone }) {
  const [email, setEmail] = useState(start || ''),
    [sent, setSent] = useState(false),
    [otp, setOtp] = useState(''),
    [pw, setPw] = useState(''),
    [pw2, setPw2] = useState(''),
    [msg, setMsg] = useState(null),
    [busy, setBusy] = useState(false);
  /** Step 1: send the code. */
  const send = async e => {
    e.preventDefault();
    setBusy(true);
    const r = await forgotPassword(email);
    setBusy(false);
    if (!r.ok) return setMsg({ ok: false, msg: r.msg });
    setSent(true);
    setMsg({ ok: true, msg: 'If an account uses this email, a 6-digit code is on its way.' });
  };
  /** Step 2: the code and the new password. */
  const reset = async e => {
    e.preventDefault();
    if (pw !== pw2) return setMsg({ ok: false, msg: 'The two passwords do not match.' });
    setBusy(true);
    const r = await resetPassword(email, otp, pw);
    setBusy(false);
    if (!r.ok) return setMsg({ ok: false, msg: r.msg });
    onDone(email);
  };
  const M = () => (msg ? <p className={msg.ok ? 'fok' : 'ferr'}>{msg.msg}</p> : null);
  if (!sent)
    return (
      <form className="note" onSubmit={send} noValidate>
        <b>Reset your password</b>
        <p className="small">We will email you a 6-digit code.</p>
        <label htmlFor="fe">Email</label>
        <input
          id="fe"
          type="email"
          autoComplete="email"
          value={email}
          onChange={e => setEmail(e.target.value)}
        />
        <M />
        <button className="btn sm" disabled={busy}>
          {busy ? 'Sending…' : 'Send code'}
        </button>
      </form>
    );
  return (
    <form className="note" onSubmit={reset} noValidate>
      <b>Reset your password</b>
      <M />
      <label htmlFor="fc">Code from the email</label>
      <input
        id="fc"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        placeholder="000000"
        value={otp}
        onChange={e => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
      />
      <label htmlFor="fp">New password</label>
      <input
        id="fp"
        type="password"
        autoComplete="new-password"
        value={pw}
        onChange={e => setPw(e.target.value)}
      />
      {pw && passwordProblem(pw) && <p className="ferr">{passwordProblem(pw)}</p>}
      <label htmlFor="fp2">New password again</label>
      <input
        id="fp2"
        type="password"
        autoComplete="new-password"
        value={pw2}
        onChange={e => setPw2(e.target.value)}
      />
      <button className="btn sm" disabled={busy}>
        {busy ? 'Saving…' : 'Set new password'}
      </button>{' '}
      <button type="button" className="linkbtn" disabled={busy} onClick={() => setSent(false)}>
        Send a new code
      </button>
    </form>
  );
}

/** Log in page. */
export default function Login() {
  useTitle('Log in');
  const [q] = useSearchParams(),
    nav = useNavigate(),
    s = useSession();
  const [email, setEmail] = useState(''),
    [pw, setPw] = useState(''),
    [role, setRole] = useState(q.get('role') && ROLES[q.get('role')] ? q.get('role') : 'user');
  const [msg, setMsg] = useState(''),
    [busy, setBusy] = useState(false),
    [show, setShow] = useState(false),
    [forgot, setForgot] = useState(false),
    [unverified, setUnverified] = useState(false),
    [info, setInfo] = useState(
      q.get('verified') === '1' ? 'Email verified. You can log in now.' : ''
    );
  const next = q.get('next');
  /** Open the dashboard (or the page the user came for). */
  const enter = session =>
    nav(next && next.startsWith('/') ? next : HOME[session.role], { replace: true });
  /** Check the email and password and open the user's dashboard. */
  const submit = async e => {
    e.preventDefault();
    setMsg('');
    setUnverified(false);
    if (!EMAIL_RE.test(email.trim())) return setMsg('Enter a valid email address.');
    if (!pw) return setMsg('Enter your password.');
    setBusy(true);
    const r = await login(email, pw, role);
    setBusy(false);
    if (!r.ok) {
      setUnverified(!!r.unverified);
      return setMsg(r.msg);
    }
    enter(r.session);
  };
  /** Fill in a demo account for role r. */
  const demo = r => {
    setRole(r);
    setEmail(r + '@terralyt.pk');
    setPw(DEMO_PASSWORD);
    setMsg('');
  };
  return (
    <AuthFrame title="Satellite evidence, not guesswork." text="Evaluate FDA City from anywhere.">
      <img className="full" src={BASE + 'logo-full.png'} alt="Terralyt" />
      {s && (
        <div className="note">
          You are logged in as <b>{s.name}</b> ({ROLES[s.role]}).{' '}
          <Link to={HOME[s.role]}>Continue</Link> ·{' '}
          <a
            href="#/login"
            onClick={e => {
              e.preventDefault();
              logout();
            }}
          >
            Log out
          </a>
        </div>
      )}
      {info && !s && <p className="fok">{info}</p>}
      <h1 style={{ textAlign: 'center' }}>Welcome back</h1>
      <p className="mut" style={{ textAlign: 'center' }}>
        Log in to your account.
      </p>
      <form onSubmit={submit} noValidate>
        <label htmlFor="em">Email</label>
        <input
          id="em"
          type="email"
          autoComplete="username"
          placeholder="you@example.com"
          value={email}
          onChange={e => setEmail(e.target.value)}
        />
        <label htmlFor="pw">Password</label>
        <div className="pwrow">
          <input
            id="pw"
            type={show ? 'text' : 'password'}
            autoComplete="current-password"
            placeholder="••••••••"
            value={pw}
            onChange={e => setPw(e.target.value)}
          />
          <button type="button" className="pweye" onClick={() => setShow(x => !x)}>
            {show ? 'Hide' : 'Show'}
          </button>
        </div>
        <label htmlFor="rl">Role</label>
        <select id="rl" value={role} onChange={e => setRole(e.target.value)}>
          {Object.entries(ROLES).map(([k, t]) => (
            <option key={k} value={k}>
              {t}
            </option>
          ))}
        </select>
        {msg && (
          <p className="ferr" role="alert">
            {msg}
            {unverified && (
              <>
                {' '}
                <Link to={'/signup?verify=' + encodeURIComponent(email.trim())}>
                  Enter or resend the code
                </Link>
              </>
            )}
          </p>
        )}
        <button className="btn" style={{ width: '100%' }} disabled={busy}>
          {busy ? 'Checking…' : 'Log in'}
        </button>
      </form>
      <GoogleButton onDone={r => (r.ok ? enter(r.session) : setMsg(r.msg))} />
      <p className="mut" style={{ textAlign: 'center' }}>
        <a
          href="#/login"
          onClick={e => {
            e.preventDefault();
            setForgot(x => !x);
          }}
        >
          Forgot password?
        </a>{' '}
        · <Link to="/signup">Create account</Link>
      </p>
      {forgot &&
        (API_ON ? (
          <ForgotPassword
            email={email.trim()}
            onDone={em => {
              setForgot(false);
              setEmail(em);
              setPw('');
              setMsg('');
              setInfo('Password changed. Log in with your new password.');
            }}
          />
        ) : (
          <div className="note">
            Password reset by email needs the backend, which this site is not connected to. Ask the
            System Administrator to set a new password for you.
          </div>
        ))}
      <div className="note">
        Administrators can only log in. Five wrong passwords lock an account for five minutes.
      </div>
      {!API_ON && (
        <div className="demo">
          <b>Demo accounts</b> (until the backend is connected, accounts are kept in this browser).
          Password <code>{DEMO_PASSWORD}</code>
          <div className="demob">
            {Object.entries(ROLES).map(([k, t]) => (
              <button key={k} type="button" className="btn o sm" onClick={() => demo(k)}>
                {t}
              </button>
            ))}
          </div>
        </div>
      )}
    </AuthFrame>
  );
}
