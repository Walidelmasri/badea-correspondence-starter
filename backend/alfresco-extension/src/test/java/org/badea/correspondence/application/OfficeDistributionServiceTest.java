package org.badea.correspondence.application;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import org.badea.correspondence.directory.DepartmentCode;
import org.badea.correspondence.directory.DepartmentDirectoryEntry;
import org.badea.correspondence.directory.EmployeeId;
import org.badea.correspondence.workflow.CorrespondenceActorRole;
import org.badea.correspondence.workflow.CorrespondenceState;
import org.badea.correspondence.security.CorrespondenceAuthorizationException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class OfficeDistributionServiceTest {
    private final CorrespondenceTransitionRepository correspondence=mock(CorrespondenceTransitionRepository.class);
    private final PresidentReturnEvidence returns=mock(PresidentReturnEvidence.class);
    private final PresidentReviewStateRepository president=mock(PresidentReviewStateRepository.class);
    private final OfficeCompletionRepository office=mock(OfficeCompletionRepository.class);
    private final CorrespondenceDetailsRepository details=mock(CorrespondenceDetailsRepository.class);
    private final CorrespondenceDepartmentService departments=mock(CorrespondenceDepartmentService.class);
    private final DirectorRecipientDirectory directors=mock(DirectorRecipientDirectory.class);
    private final OfficeActionSheetRenderer pdf=mock(OfficeActionSheetRenderer.class);
    private final OfficeDistributionRepository storage=mock(OfficeDistributionRepository.class);
    private final Clock clock=Clock.fixed(Instant.parse("2026-10-20T08:00:00Z"), ZoneOffset.UTC);
    private final OfficeDistributionService service=new OfficeDistributionService(correspondence, returns,president,office,
            details,departments,new OfficeDistributionPlanner(departments),directors,pdf,storage,clock);
    private final OfficeDispatchCommand command=new OfficeDispatchCommand("b9ff7420-3ae3-4b19-9a35-42fe2ba29c91",
            5,2,new EmployeeId("99"),"Office Clerk",null);

    @BeforeEach void arrange() {
        when(storage.dispatchId(command.technicalId(),5,2)).thenReturn(Optional.empty());
        when(correspondence.getAccessContext(command.technicalId())).thenReturn(new CorrespondenceAccessContext(
                CorrespondenceState.WITH_PRESIDENT_OFFICE,new DepartmentCode("117"),
                CorrespondenceActorRole.PRESIDENT_OFFICE,null));
        when(returns.latestActionIsPresidentReturn(command.technicalId())).thenReturn(true);
        when(president.find(command.technicalId())).thenReturn(Optional.of(new PresidentReviewState(5,
                "{\"schemaVersion\":1,\"selectedRecipientIds\":[\"117\"],\"selectedCopyRecipientIds\":[\"118\"],\"selectedActionCodes\":[\"study-and-opinion\"],\"typedExplanation\":\"President\"}")));
        when(office.find(command.technicalId())).thenReturn(Optional.of(new OfficeCompletionState(2,5,
                "{\"schemaVersion\":1,\"selectedRecipientIds\":[\"118\"],\"selectedCopyRecipientIds\":[],\"selectedActionCodes\":[],\"otherRecipient\":\"\",\"otherAction\":\"\",\"typedExplanation\":\"Office\",\"officeNotes\":\"Note\"}",
                "99","Office Clerk",null,clock.instant())));
        when(departments.requireDepartment(new DepartmentCode("117"))).thenReturn(new DepartmentDirectoryEntry(new DepartmentCode("117"),"IT","إدارة التحول الرقمي"));
        when(departments.requireDepartment(new DepartmentCode("118"))).thenReturn(new DepartmentDirectoryEntry(new DepartmentCode("118"),"Finance","إدارة الموارد البشرية"));
        when(details.findByTechnicalId(command.technicalId())).thenReturn(new CorrespondenceDetails(command.technicalId(),
                CorrespondenceState.WITH_PRESIDENT_OFFICE,"Example",null,null,null,null,"117","Author",null,List.of()));
    }

    private OfficeDispatchCommand officeOnlyCommand() {
        when(president.find(command.technicalId())).thenReturn(Optional.of(new PresidentReviewState(5,
                "{\"schemaVersion\":1,\"officeOnly\":true,\"selectedRecipientIds\":[],\"selectedCopyRecipientIds\":[],\"selectedActionCodes\":[]}")));
        when(office.find(command.technicalId())).thenReturn(Optional.of(new OfficeCompletionState(2,5,
                "{\"schemaVersion\":1,\"selectedRecipientIds\":[],\"selectedCopyRecipientIds\":[],\"selectedActionCodes\":[],\"otherRecipient\":\"\",\"otherAction\":\"\",\"typedExplanation\":\"\",\"officeNotes\":\"\"}",
                "99","Office Clerk",null,clock.instant())));
        var code = new DepartmentCode("101");
        when(departments.requireDepartment(code)).thenReturn(new DepartmentDirectoryEntry(code,"President's Office","مكتب الرئيس"));
        when(storage.officeOnlyCompletionId(command.technicalId(),5,2)).thenReturn(Optional.empty());
        return new OfficeDispatchCommand(command.technicalId(),5,2,command.actorEmployeeId(),command.actorNameEnglish(),null,true);
    }

    @Test void officeOnlyUsesOfficialRendererWithoutDepartmentAssignments() {
        var done = officeOnlyCommand();
        when(pdf.render(any(),any(),anyList(),anyList(),any())).thenReturn("%PDF-example".getBytes());
        when(storage.distribute(eq(done),any(),any(),eq(List.of()))).thenAnswer(invocation -> {
            OfficeDistributionPlan plan = invocation.getArgument(1);
            assertTrue(plan.officeExplicitlySelected());
            assertEquals(List.of(new DepartmentCode("101")),plan.recipients().to());
            assertTrue(plan.recipients().copy().isEmpty());
            return "done";
        });
        assertEquals(new OfficeDistributionService.DispatchResult("done", CorrespondenceState.ARCHIVED), service.distribute(done,CorrespondenceActorRole.PRESIDENT_OFFICE));
        verify(storage).distribute(eq(done),any(),any(),eq(List.of()));
    }

    @Test void officeOnlyCannotUseNormalDistribution() {
        officeOnlyCommand();
        assertThrows(IllegalArgumentException.class, () -> service.distribute(command,CorrespondenceActorRole.PRESIDENT_OFFICE));
        verifyNoInteractions(pdf);
    }

    private void savedSelections(String presidentTo, String presidentCopy, String officeTo, String officeCopy,
            boolean officeOnly, String other) {
        var review = new org.json.JSONObject()
                .put("schemaVersion", 1).put("officeOnly", officeOnly)
                .put("selectedRecipientIds", new org.json.JSONArray(presidentTo))
                .put("selectedCopyRecipientIds", new org.json.JSONArray(presidentCopy))
                .put("selectedActionCodes", new org.json.JSONArray()).put("otherRecipient", other);
        var additions = new org.json.JSONObject()
                .put("schemaVersion", 1).put("selectedRecipientIds", new org.json.JSONArray(officeTo))
                .put("selectedCopyRecipientIds", new org.json.JSONArray(officeCopy))
                .put("selectedActionCodes", new org.json.JSONArray()).put("otherRecipient", "")
                .put("otherAction", "").put("typedExplanation", "").put("officeNotes", "");
        when(president.find(command.technicalId())).thenReturn(Optional.of(new PresidentReviewState(5, review.toString())));
        when(office.find(command.technicalId())).thenReturn(Optional.of(new OfficeCompletionState(
                2, 5, additions.toString(), "99", "Office Clerk", null, clock.instant())));
        var code = DistributionRecipients.PRESIDENT_OFFICE;
        when(departments.requireDepartment(code)).thenReturn(new DepartmentDirectoryEntry(code, "President's Office", "مكتب الرئيس"));
    }

    @Test void savedOtherResolvedByOfficeWithCopiesCompletesWithoutEditingPresidentReview() {
        savedSelections("[\"other\"]", "[\"118\"]", "[\"101\"]", "[]", false, "President's original text");
        when(pdf.render(any(), any(), anyList(), anyList(), any())).thenReturn("%PDF-example".getBytes());
        when(storage.distribute(eq(command), any(), any(), anyList())).thenAnswer(invocation -> {
            OfficeDistributionPlan plan = invocation.getArgument(1);
            List<DepartmentAssignment> assignments = invocation.getArgument(3);
            assertTrue(plan.officeExplicitlySelected());
            assertTrue(plan.recipients().completesInOffice());
            assertEquals(List.of(DistributionRecipients.PRESIDENT_OFFICE), plan.recipients().to());
            assertEquals(List.of(new DepartmentCode("118")), plan.recipients().copy());
            assertEquals("President's original text", plan.otherRecipient());
            assertEquals(1, assignments.size());
            assertEquals(DepartmentRecipientType.COPY, assignments.getFirst().recipientType());
            assertEquals(new DepartmentCode("118"), assignments.getFirst().departmentCode());
            assertFalse(assignments.getFirst().isActionableFor(new DepartmentCode("118")));
            return "completed-with-copy";
        });
        assertEquals(new OfficeDistributionService.DispatchResult("completed-with-copy", CorrespondenceState.ARCHIVED),
                service.distribute(command, CorrespondenceActorRole.PRESIDENT_OFFICE));
        verify(president, never()).save(any());
    }

    @Test void explicitOfficeOnlyPermitsPresidentAndOfficeCopiesButNoExternalTo() {
        savedSelections("[]", "[\"118\"]", "[]", "[\"117\"]", true, "");
        var done = new OfficeDispatchCommand(command.technicalId(),5,2,command.actorEmployeeId(),command.actorNameEnglish(),null,true);
        when(pdf.render(any(), any(), anyList(), anyList(), any())).thenReturn("%PDF-example".getBytes());
        when(storage.distribute(eq(done), any(), any(), anyList())).thenAnswer(invocation -> {
            List<DepartmentAssignment> assignments = invocation.getArgument(3);
            assertEquals(2, assignments.size());
            assertTrue(assignments.stream().allMatch(a -> a.recipientType() == DepartmentRecipientType.COPY));
            return "completed";
        });
        assertEquals(new OfficeDistributionService.DispatchResult("completed", CorrespondenceState.ARCHIVED),
                service.distribute(done, CorrespondenceActorRole.PRESIDENT_OFFICE));
        savedSelections("[]", "[\"118\"]", "[\"117\"]", "[]", true, "");
        assertThrows(IllegalArgumentException.class, () -> service.distribute(done, CorrespondenceActorRole.PRESIDENT_OFFICE));
        verify(storage, times(1)).distribute(any(),any(),any(),anyList());
    }

    @Test void copyOnlyReviewWithoutExplicitOfficeFlagStillUsesMandatoryOffice() {
        savedSelections("[]", "[\"118\"]", "[]", "[]", false, "");
        when(pdf.render(any(), any(), anyList(), anyList(), any())).thenReturn("%PDF-example".getBytes());
        when(storage.distribute(eq(command),any(),any(),anyList())).thenAnswer(invocation -> {
            OfficeDistributionPlan plan = invocation.getArgument(1);
            assertTrue(plan.recipients().completesInOffice());
            assertFalse(plan.officeExplicitlySelected(), "Implicit Office routing does not print a tick");
            return "completed";
        });
        assertEquals(new OfficeDistributionService.DispatchResult("completed", CorrespondenceState.ARCHIVED),
                service.distribute(command, CorrespondenceActorRole.PRESIDENT_OFFICE));
    }

    @Test void otherWithoutResolvedPrimaryRecipientNeverGeneratesPdfOrWrites() {
        savedSelections("[\"other\"]", "[\"118\"]", "[]", "[]", false, "");
        assertThrows(IllegalArgumentException.class, () -> service.distribute(command, CorrespondenceActorRole.PRESIDENT_OFFICE));
        verifyNoInteractions(pdf);
        verify(storage, never()).distribute(any(),any(),any(),anyList());
    }

    @Test void officePlusRealPrimaryDepartmentContinuesExistingWorkflowWithoutOfficeDirectorAssignment() {
        savedSelections("[\"other\"]", "[\"118\"]", "[\"101\",\"117\"]", "[]", false, "");
        when(pdf.render(any(), any(), anyList(), anyList(), any())).thenReturn("%PDF-example".getBytes());
        when(storage.distribute(eq(command),any(),any(),anyList())).thenAnswer(invocation -> {
            OfficeDistributionPlan plan = invocation.getArgument(1);
            assertTrue(plan.officeExplicitlySelected());
            List<DepartmentAssignment> assignments = invocation.getArgument(3);
            assertEquals(2, assignments.size());
            assertEquals(List.of(new DepartmentCode("117"), new DepartmentCode("118")),
                    assignments.stream().map(DepartmentAssignment::departmentCode).toList());
            assertEquals(DepartmentRecipientType.TO, assignments.getFirst().recipientType());
            assertEquals(DepartmentRecipientType.COPY, assignments.getLast().recipientType());
            return "distributed";
        });
        assertEquals(new OfficeDistributionService.DispatchResult("distributed", CorrespondenceState.WITH_DIRECTOR),
                service.distribute(command, CorrespondenceActorRole.PRESIDENT_OFFICE));
    }

    @Test void presidentMaySelectOfficeWithDepartmentAndOfficeMayAddMoreRecipients() {
        savedSelections("[\"101\",\"117\"]", "[]", "[\"118\"]", "[]", false, "");
        when(pdf.render(any(), any(), anyList(), anyList(), any())).thenReturn("%PDF-example".getBytes());
        when(storage.distribute(eq(command),any(),any(),anyList())).thenAnswer(invocation -> {
            OfficeDistributionPlan plan = invocation.getArgument(1);
            List<DepartmentAssignment> assignments = invocation.getArgument(3);
            assertTrue(plan.officeExplicitlySelected());
            assertFalse(plan.recipients().completesInOffice());
            assertEquals(List.of(new DepartmentCode("101"), new DepartmentCode("117"), new DepartmentCode("118")),
                    plan.recipients().to());
            assertEquals(List.of(new DepartmentCode("117"), new DepartmentCode("118")),
                    assignments.stream().map(DepartmentAssignment::departmentCode).toList());
            return "distributed";
        });
        assertEquals(new OfficeDistributionService.DispatchResult("distributed", CorrespondenceState.WITH_DIRECTOR),
                service.distribute(command, CorrespondenceActorRole.PRESIDENT_OFFICE));
    }

    @Test void presidentOfficeSelectionAloneCompletesNormallyWithoutLegacyExclusiveMode() {
        savedSelections("[\"101\"]", "[\"118\"]", "[]", "[]", false, "");
        when(pdf.render(any(), any(), anyList(), anyList(), any())).thenReturn("%PDF-example".getBytes());
        when(storage.distribute(eq(command),any(),any(),anyList())).thenAnswer(invocation -> {
            OfficeDistributionPlan plan = invocation.getArgument(1);
            assertTrue(plan.officeExplicitlySelected());
            assertTrue(plan.recipients().completesInOffice());
            return "done";
        });
        assertEquals(new OfficeDistributionService.DispatchResult("done", CorrespondenceState.ARCHIVED),
                service.distribute(command, CorrespondenceActorRole.PRESIDENT_OFFICE));
    }

    @Test void officeAsCopyDoesNotPrintOfficeTick() {
        savedSelections("[\"117\"]", "[]", "[]", "[\"101\"]", false, "");
        when(pdf.render(any(), any(), anyList(), anyList(), any())).thenReturn("%PDF-example".getBytes());
        when(storage.distribute(eq(command),any(),any(),anyList())).thenAnswer(invocation -> {
            OfficeDistributionPlan plan = invocation.getArgument(1);
            assertFalse(plan.officeExplicitlySelected());
            assertTrue(plan.recipients().copy().isEmpty());
            return "distributed";
        });
        assertEquals(new OfficeDistributionService.DispatchResult("distributed", CorrespondenceState.WITH_DIRECTOR),
                service.distribute(command, CorrespondenceActorRole.PRESIDENT_OFFICE));
    }

    @Test void completedCopyDeliveryRetryReturnsArchivedWithoutMakingAnotherPacketOrAssignment() {
        savedSelections("[\"other\"]", "[\"118\"]", "[\"101\"]", "[]", false, "");
        when(storage.officeOnlyCompletionId(command.technicalId(),5,2)).thenReturn(Optional.of("completed"));
        assertEquals(new OfficeDistributionService.DispatchResult("completed", CorrespondenceState.ARCHIVED),
                service.distribute(command, CorrespondenceActorRole.PRESIDENT_OFFICE));
        verifyNoInteractions(pdf);
        verify(storage, never()).distribute(any(),any(),any(),anyList());
    }

    @Test void otherCopyNeedsAnExplicitOfficeCopySelection() {
        savedSelections("[]", "[\"other\"]", "[\"101\"]", "[]", false, "");
        assertThrows(IllegalArgumentException.class, () -> service.distribute(command, CorrespondenceActorRole.PRESIDENT_OFFICE));
        verifyNoInteractions(pdf);
        savedSelections("[]", "[\"other\"]", "[\"101\"]", "[\"118\"]", false, "");
        when(pdf.render(any(),any(),anyList(),anyList(),any())).thenReturn("%PDF-example".getBytes());
        when(storage.distribute(eq(command),any(),any(),anyList())).thenReturn("completed");
        assertEquals(new OfficeDistributionService.DispatchResult("completed", CorrespondenceState.ARCHIVED),
                service.distribute(command, CorrespondenceActorRole.PRESIDENT_OFFICE));
    }

    @Test void storageValidationAfterStartingDispatchEscapesForTransactionRollback() {
        when(pdf.render(any(), any(), anyList(), anyList(), any())).thenReturn("%PDF-example".getBytes());
        when(storage.distribute(eq(command),any(),any(),anyList())).thenThrow(new IllegalArgumentException("Storage failure"));
        assertThrows(IllegalStateException.class, () -> service.distribute(command, CorrespondenceActorRole.PRESIDENT_OFFICE));
    }

    @Test void dispatchMergesToCopyAndWritesOneImmutableHandoff() {
        when(pdf.render(any(),any(),anyList(),anyList(),any())).thenReturn("%PDF-example".getBytes());
        when(storage.distribute(eq(command),any(),any(),anyList())).thenAnswer(invocation -> {
            OfficeDistributionPlan plan=invocation.getArgument(1);
            List<DepartmentAssignment> actions=invocation.getArgument(3);
            assertFalse(plan.officeExplicitlySelected());
            assertEquals(2,plan.recipients().to().size());
            assertTrue(plan.recipients().copy().isEmpty());
            assertEquals(2,actions.size());
            assertTrue(actions.stream().allMatch(a->a.recipientType()==DepartmentRecipientType.TO));
            return "dispatch-1";
        });
        assertEquals(new OfficeDistributionService.DispatchResult("dispatch-1", CorrespondenceState.WITH_DIRECTOR), service.distribute(command,CorrespondenceActorRole.PRESIDENT_OFFICE));
        verify(storage).distribute(eq(command),any(),any(),anyList());
        var captor = org.mockito.ArgumentCaptor.forClass(OfficeActionSheetPrintContext.class);
        verify(pdf).render(any(),any(),anyList(),anyList(),captor.capture());
        assertEquals(java.time.LocalDate.of(2026,10,20), captor.getValue().generatedOn());
    }

    @Test void actionSheetUsesDepartmentTitlesAndDispatchDoesNotRequireDirectorIdentity() {
        when(pdf.render(any(), any(), anyList(), anyList(), any()))
                .thenReturn("%PDF-example".getBytes());
        when(storage.distribute(eq(command), any(), any(), anyList())).thenReturn("dispatch-1");
        assertEquals(new OfficeDistributionService.DispatchResult("dispatch-1", CorrespondenceState.WITH_DIRECTOR), service.distribute(command, CorrespondenceActorRole.PRESIDENT_OFFICE));
        var captor = org.mockito.ArgumentCaptor.forClass(OfficeActionSheetPrintContext.class);
        verify(pdf).render(any(), any(), anyList(), anyList(), captor.capture());
        assertTrue(captor.getValue().directorNames().isEmpty());
        verifyNoInteractions(directors);
        verify(storage).distribute(eq(command), any(), any(), anyList());
    }

    @Test void officeCanStampOnlySignatureMatchingThisPresidentialReview() {
        var signatureStore=mock(PresidentSignatureStore.class);
        var signature=new PresidentSignatureDrawing(List.of(List.of(
                new PresidentSignatureDrawing.Point(.1f,.1f),
                new PresidentSignatureDrawing.Point(.2f,.5f),
                new PresidentSignatureDrawing.Point(.6f,.2f),
                new PresidentSignatureDrawing.Point(.9f,.8f))));
        when(signatureStore.loadForReview(command.technicalId(), 5)).thenReturn(Optional.of(signature));
        var signatureAware=new OfficeDistributionService(correspondence,returns,president,office,
                details,departments,new OfficeDistributionPlanner(departments),directors,pdf,storage,
                clock,signatureStore);
        when(pdf.render(any(),any(),anyList(),anyList(),any())).thenReturn("%PDF-example".getBytes());
        when(storage.distribute(eq(command),any(),any(),anyList())).thenReturn("dispatch-2");
        assertEquals(new OfficeDistributionService.DispatchResult("dispatch-2", CorrespondenceState.WITH_DIRECTOR), signatureAware.distribute(command,CorrespondenceActorRole.PRESIDENT_OFFICE));
        var context=org.mockito.ArgumentCaptor.forClass(OfficeActionSheetPrintContext.class);
        verify(pdf).render(any(),any(),anyList(),anyList(),context.capture());
        assertEquals(signature,context.getValue().presidentSignature());
    }

    @Test void chosenSignatureMissingFrozenRevisionFailsClosedBeforePdfDispatch() {
        var signatureStore = mock(PresidentSignatureStore.class);
        when(president.find(command.technicalId())).thenReturn(Optional.of(new PresidentReviewState(5,
                "{\"schemaVersion\":1,\"selectedSignatureSlot\":2,\"selectedSignatureRevision\":7,\"selectedRecipientIds\":[\"117\"],\"selectedCopyRecipientIds\":[],\"selectedActionCodes\":[],\"typedExplanation\":\"President\"}")));
        when(signatureStore.loadForReview(command.technicalId(), 5)).thenReturn(Optional.empty());
        var signatureAware = new OfficeDistributionService(correspondence, returns, president, office,
                details, departments, new OfficeDistributionPlanner(departments), directors, pdf, storage,
                clock, signatureStore);
        IllegalStateException failure = assertThrows(IllegalStateException.class,
                () -> signatureAware.distribute(command, CorrespondenceActorRole.PRESIDENT_OFFICE));
        assertEquals("Selected presidential signature snapshot is missing", failure.getMessage());
        verifyNoInteractions(pdf);
        verify(storage, never()).distribute(any(), any(), any(), anyList());
    }

    @Test void forbidsPrematureDispatch() {
        when(returns.latestActionIsPresidentReturn(command.technicalId())).thenReturn(false);
        assertThrows(CorrespondenceAuthorizationException.class,()->service.distribute(command,CorrespondenceActorRole.PRESIDENT_OFFICE));
        verifyNoInteractions(pdf);
    }

    @Test void staleOfficeRevisionNeverGeneratesPdf() {
        var stale=new OfficeDispatchCommand(command.technicalId(),5,3,command.actorEmployeeId(),command.actorNameEnglish(),null);
        when(storage.dispatchId(stale.technicalId(),5,3)).thenReturn(Optional.empty());
        assertThrows(OfficeCompletionStateConflictException.class,()->service.distribute(stale,CorrespondenceActorRole.PRESIDENT_OFFICE));
        verifyNoInteractions(pdf);
    }

    @Test void repeatRequestUsesPersistedDispatchIdentityWithoutWriting() {
        when(storage.dispatchId(command.technicalId(),5,2)).thenReturn(Optional.of("existing-dispatch"));
        assertEquals(new OfficeDistributionService.DispatchResult("existing-dispatch", CorrespondenceState.WITH_DIRECTOR), service.distribute(command,CorrespondenceActorRole.PRESIDENT_OFFICE));
        verifyNoInteractions(pdf);
    }
}
