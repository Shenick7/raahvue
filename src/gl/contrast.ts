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
  const iqr = quantile(0.75) - quantile(0.25);
  const center = (hi + lo) / 2;
  // Night-fog road bands centre near 0.15; gating on a bright centre
  // disabled the stretch exactly when it was needed (real-video test
  // 24 Dec 2026). Weight by span only, cap gain to protect noise.
  // Daylight fog over dark asphalt can span 0.7+ while the fog core
  // itself stays compressed, so also stretch a narrow interquartile range.
  const weight = Math.min(1, Math.max(span, iqr) / 0.05);
  const narrow = Math.max(0, Math.min(2.2, 0.62 / Math.max(span, 0.01) - 1));
  const core = Math.max(0, Math.min(1.35, 0.22 / Math.max(iqr, 0.015) - 1));
  return [center, 1 + weight * Math.max(narrow, core)];
}
