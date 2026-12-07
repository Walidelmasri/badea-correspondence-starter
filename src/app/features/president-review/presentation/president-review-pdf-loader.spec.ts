import { Subject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { PresidentReviewPdfLoader } from './president-review-pdf-loader';

const pdf = (contents = '%PDF-1.7') => new Blob([contents], { type: 'application/pdf' });

describe('PresidentReviewPdfLoader', () => {
  it('fetches only the selected PDF, cancels a previous in-flight download, then caches successful PDFs', () => {
    const requests = new Map<string, Subject<Blob>>();
    const fetch = vi.fn((id: string) => {
      const request = new Subject<Blob>();
      requests.set(id, request);
      return request.asObservable();
    });
    const report = vi.fn();
    let created = 0;
    const createUrl = vi.fn((_: Blob) => `blob:test-${++created}`);
    const revokeUrl = vi.fn();
    const loader = new PresidentReviewPdfLoader(fetch, report, createUrl, revokeUrl);

    loader.open('a');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith('a');
    expect(report).toHaveBeenLastCalledWith('a', 'loading');
    loader.open('b');
    expect(requests.get('a')?.observed).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(2);
    requests.get('a')?.next(pdf()); // cancelled request must never set a source
    expect(createUrl).not.toHaveBeenCalled();

    requests.get('b')?.next(pdf());
    requests.get('b')?.complete();
    expect(report).toHaveBeenLastCalledWith('b', 'ready', 'blob:test-1');
    loader.open('a');
    expect(fetch).toHaveBeenCalledTimes(3);
    requests.get('a')?.next(pdf());
    requests.get('a')?.complete();
    loader.open('b');
    loader.open('a');
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(report).toHaveBeenLastCalledWith('a', 'ready', 'blob:test-2');

    loader.dispose();
    expect(revokeUrl.mock.calls.map(call => call[0])).toEqual(['blob:test-1', 'blob:test-2']);
  });

  it('never downloads any unopened attachment', () => {
    const request = new Subject<Blob>();
    const fetch = vi.fn(() => request.asObservable());
    const loader = new PresidentReviewPdfLoader(fetch, vi.fn(), () => 'blob:one', vi.fn());
    loader.open('first');
    expect(fetch.mock.calls).toEqual([['first']]);
    loader.open('first'); // selecting the same pending PDF is not a duplicate request
    expect(fetch).toHaveBeenCalledTimes(1);
    loader.dispose();
    expect(request.observed).toBe(false);
  });

  it('keeps failed and non-PDF downloads retryable without caching them', () => {
    const requests: Subject<Blob>[] = [];
    const fetch = vi.fn(() => {
      const request = new Subject<Blob>();
      requests.push(request);
      return request.asObservable();
    });
    const report = vi.fn();
    const createUrl = vi.fn(() => 'blob:valid');
    const loader = new PresidentReviewPdfLoader(fetch, report, createUrl, vi.fn());
    loader.open('a');
    requests[0].next(new Blob(['not a PDF'], { type: 'text/plain' }));
    requests[0].complete();
    expect(report).toHaveBeenLastCalledWith('a', 'error');
    expect(createUrl).not.toHaveBeenCalled();

    loader.open('a');
    requests[1].error(new Error('network issue'));
    expect(report).toHaveBeenLastCalledWith('a', 'error');
    loader.open('a');
    requests[2].next(pdf());
    requests[2].complete();
    expect(report).toHaveBeenLastCalledWith('a', 'ready', 'blob:valid');
    expect(fetch).toHaveBeenCalledTimes(3);
    loader.dispose();
  });

  it('revokes cached URLs and ignores cancelled work on disposal', () => {
    const requests: Subject<Blob>[] = [];
    const fetch = vi.fn(() => {
      const request = new Subject<Blob>();
      requests.push(request);
      return request.asObservable();
    });
    const report = vi.fn();
    const revokeUrl = vi.fn();
    const loader = new PresidentReviewPdfLoader(fetch, report, () => 'blob:saved', revokeUrl);
    loader.open('a');
    requests[0].next(pdf());
    requests[0].complete();
    loader.open('b');
    loader.dispose();
    expect(requests[1].observed).toBe(false);
    requests[1].next(pdf());
    expect(report).not.toHaveBeenCalledWith('b', 'ready', expect.any(String));
    expect(revokeUrl).toHaveBeenCalledTimes(1);
    expect(revokeUrl).toHaveBeenCalledWith('blob:saved');
  });
});
