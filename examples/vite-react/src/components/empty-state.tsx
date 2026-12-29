import { useSyncExternalStore, type ReactNode } from 'react';
import { CircleAlert, RotateCw, WifiOff } from 'lucide-react';
import { cn } from '@/lib/utils';

const pill =
  'flex h-10 items-center gap-2 rounded-full px-5 text-sm font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&_svg]:size-4';
/** Primary action in an empty state, such as Try again. */
export const primaryPill = `${pill} bg-foreground text-background hover:bg-foreground/85`;
/** Secondary action in an empty state, such as Clear search or a back link. */
export const outlinePill = `${pill} border bg-background hover:bg-accent`;

/** Centered panel for empty, error, and not-found states: icon, title, description, action. */
export function EmptyState({
  role = 'status',
  icon,
  title,
  description,
  action,
  className = '',
}: {
  role?: 'alert' | 'status';
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      role={role}
      className={cn(
        'flex flex-col items-center justify-center gap-5 px-6 py-12 text-center',
        className,
      )}
    >
      <span className="grid size-16 place-items-center rounded-full bg-muted text-muted-foreground [&_svg]:size-7">
        {icon}
      </span>
      <div className="flex max-w-80 flex-col gap-1.5">
        <p className="text-lg/tight font-bold text-balance">{title}</p>
        <p className="text-sm/5 text-balance text-muted-foreground">{description}</p>
      </div>
      {action}
    </div>
  );
}

function subscribeOnline(update: () => void) {
  window.addEventListener('online', update);
  window.addEventListener('offline', update);
  return () => {
    window.removeEventListener('online', update);
    window.removeEventListener('offline', update);
  };
}

function useOnline(): boolean {
  return useSyncExternalStore(subscribeOnline, () => navigator.onLine);
}

/** A failed load, such as "Couldn't load images", with an offline variant and Try again. */
export function ErrorState({
  subject,
  offlineHint,
  retry,
  className,
}: {
  subject: string;
  offlineHint: string;
  retry: () => void;
  className?: string;
}) {
  const online = useOnline();
  return (
    <EmptyState
      role="alert"
      className={className}
      icon={online ? <CircleAlert aria-hidden="true" /> : <WifiOff aria-hidden="true" />}
      title={online ? `Couldn't load ${subject}` : "You're offline"}
      description={
        online
          ? "The YouVersion API didn't respond. Check your connection or try again."
          : `Reconnect to the internet to ${offlineHint}.`
      }
      action={
        <button type="button" onClick={retry} className={primaryPill}>
          <RotateCw aria-hidden="true" />
          Try again
        </button>
      }
    />
  );
}
