// Talks to the Apps Script back end. Every call is a POST with a text/plain body,
// which Apps Script accepts from another site without a pre-flight request.
import { API_URL } from './config.js';

export class RemoteError extends Error {
  constructor(code, message) { super(message); this.code = code; this.status = code === 'AUTH' ? 401 : code === 'OFFLINE' ? 0 : 400; }
}

const TOKEN_KEY = 'vj.token';
export const getToken = () => { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; } };
export const setToken = (t) => { try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch { /* private mode */ } };

export const isConfigured = () => /^https:\/\/script\.google\.com\/macros\/s\/.+\/exec$/.test(API_URL) || API_URL.startsWith('/') || API_URL.startsWith('http://localhost');

const authLost = new Set();
export const onAuthLost = (fn) => authLost.add(fn);

export async function remote(action, payload = {}) {
  if (!isConfigured()) throw new RemoteError('NOT_CONFIGURED', 'The app is not connected to its Apps Script back end yet (js/config.js).');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90000);
  let res;
  try {
    res = await fetch(API_URL, {
      method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, token: getToken(), payload }),
      signal: controller.signal, redirect: 'follow', cache: 'no-store',
    });
  } catch {
    throw new RemoteError('OFFLINE', navigator.onLine === false ? 'You’re offline.' : 'Couldn’t reach Google. Check your connection.');
  } finally { clearTimeout(timer); }
  if (!res.ok) throw new RemoteError('SERVER', `Google replied with an error (${res.status}).`);
  let body;
  try { body = await res.json(); } catch { throw new RemoteError('SERVER', 'Unexpected reply. Check the Web app is deployed with access “Anyone”.'); }
  if (!body.ok) {
    const e = body.error || {};
    if (e.code === 'AUTH') authLost.forEach((f) => f());
    throw new RemoteError(e.code || 'SERVER', e.message || 'Something went wrong.');
  }
  return body.data;
}

/** A friendly name for this device. */
export function deviceLabel() {
  const ua = navigator.userAgent;
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const device = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'iPad'
    : /Android/.test(ua) ? 'Android' : /Macintosh/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows PC' : 'Computer';
  const browser = /Edg\//.test(ua) ? 'Edge' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /FxiOS|Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return standalone ? `${device} · home screen app` : `${device} · ${browser}`;
}
