package org.badea.correspondence.application;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Objects;
import org.badea.correspondence.directory.DepartmentCode;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Pure snapshot merger. President-authored fields are immutable inputs. */
public final class OfficeDistributionPlanner {
    private final CorrespondenceDepartmentService departments;

    public OfficeDistributionPlanner(CorrespondenceDepartmentService departments) {
        this.departments = Objects.requireNonNull(departments);
    }

    public OfficeDistributionPlan plan(PresidentReviewState president, OfficeCompletionState office) {
        Objects.requireNonNull(president);
        Objects.requireNonNull(office);
        if (office.presidentReviewRevision() != president.revision()) {
            throw new IllegalArgumentException("Office completion references an outdated presidential review");
        }
        try {
            JSONObject p = new JSONObject(president.json());
            JSONObject o = new JSONObject(OfficeCompletionJsonValidator.validate(office.json()));
            if (p.getInt("schemaVersion") != 1) {
                throw new IllegalArgumentException("Unsupported President review schema");
            }
            boolean officeOnly = OfficeOnlyReview.selected(president.json());
            JSONArray presidentSelected = p.getJSONArray("selectedRecipientIds");
            boolean otherSelected = strings(presidentSelected).contains("other");
            var presidentTo = new ArrayList<>(codes(presidentSelected, true));
            var officeTo = codes(o.getJSONArray("selectedRecipientIds"), false);
            // Capture the explicit instruction before the implicit copy-only fallback adds 101.
            boolean officeExplicitlySelected = officeOnly
                    || presidentTo.contains(DistributionRecipients.PRESIDENT_OFFICE)
                    || officeTo.contains(DistributionRecipients.PRESIDENT_OFFICE);
            JSONArray presidentCopySelected = p.getJSONArray("selectedCopyRecipientIds");
            boolean otherCopySelected = strings(presidentCopySelected).contains("other");
            var presidentCopy = codes(presidentCopySelected, true)
                    .stream().filter(code -> !DistributionRecipients.PRESIDENT_OFFICE.equals(code)).toList();
            var officeCopy = codes(o.getJSONArray("selectedCopyRecipientIds"), false)
                    .stream().filter(code -> !DistributionRecipients.PRESIDENT_OFFICE.equals(code)).toList();
            if (otherCopySelected && officeCopy.isEmpty()) {
                throw new IllegalArgumentException("Office must specify the Other copy recipient");
            }
            if (officeOnly) {
                if (officeTo.stream().anyMatch(code -> !DistributionRecipients.PRESIDENT_OFFICE.equals(code))
                        || !o.getString("otherRecipient").isBlank()) {
                    throw new IllegalArgumentException("Office-only review cannot add other primary recipients");
                }
                presidentTo.add(DistributionRecipients.PRESIDENT_OFFICE);
            } else if (presidentTo.isEmpty() && officeTo.isEmpty()
                    && !otherSelected && (!presidentCopy.isEmpty() || !officeCopy.isEmpty())) {
                // With informational copies only, the mandatory Office is the primary addressee.
                presidentTo.add(DistributionRecipients.PRESIDENT_OFFICE);
            }
            // "Other" is a printable instruction, not a numeric routing identifier.
            // When it was the only presidential selection, Office must specify a real
            // To (including 101 to complete locally). Do not infer an external recipient.
            DistributionRecipients recipients = DistributionRecipients.merge(
                    presidentTo, presidentCopy, officeTo, officeCopy);
            if (otherCopySelected && officeCopy.stream().noneMatch(recipients.copy()::contains))
                throw new IllegalArgumentException("Office must specify an informational Other copy recipient");
            for (DepartmentCode department : recipients.to()) departments.requireDepartment(department);
            for (DepartmentCode department : recipients.copy()) departments.requireDepartment(department);
            LinkedHashSet<String> actions = new LinkedHashSet<>();
            actions.addAll(strings(p.getJSONArray("selectedActionCodes")));
            actions.addAll(strings(o.getJSONArray("selectedActionCodes")));
            return new OfficeDistributionPlan(
                    president.revision(), office.revision(), recipients, new ArrayList<>(actions),
                    p.optString("typedExplanation", ""), o.getString("typedExplanation"),
                    o.getString("officeNotes"), otherRecipient(p, o, otherSelected), o.getString("otherAction"),
                    new PresidentInkReviewParser().parse(president.json()).explanationPages(),
                    officeExplicitlySelected);
        } catch (JSONException invalid) {
            throw new IllegalArgumentException("Invalid Office/President distribution snapshots", invalid);
        }
    }

    private static String otherRecipient(JSONObject president, JSONObject office, boolean selected) {
        String original = selected ? president.optString("otherRecipient", "") : "";
        String addition = office.getString("otherRecipient");
        if (original.isBlank()) return addition;
        if (addition.isBlank() || original.equals(addition)) return original;
        return original + "\n" + addition;
    }

    private static List<DepartmentCode> codes(JSONArray array, boolean allowOther) {
        List<DepartmentCode> result = new ArrayList<>();
        if (array.length() > 100) throw new IllegalArgumentException("Too many departments");
        for (int i = 0; i < array.length(); i++) {
            Object raw = array.get(i);
            if (!(raw instanceof String text)) throw new IllegalArgumentException("Invalid department code");
            if (allowOther && "other".equals(text)) continue;
            result.add(new DepartmentCode(text));
        }
        return List.copyOf(result);
    }

    private static List<String> strings(JSONArray array) {
        List<String> result = new ArrayList<>();
        if (array.length() > 100) throw new IllegalArgumentException("Too many action codes");
        for (int i = 0; i < array.length(); i++) {
            Object raw = array.get(i);
            if (!(raw instanceof String text) || text.isBlank() || text.length() > 100) {
                throw new IllegalArgumentException("Invalid action code");
            }
            result.add(text);
        }
        return List.copyOf(result);
    }
}
