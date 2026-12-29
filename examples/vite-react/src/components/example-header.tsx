import type { ReactNode } from 'react';
import { ChevronLeft } from 'lucide-react';
import { formatHash } from '@/routes';

/** Example page header from the Figma frames: breadcrumb, title row, optional tabs. */
export function ExampleHeader({
  title,
  actions,
  children,
}: {
  title: string;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-3">
      <a
        href={formatHash({ destination: 'examples', exampleId: null })}
        className="inline-flex items-center gap-0.5 self-start text-caption hover:underline"
      >
        <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden="true" />
        Examples
      </a>
      <div className="flex flex-wrap items-center gap-4">
        <h1 className="flex-1 text-page-title/8 font-bold tracking-tight">{title}</h1>
        {actions}
      </div>
      {children}
    </header>
  );
}

export function ExamplePage({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto flex min-h-full w-full max-w-340 flex-col gap-7 px-4 pt-[max(1.5rem,env(safe-area-inset-top))] pb-6 sm:px-8 md:pt-10 md:pb-10 lg:px-14">
      {children}
    </div>
  );
}
