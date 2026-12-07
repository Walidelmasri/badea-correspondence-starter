import { describe, expect, it } from 'vitest';
import { clampSignatureGeometry, hasPdfPageStructureChange } from './pdf-signature-placement.directive';

describe('PDF signature placement geometry', () => {
  it('preserves the historical default width for older review state', () => {
    expect(clampSignatureGeometry({ x: .5, y: .5 }, 600, 850))
      .toEqual({ x: .5, y: .5, width: .26 });
  });

  it('keeps a resized signature inside the PDF crop rectangle', () => {
    const actual = clampSignatureGeometry({ x: .01, y: .01, width: .5 }, 600, 850);
    expect(actual.width).toBe(.5);
    expect(actual.x).toBe(.25);
    expect(actual.y).toBeCloseTo(.5 * 600 * 135 / 520 / (2 * 850), 5);
  });

  it('restricts minimum and maximum signature size', () => {
    expect(clampSignatureGeometry({ x: .5, y: .5, width: .01 }, 600, 850).width).toBe(.10);
    expect(clampSignatureGeometry({ x: .5, y: .5, width: .9 }, 600, 850).width).toBe(.60);
  });
});

// A large PDF creates many text/canvas nodes. None should rescan every page.
describe('PDF signature overlay page detection', () => {
  const record = (addedNodes: Node[], removedNodes: Node[] = []): MutationRecord => ({
    type: 'childList', addedNodes, removedNodes,
  } as unknown as MutationRecord);

  it('ignores PDF text layers and the signature overlay itself', () => {
    const text = document.createElement('span');
    text.className = 'textLayer';
    const overlay = document.createElement('div');
    overlay.className = 'badea-pdf-signature-layer';
    expect(hasPdfPageStructureChange([record([text, overlay])])).toBe(false);
  });

  it('rescans for added and removed PDF pages, including nested page containers', () => {
    const page = document.createElement('div');
    page.className = 'page';
    page.dataset['pageNumber'] = '1';
    const wrapper = document.createElement('section');
    wrapper.append(page);
    expect(hasPdfPageStructureChange([record([wrapper])])).toBe(true);
    expect(hasPdfPageStructureChange([record([], [page])])).toBe(true);
  });

  it('rescans when PDF.js sets the page number after insertion', () => {
    const page = document.createElement('div');
    page.className = 'page';
    expect(hasPdfPageStructureChange([{
      type: 'attributes', target: page, attributeName: 'data-page-number',
    } as unknown as MutationRecord])).toBe(true);
  });
});
