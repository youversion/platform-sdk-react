import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef, type ComponentProps } from 'react';
import { ReuseShadowBoundary } from '@/lib/shadow-isolation';
import { requireShadowRoot } from '@/test/dom-stubs';
import { ProfileAvatar } from './profile-avatar';

function renderProfileAvatar(props: ComponentProps<typeof ProfileAvatar>) {
  return render(
    <ReuseShadowBoundary>
      <ProfileAvatar {...props} />
    </ReuseShadowBoundary>,
  );
}

describe('ProfileAvatar', () => {
  it('imports and renders without splitting surrogate pairs when Intl.Segmenter is missing', async () => {
    const segmenter = Intl.Segmenter;
    vi.resetModules();
    try {
      Object.defineProperty(Intl, 'Segmenter', { value: undefined });
      const { ProfileAvatar: FallbackAvatar } = await import('./profile-avatar');
      const { container } = render(<FallbackAvatar name="𠮷田 太郎" />);
      await waitFor(() => {
        expect(
          requireShadowRoot(container).querySelector('[data-slot="avatar-fallback"]'),
        ).toHaveTextContent('𠮷太');
      });
    } finally {
      Object.defineProperty(Intl, 'Segmenter', { value: segmenter });
      vi.resetModules();
    }
  });

  it('keeps Unicode initials when the photo fails to load', () => {
    const image = new Image();
    const loader = vi.spyOn(window, 'Image').mockImplementation(function () {
      return image;
    });
    try {
      renderProfileAvatar({ name: '太郎 𠮷田', src: '/missing.png' });
      expect(image).toHaveAttribute('src', '/missing.png');
      fireEvent.error(image);
      expect(screen.getByLabelText('太郎 𠮷田')).toHaveTextContent('太𠮷');
    } finally {
      loader.mockRestore();
    }
  });

  it('leaves the fallback empty for a blank name', () => {
    renderProfileAvatar({ name: '   ', 'aria-label': 'Profile' });
    const avatar = screen.getByLabelText('Profile');
    expect(avatar.querySelector('[data-slot="avatar-fallback"]')).toBeEmptyDOMElement();
  });

  it.each([
    ['𠮷田 太郎', '𠮷太'],
    ['太郎 𠮷田', '太𠮷'],
    ['👩🏽‍🦱 Ana', '👩🏽‍🦱A'],
    ['e\u0301mile Zola', 'E\u0301Z'],
    ['Cher', 'C'],
  ])('keeps complete initials for %s', (name, initials) => {
    renderProfileAvatar({ name });
    expect(screen.getByLabelText(name).textContent).toBe(initials);
  });

  it('derives uppercase initials from the first and last words', () => {
    renderProfileAvatar({ name: 'Cam Michael Anderson' });
    expect(screen.getByText('CA')).toBeInTheDocument();

    renderProfileAvatar({ name: 'cam anderson' });
    expect(screen.getAllByText('CA')).toHaveLength(2);
  });

  it('forwards class names, DOM props, clicks, and its Radix ref', async () => {
    const ref = createRef<HTMLSpanElement>();
    const onClick = vi.fn();
    const user = userEvent.setup();
    render(
      <ReuseShadowBoundary>
        <ProfileAvatar
          name="Cam Anderson"
          ref={ref}
          className="consumer-avatar"
          onClick={onClick}
          data-consumer="avatar"
        />
      </ReuseShadowBoundary>,
    );

    const avatar = screen.getByLabelText('Cam Anderson');
    await user.click(avatar);

    expect(avatar).toHaveAttribute('data-consumer', 'avatar');
    expect(avatar).toHaveClass('consumer-avatar');
    expect(onClick).toHaveBeenCalledOnce();
    expect(ref.current).toBe(avatar);
  });
});
