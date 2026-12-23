// Use the central luminance range to expand real detail in washed-out frames.
// Bound the gain to avoid amplifying sensor noise in nearly uniform images.
export function contrastWindow(hist: Uint32Array): [number, number] {
  const count = hist.reduce((sum, n) => sum + n, 0);
  if (!count) return [0.5, 1];
  const quantile = (q: number) => {
    let left = count * q;
    for (let i = 0; i < hist.length; i++) {
      left -= hist[i];
      if (left <= 0) return (i + 0.5) / hist.length;
    }
    return 1;
  };
  const lo = quantile(0.04);
  const hi = quantile(0.96);
  const span = hi - lo;
  const center = (hi + lo) / 2;
  const weight = Math.min(1, span / 0.06) * Math.min(1, Math.max(0, (center - 0.2) / 0.28));
  return [center, 1 + weight * Math.max(0, Math.min(2.6, 0.72 / Math.max(span, 0.01) - 1))];
}
