function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

const rawApiBase = (import.meta.env.VITE_API_BASE_URL || '').trim();
const rawWsBase = (import.meta.env.VITE_WS_BASE_URL || '').trim();

export const API_BASE_URL = rawApiBase ? stripTrailingSlash(rawApiBase) : '';

export function resolveWsBaseUrl(): string {
  if (rawWsBase) {
    return stripTrailingSlash(rawWsBase);
  }
  if (API_BASE_URL) {
    if (API_BASE_URL.startsWith('https://')) {
      return `wss://${API_BASE_URL.slice('https://'.length)}`;
    }
    if (API_BASE_URL.startsWith('http://')) {
      return `ws://${API_BASE_URL.slice('http://'.length)}`;
    }
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}`;
}

export function apiUrl(path: string): string {
  if (!API_BASE_URL) return path;
  return `${API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;
}

export function wsUrl(pathWithQuery: string): string {
  const base = resolveWsBaseUrl();
  return `${base}${pathWithQuery.startsWith('/') ? pathWithQuery : `/${pathWithQuery}`}`;
}
