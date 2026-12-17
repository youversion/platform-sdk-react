import type { ComponentProps, ReactElement } from 'react';

export function PauseIcon(props: ComponentProps<'svg'>): ReactElement {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" fill="currentColor" {...props}>
      <rect x="3.5" y="2.5" width="3" height="11" rx="1" />
      <rect x="9.5" y="2.5" width="3" height="11" rx="1" />
    </svg>
  );
}
