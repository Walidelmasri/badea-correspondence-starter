import { Observable, Subscription, take } from 'rxjs';

export type PresidentReviewPdfLoadStatus = 'loading' | 'ready' | 'error';

/** One authorized PDF request at a time; cache only successfully opened files. */
export class PresidentReviewPdfLoader {
  private activeRequest: Subscription | null = null;
  private activeDocumentId: string | null = null;
  private readonly objectUrls = new Map<string, string>();

  constructor(
    private readonly fetchPdf: (documentId: string) => Observable<Blob>,
    private readonly report: (documentId: string, status: PresidentReviewPdfLoadStatus, src?: string) => void,
    private readonly createObjectUrl: (blob: Blob) => string = blob => URL.createObjectURL(blob),
    private readonly revokeObjectUrl: (url: string) => void = url => URL.revokeObjectURL(url),
  ) {}

  open(documentId: string): void {
    if (this.activeDocumentId === documentId &&
        this.activeRequest && !this.activeRequest.closed) {
      return;
    }

    // A switch must not keep downloading the previous attachment in the background.
    this.activeRequest?.unsubscribe();
    this.activeRequest = null;
    this.activeDocumentId = null;

    const cached = this.objectUrls.get(documentId);
    if (cached) {
      this.report(documentId, 'ready', cached);
      return;
    }

    this.activeDocumentId = documentId;
    this.report(documentId, 'loading');
    this.activeRequest = this.fetchPdf(documentId).pipe(take(1)).subscribe({
      next: pdf => {
        if (this.activeDocumentId !== documentId) return;
        if (pdf.size === 0 || pdf.type !== 'application/pdf') {
          this.report(documentId, 'error');
          return;
        }
        try {
          const src = this.createObjectUrl(pdf);
          this.objectUrls.set(documentId, src);
          this.report(documentId, 'ready', src);
        } catch {
          this.report(documentId, 'error');
        }
      },
      error: () => {
        if (this.activeDocumentId === documentId) {
          this.report(documentId, 'error');
        }
      },
    });
  }

  dispose(): void {
    this.activeRequest?.unsubscribe();
    this.activeRequest = null;
    this.activeDocumentId = null;
    for (const url of this.objectUrls.values()) {
      this.revokeObjectUrl(url);
    }
    this.objectUrls.clear();
  }
}
