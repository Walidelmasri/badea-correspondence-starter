package org.badea.correspondence.infrastructure.alfresco;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import java.io.ByteArrayInputStream;
import java.util.List;
import org.alfresco.model.ContentModel;
import org.alfresco.service.cmr.repository.ChildAssociationRef;
import org.alfresco.service.cmr.repository.ContentReader;
import org.alfresco.service.cmr.repository.ContentService;
import org.alfresco.service.cmr.repository.NodeRef;
import org.alfresco.service.cmr.repository.NodeService;
import org.alfresco.service.namespace.QName;
import org.junit.jupiter.api.Test;
import org.badea.correspondence.application.DepartmentAssignment;
import org.badea.correspondence.application.DepartmentAssignmentStatus;
import org.badea.correspondence.application.DepartmentRecipientType;
import org.badea.correspondence.application.DistributionRecipients;
import org.badea.correspondence.application.OfficeDispatchCommand;
import org.badea.correspondence.application.OfficeDistributionPlan;
import org.badea.correspondence.directory.DepartmentCode;
import org.badea.correspondence.directory.EmployeeId;
import org.badea.correspondence.workflow.CorrespondenceAction;
import org.badea.correspondence.workflow.CorrespondenceState;
import org.badea.correspondence.workflow.CorrespondenceActorRole;

class AlfrescoOfficeDistributionRepositoryTest {
    private final NodeService nodes = mock(NodeService.class);
    private final ContentService content = mock(ContentService.class);
    private final CorrespondenceNodeLocator locator = mock(CorrespondenceNodeLocator.class);
    private final AlfrescoCorrespondenceRepository transitions = mock(AlfrescoCorrespondenceRepository.class);
    private final AlfrescoPresidentGeneratedDocumentStore documents = mock(
            AlfrescoPresidentGeneratedDocumentStore.class);
    private final NodeRef parent = new NodeRef("workspace://SpacesStore/00000000-0000-0000-0000-000000000101");
    private final NodeRef original = new NodeRef("workspace://SpacesStore/00000000-0000-0000-0000-000000000102");
    private final NodeRef annotated = new NodeRef("workspace://SpacesStore/00000000-0000-0000-0000-000000000103");
    private final NodeRef oldAnnotation = new NodeRef("workspace://SpacesStore/00000000-0000-0000-0000-000000000104");
    private final AlfrescoOfficeDistributionRepository repository = new AlfrescoOfficeDistributionRepository(nodes,
            content, locator, transitions, documents);

    private ChildAssociationRef assoc(NodeRef child) {
        ChildAssociationRef association = mock(ChildAssociationRef.class);
        when(association.getTypeQName()).thenReturn(ContentModel.ASSOC_CONTAINS);
        when(association.getChildRef()).thenReturn(child);
        return association;
    }

    private static final String TECHNICAL_ID = "b9ff7420-3ae3-4b19-9a35-42fe2ba29c91";
    private OfficeDispatchCommand prepareDispatch(boolean explicitlyOfficeOnly) {
        when(locator.locate(TECHNICAL_ID)).thenReturn(parent);
        when(nodes.getProperty(parent, AlfrescoDepartmentAssignmentReader.q("technicalId"))).thenReturn(TECHNICAL_ID);
        when(nodes.getProperty(parent, AlfrescoDepartmentAssignmentReader.q("state"))).thenReturn("WITH_PRESIDENT_OFFICE");
        when(nodes.getProperty(parent, AlfrescoDepartmentAssignmentReader.q("presidentOfficeOnly"))).thenReturn(explicitlyOfficeOnly);
        when(nodes.getProperty(parent, AlfrescoDepartmentAssignmentReader.q("documentNumber"))).thenReturn("117/20261228/1");
        when(nodes.getChildAssocs(parent)).thenReturn(List.of());
        ChildAssociationRef createdAssignment = assoc(original);
        when(nodes.createNode(eq(parent), eq(ContentModel.ASSOC_CONTAINS), any(QName.class),
                eq(AlfrescoDepartmentAssignmentReader.TYPE), anyMap())).thenReturn(createdAssignment);
        return new OfficeDispatchCommand(TECHNICAL_ID, 5, 2, new EmployeeId("99"), "Office", null, explicitlyOfficeOnly);
    }

    private static byte[] testSheet() throws Exception {
        try (var pdf = new org.apache.pdfbox.pdmodel.PDDocument();
                var out = new java.io.ByteArrayOutputStream()) {
            pdf.addPage(new org.apache.pdfbox.pdmodel.PDPage());
            pdf.save(out);
            return out.toByteArray();
        }
    }

