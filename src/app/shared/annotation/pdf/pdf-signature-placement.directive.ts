import { AfterViewInit, Directive, ElementRef, OnDestroy, effect, inject, input, output } from '@angular/core';
import { PdfRotation } from '../domain/ink.model';
import { toBaseInkPoint } from '../rendering/ink-canvas-renderer';

export type PresidentSignatureSlot = 1 | 2 | 3;

export interface PdfSignatureLocation {
  readonly pageNumber: number;
  readonly x: number;
  readonly y: number;
  readonly slot: PresidentSignatureSlot;
}

export interface PdfSignaturePosition extends PdfSignatureLocation {
  readonly documentKey: string;
  readonly revision: number;
  /** Width relative to the original PDF crop-box width; 0.26 for older reviews. */
  readonly width?: number;
}

export interface PdfSignatureChange {
  readonly previous: PdfSignaturePosition;
  readonly next: { readonly x: number; readonly y: number; readonly width: number };
}

export interface PdfSignatureOption {
  readonly slot?: PresidentSignatureSlot;
  readonly revision: number;
  readonly configured: boolean;
  readonly previewDataUrl: string | null;
}

const DEFAULT_WIDTH = 0.26;
const MIN_WIDTH = 0.10;
const MAX_WIDTH = 0.60;
const SIGNATURE_RATIO = 135 / 520;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** Keep the entire vector signature inside the PDF crop box at any zoom/rotation. */
export function clampSignatureGeometry(
  placement: { readonly x: number; readonly y: number; readonly width?: number },
  pageWidth: number,
  pageHeight: number,
): { readonly x: number; readonly y: number; readonly width: number } {
  const width = clamp(placement.width ?? DEFAULT_WIDTH, MIN_WIDTH, MAX_WIDTH);
  const halfWidth = width / 2;
  const halfHeight = width * pageWidth * SIGNATURE_RATIO / (2 * pageHeight);
  return {
    x: clamp(placement.x, halfWidth, 1 - halfWidth),
    y: clamp(placement.y, halfHeight, 1 - halfHeight),
    width,
  };
}

/**
 * PDF.js frequently changes text/canvas DOM nodes while rendering. Only rescan
 * when PDF page nodes are added, removed, or gain their page number. Signature
 * layers and text-layer changes must not trigger a full PDF page enumeration.
 */
export function hasPdfPageStructureChange(records: readonly MutationRecord[]): boolean {
  const includesPage = (node: Node): boolean => node instanceof Element &&
    (node.matches('.page[data-page-number]') || !!node.querySelector('.page[data-page-number]'));
  return records.some(record => {
    // PDF.js may replace a page's children without removing the page itself.
    // If our signature layer is removed, the cached page surface becomes
    // detached and further placement updates render into an invisible node.
    // Ignore ordinary text/canvas changes, but recover this specific removal.
    if (record.type === 'childList' && Array.from(record.removedNodes).some(node =>
      node instanceof Element && node.matches('.badea-pdf-signature-layer'))) return true;
    if (record.type === 'attributes') {
      return record.attributeName === 'data-page-number' &&
        record.target instanceof Element && record.target.matches('.page');
    }
    return Array.from(record.addedNodes).some(includesPage) ||
      Array.from(record.removedNodes).some(includesPage);
  });
}

/** Separate placement overlay; does not alter PDF.js, pen/eraser, or source PDFs. */
@Directive({ selector: '[appPdfSignaturePlacement]', standalone: true })
export class PdfSignaturePlacementDirective implements AfterViewInit, OnDestroy {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly positions = input<readonly PdfSignaturePosition[]>([]);
  readonly options = input<readonly PdfSignatureOption[]>([]);
  readonly activeSlot = input<PresidentSignatureSlot | null>(null);
  readonly editable = input(false);
  readonly rotation = input<PdfRotation>(0);
  readonly placed = output<PdfSignatureLocation>();
  readonly changed = output<PdfSignatureChange>();
  private readonly pages = new Map<HTMLElement, {
    layer: HTMLElement; resize: ResizeObserver; key: string;
    originalTouchAction: string; originalCursor: string;
  }>();
  private placementStart: {
    page: HTMLElement; slot: PresidentSignatureSlot; pointerId: number; x: number; y: number;
  } | null = null;
  private ready = false;
  private readonly observer = new MutationObserver(records => {
    if (hasPdfPageStructureChange(records)) this.sync();
  });

