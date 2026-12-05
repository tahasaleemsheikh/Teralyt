/**
 * auth.js: accounts and sessions.
 *
 * Three roles from the use case diagram: End User, Society Head, System Administrator. Society Head
 * accounts wait for an administrator's approval; administrators cannot sign up.
 *
 * Two modes, same functions for the pages:
 * - Backend (the site is built with VITE_API_URL, see lib/api.js): the FastAPI server in backend/
 *   keeps the accounts. Sign up sends a 6-digit code by email; passwords are hashed on the server;
 *   five wrong passwords lock an account for five minutes; Google sign-in; forgotten passwords are
 *   reset with an emailed code; a short access token in memory and a refresh cookie keep the user
 *   logged in for up to 7 days. The administrator's account list and activity log come from the
 *   server (syncUsers).
 * - Browser only (GitHub Pages today): accounts are kept in this browser with a SHA-256 hash of the
 *   password, the same lock and approval rules, and the three demo accounts. Not secure: anyone can
 *   edit localStorage. For demonstration only.
 */
import { get, set, update, useStored, now, audit } from './store.js';
import { apiRequest, API_ON, setAccessToken, refreshSession } from './api.js';

export { API_ON };
/** Google OAuth client ID (VITE_GOOGLE_CLIENT_ID); Google sign-in needs it and the backend. */
export const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID || '';
/** True when the Google sign-in button is shown. */
export const GOOGLE_ON = API_ON && !!GOOGLE_CLIENT_ID;

export const ROLES = { user: 'End User', head: 'Society Head', admin: 'System Administrator' };
export const HOME = { user: '/dashboard', head: '/society', admin: '/admin' };
export const DEMO_PASSWORD = 'Terralyt@2026';
const DEMO = [
  { name: 'Ali Raza', email: 'user@terralyt.pk', role: 'user' },
  { name: 'Sana Khan', email: 'head@terralyt.pk', role: 'head' },
  { name: 'System Admin', email: 'admin@terralyt.pk', role: 'admin' }
];
const MAX_TRIES = 5,
  LOCK_MS = 5 * 60 * 1000;

/** Accepted email format: something@domain.tld. */
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/**
 * What is wrong with a new password (at least 8 characters, letters and a number); empty when it is
 * fine.
 */
export function passwordProblem(pw) {
  if (pw.length < 8) return 'Use at least 8 characters.';
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return 'Use letters and at least one number.';
  return '';
}

/** One-way hash of a password, so the password itself is never stored. */
async function hash(text) {
  if (window.crypto && crypto.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('terralyt:' + text));
    return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
  }
  // not a secure context (e.g. opened over the LAN by IP): a plain 53-bit hash; the backend will replace this
  let h1 = 0xdeadbeef,
    h2 = 0x41c6ce57;
  for (const ch of 'terralyt:' + text) {
    const c = ch.charCodeAt(0);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  return 'w' + ((h2 >>> 0) * 4294967296 + (h1 >>> 0)).toString(16);
}

/** The stored accounts; on first use, create the three demo accounts. */
export async function ensureAccounts() {
  if (API_ON) return [];
  const users = get('users', null);
  if (users && users.length) return users;
  const h = await hash(DEMO_PASSWORD);
  const seeded = DEMO.map((u, i) => ({
    id: i + 1,
    ...u,
    hash: h,
    status: 'Active',
    created: now(),
    demo: true
  }));
  set('users', seeded);
  return seeded;
}

/** A backend session whose access token has expired counts as logged out. */
const live = s => (s && s.expires && Date.now() > s.expires ? null : s);
/** The logged-in user's session, or null. */
export const getSession = () => live(get('session', null));
/** React hook: the session; the page re-renders on log in and log out. */
export function useSession() {
  return live(useStored('session', null));
}
/** Log out the current user (noted in the audit trail). */
export function logout() {
  const s = getSession();
  if (s) audit(s.name, 'Logged out', ROLES[s.role]);
  if (API_ON) {
    // end the session on the server too (refresh cookie); the page does not wait for it
    apiRequest('/auth/logout', { method: 'POST' }).catch(() => {});
    setAccessToken('');
  }
  set('session', null);
}

