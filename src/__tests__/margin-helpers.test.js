import { describe, it, expect } from 'vitest';
import PptxGenJS from 'pptxgenjs';
import JSZip from 'jszip';
import { createShapeMargin, createTableCellMargin } from '../utils.js';

describe('margin helpers', () => {
  it('createShapeMargin normalizes CSS (top, right, bottom, left) to PptxGenJS [lIns, rIns, bIns, tIns]', () => {
    const top = 10;
    const right = 20;
    const bottom = 30;
    const left = 40;

    const shapeMargin = createShapeMargin(top, right, bottom, left);
    expect(shapeMargin).toEqual([40, 20, 30, 10]); // [left, right, bottom, top]
  });

  it('createTableCellMargin normalizes CSS (top, right, bottom, left) to PptxGenJS [marT, marR, marB, marL]', () => {
    const top = 10;
    const right = 20;
    const bottom = 30;
    const left = 40;

    const cellMargin = createTableCellMargin(top, right, bottom, left);
    expect(cellMargin).toEqual([10, 20, 30, 40]); // [top, right, bottom, left]
  });
  it('serializes asymmetric cell padding with zero and fractional top margins', async () => {
    const pptx = new PptxGenJS();
    pptx.addSlide().addTable([
      [{ text: 'Measure', options: { margin: createTableCellMargin(0, 5.25, 6.75, 3.75) } }],
      [{ text: '1.8%', options: { margin: createTableCellMargin(0.375, 4.5, 3, 1.5) } }],
    ]);

    const archive = await JSZip.loadAsync(await pptx.write({ outputType: 'arraybuffer' }));
    const slide = await archive.file('ppt/slides/slide1.xml').async('string');
    expect(slide).toContain('marL="47625" marR="66675" marT="0" marB="85725"');
    expect(slide).toContain('marL="19050" marR="57150" marT="4763" marB="38100"');
  });
});
