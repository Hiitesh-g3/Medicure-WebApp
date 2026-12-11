const NOT_DETECTED = {
  medicine_name: "Not clearly detected",
  brand_name: "",
  generic_name: "",
  composition: "",
  uses: "Not enough information to determine uses.",
  side_effects: "",
  precautions: "",
  drug_interactions: "",
  notes: "The system could not confidently identify the medicine. Try a clearer image.",
  alternatives: [],
};

const toAlternative = (alt) =>
  typeof alt === "string"
    ? {
        name: alt,
        availability: "Available at most pharmacies",
        price_comparison: "Cheaper alternative",
        notes: "",
      }
    : alt;

/** Maps the ML pipeline output to the shape the UI renders. */
export function formatMlResult(data) {
  const med = data?.ai_parsed?.medicines?.[0] || null;
  if (!med) return { result: NOT_DETECTED, med: null };
  return {
    med,
    result: {
      medicine_name: med.brand_name,
      brand_name: med.brand_name,
      generic_name: med.generic_name,
      composition: med.composition,
      uses: med.uses,
      side_effects: med.side_effects,
      precautions: med.precautions,
      drug_interactions: med.interactions,
      notes: med.notes,
      alternatives: (med.cheaper_alternatives || []).map(toAlternative),
    },
  };
}