/**
 * On page load (backend mode): check that the saved session is still open on the server and take
 * the account's current name and role from it; log out here if it has ended.
 */
export async function resumeSession() {
  if (!API_ON || !get('session', null)) return;
  const r = await refreshSession();
  if (r) saveSession(r);
  else set('session', null);
}

/**
 * Log in: checks the email, password, role, approval and the five-try lock. Returns { ok, msg |
 * session }.
 */
export async function login(email, password, role) {
  email = String(email || '')
    .trim()
    .toLowerCase();
  if (!EMAIL_RE.test(email)) return { ok: false, msg: 'Enter a valid email address.' };
  if (!password) return { ok: false, msg: 'Enter your password.' };
  if (API_ON) return apiLogin(email, password, role);
  const users = await ensureAccounts();
  const locks = get('locks', {}),
    lk = locks[email];
  if (lk && lk.until && Date.now() < lk.until) {
    return {
      ok: false,
      msg: `Too many wrong passwords. This account is locked for ${Math.ceil((lk.until - Date.now()) / 60000)} more minute(s).`
    };
  }
  const u = users.find(x => x.email === email);
  const h = await hash(password);
  if (!u || u.hash !== h) {
    const tries = (lk && lk.until && Date.now() < lk.until ? lk.tries : lk ? lk.tries : 0) + 1;
    update('locks', {}, l => ({
      ...l,
      [email]: tries >= MAX_TRIES ? { tries: 0, until: Date.now() + LOCK_MS } : { tries, until: 0 }
    }));
    if (tries >= MAX_TRIES) {
      audit(email, 'Account locked', MAX_TRIES + ' wrong passwords');
      return { ok: false, msg: 'Too many wrong passwords. The account is locked for 5 minutes.' };
    }
    return {
      ok: false,
      msg: `Email or password is not correct. ${MAX_TRIES - tries} attempt(s) left before the account locks.`
    };
  }
  if (role && u.role !== role)
    return {
      ok: false,
      msg: `This account is registered as ${ROLES[u.role]}, not ${ROLES[role]}.`
    };
  if (u.status === 'Pending')
    return {
      ok: false,
      msg: 'Your Society Head account is waiting for an administrator to approve it.'
    };
  if (u.status === 'Disabled')
    return { ok: false, msg: 'This account is disabled. Contact the administrator.' };
  update('locks', {}, l => {
    const c = { ...l };
    delete c[email];
    return c;
  });
  const session = { id: u.id, name: u.name, email: u.email, role: u.role, since: now() };
  set('session', session);
  update('users', [], l => l.map(x => (x.id === u.id ? { ...x, lastLogin: now() } : x)));
  audit(u.name, 'Logged in', ROLES[u.role]);
  return { ok: true, session };
}

/**
 * Create an End User or Society Head account. End Users are logged in at once; Society Heads wait
 * for approval.
 */
export async function signup({ name, email, password, role }) {
  name = String(name || '').trim();
  email = String(email || '')
    .trim()
    .toLowerCase();
  if (name.length < 2) return { ok: false, field: 'name', msg: 'Enter your full name.' };
  if (!EMAIL_RE.test(email))
    return { ok: false, field: 'email', msg: 'Enter a valid email address.' };
  const pp = passwordProblem(password || '');
  if (pp) return { ok: false, field: 'password', msg: pp };
  if (!['user', 'head'].includes(role))
    return { ok: false, field: 'role', msg: 'Choose End User or Society Head.' };
  if (API_ON) return apiSignup(name, email, password, role);
  const users = await ensureAccounts();
  if (users.some(u => u.email === email))
    return {
      ok: false,
      field: 'email',
      msg: 'An account with this email already exists. Log in instead.'
    };
  const u = {
    id: Math.max(0, ...users.map(x => x.id)) + 1,
    name,
    email,
    role,
    hash: await hash(password),
    status: role === 'head' ? 'Pending' : 'Active',
    created: now()
  };
  set('users', [...users, u]);
  audit(name, 'Signed up', ROLES[role] + (u.status === 'Pending' ? ' (waiting for approval)' : ''));
  if (u.status === 'Pending') return { ok: true, pending: true };
  const session = { id: u.id, name: u.name, email: u.email, role: u.role, since: now() };
  set('session', session);
  return { ok: true, session };
}

