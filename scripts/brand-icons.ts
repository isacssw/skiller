// `pnpm brand:icons`: renders the chosen logo (assets/brand/logo-chosen/skiller-bold-grave-nodrop.svg) into the app
// icon files. Headless Chromium draws the SVG, so the PNGs match the browser rendering of the source exactly.
//
//   assets/brand/icon.png    1024×1024, the Dock and window icon (app/main/index.ts) and electron-builder's source
//   assets/brand/icon.icns   the macOS app icon, from an iconset of every size macOS asks for (iconutil)
//   assets/brand/icons/      the Linux app icon, one <size>x<size>.png per size a desktop asks for (electron-builder
//                            `linux.icon` puts them in the AppImage's hicolor theme)
//
// Skiller has no menu-bar (tray) icon, so there is no monochrome template. Rerun after changing the SVG.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = fileURLToPath(new URL('..', import.meta.url));
const brand = join(root, 'assets/brand');
const svg = readFileSync(join(brand, 'logo-chosen/skiller-bold-grave-nodrop.svg'), 'utf8');

/** iconset file name → pixel size (Apple's naming: `icon_<points>x<points>[@2x].png`). */
const ICONSET: [string, number][] = [16, 32, 128, 256, 512].flatMap((pt): [string, number][] => [
  [`icon_${pt}x${pt}.png`, pt],
  [`icon_${pt}x${pt}@2x.png`, pt * 2],
]);

/** The sizes in a Linux icon theme (hicolor) a desktop picks from. */
const LINUX_SIZES = [16, 24, 32, 48, 64, 128, 256, 512];

const browser = await chromium.launch();
try {
  const render = async (size: number, to: string): Promise<void> => {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    const sized = svg.replace(/width="1024" height="1024"/, `width="${size}" height="${size}"`);
    await page.setContent(`<html><body style="margin:0;background:transparent">${sized}</body></html>`);
    await page.locator('svg').screenshot({ path: to, omitBackground: true });
    await page.close();
  };
  await render(1024, join(brand, 'icon.png'));
  const work = mkdtempSync(join(tmpdir(), 'skiller-icons-'));
  const iconset = join(work, 'icon.iconset');
  mkdirSync(iconset);
  for (const [name, size] of ICONSET) await render(size, join(iconset, name));
  execFileSync('iconutil', ['-c', 'icns', iconset, '-o', join(brand, 'icon.icns')]);
  rmSync(work, { recursive: true, force: true });
  mkdirSync(join(brand, 'icons'), { recursive: true });
  for (const size of LINUX_SIZES) await render(size, join(brand, 'icons', `${size}x${size}.png`));
  console.log('wrote assets/brand/icon.png, assets/brand/icon.icns and assets/brand/icons/*.png');
} finally {
  await browser.close();
}
