package org.badea.correspondence.application;

import org.badea.correspondence.workflow.CorrespondenceActorRole;
import org.badea.correspondence.workflow.CorrespondenceState;

public interface CorrespondenceTransitionRepository {

    CorrespondenceAccessContext getAccessContext(
            String technicalId);

    default void setOfficeHidden(String technicalId, boolean hidden, long expectedSequence) {
        throw new UnsupportedOperationException("Office visibility is unavailable");
    }

    void applyTransition(
            TransitionCorrespondenceCommand command,
            CorrespondenceState fromState,
            CorrespondenceState toState,
            CorrespondenceActorRole targetRole);
}