import { useId, useState, type ReactNode } from 'react';
import { YouVersionAuthButton, useYVAuth } from '@youversion/platform-react-ui';
import { ChevronRight, LoaderCircle, UserRound } from 'lucide-react';
import { DestinationPage } from '@/components/destination-page';
import { ModeToggle } from '@/components/mode-toggle';
import { useTheme } from '@/components/use-theme';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export function ProfilePage() {
  const { auth, userInfo, signOut } = useYVAuth();

  return (
    <DestinationPage title="Profile" wide>
      <span role="status" className="sr-only">
        {!auth.isAuthenticated && auth.isLoading && 'Checking sign-in'}
      </span>
      {auth.isAuthenticated ? (
        <div className="flex flex-col items-start gap-8 md:flex-row">
          <section
            aria-label="Account"
            className="flex w-full flex-col items-center gap-4 rounded-3xl bg-muted p-8 md:w-90 md:shrink-0"
          >
            <Avatar src={userInfo?.avatarUrl?.toString() ?? null} />
            <div className="flex w-full flex-col items-center gap-0.5 text-center">
              <p className="text-xl/tight font-medium break-words">
                {userInfo?.name ?? 'Signed in'}
              </p>
              {userInfo?.email ? (
                <p className="text-caption/tight break-all text-muted-foreground">
                  {userInfo.email}
                </p>
              ) : null}
            </div>
            <Button
              variant="outline"
              className="h-16 w-full rounded-full bg-transparent text-xl font-bold"
              onClick={signOut}
            >
              Sign out
            </Button>
          </section>
          <section
            aria-labelledby="profile-settings"
            className="flex w-full min-w-0 flex-col gap-4"
          >
            <h2 id="profile-settings" className="text-xl/tight font-medium">
              Settings
            </h2>
            <ul className="flex flex-col rounded-2xl border py-2">
              <SettingsRow label="Account">
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2 text-sm">
                  <dt className="text-muted-foreground">Name</dt>
                  <dd className="break-words">{userInfo?.name ?? '—'}</dd>
                  <dt className="text-muted-foreground">Email</dt>
                  <dd className="break-all">{userInfo?.email ?? '—'}</dd>
                  <dt className="text-muted-foreground">YouVersion ID</dt>
                  <dd className="break-all">{userInfo?.userId ?? '—'}</dd>
                </dl>
              </SettingsRow>
              <SettingsRow label="Settings">
                <AppearancePicker />
              </SettingsRow>
            </ul>
          </section>
        </div>
      ) : auth.isLoading ? (
        <div className="flex flex-1 justify-center py-16">
          <LoaderCircle className="size-6 animate-spin text-muted-foreground" aria-hidden="true" />
        </div>
      ) : (
        <>
          <div className="flex flex-1 items-center justify-center py-8">
            <section className="flex w-full max-w-120 flex-col items-center gap-5 rounded-3xl bg-muted px-6 py-10 text-center sm:p-12">
              <Avatar src={null} />
              <div className="space-y-2">
                <h2 className="text-2xl font-bold tracking-tight">Your profile</h2>
                <p className="text-base/6 text-balance text-muted-foreground">
                  Sign in with your YouVersion account to see your profile here.
                </p>
              </div>
              <YouVersionAuthButton
                size="short"
                className="yv:w-full"
                scopes={['profile', 'email']}
                onAuthError={(err) => console.error('Auth error:', err)}
              />
            </section>
          </div>
          <section className="flex flex-col items-start gap-3 md:hidden">
            <h2 className="text-sm font-medium">Appearance</h2>
            <ModeToggle />
          </section>
        </>
      )}
    </DestinationPage>
  );
}

function Avatar({ src }: { src: string | null }) {
  const [failed, setFailed] = useState(false);
  if (src && !failed) {
    return (
      <img
        src={src}
        alt=""
        onError={() => setFailed(true)}
        className="size-24 rounded-full bg-background object-cover"
      />
    );
  }
  return (
    <div className="grid size-24 place-items-center rounded-full bg-background">
      <UserRound className="size-11" aria-hidden="true" />
    </div>
  );
}

function SettingsRow({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
        className="flex h-12 w-full items-center px-6 text-start text-base outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <span className="flex-1">{label}</span>
        <ChevronRight
          className={cn(
            'size-6 transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none',
            open && 'rotate-90',
          )}
          aria-hidden="true"
        />
      </button>
      <div id={panelId} hidden={!open} className="px-6 pt-1 pb-4">
        {children}
      </div>
    </li>
  );
}

const themes = [
  ['light', 'Light'],
  ['dark', 'Dark'],
  ['system', 'System'],
] as const;

function AppearancePicker() {
  const { theme, setTheme } = useTheme();
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-2 text-sm text-muted-foreground">Appearance</legend>
      <div className="flex flex-wrap gap-2">
        {themes.map(([value, label]) => (
          <label
            key={value}
            className="cursor-pointer rounded-full border px-4 py-2 text-sm has-checked:border-foreground has-checked:bg-foreground has-checked:text-background has-focus-visible:ring-2 has-focus-visible:ring-ring"
          >
            <input
              type="radio"
              name="profile-theme"
              value={value}
              checked={theme === value}
              onChange={() => setTheme(value)}
              className="sr-only"
            />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
