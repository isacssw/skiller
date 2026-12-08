// A team server that speaks another protocol version, for the version-mismatch check in journeys/team-evals.mjs:
// the same server code on the same home and port, reporting `<protocol>` as both its current and its oldest version.
//
//   node server-at.mjs <home> <port> <protocol>
//
// Runs with HOME set to <home> (inside the run folder) and stops on SIGTERM.
import { startServer } from '../../../../src/server/index.ts';

const [home, port, protocol] = process.argv.slice(2);
if (!home || process.env.HOME !== home) throw new Error('server-at.mjs runs with HOME set to the home it is given');
const v = Number(protocol);
const server = await startServer({ home, port: Number(port), protocol: { current: v, min: v } });
console.log(`team server on 127.0.0.1:${server.gateway.port}, speaking team protocol ${v}`);
process.on('SIGTERM', () => { void server.close().then(() => process.exit(0)); });
