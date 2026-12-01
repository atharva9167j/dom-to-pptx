import { describe, expect, it, vi } from 'vitest';
import { exportToPptx } from '../index.js';
import JSZip from 'jszip';

describe('measured text', () => {
  it.each([false, true])('lets PowerPoint wrap only if the browser used two lines (%s)', async (wrap) => {
    const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      getImageData: () => ({ data: [255, 255, 255, 255] }),
      fillRect: () => {},
      clearRect: () => {},
    });
    const height = wrap ? 50 : 25;
    const box = (width, height, top = 0) => ({
      x: 0,
      y: top,
      top,
      bottom: top + height,
      left: 0,
      right: width,
      width,
      height,
    });
    Object.defineProperty(Range.prototype, 'getClientRects', {
      configurable: true,
      value: () => [box(120, 19, 3), box(67, 21, wrap ? 28 : 2)],
    });
    const slide = document.createElement('section');
    slide.className = 'slide';
    slide.style.cssText = 'width:960px;height:540px;position:relative;background:#fff';
    slide.innerHTML = '<p style="font:22px Arial">Quarterly <strong>results</strong></p>';
    document.body.appendChild(slide);
    slide.getBoundingClientRect = () => box(960, 540);
    slide.firstElementChild.getBoundingClientRect = () => box(200, height);
    try {
      const result = await exportToPptx(slide, { outputType: 'blob', autoEmbedFonts: false, skipDownload: true });
      const zip = await JSZip.loadAsync(result);
      const slideXml = await zip.file('ppt/slides/slide1.xml').async('text');
      expect(slideXml).toContain('Quarterly');
      expect(slideXml).toContain('results');
      expect(slideXml).toContain(`wrap="${wrap ? 'square' : 'none'}"`);
      expect(slideXml.includes('<a:spAutoFit/>')).toBe(wrap);
    } finally {
      delete Range.prototype.getClientRects;
      canvas.mockRestore();
      slide.remove();
    }
  });
});