    private static DepartmentAssignment assignment(String department, DepartmentRecipientType type) {
        return new DepartmentAssignment("assignment-" + department, TECHNICAL_ID,
                new DepartmentCode(department), type, DepartmentAssignmentStatus.PENDING,
                "99", java.time.Instant.parse("2026-12-28T07:00:00Z"), null, null, null);
    }

    @Test void officeCompletionWritesCopyAndPacketThenArchivesWithNoDirectorAssignment() throws Exception {
        var command = prepareDispatch(false);
        var recipients = new DistributionRecipients(List.of(DistributionRecipients.PRESIDENT_OFFICE),
                List.of(new DepartmentCode("118")));
        var plan = new OfficeDistributionPlan(5, 2, recipients, List.of(), "", "", "", "", "");
        String dispatch = repository.distribute(command, plan, testSheet(),
                List.of(assignment("118", DepartmentRecipientType.COPY)));
        var order = inOrder(documents, nodes, transitions);
        order.verify(documents).saveOffice(eq(TECHNICAL_ID), eq(5L), eq(2L), eq("OFFICIAL_ACTION_SHEET"),
                eq("official-arabic-action-sheet.pdf"), any(byte[].class), eq(command.actorEmployeeId()));
        order.verify(documents).saveOffice(eq(TECHNICAL_ID), eq(5L), eq(2L), eq("CORRESPONDENCE_PACKET"),
                eq("correspondence-packet.pdf"), any(byte[].class), eq(command.actorEmployeeId()));
        order.verify(nodes).createNode(eq(parent), eq(ContentModel.ASSOC_CONTAINS), any(QName.class),
                eq(AlfrescoDepartmentAssignmentReader.TYPE), argThat(props ->
                        "COPY".equals(props.get(AlfrescoDepartmentAssignmentReader.q("assignmentRecipientType")))
                        && "118".equals(props.get(AlfrescoDepartmentAssignmentReader.q("assignmentDepartmentCode")))));
        order.verify(transitions).applyTransition(argThat(action -> action.action() == CorrespondenceAction.MARK_DONE),
                eq(CorrespondenceState.WITH_PRESIDENT_OFFICE), eq(CorrespondenceState.ARCHIVED), isNull());
        order.verify(nodes).setProperty(parent, AlfrescoDepartmentAssignmentReader.q("officeOnlyCompletedDispatchId"), dispatch);
        verify(transitions, never()).applyTransition(any(), any(), eq(CorrespondenceState.WITH_DIRECTOR), any());
        verify(nodes, times(1)).createNode(eq(parent), eq(ContentModel.ASSOC_CONTAINS), any(QName.class),
                eq(AlfrescoDepartmentAssignmentReader.TYPE), anyMap());
    }

    @Test void normalDepartmentToStillTransitionsToDirector() throws Exception {
        var command = prepareDispatch(false);
        var recipients = new DistributionRecipients(List.of(new DepartmentCode("117")),
                List.of(new DepartmentCode("118")));
        var plan = new OfficeDistributionPlan(5, 2, recipients, List.of(), "", "", "", "", "");
        repository.distribute(command, plan, testSheet(),
                List.of(assignment("117", DepartmentRecipientType.TO), assignment("118", DepartmentRecipientType.COPY)));
        verify(transitions).applyTransition(argThat(action -> action.action() == CorrespondenceAction.DISTRIBUTE_TO_DEPARTMENTS),
                eq(CorrespondenceState.WITH_PRESIDENT_OFFICE), eq(CorrespondenceState.WITH_DIRECTOR), eq(CorrespondenceActorRole.DIRECTOR));
        verify(nodes, never()).setProperty(eq(parent), eq(AlfrescoDepartmentAssignmentReader.q("officeOnlyCompletedDispatchId")), any());
    }

    @Test void cannotArchiveIfOfficeWasNotTheOnlyPrimaryRecipient() throws Exception {
        var command = prepareDispatch(true);
        var recipients = new DistributionRecipients(List.of(new DepartmentCode("117")), List.of());
        var plan = new OfficeDistributionPlan(5, 2, recipients, List.of(), "", "", "", "", "");
        assertThrows(IllegalStateException.class, () -> repository.distribute(command, plan, testSheet(),
                List.of(assignment("117", DepartmentRecipientType.TO))));
        verifyNoInteractions(documents, transitions);
    }

