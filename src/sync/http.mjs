// Thin fetch wrapper shared by the GitHub and Jira trackers (spec 003, FR-214).
// Any non-2xx answer throws TrackerError carrying method, path and status, unless
// the caller lists that status in `allow` (e.g. 404 for "does this label exist").

export class TrackerError extends Error {
  constructor(method, path, status, detail = '') {
    super(`${method} ${path} -> ${status}${detail ? `: ${detail}` : ''}`);
    this.name = 'TrackerError';
    this.method = method;
    this.path = path;
    this.status = status;
  }
}

export function createClient({ baseUrl, headers = {}, fetchImpl = globalThis.fetch }) {
  const root = baseUrl.replace(/\/+$/, '');
  return async function request(method, path, { body, allow = [] } = {}) {
    const res = await fetchImpl(`${root}${path}`, {
      method,
      headers: { accept: 'application/json', ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let data = null;
    if (text) {
      try { data = JSON.parse(text); } catch { data = text; }
    }
    if (!res.ok && !allow.includes(res.status)) {
      const detail = data && typeof data === 'object' ? (data.message || JSON.stringify(data.errorMessages || data.errors || data)).slice(0, 200) : '';
      // Path in the message is the request path, never the Authorization header.
      throw new TrackerError(method, path.split('?')[0], res.status, detail);
    }
    return { status: res.status, data };
  };
}
