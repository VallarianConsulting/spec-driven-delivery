// Spec 009 FR-933: after connecting, show the workspace name and let the person pick a team, then optionally a project of that
// team, then optionally an existing epic, and save the choice as `tracker` through the one validated edit.
import { setLinearTracker } from '../config/edit.mjs';

const list = (rows) => rows.map((r, i) => `  ${i + 1}) ${r}`).join('\n');

function choose(rows, answer, fields) {
  const a = String(answer || '').trim();
  if (!a) return null;
  if (/^\d+$/.test(a)) return rows[Number(a) - 1] || null;
  return rows.find((r) => fields.some((f) => String(r[f]).toLowerCase() === a.toLowerCase())) || null;
}

export async function pickLinearTarget({ client, ask, out, root, env = {} }) {
  const ident = await client.identity();
  out(`Linear workspace: ${ident.workspace.name}`);
  const teams = await client.teams();
  if (!teams.length) throw new Error(`no teams are visible in the Linear workspace "${ident.workspace.name}"`);
  out(`Teams:\n${list(teams.map((t) => `${t.key}  ${t.name}`))}`);
  const team = choose(teams, await ask('Team number or key: '), ['id', 'key', 'name']);
  if (!team) throw new Error('no team chosen: nothing was saved');
  const pick = { team: team.id };

  const projects = (await client.projects(team.id)).filter((p) => !['completed', 'canceled', 'cancelled'].includes(p.state));
  if (projects.length) {
    out(`Projects of ${team.key} (optional):\n${list(projects.map((p) => p.name))}`);
    const project = choose(projects, await ask('Project number, or Enter for none: '), ['id', 'name']);
    if (project) {
      pick.project = project.id;
      const asEpic = String(await ask(`Create the tickets inside project "${project.name}" with no parent ticket (the project is the epic)? [y/N] `)).trim().toLowerCase();
      if (asEpic === 'y' || asEpic === 'yes') pick.epic_kind = 'project';
    }
  }
  if (pick.epic_kind !== 'project') {
    const ref = String(await ask('An existing epic ticket to put every ticket under (id or key like ENG-12), or Enter to create a new epic each time: ')).trim();
    if (ref) {
      const e = await client.epic(ref);
      if (!e) out(`"${ref}" was not found in this workspace; no epic saved.`);
      else if (e.archivedAt) out(`${e.identifier} is archived; no epic saved.`);
      else if (!e.team || e.team.id !== team.id) out(`${e.identifier} is not in team ${team.key}; no epic saved.`);
      else pick.epic = e.identifier;
    }
  }
  setLinearTracker(root, pick, { env });
  out(`Saved to spec.config.json: tracker ${JSON.stringify({ kind: 'linear', ...pick })}`);
  return { workspace: ident.workspace, ...pick };
}
