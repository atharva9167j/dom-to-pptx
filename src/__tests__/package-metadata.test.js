import { readFile } from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

async function readPackageJson(relativePath) {
  const contents = await readFile(path.join(repoRoot, relativePath), 'utf8');
  return JSON.parse(contents);
}

describe('package dependency boundaries', () => {
  it('does not install Puppeteer for the browser package', async () => {
    const pkg = await readPackageJson('package.json');

    expect(pkg.dependencies).not.toHaveProperty('puppeteer');
    expect(pkg.dependencies).not.toHaveProperty('@puppeteer/browsers');
    expect(pkg.peerDependencies.puppeteer).toBe('^25.1.0');
    expect(pkg.peerDependencies['@puppeteer/browsers']).toBe('^3.0.4');
    expect(pkg.peerDependenciesMeta.puppeteer.optional).toBe(true);
    expect(pkg.peerDependenciesMeta['@puppeteer/browsers'].optional).toBe(true);
    expect(pkg.exports['./browser'].default).toBe('./dist/dom-to-pptx.bundle.js');
  });

  it('keeps the Puppeteer runtime with the standalone exporter', async () => {
    const pkg = await readPackageJson('packages/dom-to-pptx-exporter/package.json');

    expect(pkg.dependencies.puppeteer).toBe('^25.1.0');
    expect(pkg.dependencies['@puppeteer/browsers']).toBe('^3.0.4');
  });
});
