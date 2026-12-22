import type { ComponentProps, ReactElement } from 'react';

export function PreviousChapterIcon(props: ComponentProps<'svg'>): ReactElement {
  return (
    <svg
      width="24.2"
      height="22"
      viewBox="0 0 24.2 22"
      aria-hidden="true"
      fill="currentColor"
      {...props}
    >
      <rect y="2.1291" width="4.4" height="17.7419" rx="1.5" />
      <path d="M7.64634 12.233C6.78533 11.6365 6.78533 10.3635 7.64634 9.76701L17.2624 3.10479C18.2572 2.41557 19.6167 3.12755 19.6167 4.33778L19.6167 17.6622C19.6167 18.8724 18.2572 19.5844 17.2624 18.8952L7.64634 12.233Z" />
    </svg>
  );
}
