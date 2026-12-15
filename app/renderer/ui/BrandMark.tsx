import icon from '../../../assets/brand/icons/128x128.png';

/** The tile's place in the icon (assets/brand/logo-chosen): x and y 100 to 924 of 1024. */
const TILE = 824 / 1024;
const INSET = 100 / 824;

/**
 * The 128 px app icon (assets/brand/icons/128x128.png, from `pnpm brand:icons`), cropped to its black tile and given a
 * hairline outline, since a black tile on the black sidebar would otherwise vanish and leave a small floating knife.
 */
export function BrandMark({ size = 40 }: { size?: number }) {
  return (
    <div className="shrink-0 overflow-hidden rounded-[22%] border border-line bg-black" style={{ width: size, height: size }}>
      <img src={icon} alt="Skiller" draggable={false} style={{ width: size / TILE, maxWidth: 'none', margin: -size * INSET }} />
    </div>
  );
}
