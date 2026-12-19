// Spec 009: the public facts the tool ships. A client_id is public by design (PKCE, device flow): there is no secret here and
// there must never be one. These are Vallarian's two shared apps, registered on 2026-12-19 (T-941): the Linear OAuth app
// "Speckter by Vallarian" (Vallaryn workspace) and the GitHub App "Speckter by Vallarian" (App ID 6299856, device flow on).
// A team can still point connectors.linear.client_id / connectors.github.client_id at its own app (FR-930, FR-950).
export const LINEAR_CLIENT_ID = 'abc4d0f94b46ff98df80b0dcb62557b6';
export const GITHUB_CLIENT_ID = 'Iv23li6fRMowYjrflxpc';

// The loopback port is registered once, in the shared Linear app's redirect address, for every team: fixed here, not a team setting.
export const LINEAR_LOOPBACK_PORT = 47231;
export const LINEAR_CALLBACK_PATH = '/oauth/linear/callback';

export const LINEAR_ENDPOINTS = Object.freeze({
  authorize: 'https://linear.app/oauth/authorize',
  token: 'https://api.linear.app/oauth/token',
  revoke: 'https://api.linear.app/oauth/revoke',
  graphql: 'https://api.linear.app/graphql',
});
export const GITHUB_ENDPOINTS = Object.freeze({
  authorize: 'https://github.com/login/oauth/authorize', // spec 013 FR-1279: the web redirect for the hosted dashboard
  device: 'https://github.com/login/device/code',
  token: 'https://github.com/login/oauth/access_token',
  api: 'https://api.github.com',
});

// FR-932: exactly these two Linear scopes, no others (no write, no admin). A test fails if this list changes.
export const LINEAR_SCOPES = Object.freeze(['read', 'issues:create']);

// Lifetimes the services document (FR-937, FR-954).
export const LINEAR_REFRESH_TOKEN_DAYS = 30; // Linear: each refresh token lasts 30 days from issuance
export const GITHUB_ACCESS_HOURS = 8; // GitHub App user tokens
export const GITHUB_REFRESH_MONTHS = 6;

export const STATE_TTL_MS = 10 * 60 * 1000; // FR-931: a state expires in ten minutes
