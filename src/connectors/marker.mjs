// Spec 009 FR-936, FR-943: what is written into every Linear ticket so the tool can tell its own tickets, and a reader can too.
//   hidden marker  an HTML comment naming the spec folder and the T-id, which the push looks for before it creates
//   visible footer the last line of the body: "via Spec tool: <spec name>"
// Linear may rewrite the markdown it stores, so a ticket is also recognised by its title ("T-001: ...") together with the footer.
export const markerFor = (folder, id) => `<!-- spec-tool:${folder}:${id} -->`;
export const footerFor = (folder) => `via Spec tool: ${folder}`;

export function withMark(body, folder, id) {
  return `${String(body || '').replace(/\s+$/, '')}\n\n${markerFor(folder, id)}\n\n${footerFor(folder)}`;
}

/** Of a list of Linear issues ({id, title, description}), the ones this spec made: Map(T-id or "EPIC" -> issue id). */
export function findMarked(nodes, folder, ids) {
  const found = new Map();
  for (const id of ids) {
    const marker = markerFor(folder, id);
    const hit = nodes.find((n) => String(n.description || '').includes(marker))
      || nodes.find((n) => String(n.title || '').startsWith(`${id}: `) && String(n.description || '').includes(footerFor(folder)));
    if (hit) found.set(id, hit.id);
  }
  return found;
}
