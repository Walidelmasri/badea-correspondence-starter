import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  HostListener,
  computed,
  effect,
  inject,
  untracked,
  signal,
  viewChild,
} from '@angular/core';

import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router } from '@angular/router';

import {
  takeUntilDestroyed,
  toSignal,
} from '@angular/core/rxjs-interop';

import {
  catchError,
  firstValueFrom,
  map,
  of,
  Subscription,
} from 'rxjs';

import {
  CorrespondenceService,
} from '../../../core/correspondence/correspondence.service';

import {
  CorrespondenceApiService,
  CorrespondenceDetails,
  CorrespondenceGeneratedDocument,
  PresidentSignatureStatus,
} from '../../../shared/data-access/correspondence-api.service';

import {
  TranslationService,
} from '../../../core/i18n/translation.service';

import {
  PdfWorkspaceComponent,
} from '../../../shared/ui/pdf-workspace/pdf-workspace.component';
import { CorrespondenceDocumentPreviewComponent } from '../../../shared/ui/correspondence-document-preview/correspondence-document-preview.component';
import { previousFinalizedPdfDocuments } from './previous-finalized-documents';

import {
  CorrespondenceSummaryComponent,
  CorrespondenceSummaryViewModel,
} from '../../../shared/ui/correspondence-summary/correspondence-summary.component';

import {
  createEmptyPresidentExplanationInkDocument,
  PresidentExplanationInkDocument,
} from '../domain/president-explanation.model';

import {
  PresidentReviewRecipientOption,
  toPresidentReviewRecipients,
} from '../domain/president-review-recipient.model';

import {
  createEmptyPresidentReviewDraftState,
  normalizePresidentReviewDraftState,
  PresidentReviewDraftState,
  PresidentReviewExplanationMode,
  PresidentReviewPdfInkDocument,
  updatePresidentReviewPdfInk,
  PresidentPdfSignaturePlacement,
  PresidentReviewRequiredActionCode,
} from '../domain/president-review-state.model';

import { PresidentReviewPdfLoader, PresidentReviewPdfLoadStatus } from './president-review-pdf-loader';

import { PresidentSignatureSettingsComponent } from './president-signature-settings/president-signature-settings.component';

import {
  PresidentExplanationInkComponent,
} from './president-explanation-ink/president-explanation-ink.component';

interface PresidentReviewAttachment {
  readonly id: string;
  readonly filename: string;
  readonly nameAr: string;
  readonly nameEn: string;
  readonly sizeLabel: string;
  readonly src: string | null;
}

interface RequiredActionOption {
  readonly code: PresidentReviewRequiredActionCode;
  readonly labelAr: string;
  readonly labelEn: string;
}

