import icon from '../../../assets/brand/icon.png';

/** The tile's place in the 1024 px icon (assets/brand/logo-chosen): x and y 100 to 924. */
const TILE = 824 / 1024;
const INSET = 100 / 824;

/**
 * The app icon (assets/brand/icon.png, from `pnpm brand:icons`), cropped to its black tile and given a hairline * outline, since a black tile on the black sidebar would otherwise vanish and leave a small floating knife.
 */
export function BrandMark({ size = 40 }: { size?: number }) {
  return (
    <div className="shrink-0 overflow-hidden rounded-[22%] border border-line bg-black" style={{ width: size, height: size }}>
      <img src={icon} alt="Skiller" draggable={false} style={{ width: size / TILE, maxWidth: 'none', margin: -size * INSET }} />
    </div>
  );
}