// ---- backend (API_ON) ----
/** Keep the tokens and the user from a log in or refresh answer; returns the session. */
function saveSession(r) {
  setAccessToken(r.access_token);
  const u = r.user;
  const session = {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    since: (get('session', null) || {}).since || now(),
    // the refresh cookie's lifetime; the access token is renewed as needed
    expires: Date.now() + (r.session_expires_in || r.expires_in || 1800) * 1000
  };
  set('session', session);
  return session;
}

/** Log in through the backend; the server checks the lock, verification and approval. */
async function apiLogin(email, password, role) {
  let r;
  try {
    r = await apiRequest('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password })
    });
  } catch (e) {
    return { ok: false, msg: e.message, unverified: /verify your email/i.test(e.message) };
  }
  if (role && r.user.role !== role) {
    // right password, wrong role chosen: do not keep the session
    apiRequest('/auth/logout', { method: 'POST' }).catch(() => {});
    setAccessToken('');
    return {
      ok: false,
      msg: `This account is registered as ${ROLES[r.user.role]}, not ${ROLES[role]}.`
    };
  }
  const session = saveSession(r);
  audit(session.name, 'Logged in', ROLES[session.role]);
  return { ok: true, session };
}

/** Log in (or sign up as an End User) with the ID token from the Google button. */
export async function googleLogin(credential) {
  try {
    const r = await apiRequest('/auth/google', {
      method: 'POST',
      body: JSON.stringify({ credential })
    });
    const session = saveSession(r);
    audit(session.name, 'Logged in', ROLES[session.role] + ' (Google)');
    return { ok: true, session };
  } catch (e) {
    return { ok: false, msg: e.message };
  }
}

/** Sign up through the backend: the account waits for the code sent by email. */
async function apiSignup(name, email, password, role) {
  try {
    const r = await apiRequest('/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ name, email, password, role })
    });
    return { ok: true, verify: true, email: r.email || email, role };
  } catch (e) {
    return { ok: false, field: 'form', msg: e.message };
  }
}

/** Normalised email, or '' when it is not valid. */
const cleanEmail = e => {
  e = String(e || '')
    .trim()
    .toLowerCase();
  return EMAIL_RE.test(e) ? e : '';
};

/** POST a JSON body; returns { ok, msg, data }. */
async function post(path, body) {
  try {
    const data = await apiRequest(path, { method: 'POST', body: JSON.stringify(body) });
    return { ok: true, msg: (data && data.message) || '', data };
  } catch (e) {
    return { ok: false, msg: e.message };
  }
}

/** Check the 6-digit code sent by email after signing up (backend only). */
export async function verifyEmail(email, otp) {
  otp = String(otp || '').trim();
  if (!/^\d{6}$/.test(otp)) return { ok: false, msg: 'Enter the 6-digit verification code.' };
  const r = await post('/auth/verify-email', { email: cleanEmail(email), otp });
  return r.ok ? { ...r, role: r.data.role, approval: r.data.head_approval_status } : r;
}

/** Send a new verification code (at most one a minute). */
export async function resendCode(email) {
  email = cleanEmail(email);
  if (!email) return { ok: false, msg: 'Enter a valid email address.' };
  return post('/auth/resend-code', { email });
}

/** Forgotten password, step 1: email a reset code (the answer is the same for unknown emails). */
export async function forgotPassword(email) {
  email = cleanEmail(email);
  if (!email) return { ok: false, msg: 'Enter a valid email address.' };
  return post('/auth/forgot-password', { email });
}

/** Forgotten password, step 2: the emailed code and the new password. */
export async function resetPassword(email, otp, password) {
  email = cleanEmail(email);
  if (!email) return { ok: false, msg: 'Enter a valid email address.' };
  if (!/^\d{6}$/.test(String(otp || '').trim()))
    return { ok: false, msg: 'Enter the 6-digit code from the email.' };
  const pp = passwordProblem(password || '');
  if (pp) return { ok: false, msg: pp };
  return post('/auth/reset-password', { email, otp: String(otp).trim(), new_password: password });
}

