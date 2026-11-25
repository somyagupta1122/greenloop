/**
 * GREENLOOP MATERIAL TAXONOMY & SCHEMA ENGINE
 * 
 * Formal definitions for all supported circular material categories.
 * Defines allowed subtypes, applicable fields, units, validation constraints,
 * dependencies, essential vs optional status, and question generation rules.
 */

export interface FieldDefinition {
  name: string;
  label: string;
  description: string;
  type: "select" | "text" | "number" | "boolean" | "multiselect";
  unit?: string;
  allowedUnits?: string[];
  options?: string[];
  isEssential: boolean;
  dependsOn?: { field: string; value: string | string[] };
  allowCustom?: boolean;
  allowUnknown?: boolean;
  placeholder?: string;
}

export interface MaterialCategorySchema {
  category: string;
  title: string;
  defaultUnit: string;
  allowedUnits: string[];
  subtypes: string[];
  fields: FieldDefinition[];
}

export const MATERIAL_TAXONOMY: Record<string, MaterialCategorySchema> = {
  timber: {
    category: "timber",
    title: "Timber & Wood",
    defaultUnit: "cubic_meters",
    allowedUnits: ["cubic_meters", "pieces", "tonnes", "linear_meters"],
    subtypes: ["Structural Timber Beams", "Wood Planks & Joists", "Plywood & Panels", "Wooden Scaffolding Planks", "Reclaimed Architectural Timber"],
    fields: [
      {
        name: "woodSpecies",
        label: "Wood Species",
        description: "Botanical or commercial species classification",
        type: "select",
        options: ["Teak (Sagwan)", "Sal", "Pine / Deodar", "Sheesham (Indian Rosewood)", "Marandi", "Rubberwood", "Engineered / Composite Wood"],
        isEssential: true,
        allowCustom: true,
        allowUnknown: true,
      },
      {
        name: "timberProfile",
        label: "Timber Profile / Cut",
        description: "Physical cut type of the timber asset",
        type: "select",
        options: ["Solid Beams / Baulks", "Sawn Planks", "Rafters / Purlins", "Plywood Sheets", "Batten / Laths"],
        isEssential: true,
        allowCustom: true,
        allowUnknown: false,
      },
      {
        name: "dimensions",
        label: "Dimensions (Section & Length)",
        description: "Cross-section thickness x width and typical length",
        type: "text",
        placeholder: "e.g. 150mm x 150mm x 3.5m",
        isEssential: true,
        allowCustom: true,
        allowUnknown: true,
      },
      {
        name: "moistureCondition",
        label: "Moisture Condition",
        description: "Estimated moisture content or seasoning state",
        type: "select",
        options: ["Kiln-Dried (< 12%)", "Air-Seasoned (12-18%)", "Wet / Green (> 19%)"],
        isEssential: false,
        allowCustom: false,
        allowUnknown: true,
      },
      {
        name: "chemicalTreatment",
        label: "Preservative Treatment",
        description: "Chemical or thermal preservation",
        type: "select",
        options: ["Pressure Treated (CCA / Boron)", "Creosote Treated", "Untreated Natural Wood", "Surface Painted / Varnished"],
        isEssential: false,
        allowCustom: true,
        allowUnknown: true,
      },
      {
        name: "defectsAndDecay",
        label: "Observed Surface & Structural Defects",
        description: "Biological decay, pest infestation or mechanical damage",
        type: "select",
        options: ["Sound (No decay, no pest damage)", "Minor Surface Weathering / Nail Holes", "Superficial Splits / Checks", "Active Borer / Termite Signs (Requires treatment)"],
        isEssential: true,
        allowCustom: true,
        allowUnknown: false,
      },
      {
        name: "reusabilityRating",
        label: "Circular Reusability Rating",
        description: "Intended circular pathway",
        type: "select",
        options: ["Direct Structural Reuse", "Secondary Architecture / Furniture", "Formwork / Non-structural Shoring", "Biomass / Crushing"],
        isEssential: true,
        allowCustom: false,
        allowUnknown: false,
      },
    ],
  },

  steel: {
    category: "steel",
    title: "Structural Steel & Rebar",
    defaultUnit: "tonnes",
    allowedUnits: ["tonnes", "pieces", "kilograms", "linear_meters"],
    subtypes: ["Structural Beams & Columns", "TMT Reinforcement Rebar", "Steel Channels & Angles", "Steel Plates & Sheets", "Pipes & Hollow Sections (RHS/SHS)"],
    fields: [
      {
        name: "sectionType",
        label: "Section Profile",
        description: "Structural cross-section type",
        type: "select",
        options: ["I-Beam / Universal Beam", "H-Column / Universal Column", "TMT Rebar (Thermo-Mechanically Treated)", "C-Channel (ISMC)", "Equal Angle (ISA)", "Rectangular Hollow Section (RHS)", "Circular Hollow Section (CHS / Pipe)", "Heavy Plate"],
        isEssential: true,
        allowCustom: true,
        allowUnknown: false,
      },
      {
        name: "grade",
        label: "Steel Grade / Standard",
        description: "Standard yield strength rating or IS code",
        type: "select",
        options: ["IS 2062 Grade E250 (Fe 410W)", "IS 2062 Grade E350 (Fe 490)", "IS 1786 Fe 500D (TMT Rebar)", "IS 1786 Fe 550D", "Commercial Mild Steel (Uncertified)"],
        isEssential: true,
        allowCustom: true,
        allowUnknown: true,
      },
      {
        name: "dimensions",
        label: "Section Designation & Dimensions",
        description: "Designation code or height x width x flange/web thickness",
        type: "text",
        placeholder: "e.g. ISMB 300 x 140 or 16mm Dia",
        isEssential: true,
        allowCustom: true,
        allowUnknown: true,
      },
      {
        name: "length",
        label: "Standard Section Length",
        description: "Length of individual segments or bars",
        type: "select",
        options: ["Long Straight Lengths (9m - 12m)", "Standard Medium Lengths (6m - 9m)", "Short Cut Pieces (2m - 6m)", "Irregular / Mixed Lengths"],
        isEssential: true,
        allowCustom: true,
        allowUnknown: true,
      },
      {
        name: "corrosionLevel",
        label: "Corrosion & Surface Integrity",
        description: "Oxidation level and structural section loss",
        type: "select",
        options: ["Clean / Mill Scale Intact", "Light Surface Flash Rust (No section loss)", "Moderate Pitting Rust (< 5% section loss)", "Heavy Exfoliation / Section Loss"],
        isEssential: true,
        allowCustom: false,
        allowUnknown: false,
      },
      {
        name: "fabricationCondition",
        label: "Fabrication & Attachment Condition",
        description: "Welded gussets, bolt holes, or straight demolition cut",
        type: "select",
        options: ["Straight Saw / Torch Cut (No attachments)", "Bolted Connections Intact", "Welded Gussets Attached", "Bent / Distorted Sections (Requires straightening)"],
        isEssential: false,
        allowCustom: true,
        allowUnknown: true,
      },
    ],
  },

  glass: {
    category: "glass",
    title: "Façade & Glazing",
    defaultUnit: "square_meters",
    allowedUnits: ["square_meters", "panels", "pieces", "tonnes"],
    subtypes: ["Double Glazed Units (DGU)", "Toughened / Tempered Glass Panels", "Laminated Safety Glass", "Monolithic Float Glass Sheets", "Framed Window & Curtain Wall Units"],
    fields: [
      {
        name: "glassType",
        label: "Glass Construction Type",
        description: "Processing and safety classification",
        type: "select",
        options: ["Toughened (Tempered) Safety Glass", "Laminated Safety Glass (PVB interlayer)", "Double Glazed Unit (DGU / IGU)", "Triple Glazed Unit (TGU)", "Annealed / Clear Float Glass", "Frosted / Textured Glass"],
        isEssential: true,
        allowCustom: true,
        allowUnknown: false,
      },
      {
        name: "thickness",
        label: "Glass Thickness",
        description: "Single pane thickness or unit makeup",
        type: "select",
        options: ["4mm", "6mm", "8mm", "10mm", "12mm", "12mm+ Architectural Glass", "DGU Unit (e.g. 6mm - 12mm Air - 6mm)"],
        isEssential: true,
        allowCustom: true,
        allowUnknown: true,
      },
      {
        name: "dimensions",
        label: "Panel Dimensions (Width x Height)",
        description: "Physical bounding size of panels",
        type: "text",
        placeholder: "e.g. 1200mm x 2400mm",
        isEssential: true,
        allowCustom: true,
        allowUnknown: true,
      },
      {
        name: "coatingTint",
        label: "Coating & Tint",
        description: "Thermal or solar performance treatment",
        type: "select",
        options: ["Clear (Uncoated)", "Low-E Thermal Coating", "Reflective Solar Control", "Tinted (Grey / Bronze / Blue / Green)"],
        isEssential: false,
        allowCustom: true,
        allowUnknown: true,
      },
      {
        name: "edgeCondition",
        label: "Edge Work & Condition",
        description: "Polishing and edge integrity",
        type: "select",
        options: ["Flat Polished Edges (Undamaged)", "Arissed / Chamfered Edges", "Minor Edge Shells / Chips (< 3mm)", "Rough Cut (Untreated)"],
        isEssential: true,
        allowCustom: false,
        allowUnknown: false,
      },
      {
        name: "frameStatus",
        label: "Framing Status",
        description: "Whether panels are loose glass or framed",
        type: "select",
        options: ["Frameless Glazing (Panels only)", "Thermally Broken Aluminium Framed", "Standard Commercial Aluminium Frame", "UPVC Framed"],
        isEssential: false,
        allowCustom: true,
        allowUnknown: true,
      },
    ],
  },

  mep: {
    category: "mep",
    title: "MEP & Building Systems",
    defaultUnit: "pieces",
    allowedUnits: ["pieces", "units", "sets", "tonnes"],
    subtypes: ["HVAC Chillers & Condensers", "Air Handling Units (AHU)", "Diesel Generator Sets (DG)", "Electrical Transformers & Switchgear", "Water Pumps & Motors", "Cable Trays & Conduits"],
    fields: [
      {
        name: "equipmentType",
        label: "Equipment Category",
        description: "Primary MEP classification",
        type: "select",
        options: ["Water-Cooled Chiller", "Air-Cooled Chiller", "Air Handling Unit (AHU)", "Diesel Generator (DG Set)", "Distribution Transformer", "Centrifugal Water Pump", "Electric Motor", "LT / HT Switchgear Panel"],
        isEssential: true,
        allowCustom: true,
        allowUnknown: false,
      },
      {
        name: "manufacturerBrand",
        label: "Manufacturer & Model",
        description: "Brand name and model number from nameplate",
        type: "text",
        placeholder: "e.g. Blue Star / Carrier / Cummins / Kirloskar",
        isEssential: true,
        allowCustom: true,
        allowUnknown: true,
      },
      {
        name: "capacityRating",
        label: "Capacity / Power Rating",
        description: "Operating capacity in TR, kVA, kW, or HP",
        type: "text",
        placeholder: "e.g. 150 TR, 250 kVA, 75 kW, 15 HP",
        isEssential: true,
        allowCustom: true,
        allowUnknown: true,
      },
      {
        name: "equipmentAgeYears",
        label: "Equipment Age / Installation Year",
        description: "Approximate years of operation",
        type: "select",
        options: ["< 2 Years (Near New)", "2 - 5 Years (Prime Working Condition)", "5 - 10 Years (Operational)", "10+ Years (End of Primary Service)"],
        isEssential: true,
        allowCustom: true,
        allowUnknown: true,
      },
      {
        name: "operationalStatus",
        label: "Current Operational Status",
        description: "Functional condition prior to / post decommissioning",
        type: "select",
        options: ["Fully Operational (Tested prior to removal)", "Operational (Decommissioned without recent test)", "Requires Servicing / Minor Repair", "Salvage / Spare Parts Only"],
        isEssential: true,
        allowCustom: false,
        allowUnknown: false,
      },
      {
        name: "maintenanceHistory",
        label: "Service Records & Logs",
        description: "Availability of OEM maintenance logs",
        type: "select",
        options: ["Complete OEM Service Records Available", "Partial Service Logs Available", "No Service Records"],
        isEssential: false,
        allowCustom: false,
        allowUnknown: true,
      },
    ],
  },

  concrete: {
    category: "concrete",
    title: "Concrete & Aggregates",
    defaultUnit: "tonnes",
    allowedUnits: ["tonnes", "cubic_meters", "truckloads"],
    subtypes: ["Recycled Concrete Aggregate (RCA)", "Precast Concrete Slabs & Panels", "Concrete Kerbstones & Pavers", "Crushed Concrete Base (GSB)"],
    fields: [
      {
        name: "aggregateFraction",
        label: "Aggregate Size / Fraction",
        description: "Grading or precast product type",
        type: "select",
        options: ["Coarse RCA (40mm - 20mm)", "Fine RCA (20mm - 10mm)", "Manufactured Sand / Screenings (< 10mm)", "Sub-base (0-40mm Granular)", "Solid Precast Elements"],
        isEssential: true,
        allowCustom: true,
        allowUnknown: false,
      },
      {
        name: "contaminationLevel",
        label: "Purity & Contamination",
        description: "Debris, brick, plastic or wood inclusion percentage",
        type: "select",
        options: ["High Purity (> 98% clean crushed concrete)", "Commercial Grade (< 5% brick/mortar inclusion)", "Demolition Rubble (Contains mixed masonry)"],
        isEssential: true,
        allowCustom: false,
        allowUnknown: false,
      },
      {
        name: "rebarExtractionStatus",
        label: "Rebar Extraction",
        description: "Magnetic separation of steel reinforcement",
        type: "select",
        options: ["100% Magnetically Separated (No loose rebar)", "Minor Rebar Inclusions", "Unprocessed (Contains intact steel)"],
        isEssential: true,
        allowCustom: false,
        allowUnknown: false,
      },
    ],
  },

  bricks: {
    category: "bricks",
    title: "Bricks & Masonry",
    defaultUnit: "pieces",
    allowedUnits: ["pieces", "pallets", "tonnes", "cubic_meters"],
    subtypes: ["Reclaimed Red Clay Bricks", "Fly Ash Bricks", "Autoclaved Aerated Concrete (AAC) Blocks", "Concrete Solid Blocks"],
    fields: [
      {
        name: "brickType",
        label: "Brick / Block Type",
        description: "Material composition and manufacturing method",
        type: "select",
        options: ["Traditional Red Clay Brick (Wire-cut)", "Traditional Red Clay Brick (Handmade)", "Fly Ash Brick", "AAC Lightweight Block", "Solid Concrete Masonry Block"],
        isEssential: true,
        allowCustom: true,
        allowUnknown: false,
      },
      {
        name: "cleaningStatus",
        label: "Mortar Cleaning Status",
        description: "Whether mortar has been chipped off for re-laying",
        type: "select",
        options: ["Cleaned & Stacked (Lime/cement mortar removed)", "Partially Cleaned", "Uncleaned (Adhered mortar intact)"],
        isEssential: true,
        allowCustom: false,
        allowUnknown: false,
      },
      {
        name: "intactRatio",
        label: "Whole vs Bat Ratio",
        description: "Percentage of intact whole bricks",
        type: "select",
        options: ["95%+ Whole Intact Bricks", "80-95% Whole Bricks", "Mixed Bats & Halves (Suitable for infill)"],
        isEssential: true,
        allowCustom: false,
        allowUnknown: false,
      },
    ],
  },

  solar: {
    category: "solar",
    title: "Solar Panels & PV Equipment",
    defaultUnit: "pieces",
    allowedUnits: ["pieces", "kWp", "pallets"],
    subtypes: ["Monocrystalline Solar PV Modules", "Polycrystalline Solar PV Modules", "Bifacial Solar Modules", "Solar Inverters & String Controllers"],
    fields: [
      {
        name: "pvTechnology",
        label: "PV Cell Technology",
        description: "Photovoltaic cell architecture",
        type: "select",
        options: ["Monocrystalline PERC", "Polycrystalline", "Bifacial Glass-Glass", "Thin Film (CdTe/CIGS)"],
        isEssential: true,
        allowCustom: true,
        allowUnknown: true,
      },
      {
        name: "ratedPowerWp",
        label: "Rated Power Capacity (Wp)",
        description: "Nominal peak power per panel",
        type: "select",
        options: ["300W - 350W", "350W - 400W", "400W - 450W", "500W - 550W+ High Output"],
        isEssential: true,
        allowCustom: true,
        allowUnknown: true,
      },
      {
        name: "manufacturerBrand",
        label: "Brand & Manufacturer",
        description: "Tier 1 or commercial module manufacturer",
        type: "text",
        placeholder: "e.g. Tata Power Solar, Adani, Canadian Solar, Longi, Trina",
        isEssential: true,
        allowCustom: true,
        allowUnknown: true,
      },
      {
        name: "physicalCondition",
        label: "Glass & Backsheet Condition",
        description: "Absence of snail trails, hotspots or micro-cracks",
        type: "select",
        options: ["Flawless (No hotspots, clear glass, intact backsheet)", "Minor Discoloration / Weathered Frame", "Micro-cracked Glass / Backsheet Delamination"],
        isEssential: true,
        allowCustom: false,
        allowUnknown: false,
      },
      {
        name: "vocIscTesting",
        label: "Electrical Output Verification",
        description: "Open-circuit voltage (Voc) & short-circuit current (Isc) check",
        type: "select",
        options: ["Bench Tested (Voc & Isc meet 90%+ of datasheet)", "Untested Salvage"],
        isEssential: false,
        allowCustom: false,
        allowUnknown: true,
      },
    ],
  },

  plastics: {
    category: "plastics",
    title: "Plastics & Storage Tanks",
    defaultUnit: "tonnes",
    allowedUnits: ["tonnes", "pieces", "kilograms"],
    subtypes: [
      "Rotomolded Water Storage Tanks (HDPE)",
      "HDPE / PP Bulk Containers & Drums",
      "uPVC Pipes & Conduits",
      "Polycarbonate Sheets & Skylights",
      "Regrind / Recycled Polymer Pellets",
    ],
    fields: [
      {
        name: "polymerType",
        label: "Polymer Material Type",
        description: "Polymer resin classification",
        type: "select",
        options: ["HDPE (High-Density Polyethylene)", "LLDPE / LDPE (Rotomolding)", "uPVC (Unplasticized Polyvinyl Chloride)", "Polycarbonate (Clear / Tinted)", "Polypropylene (PP)", "FRP / GRP Composite"],
        isEssential: true,
        allowCustom: true,
        allowUnknown: true,
      },
      {
        name: "tankCapacity",
        label: "Storage Tank Capacity / Volume",
        description: "Rated storage capacity in liters",
        type: "select",
        options: ["500 Liters", "1,000 Liters", "1,500 Liters", "2,000 Liters", "5,000 Liters", "10,000 Liters", "Non-tank / Pipe / Sheet"],
        isEssential: true,
        allowCustom: true,
        allowUnknown: false,
      },
      {
        name: "wallLayers",
        label: "Tank Layer Construction",
        description: "Rotomolded wall specification",
        type: "select",
        options: ["3-Layer (Foam Insulated / UV Protected)", "4-Layer (Heavy Duty Anti-Bacterial)", "2-Layer Standard", "Single Layer Industrial"],
        isEssential: false,
        allowCustom: false,
        allowUnknown: true,
      },
      {
        name: "physicalCondition",
        label: "Physical Condition & Integrity",
        description: "Leak-free test and structural condition",
        type: "select",
        options: ["Intact & Leak-Tested (Ready for water storage)", "Sound Structure (Minor scratches, no cracks)", "Repaired / Patched (Non-potable use)", "Scrap / Suitable for Granulation only"],
        isEssential: true,
        allowCustom: false,
        allowUnknown: false,
      },
      {
        name: "priorContents",
        label: "Previous Stored Contents",
        description: "History of contents to ensure safety",
        type: "select",
        options: ["Potable Drinking Water", "Construction Borewell / Curing Water", "Rainwater Harvesting", "Non-potable / Graywater", "Chemical / Industrial (Decommissioned)"],
        isEssential: true,
        allowCustom: false,
        allowUnknown: false,
      },
      {
        name: "reusabilityRating",
        label: "Circular Reusability Pathway",
        description: "Target application for circular economy",
        type: "select",
        options: ["Direct Site Water Storage", "Rainwater Harvesting / Landscape Irrigation", "Concrete Batching Water Buffer", "Mechanical Shredding & Regrind"],
        isEssential: true,
        allowCustom: false,
        allowUnknown: false,
      },
    ],
  },
};

