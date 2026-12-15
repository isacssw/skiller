import 'react';

// A style may set CSS custom properties (`--d`, `--count`, a theme's `--color-…`), which styles.css reads for motion
// and colour. Typed here once so no style needs a cast.
declare module 'react' {
  interface CSSProperties { [name: `--${string}`]: string | number | undefined }
}
