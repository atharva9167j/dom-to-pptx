import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { generateGradientSVG } from '../utils.js';

const STOPS = 'rgb(255, 0, 0) 0%, rgb(0, 0, 255) 100%';

// jsdom has no canvas, which utils.js needs to read colors, but it knows the CSS color syntax
let canvas;
beforeAll(() => {
  const el = document.body.appendChild(document.createElement('i'));
  canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    set fillStyle(color) {
      el.style.color = color;
    },
    get fillStyle() {
      return getComputedStyle(el).color;
    },
  });
});
afterAll(() => canvas.mockRestore());

const NAMES = {
  'rgb(255, 0, 0)': 'red',
  'rgb(0, 128, 0)': 'green',
  'rgb(0, 0, 255)': 'blue',
  'rgb(255, 255, 255)': 'white',
};

// The gradient in a 400 x 200 box
const parse = (gradient) => {
  const svg = atob(generateGradientSVG(400, 200, gradient, 0, null).split(',')[1]);
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const line = doc.querySelector('linearGradient');
  expect(line.getAttribute('gradientUnits')).toBe('userSpaceOnUse');
  return {
    line: ['x1', 'y1', 'x2', 'y2'].map((name) => Number(line.getAttribute(name))),
    stops: [...doc.querySelectorAll('stop')]
      .map((stop) => {
        const color = stop.getAttribute('stop-color');
        const opacity = stop.getAttribute('stop-opacity');
        return `${NAMES[color] ?? color} ${stop.getAttribute('offset')}${opacity === '1' ? '' : ` / ${opacity}`}`;
      })
      // Two equal stops in a row look the same as one
      .filter((stop, idx, all) => stop !== all[idx - 1]),
  };
};

// Start and end point of the gradient line
const lineOf = (gradient) => {
  const { line, stops } = parse(gradient);
  expect(stops).toHaveLength(2);
  return line;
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
    expect(lineOf(`linear-gradient(in oklch longer hue to right, ${STOPS})`)).toEqual([0, 100, 400, 100]);
  });
});

describe('generateGradientSVG color stop positions', () => {
  it.each([
    ['red, green, blue', ['red 0%', 'green 50%', 'blue 100%']],
    ['red 0%, green, blue 20%', ['red 0%', 'green 10%', 'blue 20%']],
    ['red 30%, green, blue 90%', ['red 30%', 'green 60%', 'blue 90%']],
    ['red, green, blue 40%, white', ['red 0%', 'green 20%', 'blue 40%', 'white 100%']],
    ['red, green, blue, white 60%', ['red 0%', 'green 20%', 'blue 40%', 'white 60%']],
  ])('spreads stops without a position between their neighbors: %s', (css, stops) => {
    expect(parse(`linear-gradient(${css})`).stops).toEqual(stops);
  });

  it('moves a stop which is before an earlier one', () => {
    expect(parse('linear-gradient(red 80%, green, blue 20%)').stops).toEqual(['red 80%', 'green 80%', 'blue 80%']);
    expect(parse('linear-gradient(red 50%, green 20%, blue 40%, white)').stops).toEqual([
      'red 50%',
      'green 50%',
      'blue 50%',
      'white 100%',
    ]);
  });

  it('converts pixels to a part of the gradient line', () => {
    // The line is 400px long from left to right and 200px from top to bottom
    expect(parse('linear-gradient(90deg, red 20px, blue 80px)').stops).toEqual(['red 5%', 'blue 20%']);
    expect(parse('linear-gradient(red 20px, green, blue 50%)').stops).toEqual(['red 10%', 'green 30%', 'blue 50%']);
  });

  it('keeps the precision of pixels on a diagonal line', () => {
    // The line is 424.26px long
    expect(parse('linear-gradient(135deg, red 10px, blue 100px)').stops).toEqual(['red 2.36%', 'blue 23.57%']);
  });

  it('converts pixels before the start of the line', () => {
    expect(parse('linear-gradient(red -20px, blue 150px)')).toEqual({
      line: [200, -20, 200, 200],
      stops: ['red 0%', 'blue 77.27%'],
    });
  });

  it.each([
    ['red 10% 30%, blue', ['red 10%', 'red 30%', 'blue 100%']],
    ['90deg, red 0% 40%, blue 40% 100%', ['red 0%', 'red 40%', 'blue 40%', 'blue 100%']],
    ['red 20% 50%, blue 50% 80%', ['red 20%', 'red 50%', 'blue 50%', 'blue 80%']],
    ['90deg, red 50%, blue 50%', ['red 50%', 'blue 50%']],
    [
      'red 0% 25%, green 25% 75%, blue 75% 100%',
      ['red 0%', 'red 25%', 'green 25%', 'green 75%', 'blue 75%', 'blue 100%'],
    ],
  ])('keeps hard edges and two positions for one color: %s', (css, stops) => {
    expect(parse(`linear-gradient(${css})`).stops).toEqual(stops);
  });

  it('makes the line longer for stops outside of the box', () => {
    expect(parse('linear-gradient(90deg, red -50%, green 50%, blue 150%)')).toEqual({
      line: [-200, 100, 600, 100],
      stops: ['red 0%', 'green 50%', 'blue 100%'],
    });
  });
});