/**
 * Returns the normalized category schema. Falls back to steel if unrecognized.
 */
export function getMaterialSchema(category: string): MaterialCategorySchema {
  const norm = (category || "").toLowerCase().trim();
  if (norm.includes("wood") || norm.includes("timber")) return MATERIAL_TAXONOMY.timber;
  if (norm.includes("steel") || norm.includes("rebar") || norm.includes("metal")) return MATERIAL_TAXONOMY.steel;
  if (norm.includes("glass") || norm.includes("glaz") || norm.includes("facade")) return MATERIAL_TAXONOMY.glass;
  if (norm.includes("mep") || norm.includes("chiller") || norm.includes("pump") || norm.includes("hvac") || norm.includes("transformer")) return MATERIAL_TAXONOMY.mep;
  if (norm.includes("concrete") || norm.includes("aggregate") || norm.includes("rca")) return MATERIAL_TAXONOMY.concrete;
  if (norm.includes("brick") || norm.includes("masonry") || norm.includes("block")) return MATERIAL_TAXONOMY.bricks;
  if (norm.includes("solar") || norm.includes("pv")) return MATERIAL_TAXONOMY.solar;
  if (
    norm.includes("plastic") ||
    norm.includes("polymer") ||
    norm.includes("tank") ||
    norm.includes("hdpe") ||
    norm.includes("pvc") ||
    norm.includes("sintex") ||
    norm.includes("water storage")
  ) {
    return MATERIAL_TAXONOMY.plastics;
  }
  return MATERIAL_TAXONOMY.steel;
}

