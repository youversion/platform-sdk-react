export function AudioProgressRing({
  progress,
  color,
  trackColor,
}: {
  progress: number;
  color?: string;
  trackColor?: string;
}): React.ReactNode {
  const circle = {
    cx: 18,
    cy: 18,
    r: 17,
    fill: 'none',
    vectorEffect: 'non-scaling-stroke',
    strokeWidth: 2,
  } as const;
  return (
    <svg className="yv:absolute yv:inset-0 yv:size-full" viewBox="0 0 36 36" aria-hidden="true">
      <circle {...circle} stroke={trackColor ?? 'var(--yv-bible-card-audio-track)'} />
      <circle
        {...circle}
        stroke={color ?? 'var(--yv-bible-card-audio-progress)'}
        pathLength="100"
        strokeDasharray={`${progress} 100`}
        transform="rotate(-90 18 18)"
      />
    </svg>
  );
}
