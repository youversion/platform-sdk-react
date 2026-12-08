import { act, render, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { BibleReaderSavedNotes } from './bible-reader-saved-notes';

it('keeps older note dates compact and localized when the interface language changes', async () => {
  const now = Date.parse('2026-12-07T12:00:00Z');
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
  const previousLanguage = i18n.language;
  const ages = [
    [2 / 1440, 2, 'minute'],
    [6, 6, 'day'],
    [14, 2, 'week'],
    [60, 2, 'month'],
    [730, 2, 'year'],
  ] as const;
  try {
    const view = render(
      <BibleReaderSavedNotes
        bookName="John"
        chapter="1"
        notes={ages.map(([days]) => ({
          note: {
            id: `age-${days}`,
            passage: { version_id: 111, passage_id: 'JHN.1.1' },
            status: 'private',
            content: '',
            created_dt: new Date(now - days * 86_400_000).toISOString(),
          },
          verses: [1],
        }))}
      />,
    );
    for (const locale of ['en', 'es', 'ja']) {
      await act(() => i18n.changeLanguage(locale));
      for (const [, count, unit] of ages) {
        const label = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-count, unit);
        expect(within(view.container).getByLabelText(label)).toHaveTextContent(
          new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'short' }).format(
            count,
          ),
        );
      }
      const label = (unit: 'minute' | 'month') =>
        new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-2, unit);
      expect(within(view.container).getByLabelText(label('minute')).textContent).not.toBe(
        within(view.container).getByLabelText(label('month')).textContent,
      );
    }
  } finally {
    clock.mockRestore();
    await act(() => i18n.changeLanguage(previousLanguage));
  }
});
