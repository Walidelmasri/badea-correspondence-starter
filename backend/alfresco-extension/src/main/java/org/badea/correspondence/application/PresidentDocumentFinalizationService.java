package org.badea.correspondence.application;

import java.io.IOException;
import java.io.InputStream;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import org.json.JSONObject;
import org.badea.correspondence.workflow.CorrespondenceActorRole;

/** Called only after workflow eligibility checks, inside the transition transaction. */
public final class PresidentDocumentFinalizationService implements PresidentDocumentFinalizer {
    private static final long MAX_SOURCE_BYTES = 100L * 1024L * 1024L;
    private static final String ANNOTATED = "ANNOTATED_PDF";
    private static final String EXPLANATION = "HANDWRITTEN_EXPLANATION";

    private final PresidentReviewStateRepository reviews;
    private final CorrespondenceDetailsRepository details;
    private final CorrespondenceDocumentContentRepository sources;
    private final PresidentPdfRenderer renderer;
    private final PresidentGeneratedDocumentStore generated;
    private final PresidentInkReviewParser parser;
    private final PresidentSignatureStore signatures;

    public PresidentDocumentFinalizationService(PresidentReviewStateRepository reviews,
            CorrespondenceDetailsRepository details, CorrespondenceDocumentContentRepository sources,
            PresidentPdfRenderer renderer, PresidentGeneratedDocumentStore generated,
            PresidentInkReviewParser parser) {
        this(reviews, details, sources, renderer, generated, parser, null);
    }

    public PresidentDocumentFinalizationService(PresidentReviewStateRepository reviews,
            CorrespondenceDetailsRepository details, CorrespondenceDocumentContentRepository sources,
            PresidentPdfRenderer renderer, PresidentGeneratedDocumentStore generated,
            PresidentInkReviewParser parser, PresidentSignatureStore signatures) {
        this.signatures = signatures;
        this.reviews = Objects.requireNonNull(reviews);
        this.details = Objects.requireNonNull(details);
        this.sources = Objects.requireNonNull(sources);
        this.renderer = Objects.requireNonNull(renderer);
        this.generated = Objects.requireNonNull(generated);
        this.parser = Objects.requireNonNull(parser);
    }

    @Override
    public void finalizeSubmission(TransitionCorrespondenceCommand command) {
        if (command.actorRole() != CorrespondenceActorRole.PRESIDENT) {
            throw new IllegalArgumentException("Only President submission may finalize reviews");
        }
        // No review is valid: every presidential field is optional.
        var snapshot = reviews.find(command.technicalId());
        if (snapshot.isEmpty()) return;
        PresidentReviewState revision = snapshot.get();
        PresidentInkReview ink = parser.parse(revision.json());
        List<PresidentPdfSignaturePlacement> positions = PresidentPdfSignaturePlacement.parse(revision.json());
        // Freeze the exact chosen drawing and revision in the SAME required
        // transaction as the President's final PDFs and SEND_TO_OFFICE transition.
        // This prevents later slot edits from changing an official action sheet.
        JSONObject signedReview = new JSONObject(revision.json());
        if (signedReview.has("selectedSignatureSlot") && !signedReview.isNull("selectedSignatureSlot")) {
            int slot = signedReview.getInt("selectedSignatureSlot");
            long signatureRevision = signedReview.getLong("selectedSignatureRevision");
            if ((slot < 1 || slot > 3) || signatureRevision < 1) {
                throw new IllegalArgumentException("Invalid selected presidential signature");
            }
            if (signatures == null) throw new IllegalStateException("Signature storage unavailable");
            signatures.freezeForReview(command.technicalId(), command.actorEmployeeId().value(),
                    revision.revision(), slot, signatureRevision);
        }
        var original = details.findByTechnicalId(command.technicalId()).documents();
        Set<String> known = new HashSet<>();
        for (CorrespondenceDocument document : original) known.add(document.nodeId());
        if (!known.containsAll(ink.documentStrokes().keySet())
                || positions.stream().anyMatch(p -> !known.contains(p.documentKey()))) {
            throw new IllegalArgumentException("Review references an attachment outside this correspondence");
        }
        if (!positions.isEmpty()) {
            if (signatures == null) throw new IllegalStateException("Signature storage unavailable");
            signatures.freezePdfPlacements(command.technicalId(), command.actorEmployeeId().value(),
                    revision.revision(), positions);
        }
        List<PresidentPdfSignaturePlacement.Resolved> resolved = positions.isEmpty()
                ? List.of() : signatures.loadPdfPlacements(command.technicalId(), revision.revision());
        if (!resolved.stream().map(PresidentPdfSignaturePlacement.Resolved::placement).toList().equals(positions)) {
            throw new IllegalStateException("Frozen PDF signatures do not match the saved review");
        }
        for (CorrespondenceDocument document : original) {
            List<PresidentInkReview.Stroke> strokes =
                    ink.documentStrokes().getOrDefault(document.nodeId(), List.of());
            List<PresidentPdfSignaturePlacement.Resolved> stamps = resolved.stream()
                    .filter(p -> p.placement().documentKey().equals(document.nodeId())).toList();
            if (strokes.isEmpty() && stamps.isEmpty()) continue;
            if (!"application/pdf".equals(document.mimeType()) || document.sizeBytes() > MAX_SOURCE_BYTES) {
                throw new IllegalArgumentException("Unsupported PDF attachment for finalization");
            }
            if (generated.find(command.technicalId(), revision.revision(), ANNOTATED, document.nodeId()).isPresent()) {
                continue;
            }
            byte[] source;
            try (InputStream input = sources.openByNodeId(document.nodeId())) {
                source = input.readNBytes((int) MAX_SOURCE_BYTES + 1);
            } catch (IOException exception) {
                throw new IllegalStateException("Could not load President's original PDF", exception);
            }
            if (source.length > MAX_SOURCE_BYTES) {
                throw new IllegalArgumentException("PDF exceeds finalization size limit");
            }
            byte[] flattened = stamps.isEmpty()
                    ? renderer.annotate(source, strokes)
                    : renderer.annotateWithSignatures(source, strokes, stamps);
            generated.save(command.technicalId(), revision.revision(), ANNOTATED,
                    document.nodeId(), "annotated-" + document.nodeId() + ".pdf",
                    flattened, command.actorEmployeeId());
        }
        boolean hasHandwriting = ink.explanationPages().stream().anyMatch(page -> !page.isEmpty());
        if (hasHandwriting && generated.find(command.technicalId(), revision.revision(), EXPLANATION, null).isEmpty()) {
            byte[] explanation = renderer.explanation(ink.explanationPages());
            generated.save(command.technicalId(), revision.revision(), EXPLANATION,
                    null, "president-handwritten-explanation.pdf", explanation,
                    command.actorEmployeeId());
        }
    }
}
