/**
 * Signup.jsx: the sign up page.
 *
 * Creates an End User account or a Society Head account (waits for an administrator's approval),
 * with checks on every field and a password strength meter. With the backend, a 6-digit code is
 * emailed and must be entered before the first log in; without it, End Users are logged in at once.
 */
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useTitle } from '../components/ui.jsx';
import { AuthFrame } from './Login.jsx';
import GoogleButton from '../components/GoogleButton.jsx';
import { BASE } from '../lib/data.js';
import { signup, verifyEmail, resendCode, passwordProblem, HOME, API_ON } from '../lib/auth.js';

/** The sign up page. */
export default function Signup() {
  useTitle('Sign up');
  const nav = useNavigate(),
    [q] = useSearchParams();
  const [f, setF] = useState({
    name: '',
    email: '',
    password: '',
    confirm: '',
    role: 'user',
    agree: false
  });
  const [err, setErr] = useState({}),
    [busy, setBusy] = useState(false),
    [pending, setPending] = useState(false);
  // backend sign up: the email the code went to, the code typed, its error, verified role
  // (?verify=email opens the code step, e.g. from the log in page)
  const [verifyTo, setVerifyTo] = useState(API_ON ? q.get('verify') || '' : ''),
    [otp, setOtp] = useState(''),
    [otpMsg, setOtpMsg] = useState(''),
    [verified, setVerified] = useState(''),
    [wait, setWait] = useState(0),
    [otpOk, setOtpOk] = useState('');
  // seconds until another code may be asked for (the server allows one a minute)
  useEffect(() => {
    if (!wait) return;
    const t = setTimeout(() => setWait(w => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);
  /** Form field change handler for field k. */
  const ch = k => e =>
    setF(x => ({ ...x, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const strength = f.password
    ? passwordProblem(f.password)
      ? 'weak'
      : f.password.length >= 12 && /[^A-Za-z0-9]/.test(f.password)
        ? 'strong'
        : 'good'
    : '';
  /** Check the form, create the account and open the dashboard (or say it waits for approval). */
  const submit = async e => {
    e.preventDefault();
    const er = {};
    if (f.password !== f.confirm) er.confirm = 'The two passwords do not match.';
    if (!f.agree)
      er.agree = 'Please accept that forecasts are estimates and status comes from records.';
    setErr(er);
    if (Object.keys(er).length) return;
    setBusy(true);
    const r = await signup(f);
    setBusy(false);
    if (!r.ok) return setErr({ [r.field || 'form']: r.msg });
    if (r.verify) {
      setWait(60);
      return setVerifyTo(r.email);
    }
    if (r.pending) return setPending(true);
    nav(HOME[r.session.role], { replace: true });
  };
  /** Check the emailed code; then the account can log in (a Society Head after approval). */
  const submitOtp = async e => {
    e.preventDefault();
    setOtpMsg('');
    setBusy(true);
    const r = await verifyEmail(verifyTo, otp);
    setBusy(false);
    if (!r.ok) return setOtpMsg(r.msg);
    setVerified(r.role || f.role);
  };
  /** Ask for a new code. */
  const resend = async () => {
    setOtpMsg('');
    setOtpOk('');
    setBusy(true);
    const r = await resendCode(verifyTo);
    setBusy(false);
    if (!r.ok) return setOtpMsg(r.msg);
    setOtp('');
    setWait(60);
    setOtpOk('A new code has been sent. Earlier codes no longer work.');
  };
  if (verified)
    return (
      <AuthFrame title="Email verified." text="Your Terralyt account is almost ready.">
        <img className="full" src={BASE + 'logo-full.png'} alt="Terralyt" />
        <h1 style={{ textAlign: 'center' }}>Email verified</h1>
        <div className="note">
          {verified === 'head'
            ? 'Society Head accounts are approved by the System Administrator before the first log in.'
            : 'You can log in to your account now.'}
        </div>
        <Link className="btn" style={{ width: '100%' }} to={`/login?role=${verified}&verified=1`}>
          Go to log in
        </Link>
      </AuthFrame>
    );
  if (verifyTo)
    return (
      <AuthFrame
        title="Check your email."
        text="Enter the verification code to activate your account."
      >
        <img className="full" src={BASE + 'logo-full.png'} alt="Terralyt" />
        <h1 style={{ textAlign: 'center' }}>Verify your email</h1>
        <p className="mut" style={{ textAlign: 'center' }}>
          We sent a 6-digit code to
          <br />
          <b>{verifyTo}</b>
        </p>
        <form onSubmit={submitOtp} noValidate>
          <label htmlFor="otp">Verification code</label>
          <input
            id="otp"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder="000000"
            value={otp}
            onChange={e => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
          />
          {otpOk && !otpMsg && <p className="fok">{otpOk}</p>}
          {otpMsg && (
            <p className="ferr" role="alert">
              {otpMsg}
            </p>
          )}
          <button className="btn" style={{ width: '100%' }} disabled={busy}>
            {busy ? 'Verifying…' : 'Verify email'}
          </button>
        </form>
        <div className="note">
          The code expires in 10 minutes. No email? Check the spam folder, or{' '}
          <button type="button" className="linkbtn" disabled={busy || wait > 0} onClick={resend}>
            {wait > 0 ? `send a new code in ${wait} s` : 'send a new code'}
          </button>
          .
        </div>
        <p className="mut" style={{ textAlign: 'center' }}>
          <Link to="/login">Back to log in</Link>
        </p>
      </AuthFrame>
    );
  if (pending)
    return (
      <AuthFrame
        title="Create your account in a minute."
        text="Buyers, investors and Society Heads welcome."
      >
        <img className="full" src={BASE + 'logo-full.png'} alt="Terralyt" />
        <h1 style={{ textAlign: 'center' }}>Request sent</h1>
        <div className="note">
          Society Head accounts are approved by the System Administrator before the first log in.
          You can log in as soon as your account is approved.
        </div>
        <Link className="btn" style={{ width: '100%' }} to="/login?role=head">
          Go to log in
        </Link>
      </AuthFrame>
    );
  /** Error message under field k, if any. */
  const E = ({ k }) => (err[k] ? <p className="ferr">{err[k]}</p> : null);
  return (
    <AuthFrame
      title="Create your account in a minute."
      text="Buyers, investors and Society Heads welcome."
    >
      <img className="full" src={BASE + 'logo-full.png'} alt="Terralyt" />
      <h1 style={{ textAlign: 'center' }}>Get started</h1>
      <p className="mut" style={{ textAlign: 'center' }}>
        Free for the FDA City pilot.
      </p>
      <form onSubmit={submit} noValidate>
        <label htmlFor="nm">Full name</label>
        <input id="nm" autoComplete="name" value={f.name} onChange={ch('name')} />
        <E k="name" />
        <label htmlFor="em">Email</label>
        <input id="em" type="email" autoComplete="email" value={f.email} onChange={ch('email')} />
        <E k="email" />
        <label htmlFor="pw">Password</label>
        <input
          id="pw"
          type="password"
          autoComplete="new-password"
          value={f.password}
          onChange={ch('password')}
        />
        {strength && (
          <p className={'pws ' + strength}>
            Password strength: {strength}
            {strength === 'weak' ? ' (' + passwordProblem(f.password) + ')' : ''}
          </p>
        )}
        <E k="password" />
        <label htmlFor="pw2">Confirm password</label>
        <input
          id="pw2"
          type="password"
          autoComplete="new-password"
          value={f.confirm}
          onChange={ch('confirm')}
        />
        <E k="confirm" />
        <label htmlFor="rl">I am a</label>
        <select id="rl" value={f.role} onChange={ch('role')}>
          <option value="user">End User (buyer / investor)</option>
          <option value="head">Society Head (needs approval)</option>
        </select>
        <E k="role" />
        <label className="chk">
          <input type="checkbox" checked={f.agree} onChange={ch('agree')} /> I understand that
          forecasts are model estimates, not guarantees, and plot status comes from society records.
        </label>
        <E k="agree" />
        <E k="form" />
        <button className="btn" style={{ width: '100%' }} disabled={busy}>
          {busy ? 'Creating…' : 'Create account'}
        </button>
      </form>
      {f.role === 'user' && (
        <GoogleButton
          text="signup_with"
          onDone={r =>
            r.ok ? nav(HOME[r.session.role], { replace: true }) : setErr({ form: r.msg })
          }
        />
      )}
      <p className="mut" style={{ textAlign: 'center' }}>
        Already registered? <Link to="/login">Log in</Link>
      </p>
    </AuthFrame>
  );
}