/**
 * Detects if a set of visual observation keywords or labels contradicts the declared category.
 */
export function detectCategoryVisualMismatch(
  declaredCategory: string,
  visualKeywords: string[]
): { isMismatch: boolean; detectedCategory?: string; explanation?: string } {
  const normDecl = (declaredCategory || "").toLowerCase().trim();
  const joined = visualKeywords.join(" ").toLowerCase();

  const isTimberDeclared = normDecl.includes("timber") || normDecl.includes("wood");
  const isSteelDeclared = normDecl.includes("steel") || normDecl.includes("rebar");
  const isGlassDeclared = normDecl.includes("glass") || normDecl.includes("glaz");
  const isMepDeclared = normDecl.includes("mep") || normDecl.includes("equipment");

  const showsSteel = joined.includes("steel") || joined.includes("i-beam") || joined.includes("h-beam") || joined.includes("flange") || joined.includes("rebar") || joined.includes("tmt") || joined.includes("mill scale") || joined.includes("rust");
  const showsWood = joined.includes("timber") || joined.includes("wood") || joined.includes("grain") || joined.includes("lumber") || joined.includes("plank") || joined.includes("bark");
  const showsGlass = joined.includes("glass") || joined.includes("glazing") || joined.includes("reflective") || joined.includes("transparent panel") || joined.includes("dgu");
  const showsMep = joined.includes("compressor") || joined.includes("generator") || joined.includes("chiller") || joined.includes("nameplate") || joined.includes("transformer");

  if (isTimberDeclared && showsSteel && !showsWood) {
    return {
      isMismatch: true,
      detectedCategory: "steel",
      explanation: "The uploaded photograph shows structural steel elements, but the listing category is Timber.",
    };
  }

  if (isSteelDeclared && showsWood && !showsSteel) {
    return {
      isMismatch: true,
      detectedCategory: "timber",
      explanation: "The uploaded photograph shows timber/wood material, but the listing category is Steel.",
    };
  }

  if (isGlassDeclared && (showsSteel || showsWood) && !showsGlass) {
    return {
      isMismatch: true,
      detectedCategory: showsSteel ? "steel" : "timber",
      explanation: "The uploaded photograph does not appear to show architectural glazing or glass panels.",
    };
  }

  if (isMepDeclared && (showsSteel || showsWood) && !showsMep) {
    return {
      isMismatch: true,
      detectedCategory: showsSteel ? "steel" : "timber",
      explanation: "The uploaded photograph shows bulk raw materials rather than mechanical/electrical equipment.",
    };
  }

  return { isMismatch: false };
}

