import { describe, expect, it, vi } from 'vitest';
import { exportToPptx } from '../index.js';
import JSZip from 'jszip';

function box(width, height, top = 0) {
  return { x: 0, y: top, top, bottom: top + height, left: 0, right: width, width, height };
}

describe('measured text', () => {
  it.each([
    ['Quarterly <strong>results</strong>', false],
    ['Quarterly <strong>results</strong>', true],
    ['Quarterly results', true],
  ])('keeps the browser line break in editable text for %s (%s)', async (text, wraps) => {
    const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      getImageData: () => ({ data: [255, 255, 255, 255] }),
      fillRect: () => {},
      clearRect: () => {},
    });
    Object.defineProperty(Range.prototype, 'getClientRects', {
      configurable: true,
      value() {
        const value = this.startContainer.nodeValue;
        if (value === 'Quarterly results') {
          if (this.endOffset <= 10) return [box(120, 19, 2)];
          if (this.startOffset >= 10) return [box(67, 19, 28)];
          return [box(120, 19, 2), box(67, 19, 28)];
        }
        return [box(120, 19, wraps && value === 'results' ? 28 : 2)];
      },
    });
    Object.defineProperty(Range.prototype, 'getBoundingClientRect', {
      configurable: true,
      value() {
        return this.getClientRects()[0];
      },
    });
    const slide = document.createElement('section');
    slide.className = 'slide';
    slide.style.cssText = 'width:960px;height:540px;position:relative;background:#fff';
    slide.innerHTML = `<p style="font:22px Arial">${text}</p>`;
    document.body.appendChild(slide);
    slide.getBoundingClientRect = () => box(960, 540);
    slide.firstElementChild.getBoundingClientRect = () => box(200, wraps ? 50 : 25);
    try {
      const result = await exportToPptx(slide, { outputType: 'blob', autoEmbedFonts: false, skipDownload: true });
      const zip = await JSZip.loadAsync(result);
      const slideXml = await zip.file('ppt/slides/slide1.xml').async('text');
      expect(slideXml).toContain('Quarterly');
      expect(slideXml).toContain('results');
      expect(slideXml).toContain('wrap="none"');
      expect(slideXml).not.toContain('<a:spAutoFit/>');
      expect(slideXml.includes('<a:br/>')).toBe(wraps);
      expect(slideXml.match(/<a:p>/g)).toHaveLength(1);
    } finally {
      delete Range.prototype.getClientRects;
      delete Range.prototype.getBoundingClientRect;
      canvas.mockRestore();
      slide.remove();
    }
  });
});
