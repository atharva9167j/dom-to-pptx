import { describe, it, expect } from 'vitest';
import { generateGradientSVG } from '../utils.js';

const STOPS = 'rgb(255, 0, 0) 0%, rgb(0, 0, 255) 100%';

// Start and end point of the gradient line in a 400 x 200 box
const lineOf = (gradient) => {
  const svg = atob(generateGradientSVG(400, 200, gradient, 0, null).split(',')[1]);
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const line = doc.querySelector('linearGradient');
  expect(line.getAttribute('gradientUnits')).toBe('userSpaceOnUse');
  expect(doc.querySelectorAll('stop')).toHaveLength(2);
  return ['x1', 'y1', 'x2', 'y2'].map((name) => Number(line.getAttribute(name)));
};

describe('generateGradientSVG direction', () => {
  it.each([
    ['0deg', [200, 200, 200, 0]],
    ['45deg', [50, 250, 350, -50]],
    ['90deg', [0, 100, 400, 100]],
    ['135deg', [50, -50, 350, 250]],
    ['180deg', [200, 0, 200, 200]],
    ['270deg', [400, 100, 0, 100]],
    ['-45deg', [350, 250, 50, -50]],
    ['0.25turn', [0, 100, 400, 100]],
    ['100grad', [0, 100, 400, 100]],
  ])('follows the CSS angle %s', (angle, line) => {
    expect(lineOf(`linear-gradient(${angle}, ${STOPS})`)).toEqual(line);
  });

  it.each([
    ['to top', [200, 200, 200, 0]],
    ['to right', [0, 100, 400, 100]],
    ['to bottom', [200, 0, 200, 200]],
    ['to left', [400, 100, 0, 100]],
  ])('goes straight %s', (side, line) => {
    expect(lineOf(`linear-gradient(${side}, ${STOPS})`)).toEqual(line);
  });

  // Authors write "to bottom right", Chromium reports "to right bottom" in the computed style
  it.each([
    ['to top right', 'to right top', [120, 260, 280, -60]],
    ['to bottom right', 'to right bottom', [120, -60, 280, 260]],
    ['to bottom left', 'to left bottom', [280, -60, 120, 260]],
    ['to top left', 'to left top', [280, 260, 120, -60]],
  ])('reads the corner "%s" and "%s"', (written, computed, line) => {
    expect(lineOf(`linear-gradient(${written}, ${STOPS})`)).toEqual(line);
    expect(lineOf(`linear-gradient(${computed}, ${STOPS})`)).toEqual(line);
  });

  it('goes from top to bottom without a direction', () => {
    expect(lineOf(`linear-gradient(${STOPS})`)).toEqual([200, 0, 200, 200]);
  });

  it('does not take the color space for a color stop', () => {
    expect(lineOf(`linear-gradient(to right in oklab, ${STOPS})`)).toEqual([0, 100, 400, 100]);
    expect(lineOf(`linear-gradient(in oklab, ${STOPS})`)).toEqual([200, 0, 200, 200]);
  });
});
