import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';

import { TranslationService } from '../../../../core/i18n/translation.service';
import { TRANSLATIONS } from '../../../../core/i18n/translations';
import { PdfToolbarComponent } from './pdf-toolbar.component';

function createToolbar() {
  const language = signal<'en' | 'ar'>('en');
  TestBed.configureTestingModule({ providers: [
    { provide: TranslationService, useValue: {
      language: language.asReadonly(),
      direction: () => 'ltr',
      text: computed(() => TRANSLATIONS[language()]),
    } },
  ] });
  const fixture = TestBed.createComponent(PdfToolbarComponent);
  fixture.componentRef.setInput('page', 1);
  fixture.componentRef.setInput('pageCount', 2);
  fixture.componentRef.setInput('showSignatureTool', true);
  fixture.componentRef.setInput('signatureOptions', [
    { slot: 1, revision: 7, configured: true, previewDataUrl: 'data:image/png;base64,AAAA' },
    { slot: 2, revision: 8, configured: true, previewDataUrl: 'data:image/png;base64,BBBB' },
    { slot: 3, revision: 0, configured: false, previewDataUrl: null },
  ]);
  fixture.detectChanges();
  const selector = fixture.nativeElement.querySelector('.pdf-toolbar__signature-select') as HTMLSelectElement;
  return { fixture, component: fixture.componentInstance, selector };
}

describe('President Review Add Signature picker', () => {
  it('offers both existing saved signatures and a disabled empty third slot', () => {
    const { selector } = createToolbar();
    expect(selector).not.toBeNull();
    expect(selector.getAttribute('aria-label')).toBe('Add Signature');
    expect(selector.closest('.pdf-toolbar')?.classList.contains('pdf-toolbar--with-signature')).toBe(true);
    expect(Array.from(selector.options).find(option => option.value === '1')?.disabled).toBe(false);
    expect(Array.from(selector.options).find(option => option.value === '2')?.disabled).toBe(false);
    expect(Array.from(selector.options).find(option => option.value === '3')?.disabled).toBe(true);
  });

  it('choosing signature 2 emits slot 2 so the PDF enters placement mode', () => {
    const { component, selector } = createToolbar();
    const chosen = vi.fn();
    component.selectSignature.subscribe(chosen);
    selector.value = '2';
    selector.dispatchEvent(new Event('change', { bubbles: true }));
    expect(chosen).toHaveBeenCalledOnce();
    expect(chosen).toHaveBeenCalledWith(2);
    expect(selector.value).toBe('2');
  });

  it('allows retrying a failed signature-status load without selecting an unknown signature', () => {
    const { fixture, component, selector } = createToolbar();
    const refreshed = vi.fn();
    const chosen = vi.fn();
    component.refreshSignatures.subscribe(refreshed);
    component.selectSignature.subscribe(chosen);
    fixture.componentRef.setInput('signatureLoadError', true);
    fixture.detectChanges();
    expect(selector.textContent).toContain('Some signatures could not load');
    selector.value = 'reload';
    selector.dispatchEvent(new Event('change', { bubbles: true }));
    expect(refreshed).toHaveBeenCalledOnce();
    expect(chosen).not.toHaveBeenCalled();
    expect(selector.value).toBe('');
  });

  it('visibly indicates placement mode and supports cancellation', () => {
    const { fixture, component, selector } = createToolbar();
    fixture.componentRef.setInput('activeSignatureSlot', 1);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Click PDF to place');
    const chosen = vi.fn();
    component.selectSignature.subscribe(chosen);
    selector.value = 'cancel';
    selector.dispatchEvent(new Event('change', { bubbles: true }));
    expect(chosen).toHaveBeenCalledOnce();
    expect(chosen).toHaveBeenCalledWith(null);
  });
});