    @Test
    void usesCurrentAnnotatedRenditionWithoutDuplicatingItsOriginal() {
        ChildAssociationRef originalAssoc = assoc(original);
        ChildAssociationRef oldAnnotationAssoc = assoc(oldAnnotation);
        ChildAssociationRef annotatedAssoc = assoc(annotated);

        when(nodes.getChildAssocs(parent)).thenReturn(
                List.of(originalAssoc, oldAnnotationAssoc, annotatedAssoc));
        when(nodes.getType(original)).thenReturn(ContentModel.TYPE_CONTENT);
        when(nodes.getProperty(original, ContentModel.PROP_NAME)).thenReturn("base.pdf");
        when(nodes.getType(annotated)).thenReturn(AlfrescoPresidentGeneratedDocumentStore.TYPE);
        when(nodes.getType(oldAnnotation)).thenReturn(AlfrescoPresidentGeneratedDocumentStore.TYPE);
        for (NodeRef node : List.of(annotated, oldAnnotation)) {
            when(nodes.getProperty(node, AlfrescoPresidentGeneratedDocumentStore.KIND)).thenReturn("ANNOTATED_PDF");
            when(nodes.getProperty(node, AlfrescoPresidentGeneratedDocumentStore.SOURCE)).thenReturn(original.getId());
        }
        when(nodes.getProperty(annotated, AlfrescoPresidentGeneratedDocumentStore.REVISION)).thenReturn(7L);
        when(nodes.getProperty(oldAnnotation, AlfrescoPresidentGeneratedDocumentStore.REVISION)).thenReturn(6L);
        ContentReader reader = mock(ContentReader.class);
        byte[] inkPdf = "%PDF-current-annotation".getBytes(java.nio.charset.StandardCharsets.US_ASCII);
        when(content.getReader(annotated, ContentModel.PROP_CONTENT)).thenReturn(reader);
        when(reader.exists()).thenReturn(true);
        when(reader.getContentInputStream()).thenReturn(new ByteArrayInputStream(inkPdf));
        var result = repository.distributionDocuments(parent, 8L);
        assertEquals(1, result.size());
        assertArrayEquals(inkPdf, result.getFirst());
        verify(content, never()).getReader(original, ContentModel.PROP_CONTENT);
    }
    @Test
    void packetPreservesEarlierFinalizedInkAndIncludesSeparateNewRoundPdf() {
        NodeRef followUp = new NodeRef("workspace://SpacesStore/00000000-0000-0000-0000-000000000105");
        ChildAssociationRef originalAssoc = assoc(original);
        ChildAssociationRef annotationAssoc = assoc(annotated);
        ChildAssociationRef followUpAssoc = assoc(followUp);
        when(nodes.getChildAssocs(parent)).thenReturn(List.of(originalAssoc, followUpAssoc, annotationAssoc));
        when(nodes.getType(original)).thenReturn(ContentModel.TYPE_CONTENT);
        when(nodes.getType(followUp)).thenReturn(ContentModel.TYPE_CONTENT);
        when(nodes.getType(annotated)).thenReturn(AlfrescoPresidentGeneratedDocumentStore.TYPE);
        when(nodes.getProperty(original, ContentModel.PROP_NAME)).thenReturn("z-round-1.pdf");
        when(nodes.getProperty(followUp, ContentModel.PROP_NAME)).thenReturn("a-round-2.pdf");
        when(nodes.getProperty(original, AlfrescoDepartmentAssignmentReader.q("sourceDocumentCycle")))
                .thenReturn(1L);
        when(nodes.getProperty(followUp, AlfrescoDepartmentAssignmentReader.q("sourceDocumentCycle")))
                .thenReturn(2L);
        when(nodes.getProperty(annotated, AlfrescoPresidentGeneratedDocumentStore.KIND))
                .thenReturn("ANNOTATED_PDF");
        when(nodes.getProperty(annotated, AlfrescoPresidentGeneratedDocumentStore.REVISION))
                .thenReturn(2L);
        when(nodes.getProperty(annotated, AlfrescoPresidentGeneratedDocumentStore.SOURCE))
                .thenReturn(original.getId());
        var annotatedReader = mock(ContentReader.class);
        var followUpReader = mock(ContentReader.class);
        when(content.getReader(annotated, ContentModel.PROP_CONTENT)).thenReturn(annotatedReader);
        when(content.getReader(followUp, ContentModel.PROP_CONTENT)).thenReturn(followUpReader);
        when(annotatedReader.exists()).thenReturn(true);
        when(followUpReader.exists()).thenReturn(true);
        var annotatedBytes = "%PDF-ink-preserved".getBytes(java.nio.charset.StandardCharsets.US_ASCII);
        var newBytes = "%PDF-new-round-2".getBytes(java.nio.charset.StandardCharsets.US_ASCII);
        when(annotatedReader.getContentInputStream()).thenReturn(new ByteArrayInputStream(annotatedBytes));
        when(followUpReader.getContentInputStream()).thenReturn(new ByteArrayInputStream(newBytes));
        var included = repository.distributionDocuments(parent, 3L);
        assertEquals(2, included.size());
        assertArrayEquals(annotatedBytes, included.get(0));
        assertArrayEquals(newBytes, included.get(1));
        verify(content, never()).getReader(original, ContentModel.PROP_CONTENT);
    }

}
