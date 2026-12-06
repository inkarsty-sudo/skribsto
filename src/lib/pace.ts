/** Session-pace math and the inspector's sparkline path — pure. */

export interface PaceSample {
  /** Epoch milliseconds. */
  t: number;
  /** Cumulative session words at that moment. */
  w: number;
}

/**
 * Words per minute over the trailing window, from cumulative samples:
 * the word gain since the oldest sample inside the window, divided by
 * the elapsed minutes. Zero when there is nothing to compare.
 */
export function rollingWpm(
  samples: readonly PaceSample[],
  now: number,
  windowMs = 120_000,
): number {
  if (samples.length < 2) return 0;
  const end = samples[samples.length - 1];
  // Baseline: the oldest sample still inside the window; when every
  // sample predates it, fall back to the series start.
  let start = samples[0];
  for (const sample of samples) {
    if (sample.t >= now - windowMs) {
      start = sample;
      break;
    }
  }
  const minutes = (end.t - start.t) / 60_000;
  if (minutes <= 0) return 0;
  return Math.max(0, ((end.w - start.w) / minutes) * 1);
}

/**
 * An SVG polyline path for the cumulative curve, scaled into a
 * width × height box with a 1px inset. A flat or single-sample series
 * draws a centered hairline instead of dividing by zero.
 */
export function sparklinePath(
  samples: readonly PaceSample[],
  width: number,
  height: number,
): string {
  if (samples.length === 0) return "";
  if (samples.length === 1) {
    return `M0 ${height / 2} L${width} ${height / 2}`;
  }
  const times = samples.map((s) => s.t);
  const words = samples.map((s) => s.w);
  const minT = Math.min(...times);
  const maxT = Math.max(...times);
  const minW = Math.min(...words);
  const maxW = Math.max(...words);
  const spanT = maxT - minT || 1;
  const spanW = maxW - minW;
  const points = samples.map((s, i) => {
    const x = ((s.t - minT) / spanT) * width;
    // Inset by 1px so the stroke never clips against the viewBox edge.
    const y =
      spanW === 0
        ? height / 2
        : height - 1 - ((s.w - minW) / spanW) * (height - 2);
    return `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
  });
  return points.join(" ");
}
