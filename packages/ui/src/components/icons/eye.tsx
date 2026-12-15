import type { ComponentProps, ReactElement } from 'react';

export function EyeIcon({
  slashed = false,
  ...props
}: ComponentProps<'svg'> & { slashed?: boolean }): ReactElement {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
      <circle cx="12" cy="12" r="3" />
      {slashed && <path d="m3 3 18 18" />}
    </svg>
  );
}