  constructor() {
    effect(() => {
      this.positions(); this.options(); this.activeSlot(); this.editable(); this.rotation();
      if (this.ready) this.sync(true);
    });
  }

  ngAfterViewInit(): void {
    this.ready = true;
    this.observer.observe(this.host.nativeElement, {
      childList: true, subtree: true, attributes: true, attributeFilter: ['data-page-number'],
    });
    this.sync(true);
    // Capture gestures before PDF.js's hand/pan handlers. A page click should
    // never turn into a document drag after a signature has been selected.
    const host = this.host.nativeElement;
    host.addEventListener('pointerdown', this.onPlacementPointerDown, true);
    host.addEventListener('pointermove', this.onPlacementPointerMove, true);
    host.addEventListener('pointerup', this.onPlacementPointerUp, true);
    host.addEventListener('pointercancel', this.onPlacementPointerCancel, true);
  }

  ngOnDestroy(): void {
    const host = this.host.nativeElement;
    host.removeEventListener('pointerdown', this.onPlacementPointerDown, true);
    host.removeEventListener('pointermove', this.onPlacementPointerMove, true);
    host.removeEventListener('pointerup', this.onPlacementPointerUp, true);
    host.removeEventListener('pointercancel', this.onPlacementPointerCancel, true);
    this.placementStart = null;
    this.observer.disconnect();
    for (const { layer, resize, originalTouchAction, originalCursor } of this.pages.values()) {
      resize.disconnect();
      // Restore the viewer's original scroll/cursor settings on teardown.
      const page = layer.parentElement;
      if (page) { page.style.touchAction = originalTouchAction; page.style.cursor = originalCursor; }
      layer.remove();
    }
    this.pages.clear();
  }

  /** Only capture pointer gestures on actual PDF pages while a saved
   * signature is armed. Toolbar, PDF navigation and existing ink stay intact. */
  private readonly onPlacementPointerDown = (event: PointerEvent): void => {
    const slot = this.activeSlot();
    if (slot === null || !event.isPrimary ||
        (event.pointerType === 'mouse' && event.button !== 0)) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const page = target.closest<HTMLElement>('.page[data-page-number]');
    if (!page || !this.host.nativeElement.contains(page)) return;
    this.placementStart = { page, slot, pointerId: event.pointerId,
      x: event.clientX, y: event.clientY };
    // Capture on the host; stop the PDF viewer's hand/pan listeners.
    event.preventDefault();
    event.stopImmediatePropagation();
    if (this.host.nativeElement.setPointerCapture) {
      this.host.nativeElement.setPointerCapture(event.pointerId);
    }
  };

  private readonly onPlacementPointerMove = (event: PointerEvent): void => {
    if (!this.placementStart || event.pointerId !== this.placementStart.pointerId) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };

