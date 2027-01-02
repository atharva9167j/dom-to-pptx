import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import { exportToPptx } from '../index.js';
import { getProcessedImage } from '../image-processor.js';

// jsdom cannot decode images into a canvas; keep the supplied PNG data URL.
vi.mock('../image-processor.js', () => ({
  getProcessedImage: vi.fn(async (src) => src),
}));

function rect({ left, top, width, height }) {
  return { x: left, y: top, left, top, width, height, right: left + width, bottom: top + height };
}

const EMU_PER_PX = 9525;
const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNgYAAAAAMAASsJTYQAAAAASUVORK5CYII=';

async function exportImage({ radius, imgRect, transform = 'none' }) {
  const slide = document.createElement('div');
  slide.setAttribute('style', 'position:relative;width:960px;height:540px');
  const wrapper = document.createElement('div');
  wrapper.setAttribute('style', 'position:absolute;overflow:hidden');
  // jsdom does not expand the border-radius shorthand in computed styles
  for (const corner of ['top-left', 'top-right', 'bottom-right', 'bottom-left']) {
    wrapper.style.setProperty(`border-${corner}-radius`, radius);
  }
  const img = document.createElement('img');
  img.src = PNG;
  img.style.transform = transform;
  wrapper.appendChild(img);
  slide.appendChild(wrapper);
  document.body.appendChild(slide);
  slide.getBoundingClientRect = () => rect({ left: 0, top: 0, width: 960, height: 540 });
  wrapper.getBoundingClientRect = () => rect({ left: 100, top: 100, width: 200, height: 200 });
  img.getBoundingClientRect = () => rect(imgRect);

  try {
    const blob = await exportToPptx(slide, { skipDownload: true, autoEmbedFonts: false, includePseudoElements: false });
    const zip = await JSZip.loadAsync(blob);
    const xml = await zip.file('ppt/slides/slide1.xml').async('string');
    const picture = new DOMParser().parseFromString(xml, 'text/xml').getElementsByTagName('p:pic')[0];
    const [off, ext] = ['a:off', 'a:ext'].map((tag) =>
      picture.getElementsByTagName('p:spPr')[0].getElementsByTagName(tag).item(0)
    );
    const px = (el, name) => Math.round(Number(el.getAttribute(name)) / EMU_PER_PX);
    return {
      box: [px(off, 'x'), px(off, 'y'), px(ext, 'cx'), px(ext, 'cy')],
      srcRect: picture.getElementsByTagName('a:srcRect').length,
      radii: getProcessedImage.mock.calls[0][3],
      crop: getProcessedImage.mock.calls[0][8],
    };
  } finally {
    slide.remove();
  }
}

describe('image that is larger than its rounded wrapper', () => {
  let canvasContext;
  beforeEach(() => {
    getProcessedImage.mockClear();
    canvasContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      fillStyle: '',
      clearRect: () => {},
      fillRect: () => {},
      getImageData: () => ({ data: [0, 0, 0, 0] }),
    });
  });
  afterEach(() => canvasContext.mockRestore());

  const zoomed = { left: 90, top: 95, width: 220, height: 220 };

  it('is cropped to the wrapper and gets its corners', async () => {
    const result = await exportImage({ radius: '24px', imgRect: zoomed });
    expect(result.box).toEqual([100, 100, 200, 200]);
    expect(result.srcRect).toBe(0);
    expect(result.radii).toEqual({ tl: 24, tr: 24, br: 24, bl: 24 });
    expect(result.crop).toEqual({ x: 10, y: 5, w: 200, h: 200 });
  });

  it('resolves a percentage radius against the wrapper', async () => {
    const result = await exportImage({ radius: '50%', imgRect: zoomed });
    expect(result.radii).toEqual({ tl: 100, tr: 100, br: 100, bl: 100 });
  });

  it('keeps the native picture crop when the wrapper has square corners', async () => {
    const result = await exportImage({ radius: '0', imgRect: zoomed });
    expect(result.srcRect).toBe(1);
    expect(result.crop).toBeNull();
  });

  it('keeps the native picture crop when the image does not cover the wrapper', async () => {
    const result = await exportImage({ radius: '24px', imgRect: { left: 150, top: 95, width: 220, height: 220 } });
    expect(result.srcRect).toBe(1);
    expect(result.crop).toBeNull();
  });
});
