// Reads a pull request's merge state and its commits' `Task: T-###` trailers from
// GitHub (spec 003, FR-205). Used for both trackers: Jira closes the same task ids.

import { createClient } from './http.mjs';

const TRAILER_RE = /^[ \t]*Task:[ \t]*(T-\d+)[ \t]*$/gm;

/** Every `Task: T-###` trailer line in a commit message, in order, de-duplicated. */
export function parseTrailers(message) {
  return [...new Set([...String(message ?? '').matchAll(TRAILER_RE)].map((m) => m[1]))];
}

export function createPrSource({ baseUrl = 'https://api.github.com', token, repo, perPage = 100, fetchImpl }) {
  const request = createClient({
    baseUrl,
    fetchImpl,
    headers: { authorization: `Bearer ${token}`, 'x-github-api-version': '2022-11-28', 'user-agent': 'spec-driven-delivery-issue-sync' },
  });
  return {
    /** @returns {{merged: boolean, taskIds: string[]}} */
    async taskIdsForPr(pr) {
      const { data } = await request('GET', `/repos/${repo}/pulls/${pr}`);
      if (!data.merged) return { merged: false, taskIds: [] };
      const ids = new Set();
      for (let page = 1; ; page++) {
        const { data: commits } = await request('GET', `/repos/${repo}/pulls/${pr}/commits?per_page=${perPage}&page=${page}`);
        for (const c of commits) for (const id of parseTrailers(c.commit?.message)) ids.add(id);
        if (commits.length < perPage) break;
      }
      return { merged: true, taskIds: [...ids].sort() };
    },
  };
}
