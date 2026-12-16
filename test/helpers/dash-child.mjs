// Child for the socket-activation test: starts the dashboard with the env it inherited and reports port + token.
import { startDashboard } from '../../src/dashboard/server.mjs';
const [root, specDir] = process.argv.slice(2);
const d = await startDashboard({ root, specDir, as: 'Eric', config: {}, env: process.env, model: null });
console.log(JSON.stringify({ port: d.port, token: d.token }));
process.on('message', async () => { await d.close(); process.exit(0); });
setInterval(() => {}, 1000);
