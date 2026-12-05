/**
 * api.js: requests to the Terralyt backend (FastAPI, backend/).
 *
 * The backend is used only when VITE_API_URL is set at build time (for local work put
 * VITE_API_URL=http://localhost:8000 in .env.local). Without it, as on GitHub Pages today, accounts
 * stay in the browser (lib/auth.js) and no request is made.
 *
 * Tokens: the short access token is kept only in memory (page scripts injected by an attacker cannot
 * find it in localStorage); the refresh token is an httpOnly cookie the browser sends to /auth only.
 * When a request is refused because the access token is missing or expired, the page gets a new one
 * from /auth/refresh and tries once more; when that fails the user is logged out.
 */
import { set } from './store.js';

/** Address of the backend, without a trailing slash; empty when there is none. */
export const API_BASE_URL = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
/** True when the site talks to the backend. */
export const API_ON = !!API_BASE_URL;

let accessToken = '';
let refreshing = null;

/** Keep the access token from a log in or refresh answer (memory only). */
export function setAccessToken(token) {
  accessToken = token || '';
}

/** Error with the server's message and the HTTP status. */
function apiError(data, status) {
  const detail = data && data.detail;
  // FastAPI validation errors come as a list of { msg }
  const msg = Array.isArray(detail)
    ? detail.map(d => String(d.msg).replace(/^Value error, /, '')).join(' ')
    : detail;
  const e = new Error(msg || `Request failed with status ${status}`);
  e.status = status;
  return e;
}

/** One fetch to the backend; returns { response, data }. */
async function send(path, options) {
  const headers = { 'Content-Type': 'application/json', ...options.headers };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  let response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...options,
      headers,
      credentials: 'include'
    });
  } catch {
    throw new Error('Cannot reach the Terralyt server. Check your connection and try again.');
  }
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  return { response, data };
}

/** Wait ms milliseconds. */
const pause = ms => new Promise(r => setTimeout(r, ms));

/**
 * Get a new access token with the refresh cookie (one request at a time). Returns the refresh
 * answer ({ access_token, user, ... }) or null when the session has ended.
 */
export function refreshSession() {
  if (!API_ON) return Promise.resolve(null);
  if (!refreshing)
    refreshing = (async () => {
      for (let attempt = 0; attempt < 2; attempt++) {
        const { response, data } = await send('/auth/refresh', { method: 'POST' });
        if (response.ok) {
          setAccessToken(data.access_token);
          return data;
        }
        // 409: another tab refreshed at the same moment; its new cookie is ours too
        if (response.status !== 409) break;
        await pause(400);
      }
      return null;
    })()
      .catch(() => null)
      .finally(() => {
        refreshing = null;
      });
  return refreshing;
}

/** The session has ended on the server: log out here too. */
function endSession() {
  setAccessToken('');
  set('session', null);
}

/**
 * JSON request to the backend with the access token. Returns the parsed body; throws an Error (with
 * .status) carrying the server's message when the request fails.
 */
export async function apiRequest(path, options = {}) {
  if (!API_ON) throw new Error('The backend is not connected.');
  let { response, data } = await send(path, options);
  // a refused token on a protected route: refresh once and try again
  if (response.status === 401 && !path.startsWith('/auth/')) {
    if (await refreshSession()) ({ response, data } = await send(path, options));
    else endSession();
  }
  if (!response.ok) throw apiError(data, response.status);
  return data;
}
