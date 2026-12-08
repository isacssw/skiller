// Loaded with `node --import` (NODE_OPTIONS) into every Node process a recorded drive starts: the control CLI, the
// team server and the second Mac. It gives node:os the neutral account in VERIFY_PERSONA, so a device name, an
// approver or a reviewer never carries the real user or machine name. The app's own main process gets the same
// patch from control-skiller.mjs after each launch.
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';

const persona = (() => { try { return JSON.parse(process.env.VERIFY_PERSONA ?? ''); } catch { return null; } })();
if (persona) {
  const real = os.userInfo.bind(os);
  os.userInfo = (opts) => ({ ...real(opts), username: persona.username, homedir: persona.homedir });
  os.hostname = () => persona.hostname;
  syncBuiltinESMExports();
}
