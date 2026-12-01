import { Font } from 'fonteditor-core';
import { describe, expect, it } from 'vitest';
import { fontToEot } from '../font-utils.js';

describe('fontToEot', () => {
  it.each(['explicit format', 'single subset'])('preserves a complete TrueType payload (%s)', async (mode) => {
    const font = Font.create();
    const model = font.get();
    model.glyf.push({ ...model.glyf[0], name: 'A', unicode: [65] }, { ...model.glyf[0], name: 'V', unicode: [86] });
    // A format 0 kerning subtable with the single pair (A, V) at -31 units.
    model.kern = Uint8Array.from([0, 0, 0, 1, 0, 0, 0, 20, 0, 1, 0, 1, 0, 6, 0, 0, 0, 0, 0, 1, 0, 2, 255, 225]);
    const original = font.write({ type: 'ttf', toBuffer: false, kerning: true });
    const result = await (mode === 'explicit format'
      ? fontToEot('ttf', original)
      : fontToEot([{ type: 'ttf', buffer: original }]));
    const fontSize = new DataView(result).getUint32(4, true);
    expect(fontSize).toBe(original.byteLength);
    expect(new Uint8Array(result, result.byteLength - fontSize)).toEqual(new Uint8Array(original));
  });
});
