import type { SkillerBridge } from '../bridge.ts';

declare global {
  interface Window { skiller: SkillerBridge }
}

export const bridge = (): SkillerBridge => window.skiller;
