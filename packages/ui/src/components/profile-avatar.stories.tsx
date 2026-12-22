import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, waitFor } from 'storybook/test';
import { waitForElement, waitForShadowRoot } from '../test/storybook-dom';
import { ProfileAvatar } from './profile-avatar';

const TEST_IMAGE =
  'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="32" height="32"%3E%3Crect width="32" height="32" fill="%23121212"/%3E%3C/svg%3E';
const ERROR_IMAGE = 'data:image/png;base64,AAAA';

const meta = {
  title: 'Components/ProfileAvatar',
  component: ProfileAvatar,
  parameters: {
    layout: 'centered',
  },
  render: (args) => (
    <div data-yv-sdk>
      <ProfileAvatar {...args} />
    </div>
  ),
  tags: ['autodocs'],
  argTypes: {
    name: {
      control: 'text',
      description: 'Full display name used for first and last initials',
    },
    src: {
      control: 'text',
      description: 'Profile image URL',
    },
  },
} satisfies Meta<typeof ProfileAvatar>;

export default meta;

type Story = StoryObj<typeof meta>;

export const WithImage: Story = {
  args: {
    name: 'Cam Anderson',
    src: TEST_IMAGE,
  },
  tags: ['integration'],
  play: async ({ canvasElement }) => {
    const root = await waitForShadowRoot(canvasElement);
    const img = await waitForElement(root, 'img', 'avatar image not rendered', { timeout: 1000 });
    await expect(img).toHaveAttribute('src', TEST_IMAGE);
    await waitFor(async () => {
      await expect(root.querySelector('[data-slot="avatar-fallback"]')).toBeNull();
    });
  },
};

export const InitialsFallback: Story = {
  args: {
    name: '👩🏽‍🦱 👩🏽‍🦱',
    src: ERROR_IMAGE,
  },
  tags: ['integration'],
  play: async ({ canvasElement, args }) => {
    const root = await waitForShadowRoot(canvasElement);
    const fallback = await waitForElement(
      root,
      '[data-slot="avatar-fallback"]',
      'avatar fallback not rendered',
    );
    await expect(fallback).toHaveTextContent(args.name?.replace(' ', '') ?? '');
    await expect(root.querySelector('img')).toBeNull();
    const initials = document.createRange();
    initials.selectNodeContents(fallback);
    const bounds = initials.getBoundingClientRect();
    await expect(bounds.height).toBeLessThanOrEqual(fallback.clientHeight);
    await expect(bounds.width).toBeLessThanOrEqual(fallback.clientWidth);
    await expect(root.querySelector('[data-slot="avatar"]')).toHaveAttribute(
      'aria-label',
      args.name,
    );
  },
};

export const KeycapInitials: Story = {
  args: { name: '1️⃣ 2️⃣' },
  tags: ['integration'],
  play: InitialsFallback.play,
};

export const SingleName: Story = {
  args: {
    name: 'Cher',
  },
};

export const EmptyName: Story = {
  args: {
    name: '',
  },
};
