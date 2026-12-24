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
  // A code point preserves surrogate pairs but can omit combining marks or part of an emoji.
  if (Intl.Segmenter === undefined) return Array.from(word)[0] ?? '';
  initialSegmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  return initialSegmenter.segment(word).containing(0)?.segment ?? '';
}

const emoji = /[\p{Emoji_Presentation}\p{Extended_Pictographic}]|[0-9#*]\uFE0F?\u20E3/u;

function getInitials(name?: string | null) {
  const words = name?.trim().split(/\s+/) ?? [];
  const first = getInitial(words[0]);
  const last = words.length > 1 ? getInitial(words[words.length - 1]) : '';
  return {
    initials: (first + last).toUpperCase(),
    isEmojiPair: emoji.test(first) && emoji.test(last),
  };
}

/**
 * Profile avatar: shows the user's image when available, otherwise their
 * initials ("CA" or "C") inside a bordered circle (YPE-3648).
 */
const ProfileAvatarImplementation = React.forwardRef<
  React.ComponentRef<typeof Avatar>,
  ProfileAvatarProps
>(({ name, src, className, ...props }, ref) => {
  const { initials, isEmojiPair } = getInitials(name);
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
            'yv:border-2 yv:border-solid yv:border-foreground yv:bg-background yv:font-sans yv:font-bold yv:whitespace-nowrap yv:text-foreground',
            isEmojiPair ? 'yv:text-[0.625rem]' : 'yv:text-xs',
          )}
        >
          {initials}
        </AvatarFallback>
      </Avatar>
    </>
  );
});
ProfileAvatarImplementation.displayName = 'ProfileAvatarImplementation';

export const ProfileAvatar = withShadowIsolation(ProfileAvatarImplementation, 'ProfileAvatar', {
  hostElement: 'span',
});