export interface QuickPublishMissingField {
  field: string;
  label: string;
  reason: string;
}

export interface QuickPublishValidationResult {
  isValid: boolean;
  missingFields: QuickPublishMissingField[];
  error?: string;
}

/**
 * Validates whether a Material Passport contains all mandatory, verified
 * information required to be published as a fixed-price product on the marketplace.
 * Never silently guesses missing fields or assumes placeholder values.
 */
export function validateQuickPublishCompleteness(
  material: any,
  project?: any
): QuickPublishValidationResult {
  const missing: QuickPublishMissingField[] = [];

  // 1. Material Name
  const name = typeof material?.name === "string" ? material.name.trim() : "";
  if (!name) {
    missing.push({
      field: "name",
      label: "Material Name",
      reason: "Descriptive product title is required for marketplace listings",
    });
  }

  // 2. Material Type / Category
  const type = typeof material?.type === "string" ? material.type.trim().toLowerCase() : "";
  if (!type) {
    missing.push({
      field: "type",
      label: "Material Category",
      reason: "A valid circular material category must be selected",
    });
  }

  // 3. Quantity
  const qty = Number(material?.quantityT);
  if (!Number.isFinite(qty) || qty <= 0) {
    missing.push({
      field: "quantityT",
      label: "Available Quantity",
      reason: "Available quantity must be a positive number greater than 0",
    });
  }

  // 4. Fixed Asking Price (Quick Publish is non-negotiable instant checkout)
  const price = Number(material?.pricePerT);
  if (!Number.isFinite(price) || price <= 0) {
    missing.push({
      field: "pricePerT",
      label: "Fixed Unit Price",
      reason: "Quick Publish requires a fixed non-negotiable price per tonne / unit",
    });
  }

  // 5. Physical Condition
  const condition = typeof material?.condition === "string" ? material.condition.trim().toLowerCase() : "";
  if (!condition || !["good", "fair", "poor"].includes(condition)) {
    missing.push({
      field: "condition",
      label: "Physical Condition",
      reason: "Condition classification (Good, Fair, or Poor) is mandatory",
    });
  }

  // 6. Quality Grade
  const grade = typeof material?.grade === "string" ? material.grade.trim() : "";
  if (!grade) {
    missing.push({
      field: "grade",
      label: "Quality Grade",
      reason: "Quality grade (e.g. Grade A, B, or C) must be confirmed",
    });
  }

  // 7. Photographs / Visual Evidence (Must have at least one genuine photograph)
  const hasPhotos = Boolean(
    (Array.isArray(material?.evidence) && material.evidence.length > 0) ||
    material?.image ||
    material?.coverImage ||
    material?.photoUrl
  );
  if (!hasPhotos) {
    missing.push({
      field: "photos",
      label: "Material Photographs",
      reason: "At least one verified physical photograph of the material is required",
    });
  }

  // 8. Physical / Project Location
  const hasLocation = Boolean(
    project?.location ||
    material?.geo ||
    material?.location ||
    material?.projectLocation
  );
  if (!hasLocation) {
    missing.push({
      field: "location",
      label: "Site Location",
      reason: "Geographic site address or project location is required for delivery logistics",
    });
  }

  // 9. Dimensions / Sizing
  const dimensions = typeof material?.dimensions === "string" ? material.dimensions.trim() : "";
  const specs = (material?.specifications && typeof material.specifications === "object") ? material.specifications : {};
  const hasDimensions = Boolean(
    dimensions && dimensions !== "Not specified" && dimensions !== "Unknown / Unmarked"
  ) || Boolean(specs["Dimensions"] || specs["dimensions"]);
  if (!hasDimensions) {
    missing.push({
      field: "dimensions",
      label: "Dimensions / Sizing",
      reason: "Physical dimensions, section size, or unit dimensions must be specified",
    });
  }

  // 10. Category-Specific Essential Technical Specifications
  const schema = getMaterialSchema(type);
  for (const field of schema.fields) {
    if (field.isEssential) {
      if (field.name === "dimensions") continue;
      if (field.name === "grade" && grade) continue;
      if ((field.name === "corrosionLevel" || field.name === "defects" || field.name === "defectsAndDecay" || field.name === "surfaceCondition") && condition) continue;
      if ((field.name === "reusabilityRating" || field.name === "circularRating") && grade) continue;
      if (field.name === "length" && (dimensions.toLowerCase().includes("m") || specs["length"] || specs["Length"])) continue;
      if (field.name === "sectionType" && (specs["sectionType"] || specs["sectionProfile"] || specs["Section Profile"] || name.toLowerCase().includes("beam") || name.toLowerCase().includes("column") || name.toLowerCase().includes("steel") || name.toLowerCase().includes("rebar"))) continue;

      const val = specs[field.name] || specs[field.label] || material?.[field.name];
      const valStr = typeof val === "string" ? val.trim() : (val != null ? String(val) : "");
      if (!valStr || valStr === "Not specified" || valStr === "Unknown / Unmarked") {
        missing.push({
          field: field.name,
          label: field.label,
          reason: `Required for ${schema.title}: ${field.description}`,
        });
      }
    }
  }

  const isValid = missing.length === 0;
  return {
    isValid,
    missingFields: missing,
    error: isValid
      ? undefined
      : `Cannot Quick Publish incomplete passport. The following required information is missing: ${missing.map((m) => m.label).join(", ")}.`,
  };
}

/**
 * Validates completeness for Open to Negotiation listings.
 * Core physical identity attributes (Name, Category, Quantity, Photos, Location, Condition)
 * are mandatory. Fixed asking price is optional, and fine-grained specifications can be
 * finalized with the buyer during negotiation rounds.
 */
export function validateNegotiationPublishCompleteness(
  material: any,
  project?: any
): QuickPublishValidationResult {
  const fullValidation = validateQuickPublishCompleteness(material, project);
  // Core attributes required for negotiation listing
  const coreFields = new Set(["name", "type", "quantityT", "photos", "location", "condition"]);
  const missing = fullValidation.missingFields.filter((f) => coreFields.has(f.field));
  const isValid = missing.length === 0;
  return {
    isValid,
    missingFields: missing,
    error: isValid
      ? undefined
      : `Cannot list as Open to Negotiation: required information is missing: ${missing.map((m) => m.label).join(", ")}.`,
  };
}



