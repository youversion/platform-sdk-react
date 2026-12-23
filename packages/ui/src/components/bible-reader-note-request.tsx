'use client';

import { useLayoutEffect, useRef, type ComponentProps, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '@/i18n';
import { cn } from '@/lib/utils';
import { getOwnShadowRoot } from '@/lib/shadow-root-host';
import { useDelayedLoading } from '@/lib/use-delayed-loading';
import { LoaderIcon } from './icons/loader';
import { Button } from './ui/button';

// Reserve the translated message's actual line count before a request fails.
export function NoteRequestError({ failed }: { failed: boolean }): ReactElement {
  const { t } = useTranslation(undefined, { i18n });
  return (
    <p
      dir="auto"
      role={failed ? 'alert' : undefined}
      aria-hidden={!failed}
      className={cn('yv:-my-2 yv:text-sm yv:text-destructive-label', !failed && 'yv:invisible')}
    >
      {t('generic.requestErrorBody')}
    </p>
  );
}

export function NoteRequestButton({
  pending,
  failed,
  disabled,
  children,
  ...props
}: ComponentProps<typeof Button> & { pending: boolean; failed: boolean }): ReactElement {
  const ref = useRef<HTMLButtonElement>(null);
  const showProgress = useDelayedLoading(pending, 150) && pending;
  const wasPending = useRef(false);
  useLayoutEffect(() => {
    const button = ref.current;
    // Disabled actions can leave focus on the page or the dialog's focus trap.
    if (wasPending.current && !pending && failed && button) {
      const active = getOwnShadowRoot(button)?.activeElement ?? button.ownerDocument.activeElement;
      if (active === button.ownerDocument.body || active === button.closest('[role="dialog"]')) {
        button.focus();
      }
    }
    wasPending.current = pending;
  }, [pending, failed]);

  return (
    <Button {...props} ref={ref} disabled={disabled || pending} aria-busy={pending}>
      <span className="yv:relative yv:inline-grid yv:place-items-center">
        <span className={showProgress ? 'yv:opacity-0' : undefined}>{children}</span>
        {showProgress && (
          <LoaderIcon
            aria-hidden="true"
            className="yv:absolute yv:size-4 yv:motion-safe:animate-spin"
          />
        )}
      </span>
    </Button>
  );
}
