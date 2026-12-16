import { stripVerseAnnotations } from './verse-html-utils';

export function extractLyricsLines(content: string): { number: number; text: string }[] {
  const { body } = new DOMParser().parseFromString(content, 'text/html');
  body.querySelectorAll('br').forEach((br) => br.replaceWith(' '));
  const wrappers = body.querySelectorAll('.yv-v[v]');
  // Audio-only editions can supply a publisher notice instead of numbered text.
  if (!wrappers.length) {
    for (const block of body.querySelectorAll('p, div, li, h1, h2, h3')) {
      block.before(' ');
      block.after(' ');
    }
    return [{ number: 0, text: body.textContent.replace(/\s+/g, ' ').trim() }];
  }
  // The parser owns this detached tree. Clean it once, then group poetry fragments in order.
  stripVerseAnnotations(body);
  const partsByVerse = new Map<number, string[]>();
  for (const wrapper of wrappers) {
    const number = Number(wrapper.getAttribute('v'));
    const parts = partsByVerse.get(number);
    if (parts) parts.push(wrapper.textContent);
    else partsByVerse.set(number, [wrapper.textContent]);
  }
  return Array.from(partsByVerse, ([number, parts]) => ({
    number,
    text: parts.join(' ').replace(/\s+/g, ' ').trim(),
  }));
}
