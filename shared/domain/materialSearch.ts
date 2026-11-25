import type { MaterialTypeKey } from "./types.ts";

const MATERIAL_ALIASES: Record<string, string[]> = {
  steel: ["steel", "structural steel", "rebar", "rebars", "tmt", "iron", "beam", "beams", "girders", "metal", "angles", "channels", "mesh", "wire"],
  concrete: ["concrete", "concrete blocks", "aggregate", "aggregates", "rubble", "cement", "rcc", "crushed concrete", "ballast", "precast", "blocks"],
  brick: ["brick", "bricks", "clay brick", "fly ash", "flyash", "masonry", "paver", "pavers", "red brick"],
  timber: ["timber", "wood", "plywood", "lumber", "planks", "hardwood", "softwood", "joists", "doors", "door"],
  glass: ["glass", "glazing", "panes", "sheets", "window glass", "toughened"],
  plasterboard: ["plasterboard", "gypsum", "drywall", "gypboard", "board", "plaster"],
  equipment: ["solar panels", "solar panel", "solar", "pv", "equipment"],
};

export function normalizeMaterialSearchText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function materialSearchCategory(query: string): MaterialTypeKey | undefined {
  const normalized = ` ${normalizeMaterialSearchText(query)} `;
  const match = Object.entries(MATERIAL_ALIASES)
    .flatMap(([category, aliases]) => aliases.map((alias) => ({ category, alias })))
    .filter(({ alias }) => normalized.includes(` ${normalizeMaterialSearchText(alias)} `))
    .sort((a, b) => b.alias.length - a.alias.length)[0];
  return match?.category;
}

export function materialSearchMatches(
  query: string,
  materialType: string,
  materialName = "",
): boolean {
  const normalizedQuery = normalizeMaterialSearchText(query);
  if (!normalizedQuery) return true;

  const normalizedType = normalizeMaterialSearchText(materialType);
  const normalizedName = normalizeMaterialSearchText(materialName);
  const category = materialSearchCategory(query);
  if (category) {
    const typeCategory = materialSearchCategory(materialType);
    if (typeCategory === category || normalizedType === category) return true;
  }

  const searchableText = `${normalizedType} ${normalizedName}`;
  const tokens = normalizedQuery.split(" ").filter((token) => token.length > 1);
  return tokens.some((token) => searchableText.includes(token));
}

export function locationSearchMatches(query: string, ...locations: string[]): boolean {
  const normalizedQuery = normalizeMaterialSearchText(query);
  if (!normalizedQuery) return true;
  const searchableText = locations.map(normalizeMaterialSearchText).join(" ");
  if (!searchableText) return false;
  if (searchableText.includes(normalizedQuery)) return true;
  return normalizedQuery.split(" ").some((token) => token.length > 1 && searchableText.includes(token));
}