  private readonly onPlacementPointerUp = (event: PointerEvent): void => {
    const start = this.placementStart;
    if (!start || event.pointerId !== start.pointerId) return;
    this.placementStart = null;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (this.host.nativeElement.hasPointerCapture?.(event.pointerId)) {
      this.host.nativeElement.releasePointerCapture(event.pointerId);
    }
    if (this.activeSlot() !== start.slot || !start.page.isConnected ||
        Math.hypot(event.clientX - start.x, event.clientY - start.y) > 12) return;
    const rect = start.page.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom ||
        rect.width <= 0 || rect.height <= 0) return;
    const pageNumber = Number(start.page.dataset['pageNumber']);
    if (!Number.isInteger(pageNumber) || pageNumber < 1) return;
    const base = toBaseInkPoint(rect, event.clientX, event.clientY, .5, this.rotation());
    this.placed.emit({ pageNumber, x: base.x, y: base.y, slot: start.slot });
  };

  private readonly onPlacementPointerCancel = (event: PointerEvent): void => {
    if (this.placementStart?.pointerId !== event.pointerId) return;
    this.placementStart = null;
    if (this.host.nativeElement.hasPointerCapture?.(event.pointerId)) {
      this.host.nativeElement.releasePointerCapture(event.pointerId);
    }
  };

  private sync(refresh = false): void {
    if (!this.ready) return;
    for (const [page, surface] of this.pages) {
      if (!page.isConnected || !this.host.nativeElement.contains(page)) {
        surface.resize.disconnect(); surface.layer.remove();
        page.style.touchAction = surface.originalTouchAction;
        page.style.cursor = surface.originalCursor;
        this.pages.delete(page);
      }
    }
    for (const page of this.host.nativeElement.querySelectorAll<HTMLElement>('.page[data-page-number]')) {
      const pageNumber = Number(page.dataset['pageNumber']);
      if (!Number.isInteger(pageNumber) || pageNumber < 1) continue;
      let surface = this.pages.get(page);
      if (!surface) {
        const layer = document.createElement('div');
        layer.className = 'badea-pdf-signature-layer';
        Object.assign(layer.style, { position: 'absolute', inset: '0', zIndex: '41',
          pointerEvents: 'none', touchAction: 'auto', userSelect: 'none' });
        // Placement events are captured on the workspace host below, before
        // the embedded PDF viewer's hand tool can swallow page gestures.
        page.append(layer);
        const resize = new ResizeObserver(() => this.render(page));
        resize.observe(page);
        surface = { layer, resize, key: '',
          originalTouchAction: page.style.touchAction, originalCursor: page.style.cursor };
        this.pages.set(page, surface);
        refresh = true;
      } else if (surface.layer.parentElement !== page) {
        // PDF.js can rebuild the contents of an existing page. Reattach the
        // ORIGINAL overlay, preserving its ResizeObserver and page bookkeeping.
        // Reset its cache key so its signature images are rendered again.
        page.append(surface.layer);
        surface.key = '';
        refresh = true;
      }
      if (refresh) this.render(page);
    }
  }

  private render(page: HTMLElement): void {
    const surface = this.pages.get(page);
    if (!surface) return;
    const pageNumber = Number(page.dataset['pageNumber']);
    const rect = page.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const active = this.activeSlot();
    const rotation = this.rotation();
    const positions = this.positions().filter(item => item.pageNumber === pageNumber);
    const choices = this.options();
    const canEdit = this.editable() && active === null;
    const key = JSON.stringify({ positions, choices, active, canEdit, rotation, width: rect.width, height: rect.height });
    if (surface.key === key) return;
    surface.key = key;
    // Keep the layer passive while placing: the host captures clicks even if
    // PDF.js stacks an internal canvas or text layer above this overlay.
    surface.layer.style.pointerEvents = 'none';
    surface.layer.style.touchAction = 'auto';
    page.style.touchAction = active === null ? surface.originalTouchAction : 'none';
    page.style.cursor = active === null ? surface.originalCursor : 'crosshair';
    surface.layer.style.cursor = active === null ? 'default' : 'crosshair';
    surface.layer.replaceChildren();
    const rotated = rotation === 90 || rotation === 270;
    const baseWidth = rotated ? rect.height : rect.width;
    const baseHeight = rotated ? rect.width : rect.height;

    const drawGeometry = (box: HTMLElement, position: { x: number; y: number; width?: number }): void => {
      const geometry = clampSignatureGeometry(position, baseWidth, baseHeight);
      const cx = geometry.x, cy = geometry.y;
      const visual = rotation === 90 ? { x: 1 - cy, y: cx }
        : rotation === 180 ? { x: 1 - cx, y: 1 - cy }
        : rotation === 270 ? { x: cy, y: 1 - cx } : { x: cx, y: cy };
      const width = baseWidth * geometry.width;
      const height = width * SIGNATURE_RATIO;
      Object.assign(box.style, { left: `${visual.x * 100}%`, top: `${visual.y * 100}%`,
        width: `${rotated ? height : width}px`, height: `${rotated ? width : height}px` });
      const image = box.querySelector('img');
      if (image) Object.assign(image.style, { width: `${width}px`, height: `${height}px` });
    };

    for (const position of positions) {
      const option = choices.find(s => s.slot === position.slot && s.configured && s.revision === position.revision);
      const box = document.createElement('div');
      Object.assign(box.style, { position: 'absolute', transform: 'translate(-50%, -50%)',
        pointerEvents: 'none', userSelect: 'none' });
      if (option?.previewDataUrl?.startsWith('data:image/png;base64,')) {
        const image = document.createElement('img');
        image.src = option.previewDataUrl;
        image.alt = '';
        Object.assign(image.style, { position: 'absolute', left: '50%', top: '50%',
          transform: `translate(-50%, -50%) rotate(${rotation}deg)`, pointerEvents: 'none' });
        box.append(image);
      } else {
        box.style.border = '2px dashed #b91c1c';
        box.style.background = 'rgba(255,255,255,.5)';
        box.title = 'Signature changed; remove and place it again';
      }
      drawGeometry(box, position);

      if (canEdit && option?.previewDataUrl?.startsWith('data:image/png;base64,')) {
        box.style.pointerEvents = 'auto';
        box.style.touchAction = 'none';
        box.style.cursor = 'move';
        box.style.outline = '1px dashed rgba(37,99,235,0.85)';
        box.title = 'Drag to move; drag the corner handle to resize';
        const handle = document.createElement('span');
        handle.dataset['signatureResize'] = 'true';
        Object.assign(handle.style, { position: 'absolute', right: '-7px', bottom: '-7px',
          width: '15px', height: '15px', borderRadius: '3px', background: '#2563eb',
          border: '2px solid white', cursor: 'nwse-resize', touchAction: 'none' });
        box.append(handle);

        let gesture: { id: number; resize: boolean; originX: number; originY: number;
          startDistance: number; centerX: number; centerY: number;
          width: number; draft: { x: number; y: number; width: number } } | null = null;
        const original = clampSignatureGeometry(position, baseWidth, baseHeight);
        box.addEventListener('pointerdown', event => {
          if (!event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) return;
          const isResize = (event.target as HTMLElement).dataset['signatureResize'] === 'true';
          const centerRect = box.getBoundingClientRect();
          const centerX = centerRect.left + centerRect.width / 2;
          const centerY = centerRect.top + centerRect.height / 2;
          gesture = {
            id: event.pointerId, resize: isResize,
            originX: event.clientX, originY: event.clientY,
            centerX, centerY,
            startDistance: Math.max(1, Math.hypot(event.clientX - centerX, event.clientY - centerY)),
            width: original.width, draft: original,
          };
          box.setPointerCapture(event.pointerId);
          event.stopPropagation();
          event.preventDefault();
        });
        box.addEventListener('pointermove', event => {
          if (!gesture || gesture.id !== event.pointerId) return;
          let draft: { x: number; y: number; width: number };
          if (gesture.resize) {
            const distance = Math.hypot(event.clientX - gesture.centerX, event.clientY - gesture.centerY);
            const width = clamp(gesture.width * distance / gesture.startDistance, MIN_WIDTH, MAX_WIDTH);
            draft = clampSignatureGeometry({ x: original.x, y: original.y, width }, baseWidth, baseHeight);
          } else {
            const start = toBaseInkPoint(rect, gesture.originX, gesture.originY, .5, rotation);
            const current = toBaseInkPoint(rect, event.clientX, event.clientY, .5, rotation);
            draft = clampSignatureGeometry({ x: original.x + current.x - start.x,
              y: original.y + current.y - start.y, width: original.width }, baseWidth, baseHeight);
          }
          gesture.draft = draft;
          drawGeometry(box, draft);
          event.preventDefault();
        });
        box.addEventListener('pointerup', event => {
          if (!gesture || gesture.id !== event.pointerId) return;
          const completed = gesture;
          gesture = null;
          event.stopPropagation();
          event.preventDefault();
          if (box.hasPointerCapture(event.pointerId)) box.releasePointerCapture(event.pointerId);
          const next = completed.draft;
          if (Math.abs(next.x - original.x) > 0.0005 || Math.abs(next.y - original.y) > 0.0005 ||
              Math.abs(next.width - original.width) > 0.0005) {
            this.changed.emit({ previous: position, next });
          } else {
            drawGeometry(box, original);
          }
        });
        box.addEventListener('pointercancel', event => {
          if (!gesture || gesture.id !== event.pointerId) return;
          gesture = null;
          drawGeometry(box, original);
        });
      }
      surface.layer.append(box);
    }
  }
}
