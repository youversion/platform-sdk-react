import { UnderlineTabs } from '@/components/underline-tabs';
import { TAB_UNDERLINE, useMorphFocus } from '@/morph-focus';
import { formatHash } from '@/routes';

const tabs = [
  {
    id: 'videos',
    label: 'Videos',
    href: formatHash({ destination: 'content', view: { kind: 'videos' } }),
  },
  {
    id: 'images',
    label: 'Images',
    href: formatHash({ destination: 'content', view: { kind: 'images', imageId: null } }),
  },
] as const;

export function ContentTabs({ current }: { current: (typeof tabs)[number]['id'] }) {
  // The underline joins view transitions only while switching tabs, so it doesn't rise above
  // the image viewer or other morphs.
  const focus = useMorphFocus();
  return (
    <UnderlineTabs
      label="Content type"
      tabs={tabs}
      value={current}
      transitionName={focus === TAB_UNDERLINE ? TAB_UNDERLINE : undefined}
    />
  );
}
