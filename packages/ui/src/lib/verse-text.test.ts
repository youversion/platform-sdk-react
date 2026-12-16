/** @vitest-environment jsdom */
import { expect, it } from 'vitest';
import { extractLyricsLines } from './verse-text';

it('groups split verses in document order and strips labels, headings and notes', () => {
  expect(
    extractLyricsLines(`
    <p><span class="yv-v" v="2"><sup class="yv-vlbl">2</sup>First<br><em>line</em>
      <span data-verse-footnote>note</span></span></p>
    <p><span class="yv-v" v="2"><span class="yv-h">heading</span>Second   line</span>
      <span class="yv-v" v="3"><span class="va">3a</span>Third</span></p>`),
  ).toEqual([
    { number: 2, text: 'First line Second line' },
    { number: 3, text: 'Third' },
  ]);
  expect(extractLyricsLines('<div><p>Audio<br>edition</p><p>Notice</p></div>')).toEqual([
    { number: 0, text: 'Audio edition Notice' },
  ]);
});
