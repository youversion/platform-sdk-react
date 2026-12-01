import { UnderlineTabs } from '@/components/underline-tabs';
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
  return (
    <UnderlineTabs
      label="Content type"
      tabs={tabs}
      value={current}
      // Videos and Images each render these tabs; the underline continues from the other one.
      continueFrom="content-tabs"
    />
  );
}
