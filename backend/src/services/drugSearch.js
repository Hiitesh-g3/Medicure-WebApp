import DrugCatalog from "../models/DrugCatalog.js";

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Case-insensitive catalog lookup by brand or generic name. User input is never used as a raw regex. */
export async function searchDrugs(name) {
  const regex = new RegExp(escapeRegex(String(name).trim()), "i");
  const medicines = await DrugCatalog.find({
    $or: [{ brand_name: regex }, { generic_name: regex }],
  }).limit(10);

  return medicines.map((med) => {
    const janAlt = med.price_list?.filter((p) => p.vendor?.toLowerCase().includes("jan"));
    return {
      brand_name: med.brand_name,
      generic_name: med.generic_name,
      description: med.description || "No description available yet.",
      side_effects: med.side_effects || [],
      form: med.form || "N/A",
      active_ingredients: med.active_ingredients || [],
      jan_aushadhi_alternatives: janAlt?.length ? janAlt : [],
    };
  });
}
