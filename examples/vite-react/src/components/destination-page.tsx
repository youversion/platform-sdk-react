import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export function DestinationPage({
  title,
  children,
  wide = false,
  hideTitle = false,
}: {
  title: string;
  children: ReactNode;
  wide?: boolean;
  /** Detail screens render their own `h1` below a back link. */
  hideTitle?: boolean;
}) {
  return (
    <div
      className={cn(
        'mx-auto flex w-full flex-col gap-4 px-4 pt-[max(1.5rem,env(safe-area-inset-top))] pb-6 sm:px-8 md:pt-10',
        wide ? 'min-h-full max-w-340 md:gap-7 lg:px-14 md:pb-10' : 'max-w-xl',
      )}
    >
      {hideTitle ? null : (
        <h1 className="mb-1 text-page-title/10 font-bold tracking-tight">{title}</h1>
      )}
      {children}
    </div>
  );
}