// ---- administrator: manage accounts ----
// Backend mode: the account list ('users') and the account activity ('authlog') are copies of the
// server's, refreshed by syncUsers after every change; the pages read them as before.

/** Backend mode: load the accounts and the account activity from the server. */
export async function syncUsers() {
  if (!API_ON) return;
  try {
    const [users, events] = await Promise.all([
      apiRequest('/admin/users'),
      apiRequest('/admin/auth-events?limit=300')
    ]);
    set('users', users);
    set(
      'authlog',
      events.map(e => ({ at: e.at, by: e.by, action: e.action, detail: e.detail }))
    );
  } catch (e) {
    console.warn('Could not load accounts:', e.message);
  }
}

/** Backend mode: run an administrator request, then reload the list; returns { ok, msg }. */
async function adminCall(path, method, body) {
  try {
    await apiRequest(path, { method, body: body ? JSON.stringify(body) : undefined });
    await syncUsers();
    return { ok: true };
  } catch (e) {
    return { ok: false, msg: e.message };
  }
}

/** Administrator: add an account with a temporary password. */
export async function addUser(by, { name, email, role, password }) {
  name = String(name || '').trim();
  email = String(email || '')
    .trim()
    .toLowerCase();
  if (name.length < 2) return { ok: false, msg: 'Enter the full name.' };
  if (!EMAIL_RE.test(email)) return { ok: false, msg: 'Enter a valid email address.' };
  if (!ROLES[role]) return { ok: false, msg: 'Choose a role.' };
  const pp = passwordProblem(password || '');
  if (pp) return { ok: false, msg: 'Temporary password: ' + pp };
  if (API_ON) return adminCall('/admin/users', 'POST', { name, email, role, password });
  const users = await ensureAccounts();
  if (users.some(u => u.email === email))
    return { ok: false, msg: 'An account with this email already exists.' };
  set('users', [
    ...users,
    {
      id: Math.max(0, ...users.map(x => x.id)) + 1,
      name,
      email,
      role,
      hash: await hash(password),
      status: 'Active',
      created: now()
    }
  ]);
  audit(by, 'Added user', `${name} (${ROLES[role]})`);
  return { ok: true };
}

/**
 * Administrator: change an account: { role } or { status: 'Active' | 'Disabled' | 'Rejected' }
 * (Active approves a pending Society Head or enables a disabled account). Returns { ok, msg }.
 */
export async function setUser(by, id, changes, what) {
  if (API_ON) {
    const u = get('users', []).find(x => x.id === id) || {};
    const body = {};
    if (changes.role) body.role = changes.role;
    if (changes.status === 'Disabled') body.is_active = false;
    if (changes.status === 'Rejected') body.head_approval_status = 'rejected';
    if (changes.status === 'Active') {
      if (!u.is_active) body.is_active = true;
      if (u.role === 'head' && u.head_approval_status !== 'approved')
        body.head_approval_status = 'approved';
    }
    return adminCall(`/admin/users/${id}`, 'PATCH', body);
  }
  update('users', [], l => l.map(u => (u.id === id ? { ...u, ...changes } : u)));
  const u = get('users', []).find(x => x.id === id);
  audit(by, what, u ? `${u.name} (${u.email})` : String(id));
  return { ok: true };
}

/** Administrator: give an account a new temporary password. Returns { ok, msg }. */
export async function resetUserPassword(by, id, password) {
  const pp = passwordProblem(password || '');
  if (pp) return { ok: false, msg: pp };
  if (API_ON) return adminCall(`/admin/users/${id}/password`, 'POST', { password });
  if (!(window.crypto && crypto.subtle))
    return { ok: false, msg: 'Password reset needs a secure page (localhost or https).' };
  return setUser(by, id, { hash: await hash(password) }, 'Reset password');
}

/** Administrator: delete an account. Returns { ok, msg }. */
export async function removeUser(by, id) {
  if (API_ON) return adminCall(`/admin/users/${id}`, 'DELETE');
  const u = get('users', []).find(x => x.id === id);
  update('users', [], l => l.filter(x => x.id !== id));
  audit(by, 'Removed user', u ? `${u.name} (${u.email})` : String(id));
  return { ok: true };
}