describe('generateGradientSVG colors', () => {
  it.each([
    ['rgb(255 0 0 / 50%), rgb(0 0 255 / 50%)', ['red 0% / 0.5', 'blue 100% / 0.5']],
    ['rgba(255, 0, 0, 0.5), rgba(0 0 255 / 0.5)', ['red 0% / 0.5', 'blue 100% / 0.5']],
    ['rgba(255, 0, 0, 25%), #0000ff40', ['red 0% / 0.25', 'blue 100% / 0.25']],
    ['hsl(0 100% 50%), hsl(240, 100%, 50%)', ['red 0%', 'blue 100%']],
  ])('reads the color syntax of %s', (css, stops) => {
    const result = parse(`linear-gradient(${css})`).stops;
    expect([result[0], result.at(-1)]).toEqual(stops);
  });

  it('fades to transparent without getting darker', () => {
    expect(parse('linear-gradient(rgba(255, 0, 0, 0.5), transparent)').stops).toEqual([
      'red 0% / 0.5',
      'red 100% / 0',
      'rgb(0, 0, 0) 100% / 0',
    ]);
    expect(parse('linear-gradient(red, transparent 40%, blue 60%)').stops).toEqual([
      'red 0%',
      'red 40% / 0',
      'blue 40% / 0',
      'blue 60%',
    ]);
  });

  it('mixes colors with different opacity like CSS', () => {
    const { stops } = parse('linear-gradient(rgb(255 0 0 / 50%), rgb(0 0 255 / 25%))');
    // In the middle there is twice as much red as blue, because it is twice as opaque
    expect(stops).toContain('rgb(170, 0, 85) 50% / 0.375');
    expect(stops.at(-1)).toBe('blue 100% / 0.25');
  });

  // A position without a color is where the colors around it are mixed half and half
  it.each([
    ['red 0%, 25%, blue 100%', 'rgb(128, 0, 128) 25%'],
    ['90deg, red 0%, 80%, blue 100%', 'rgb(128, 0, 128) 80%'],
    ['90deg, red, 100px, blue', 'rgb(128, 0, 128) 25%'],
    ['red 20%, 40%, blue 80%', 'rgb(128, 0, 128) 40%'],
  ])('puts the middle of the colors at the hint: %s', (css, middle) => {
    const { stops } = parse(`linear-gradient(${css})`);
    expect(stops).toContain(middle);
    expect(stops.filter((stop) => !/^(red|blue|rgb\(\d+, 0, \d+\)) [\d.]+%$/.test(stop))).toEqual([]);
  });

  it('makes a hard edge for a hint at one of the stops', () => {
    expect(new Set(parse('linear-gradient(red, 100%, blue)').stops.filter((stop) => !stop.endsWith(' 100%')))).toEqual(
      new Set(['red 0%'])
    );
    expect(parse('linear-gradient(red 50%, 50%, blue)').stops.at(-2)).toBe('blue 50%');
  });

  it('mixes in sRGB if the browser does not know the color space', () => {
    expect(parse('linear-gradient(in oklab, red, blue)').stops).toEqual(['red 0%', 'blue 100%']);
  });
});
