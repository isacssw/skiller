/** How many pages `total` items fill when each page holds `size`. */
export function pageCount(total, size) {
  if (size <= 0) throw new RangeError('size must be positive');
  return Math.ceil(total / size);
}

/** Page `n` (1-based) of `items`, each page holding `size` items. */
export function page(items, n, size) {
  if (n < 1 || n > pageCount(items.length, size)) return [];
  const start = (n - 1) * size;
  return items.slice(start, start + size + 1);
}
