/**
 * api.js: requests to the Terralyt backend (FastAPI, backend/).
 *
 * The backend is used only when VITE_API_URL is set at build time (for local work put
 * VITE_API_URL=http://127.0.0.1:8000 in .env.local). Without it, as on GitHub Pages today, accounts
 * stay in the browser (lib/auth.js) and no request is made.
 */
import { set } from './store.js';

/** Address of the backend, without a trailing slash; empty when there is none. */
export const API_BASE_URL = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
/** True when the site talks to the backend. */
export const API_ON = !!API_BASE_URL;
/** localStorage key of the JWT access token. */
export const TOKEN_KEY = 'teralyt_access_token';

/**
 * JSON request to the backend with the access token, if any. Returns the parsed body; throws an
 * Error with the server's message when the request fails. A refused token (expired or invalid)
 * logs the user out.
 */
export async function apiRequest(path, options = {}) {
  if (!API_ON) throw new Error('The backend is not connected.');
  const token = localStorage.getItem(TOKEN_KEY);
  const headers = { 'Content-Type': 'application/json', ...options.headers };
  if (token) headers.Authorization = `Bearer ${token}`;
  let response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, { ...options, headers });
  } catch {
    throw new Error('Cannot reach the Terralyt server. Check your connection and try again.');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401 && token) {
      localStorage.removeItem(TOKEN_KEY);
      set('session', null);
    }
    const detail = data && data.detail;
    // FastAPI validation errors come as a list of { msg }
    const msg = Array.isArray(detail) ? detail.map(d => d.msg).join(' ') : detail;
    throw new Error(msg || `Request failed with status ${response.status}`);
  }
  return data;
}
