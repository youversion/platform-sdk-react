import * as React from 'react';

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { withShadowIsolation } from '@/lib/shadow-isolation';
import { cn } from '@/lib/utils';
import { YvComponentStyles } from '@/lib/yv-styles-components';

export interface ProfileAvatarProps extends React.ComponentProps<typeof Avatar> {
  /** Full display name; initials are used as the fallback. */
  name?: string | null;
  /** Profile image URL. Fallback renders while loading or on error. */
  src?: string | null;
}

let initialSegmenter: Intl.Segmenter | undefined;

function getInitial(word = ''): string {
  if (!word) return '';
  if (Intl.Segmenter === undefined) return Array.from(word)[0] ?? '';
  initialSegmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  return initialSegmenter.segment(word).containing(0)?.segment ?? '';
}

/** "Cam Anderson" → "CA", "Cher" → "C". */
function getInitials(name?: string | null): string {
  const words = name?.trim().split(/\s+/) ?? [];
  const first = getInitial(words[0]);
  const last = words.length > 1 ? getInitial(words[words.length - 1]) : '';
  return (first + last).toUpperCase();
}

/**
 * Profile avatar: shows the user's image when available, otherwise their
 * initials ("CA" or "C") inside a bordered circle (YPE-3648).
 */
const ProfileAvatarImplementation = React.forwardRef<
  React.ComponentRef<typeof Avatar>,
  ProfileAvatarProps
>(({ name, src, className, ...props }, ref) => {
  const initial = getInitials(name);
  const [imageLoaded, setImageLoaded] = React.useState(false);
  return (
    <>
      <YvComponentStyles />
      <Avatar
        ref={ref}
        aria-label={name?.trim() || undefined}
        className={cn(src && imageLoaded && 'yv:bg-(--yv-gray-10) yv:p-[3px]', className)}
        {...props}
      >
        {src ? (
          <AvatarImage
            src={src}
            alt=""
            className="yv:rounded-full"
            onLoadingStatusChange={(status) => setImageLoaded(status === 'loaded')}
          />
        ) : null}
        <AvatarFallback
          className={cn(
            'yv:border-2 yv:border-solid yv:border-foreground yv:bg-background yv:font-sans yv:text-xs yv:font-bold yv:text-foreground',
          )}
        >
          {initial}
        </AvatarFallback>
      </Avatar>
    </>
  );
});
ProfileAvatarImplementation.displayName = 'ProfileAvatarImplementation';

export const ProfileAvatar = withShadowIsolation(ProfileAvatarImplementation, 'ProfileAvatar', {
  hostElement: 'span',
});
