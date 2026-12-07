import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clampSignatureGeometry, hasPdfPageStructureChange, PdfSignatureLocation,
  PdfSignaturePlacementDirective, PresidentSignatureSlot } from './pdf-signature-placement.directive';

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

@Component({
  standalone: true,
  imports: [PdfSignaturePlacementDirective],
  template: `<div class="review-root" appPdfSignaturePlacement [activeSlot]="slot()"
    (placed)="placements.push($event)">
    <div class="page" data-page-number="1"><div class="textLayer"></div></div>
  </div>`,
})
class PlacementHarness {
  readonly slot = signal<PresidentSignatureSlot | null>(null);
  readonly placements: PdfSignatureLocation[] = [];
}

function pointer(type: string, x: number, y: number): PointerEvent {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
  Object.defineProperties(event, {
    pointerId: { value: 1 },
    isPrimary: { value: true },
    pointerType: { value: 'mouse' },
  });
  return event as PointerEvent;
}

describe('President Review signature PDF page gestures', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class {
      observe(): void {}
      disconnect(): void {}
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    TestBed.resetTestingModule();
  });

  function setup() {
    TestBed.configureTestingModule({ imports: [PlacementHarness] });
    const fixture = TestBed.createComponent(PlacementHarness);
    document.body.append(fixture.nativeElement);
    fixture.detectChanges();
    const page = fixture.nativeElement.querySelector('.page') as HTMLElement;
    const text = fixture.nativeElement.querySelector('.textLayer') as HTMLElement;
    page.getBoundingClientRect = () => ({ left: 0, top: 0, right: 600, bottom: 850,
      x: 0, y: 0, width: 600, height: 850, toJSON: () => ({}) });
    return { fixture, page, text, component: fixture.componentInstance };
  }

  it('places a selected signature instead of letting the PDF hand tool drag', () => {
    const { fixture, page, text, component } = setup();
    const viewerPan = vi.fn();
    page.addEventListener('pointerdown', viewerPan);
    component.slot.set(1);
    fixture.detectChanges();
    expect(page.style.touchAction).toBe('none');
    const down = pointer('pointerdown', 300, 425);
    const up = pointer('pointerup', 300, 425);
    text.dispatchEvent(down);
    text.dispatchEvent(up);
    expect(down.defaultPrevented).toBe(true);
    expect(viewerPan).not.toHaveBeenCalled();
    expect(component.placements).toEqual([{ pageNumber: 1, slot: 1, x: 0.5, y: 0.5 }]);
    component.slot.set(null);
    fixture.detectChanges();
    expect(page.style.touchAction).toBe('');
    fixture.destroy();
  });

  it('leaves PDF page dragging alone unless a signature is selected', () => {
    const { fixture, page, text, component } = setup();
    const viewerPan = vi.fn();
    page.addEventListener('pointerdown', viewerPan);
    text.dispatchEvent(pointer('pointerdown', 300, 425));
    text.dispatchEvent(pointer('pointerup', 300, 425));
    expect(viewerPan).toHaveBeenCalledOnce();
    expect(component.placements).toHaveLength(0);
    fixture.destroy();
  });

  it('does not place a signature when the user dragged rather than clicked', () => {
    const { fixture, text, component } = setup();
    component.slot.set(2);
    fixture.detectChanges();
    text.dispatchEvent(pointer('pointerdown', 300, 425));
    text.dispatchEvent(pointer('pointerup', 345, 460));
    expect(component.placements).toHaveLength(0);
    fixture.destroy();
  });
});
