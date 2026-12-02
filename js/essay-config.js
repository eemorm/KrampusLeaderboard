const configUrl = new URL("../data/essays.json", import.meta.url);

export async function loadEssayNames() {
  const response = await fetch(configUrl, {cache: "no-store"});
  if (!response.ok) throw new Error(`Essay names could not be loaded (${response.status}).`);
  const names = await response.json();
  if (!Array.isArray(names) || names.some(name => typeof name !== "string")) throw new Error("Essay names must be a JSON list of strings.");
  return names;
}

export function essayName(names, number) {
  return names[number - 1]?.trim() || `Essay ${number}`;
}
