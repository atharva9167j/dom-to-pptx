import { describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import { exportToPptx } from '../index.js';
import { generateCompositeBorderSVG } from '../utils.js';

function rect({ left, top, width, height }) {
  return { x: left, y: top, left, top, width, height, right: left + width, bottom: top + height };
}

// At 960px = 10in, each CSS pixel maps to 9525 EMU.
const EMU_PER_PX = 9525;

describe('one-sided borders', () => {
  it('draws the border of a filled text box above its fill and keeps the text clear of it', async () => {
    let fillStyle = '';
    const canvasContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      get fillStyle() {
        return fillStyle;
      },
      set fillStyle(value) {
        fillStyle = value;
      },
      clearRect: () => {},
      fillRect: () => {},
      getImageData: () => ({ data: [0, 0, 0, 0] }),
    });

    const slide = document.createElement('div');
    slide.setAttribute('style', 'position:relative;width:960px;height:540px');
    const callout = document.createElement('div');
    callout.setAttribute(
      'style',
      'position:absolute;left:48px;top:96px;width:400px;height:60px;padding:10px 20px;' +
        'background-color:#fef3c7;color:#111111;border-left:8px solid #f59e0b'
    );
    callout.textContent = 'Remember this';
    slide.appendChild(callout);
    document.body.appendChild(slide);
    slide.getBoundingClientRect = () => rect({ left: 0, top: 0, width: 960, height: 540 });
    callout.getBoundingClientRect = () => rect({ left: 48, top: 96, width: 400, height: 60 });

    try {
      const blob = await exportToPptx(slide, {
        skipDownload: true,
        autoEmbedFonts: false,
        includePseudoElements: false,
      });
      const zip = await JSZip.loadAsync(blob);
      const xml = await zip.file('ppt/slides/slide1.xml').async('string');
      const doc = new DOMParser().parseFromString(xml, 'text/xml');

      const box = Array.from(doc.getElementsByTagName('p:sp')).find((shape) =>
        shape.textContent.includes('Remember this')
      );
      const pictures = Array.from(doc.getElementsByTagName('p:pic'));
      expect(box).toBeDefined();
      expect(pictures).toHaveLength(1);
      expect(box.compareDocumentPosition(pictures[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

      const bodyPr = box.getElementsByTagName('a:bodyPr')[0];
      expect(Number(bodyPr.getAttribute('lIns'))).toBe((20 + 8) * EMU_PER_PX);
      expect(Number(bodyPr.getAttribute('rIns'))).toBe(20 * EMU_PER_PX);
    } finally {
      slide.remove();
      canvasContext.mockRestore();
    }
  });

  it('rounds the border with the same radius as the box', () => {
    const none = { width: 0, color: null };
    const sides = { top: none, right: none, bottom: none, left: { width: 8, color: 'F59E0B' } };
    const svg = atob(generateCompositeBorderSVG(400, 60, 12, sides).split(',')[1]);
    expect(svg).toContain('rx="12" ry="12"');
  });
});