@Component({
  selector: 'app-president-review-page',
  standalone: true,
  imports: [
    PdfWorkspaceComponent,
    CorrespondenceDocumentPreviewComponent,
    PresidentExplanationInkComponent,
    PresidentSignatureSettingsComponent,
    CorrespondenceSummaryComponent,
  ],
  templateUrl: './president-review-page.component.html',
  styleUrl: './president-review-page.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PresidentReviewPageComponent {
  readonly translation = inject(TranslationService);

  private readonly correspondenceService =
    inject(CorrespondenceService);

  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(CorrespondenceApiService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly pdfWorkspace =
    viewChild(PdfWorkspaceComponent);

  /**
   * Null means the existing standalone demonstration route.
   */
  readonly technicalId = signal<string | null>(null);

  /** Only the real route uses Alfresco data; the standalone iPad demo is unchanged. */
  readonly correspondenceDetails = signal<CorrespondenceDetails | null>(null);
  readonly correspondenceLoaded = signal(true);
  readonly correspondenceLoadError = signal(false);
  readonly previousFinalizedDocuments = computed(() =>
    previousFinalizedPdfDocuments(this.correspondenceDetails()),
  );
  readonly previousDocumentPreview = signal<CorrespondenceGeneratedDocument | null>(null);
  readonly handoffInProgress = signal(false);
  readonly handoffUncertain = signal(false);
  readonly handoffError = signal(false);
  readonly signatureSlotStatuses = signal<readonly PresidentSignatureStatus[]>([]);
  readonly signatureSlotsLoading = signal(false);
  readonly signatureSlotsLoadError = signal(false);
  readonly selectedSignatureSlot = signal<1 | 2 | 3 | null>(null);
  readonly pdfSignaturePlacements = signal<readonly PresidentPdfSignaturePlacement[]>([]);
  readonly activePdfSignaturePlacements = computed(() => this.pdfSignaturePlacements()
    .filter(placement => placement.documentKey === this.activeAttachmentId()));
  readonly selectedSignatureRevision = signal<number | null>(null);

  private detailsRequest: Subscription | null = null;
  private pdfLoader: PresidentReviewPdfLoader | null = null;
  readonly pdfLoadStatuses = signal<Readonly<Record<string, PresidentReviewPdfLoadStatus>>>({});
  readonly activePdfLoadStatus = computed(() =>
    this.pdfLoadStatuses()[this.activeAttachmentId() ?? ''] ?? 'loading');

  readonly revision = signal(0);
  readonly reviewLoaded = signal(true);

  readonly reviewSaveStatus = signal<
    'idle' | 'loading' | 'saving' | 'saved' | 'error' | 'conflict'
  >('idle');

  private readonly pdfInkDocuments =
    signal<readonly PresidentReviewPdfInkDocument[]>([]);

  private pendingPdfInkRestore:
    readonly PresidentReviewPdfInkDocument[] | null = null;

  private loadRequest: Subscription | null = null;
  private saveRequest: Subscription | null = null;

  private saveTimer:
    ReturnType<typeof setTimeout> | null = null;

  private saveInFlight = false;

  private lastPersistedStateJson:
    string | null = null;

  readonly correspondence =
    computed<CorrespondenceSummaryViewModel>(() => {
      const arabic =
        this.translation.language() === 'ar';

      if (this.technicalId() !== null) {
        const details = this.correspondenceDetails();
        return {
          reference: details?.documentNumber || '',
          dateLabel: details?.documentDate || '',
          subject: details?.subject || '',
          senderName: details
            ? (arabic
              ? details.createdByNameArabic || details.createdByNameEnglish
              : details.createdByNameEnglish)
            : null,
          senderDepartment: details?.sourceText || details?.originDepartmentCode || null,
          message: details?.bodyText || null,
        };
      }

      return {
        reference: 'PR-2026-0184',
        dateLabel: '30 Sep 2026',
        subject: arabic
          ? 'طلب مراجعة المستندات المرفقة'
          : 'Review of attached documents',
        senderName: null,
        senderDepartment: arabic
          ? 'إدارة الاستراتيجية'
          : 'Strategy Department',
        message: arabic
          ? 'يرجى التكرم بالاطلاع على المراسلة والمستندات المرفقة والتوجيه بما ترونه مناسباً.'
          : 'Please review the attached correspondence and supporting documents and provide your direction.',
      };
    });

  private readonly demonstrationAttachments:
    readonly PresidentReviewAttachment[] = [
      {
        id: 'main-letter',
        filename: 'report-badea.pdf',
        nameAr: 'الخطاب الرئيسي',
        nameEn: 'Main Letter',
        sizeLabel: '5.7 MB',
        src: '/pdf/local/report-badea.pdf',
      },
      {
        id: 'annex-a',
        filename: 'annex-a.pdf',
        nameAr: 'المرفق أ',
        nameEn: 'Annex A',
        sizeLabel: '1.8 MB',
        src: '/pdf/local/report-badea.pdf',
      },
      {
        id: 'supporting-document',
        filename: 'supporting-document.pdf',
        nameAr: 'مستند داعم',
        nameEn: 'Supporting Document',
        sizeLabel: '2.4 MB',
        src: '/pdf/local/report-badea.pdf',
      },
    ];

  /**
   * The PDF's Alfresco node ID is its stable ink document key.
   * Never use filename, URL or array index: they can change.
   */
  private readonly liveAttachments = signal<readonly PresidentReviewAttachment[]>([]);

  readonly attachments = computed(() =>
    this.technicalId() === null
      ? this.demonstrationAttachments
      : this.liveAttachments(),
  );

  /**
   * Departments come from the backend Oracle directory.
   * No hardcoded department catalogue.
   */
  readonly recipients = toSignal(
    this.correspondenceService
      .getDepartments()
      .pipe(
        map((departments) =>
          toPresidentReviewRecipients(departments),
        ),
        catchError(() =>
          of(toPresidentReviewRecipients([])),
        ),
      ),
    {
      initialValue: toPresidentReviewRecipients([]),
    },
  );

  readonly actions:
    readonly RequiredActionOption[] = [
      {
        code: 'required-action',
        labelAr: 'لإجراء اللازم وفق النظام',
        labelEn: 'Take the required action',
      },
      {
        code: 'study-and-opinion',
        labelAr: 'للدراسة وإبداء الرأي',
        labelEn: 'Study and provide an opinion',
      },
      {
        code: 'review-and-advise',
        labelAr: 'للمراجعة والإفادة',
        labelEn: 'Review and advise',
      },
      {
        code: 'discuss-directly',
        labelAr: 'للتفاهم / هاتفياً / شخصياً',
        labelEn: 'Discuss directly',
      },
      {
        code: 'direct-response',
        labelAr: 'للإجابة المباشرة',
        labelEn: 'Respond directly',
      },
      {
        code: 'prepare-summary',
        labelAr: 'لإعداد خلاصة',
        labelEn: 'Prepare a summary',
      },
      {
        code: 'information-and-action',
        labelAr: 'للعلم وإجراء اللازم',
        labelEn: 'For information and necessary action',
      },
      {
        code: 'follow-up',
        labelAr: 'للمتابعة',
        labelEn: 'Follow up',
      },
      {
        code: 'information-and-file',
        labelAr: 'للعلم والحفظ',
        labelEn: 'For information and filing',
      },
      {
        code: 'act-per-phone-call',
        labelAr: 'للعمل حسب المكالمة الهاتفية',
        labelEn: 'Act according to the phone call',
      },
      {
        code: 'prepare-response',
        labelAr: 'لإعداد رد مناسب',
        labelEn: 'Prepare an appropriate response',
      },
      {
        code: 'apology',
        labelAr: 'للاعتذار',
        labelEn: 'Prepare an apology',
      },
      {
        code: 'return-later',
        labelAr: 'لإعادتها لي لاحقاً',
        labelEn: 'Return to me later',
      },
      {
        code: 'other',
        labelAr: 'أخرى',
        labelEn: 'Other',
      },
    ];

  readonly activeAttachmentId =
    signal<string | null>(this.demonstrationAttachments[0].id);

  readonly explanationMode =
    signal<PresidentReviewExplanationMode>('pen');

  readonly typedExplanation = signal('');

  readonly explanationInkDocument =
    signal<PresidentExplanationInkDocument>(
      createEmptyPresidentExplanationInkDocument(),
    );

  readonly officeOnly = signal(false);

  readonly selectedRecipientIds =
    signal<ReadonlySet<string>>(new Set());

  readonly selectedCopyRecipientIds =
    signal<ReadonlySet<string>>(new Set());

  readonly selectedActionCodes =
    signal<ReadonlySet<PresidentReviewRequiredActionCode>>(
      new Set(),
    );

  readonly showCopyTo = signal(false);
  readonly showAllActions = signal(false);

  readonly otherRecipient = signal('');
  readonly otherAction = signal('');

  readonly activeAttachment = computed(() => {
    return this.attachments().find(
      (attachment) => attachment.id === this.activeAttachmentId(),
    ) ?? this.attachments()[0] ?? null;
  });

  readonly visibleActions = computed(() => {
    return this.showAllActions()
      ? this.actions
      : this.actions.slice(0, 6);
  });

  readonly otherRecipientSelected = computed(() =>
    this.selectedRecipientIds().has('other'),
  );

  readonly otherActionSelected = computed(() =>
    this.selectedActionCodes().has('other'),
  );

  /**
   * The President may leave every action-sheet field blank.
   * Validation of completed directions belongs to later workflow stages.
   *
   * Loading and persistence errors are separate operational concerns.
   */
  readonly canHandoff = computed(() =>
    this.technicalId() !== null &&
    this.correspondenceLoaded() &&
    this.reviewLoaded() &&
    // Never permit handoff while the selected PDF is still loading or failed.
    (this.attachments().length === 0 || this.activePdfLoadStatus() === 'ready') &&
    !this.handoffInProgress() &&
    !this.handoffUncertain() &&
    this.reviewSaveStatus() !== 'conflict' &&
    this.reviewSaveStatus() !== 'error',
  );

  constructor() {
    /**
     * The backend GET can finish before the PDF workspace exists.
     * Restore committed strokes when Angular creates the child.
     */
    effect(() => {
      const workspace = this.pdfWorkspace();
      if (!workspace) return;

      // A workspace is recreated when an as-yet-unopened PDF is selected.
      // Restore all previously saved attachment ink, not only the first PDF's ink.
      const pending = this.pendingPdfInkRestore;
      this.pendingPdfInkRestore = null;
      const documents = pending ?? untracked(() => this.attachments().map(attachment => ({
        documentKey: attachment.id,
        strokes: this.pdfInkDocuments().find(item => item.documentKey === attachment.id)?.strokes ?? [],
      })));
      for (const document of documents) {
        workspace.restoreInkStrokes(document.documentKey, document.strokes);
      }
    });

    /**
     * Angular may reuse the component when the route parameter changes.
     */
    this.route.paramMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((params) => {
        const nextId = params.get('technicalId');

        if (nextId === this.technicalId()) {
          return;
        }

        this.activateReview(nextId);
      });

    this.destroyRef.onDestroy(() => {
      this.clearSaveTimer();
      this.loadRequest?.unsubscribe();
      this.saveRequest?.unsubscribe();
      this.detailsRequest?.unsubscribe();
      this.releasePdfUrls();
    });
  }

  @HostListener('window:beforeunload', ['$event'])
  warnIfReviewHasUnsavedChanges(
    event: BeforeUnloadEvent,
  ): void {
    if (!this.technicalId() || !this.reviewLoaded()) {
      return;
    }

    const hasUnsavedChanges =
      this.saveInFlight ||
      this.saveTimer !== null ||
      this.lastPersistedStateJson !==
        this.serializeDraftState(this.currentDraftState());

    if (hasUnsavedChanges) {
      event.preventDefault();
      event.returnValue = '';
    }
  }

  openPreviousDocument(document: CorrespondenceGeneratedDocument): void {
    // Never allow a generated document outside the current authorized details snapshot.
    if (this.previousFinalizedDocuments().some((item) => item.nodeId === document.nodeId)) {
      this.previousDocumentPreview.set(document);
    }
  }

  closePreviousDocument(): void {
    this.previousDocumentPreview.set(null);
  }

  async reloadSignatureSlots(): Promise<boolean> {
    const id = this.technicalId();
    if (!id) return false;
    this.signatureSlotsLoading.set(true);
    this.signatureSlotsLoadError.set(false);
    try {
      const slots = [1, 2, 3] as const;
      const results = await Promise.allSettled(slots.map(slot =>
        firstValueFrom(this.api.getPresidentSignatureStatus(slot))));
      if (id !== this.technicalId()) return false;
      const successful = results.flatMap((result, index) =>
        result.status === 'fulfilled' && result.value.slot === slots[index] ? [result.value] : []);
      const incomplete = successful.length !== slots.length;
      // One unavailable slot must never hide the other signatures the President saved.
      this.signatureSlotStatuses.set(successful);
      this.signatureSlotsLoadError.set(incomplete);
      const chosen = successful.find(slot => slot.slot === this.selectedSignatureSlot());
      if (this.selectedSignatureSlot() && chosen &&
          (!chosen.configured || chosen.revision !== this.selectedSignatureRevision())) {
        // A concurrently edited signature cannot silently replace the chosen drawing.
        this.selectedSignatureSlot.set(null);
        this.selectedSignatureRevision.set(null);
        this.scheduleAutosave();
      }
      // A signature in a placed PDF must not silently change before handoff.
      return !incomplete && this.pdfSignaturePlacements().every(placement => {
        const configured = successful.find(s => s.slot === placement.slot);
        return configured?.configured && configured.revision === placement.revision;
      });
    } catch {
      if (id === this.technicalId()) this.signatureSlotsLoadError.set(true);
      return false;
    } finally {
      if (id === this.technicalId()) this.signatureSlotsLoading.set(false);
    }
  }

  chooseSignatureSlot(slot: 1 | 2 | 3 | null): void {
    const current = this.signatureSlotStatuses().find(item => item.slot === slot);
    if (slot !== null && (!current?.configured || !current.previewDataUrl)) return;
    this.selectedSignatureSlot.set(slot);
    this.selectedSignatureRevision.set(current?.revision ?? null);
    this.scheduleAutosave();
  }

  onPdfSignatureChanged(change: { readonly previous: PresidentPdfSignaturePlacement;
      readonly next: { readonly x: number; readonly y: number; readonly width: number } }): void {
    const existing = this.pdfSignaturePlacements();
    const index = existing.indexOf(change.previous);
    if (index < 0 || change.previous.documentKey !== this.activeAttachmentId()) return;
    if (![change.next.x, change.next.y, change.next.width].every(Number.isFinite) ||
        change.next.x < 0 || change.next.x > 1 ||
        change.next.y < 0 || change.next.y > 1 ||
        change.next.width < 0.10 || change.next.width > 0.60) return;
    this.pdfSignaturePlacements.set(existing.map((position, i) => i === index
      ? { ...position, x: change.next.x, y: change.next.y, width: change.next.width }
      : position));
    this.scheduleAutosave();
  }

  onPdfSignaturePlaced(position: { readonly pageNumber: number; readonly x: number;
      readonly y: number; readonly slot: 1 | 2 | 3 }): void {
    const documentKey = this.activeAttachmentId();
    const selected = this.signatureSlotStatuses().find(item => item.slot === position.slot);
    if (!this.technicalId() || !documentKey || !selected?.configured || !selected.previewDataUrl ||
        this.pdfSignaturePlacements().length >= 30 || !selected.revision) return;
    this.pdfSignaturePlacements.update(items => [...items, {
      documentKey, pageNumber: position.pageNumber, x: position.x, y: position.y,
      width: 0.26, slot: position.slot, revision: selected.revision,
    }]);
    this.scheduleAutosave();
  }

  pdfSignatureFileName(documentKey: string): string {
    return this.attachments().find(file => file.id === documentKey)?.filename ?? documentKey;
  }

  removePdfSignature(index: number): void {
    const current = this.pdfSignaturePlacements();
    if (index < 0 || index >= current.length) return;
    this.pdfSignaturePlacements.set(current.filter((_, i) => i !== index));
    this.scheduleAutosave();
  }

  selectAttachment(id: string): void {
    if (!this.attachments().some(attachment => attachment.id === id)) return;
    this.activeAttachmentId.set(id);
    if (this.technicalId()) this.pdfLoader?.open(id);
  }

  retryPdfAttachment(): void {
    const attachment = this.activeAttachment();
    if (this.technicalId() && attachment && !attachment.src) {
      this.pdfLoader?.open(attachment.id);
    }
  }

  setExplanationMode(
    mode: PresidentReviewExplanationMode,
  ): void {
    this.explanationMode.set(mode);
    this.scheduleAutosave();
  }

  setOfficeOnly(event: Event): void {
    const checkbox = event.target as HTMLInputElement;
    if (checkbox.checked && (this.selectedRecipientIds().size || this.selectedCopyRecipientIds().size || this.otherRecipient().trim())) {
      if (!window.confirm(this.translation.language() === 'ar' ? 'إزالة المستلمين الآخرين؟' : 'Remove other recipients?')) {
        checkbox.checked = false;
        return;
      }
      this.selectedRecipientIds.set(new Set());
      this.selectedCopyRecipientIds.set(new Set());
      this.otherRecipient.set('');
    }
    this.officeOnly.set(checkbox.checked);
    this.scheduleAutosave();
  }

  toggleRecipient(id: string): void {
    if (this.officeOnly()) return;
    this.selectedRecipientIds.update((current) =>
      this.toggleSetValue(current, id),
    );

    this.scheduleAutosave();
  }

  toggleCopyRecipient(id: string): void {
    if (this.officeOnly()) return;
    this.selectedCopyRecipientIds.update((current) =>
      this.toggleSetValue(current, id),
    );

    this.scheduleAutosave();
  }

  toggleAction(
    code: PresidentReviewRequiredActionCode,
  ): void {
    this.selectedActionCodes.update((current) =>
      this.toggleSetValue(current, code),
    );

    this.scheduleAutosave();
  }

  recipientSelected(id: string): boolean {
    return this.selectedRecipientIds().has(id);
  }

  copyRecipientSelected(id: string): boolean {
    return this.selectedCopyRecipientIds().has(id);
  }

  actionSelected(
    code: PresidentReviewRequiredActionCode,
  ): boolean {
    return this.selectedActionCodes().has(code);
  }

  recipientLabel(
    recipient: PresidentReviewRecipientOption,
  ): string {
    return this.translation.language() === 'ar'
      ? recipient.nameAr
      : recipient.nameEn;
  }

  actionLabel(
    action: RequiredActionOption,
  ): string {
    return this.translation.language() === 'ar'
      ? action.labelAr
      : action.labelEn;
  }

  attachmentLabel(
    attachment: PresidentReviewAttachment,
  ): string {
    return this.translation.language() === 'ar'
      ? attachment.nameAr
      : attachment.nameEn;
  }

  onExplanationInkDocumentChange(
    document: PresidentExplanationInkDocument,
  ): void {
    this.explanationInkDocument.set(document);
    this.scheduleAutosave();
  }

  onTypedExplanationInput(event: Event): void {
    const target = event.target;

    if (!(target instanceof HTMLTextAreaElement)) {
      return;
    }

    this.typedExplanation.set(target.value);
    this.scheduleAutosave();
  }

  onOtherRecipientInput(event: Event): void {
    const target = event.target;

    if (!(target instanceof HTMLInputElement)) {
      return;
    }

    this.otherRecipient.set(target.value);
    this.scheduleAutosave();
  }

  onOtherActionInput(event: Event): void {
    const target = event.target;

    if (!(target instanceof HTMLInputElement)) {
      return;
    }

    this.otherAction.set(target.value);
    this.scheduleAutosave();
  }

  onPdfInkStateChanged(): void {
    const workspace = this.pdfWorkspace();

    if (!workspace) {
      return;
    }

    // A lazy PDF workspace may only have the current document mounted.
    // Never replace annotations belonging to unopened or previously opened PDFs.
    const documentKey = workspace.documentKey();
    if (!documentKey || !this.attachments().some(item => item.id === documentKey)) return;
    const strokes = workspace.inkStrokes(documentKey);
    this.pdfInkDocuments.update(current =>
      updatePresidentReviewPdfInk(current, documentKey, strokes));

    this.scheduleAutosave();
  }

  retryLoad(): void {
    const technicalId = this.technicalId();

    if (!technicalId) {
      return;
    }

    if (!this.correspondenceLoaded()) {
      this.loadCorrespondence(technicalId);
    }
    if (!this.reviewLoaded()) {
      this.loadPresidentReview(technicalId);
      void this.reloadSignatureSlots();
    }
  }

  retrySave(): void {
    if (
      !this.reviewLoaded() ||
      this.reviewSaveStatus() === 'conflict'
    ) {
      return;
    }

    this.flushAutosave();
  }

  /**
   * Save and confirm the entire President review before transferring control.
   * Every action-sheet field remains optional.
   */
  async handoff(): Promise<void> {
    const id = this.technicalId();
    if (!id || !this.canHandoff()) {
      return;
    }

    const confirmation = this.translation.text().presidentReview.confirmReturn;
    if (!window.confirm(confirmation)) {
      return;
    }

    this.handoffInProgress.set(true);
    this.handoffError.set(false);
    this.clearSaveTimer();

    try {
      if (this.selectedSignatureSlot() || this.pdfSignaturePlacements().length) {
        // Refresh selected and placed signature revisions before final handoff.
        // A replacement in another tab must cause an explicit new selection.
        const refreshed = await this.reloadSignatureSlots();
        if (!refreshed || (this.selectedSignatureSlot() && !this.selectedSignatureRevision())) {
          this.handoffError.set(true);
          return;
        }
      }
      if (!await this.ensureReviewPersisted(id)) {
        this.handoffError.set(true);
        return;
      }

      const result = await firstValueFrom(
        this.correspondenceService.transition(id, {
          action: 'SEND_TO_OFFICE',
        }),
      );

      if (result.technicalId !== id || result.state !== 'WITH_PRESIDENT_OFFICE') {
        this.handoffUncertain.set(true);
        return;
      }
      await this.router.navigate(['/inbox']);
    } catch (error: unknown) {
      // A lost transition response may mean that the handoff committed.
      // Do not automatically repeat SEND_TO_OFFICE.
      this.handoffUncertain.set(
        error instanceof HttpErrorResponse &&
        (error.status === 0 || error.status >= 500),
      );
      this.handoffError.set(true);
    } finally {
      this.handoffInProgress.set(false);
    }
  }

  private async ensureReviewPersisted(id: string): Promise<boolean> {
    // Preserve the established optimistic revision/autosave machinery.
    if (!this.saveInFlight) {
      this.flushAutosave();
    }
    const deadline = Date.now() + 20000;

    while (Date.now() < deadline && id === this.technicalId()) {
      const status = this.reviewSaveStatus();
      if (status === 'conflict' || status === 'error') {
        return false;
      }

      if (!this.saveInFlight && this.saveTimer === null) {
        if (
          this.lastPersistedStateJson ===
          this.serializeDraftState(this.currentDraftState())
        ) {
          return true;
        }
        this.flushAutosave();
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 80));
    }
    return false;
  }

  private activateReview(
    technicalId: string | null,
  ): void {
    this.clearSaveTimer();

    this.loadRequest?.unsubscribe();
    this.saveRequest?.unsubscribe();
    this.detailsRequest?.unsubscribe();
    this.releasePdfUrls();

    this.correspondenceDetails.set(null);
    this.previousDocumentPreview.set(null);
    this.liveAttachments.set([]);
    this.pdfLoadStatuses.set({});
    this.correspondenceLoaded.set(technicalId === null);
    this.correspondenceLoadError.set(false);
    this.handoffError.set(false);
    this.handoffInProgress.set(false);
    this.handoffUncertain.set(false);
    this.activeAttachmentId.set(
      technicalId === null ? this.demonstrationAttachments[0].id : null,
    );

    this.saveInFlight = false;
    this.lastPersistedStateJson = null;

    this.technicalId.set(technicalId);
    this.revision.set(0);
    this.signatureSlotStatuses.set([]);
    this.signatureSlotsLoadError.set(false);
    this.pdfSignaturePlacements.set([]);
    this.signatureSlotsLoading.set(false);

    this.reviewLoaded.set(technicalId === null);

    this.reviewSaveStatus.set(
      technicalId === null ? 'idle' : 'loading',
    );

    /**
     * Reset each correspondence before loading its own state.
     */
    this.applyDraftState(
      createEmptyPresidentReviewDraftState(),
    );

    if (technicalId !== null) {
      this.loadCorrespondence(technicalId);
      this.loadPresidentReview(technicalId);
    }
  }

  /**
   * Load authorized attachment metadata first; fetch only the PDF being opened.
   * A failed attachment stays retryable without blocking the other documents.
   */
  private loadCorrespondence(technicalId: string): void {
    this.detailsRequest?.unsubscribe();
    this.liveAttachments.set([]);
    this.activeAttachmentId.set(null);
    this.correspondenceDetails.set(null);
    this.releasePdfUrls();
    this.correspondenceLoaded.set(false);
    this.correspondenceLoadError.set(false);
    this.pdfLoadStatuses.set({});

    this.detailsRequest = this.api.getDetails(technicalId).subscribe({
      next: details => {
        if (this.technicalId() !== technicalId) return;
        if (details.technicalId !== technicalId || details.state !== 'WITH_PRESIDENT' ||
            details.documents.some(document => document.mimeType !== 'application/pdf')) {
          this.correspondenceLoadError.set(true);
          return;
        }

        const attachments: PresidentReviewAttachment[] = details.documents.map(document => ({
          id: document.nodeId,
          filename: document.filename,
          nameAr: document.filename,
          nameEn: document.filename,
          sizeLabel: `${(document.sizeBytes / (1024 * 1024)).toFixed(2)} MiB`,
          src: null,
        }));
        this.pdfLoader = new PresidentReviewPdfLoader(
          documentId => this.api.getDocumentContent(technicalId, documentId),
          (documentId, status, src) => {
            if (this.technicalId() !== technicalId) return;
            this.pdfLoadStatuses.update(current => ({ ...current, [documentId]: status }));
            if (src) {
              this.liveAttachments.update(current => current.map(attachment =>
                attachment.id === documentId ? { ...attachment, src } : attachment));
            }
          },
        );
        this.correspondenceDetails.set(details);
        this.liveAttachments.set(attachments);
        this.activeAttachmentId.set(attachments[0]?.id ?? null);
        this.correspondenceLoaded.set(true);
        // The saved review can arrive before attachment metadata or the viewer.
        this.restorePdfInkDocuments(this.pdfInkDocuments());
        if (attachments[0]) this.pdfLoader.open(attachments[0].id);
      },
      error: () => {
        if (this.technicalId() === technicalId) {
          this.correspondenceLoadError.set(true);
        }
      },
    });
  }

  private releasePdfUrls(): void {
    this.pdfLoader?.dispose();
    this.pdfLoader = null;
  }

  private loadPresidentReview(
    technicalId: string,
  ): void {
    this.loadRequest?.unsubscribe();

    this.reviewLoaded.set(false);
    this.reviewSaveStatus.set('loading');

    this.loadRequest = this.correspondenceService
      .getPresidentReview<PresidentReviewDraftState>(
        technicalId,
      )
      .subscribe({
        next: (snapshot) => {
          if (technicalId !== this.technicalId()) {
            return;
          }

          if (
            snapshot.technicalId !== technicalId ||
            !Number.isSafeInteger(snapshot.revision) ||
            snapshot.revision < 0
          ) {
            this.reviewSaveStatus.set('error');
            return;
          }

          const state =
            normalizePresidentReviewDraftState(
              snapshot.state,
            );

          this.revision.set(snapshot.revision);

          this.applyDraftState(state);

          this.lastPersistedStateJson =
            this.serializeDraftState(state);

          this.reviewLoaded.set(true);
          this.reviewSaveStatus.set('idle');
          // Saved-signature statuses are required for the PDF toolbar on first open.
          // Keep this independent of PDF downloads; failure leaves a visible retry control.
          void this.reloadSignatureSlots();
        },

        error: () => {
          if (technicalId === this.technicalId()) {
            this.reviewSaveStatus.set('error');
          }
        },
      });
  }

  private applyDraftState(
    state: PresidentReviewDraftState,
  ): void {
    this.officeOnly.set(state.officeOnly === true);
    this.selectedRecipientIds.set(
      new Set(state.selectedRecipientIds),
    );

    this.selectedCopyRecipientIds.set(
      new Set(state.selectedCopyRecipientIds),
    );

    this.selectedActionCodes.set(
      new Set(state.selectedActionCodes),
    );

    this.otherRecipient.set(state.otherRecipient);
    this.otherAction.set(state.otherAction);

    this.explanationMode.set(state.explanationMode);
    this.typedExplanation.set(state.typedExplanation);

    this.explanationInkDocument.set(
      state.explanationInkDocument,
    );

    this.pdfInkDocuments.set(
      state.pdfInkDocuments,
    );
    this.selectedSignatureSlot.set(state.selectedSignatureSlot ?? null);
    this.selectedSignatureRevision.set(state.selectedSignatureRevision ?? null);
    this.pdfSignaturePlacements.set(state.pdfSignaturePlacements ?? []);

    /**
     * Reveal persisted choices even if they were
     * hidden behind expandable sections.
     */
    this.showCopyTo.set(
      state.selectedCopyRecipientIds.length > 0,
    );

    this.showAllActions.set(
      state.selectedActionCodes.some(
        (code) =>
          !this.actions.slice(0, 6).some(
            (action) => action.code === code,
          ),
      ),
    );

    this.restorePdfInkDocuments(
      state.pdfInkDocuments,
    );
  }

  private restorePdfInkDocuments(
    documents: readonly PresidentReviewPdfInkDocument[],
  ): void {
    const byKey = new Map(
      documents.map(
        (document) => [
          document.documentKey,
          document.strokes,
        ] as const,
      ),
    );

    /**
     * Explicitly restore empty lists too, so an
     * old correspondence's ink cannot leak into another.
     */
    const complete = this.attachments().map(
      (
        attachment,
      ): PresidentReviewPdfInkDocument => ({
        documentKey: attachment.id,
        strokes: byKey.get(attachment.id) ?? [],
      }),
    );

    const workspace = this.pdfWorkspace();

    if (!workspace) {
      this.pendingPdfInkRestore = complete;
      return;
    }

    this.pendingPdfInkRestore = null;

    for (const document of complete) {
      workspace.restoreInkStrokes(
        document.documentKey,
        document.strokes,
      );
    }
  }

  private currentDraftState():
    PresidentReviewDraftState {
    return {
      schemaVersion: 1,
      ...(this.officeOnly() ? { officeOnly: true } : {}),
      selectedRecipientIds: [
        ...this.selectedRecipientIds(),
      ],
      selectedCopyRecipientIds: [
        ...this.selectedCopyRecipientIds(),
      ],
      selectedActionCodes: [
        ...this.selectedActionCodes(),
      ],
      otherRecipient: this.otherRecipient(),
      otherAction: this.otherAction(),
      explanationMode: this.explanationMode(),
      typedExplanation: this.typedExplanation(),
      explanationInkDocument: this.explanationInkDocument(),
      pdfInkDocuments: this.pdfInkDocuments(),
      pdfSignaturePlacements: this.pdfSignaturePlacements(),
      selectedSignatureSlot: this.selectedSignatureSlot(),
      selectedSignatureRevision: this.selectedSignatureRevision(),
    };
  }

  private scheduleAutosave(
    delayMilliseconds = 600,
  ): void {
    if (
      !this.technicalId() ||
      !this.reviewLoaded() ||
      this.reviewSaveStatus() === 'conflict'
    ) {
      return;
    }

    this.clearSaveTimer();

    if (!this.saveInFlight) {
      this.reviewSaveStatus.set('idle');
    }

    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flushAutosave();
    }, delayMilliseconds);
  }

  private flushAutosave(): void {
    const technicalId = this.technicalId();

    if (
      !technicalId ||
      !this.reviewLoaded() ||
      this.reviewSaveStatus() === 'conflict'
    ) {
      return;
    }

    const state = this.currentDraftState();

    const serialized =
      this.serializeDraftState(state);

    if (
      serialized === this.lastPersistedStateJson &&
      !this.saveInFlight
    ) {
      this.reviewSaveStatus.set('saved');
      return;
    }

    if (this.saveInFlight) {
      return;
    }

    this.saveInFlight = true;
    this.reviewSaveStatus.set('saving');

    this.saveRequest =
      this.correspondenceService
        .savePresidentReview(
          technicalId,
          {
            expectedRevision: this.revision(),
            state,
          },
        )
        .subscribe({
          next: (snapshot) => {
            if (technicalId !== this.technicalId()) {
              return;
            }

            this.saveInFlight = false;

            if (
              snapshot.technicalId !== technicalId ||
              !Number.isSafeInteger(snapshot.revision) ||
              snapshot.revision <= this.revision()
            ) {
              this.reviewSaveStatus.set('error');
              return;
            }

            this.revision.set(snapshot.revision);

            this.lastPersistedStateJson =
              serialized;

            const latest =
              this.serializeDraftState(
                this.currentDraftState(),
              );

            if (latest !== serialized) {
              this.scheduleAutosave(0);
            } else {
              this.reviewSaveStatus.set('saved');
            }
          },

          error: (error: unknown) => {
            if (technicalId !== this.technicalId()) {
              return;
            }

            this.saveInFlight = false;

            this.reviewSaveStatus.set(
              error instanceof HttpErrorResponse &&
              error.status === 409
                ? 'conflict'
                : 'error',
            );
          },
        });
  }

  private clearSaveTimer(): void {
    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
  }

  private serializeDraftState(
    state: PresidentReviewDraftState,
  ): string {
    return JSON.stringify(state);
  }

  private toggleSetValue<T>(
    current: ReadonlySet<T>,
    value: T,
  ): ReadonlySet<T> {
    const next = new Set(current);

    if (next.has(value)) {
      next.delete(value);
    } else {
      next.add(value);
    }

    return next;
  }
}