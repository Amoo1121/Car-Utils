import { AIPAO_98, fuelGrades } from "../store/constants";
import type { EnergyType, FuelRecord } from "../store/types";
import { isDeleted } from "../store/utils";

const key = (name: string) => name.normalize("NFKC").replace(/\s/g, "").toUpperCase();

// Only alias known spellings. Plain 98# and other branded grades stay distinct.
export function canonicalGrade(name: string) {
  return /^爱跑98(?:号|#)?(?:车用汽油|汽油)?(?:\(VIB\))?$/.test(key(name)) ? AIPAO_98 : name;
}

export function gradeOptionsFor(records: FuelRecord[], energy?: EnergyType) {
  const counts = new Map<string, number>();
  for (const record of records) {
    if (isDeleted(record) || !record.fuelGrade) continue;
    const name = canonicalGrade(record.fuelGrade.trim());
    if (name && name !== "其他") counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const presets = energy === "纯电"
    ? ["快充", "慢充", "家充"]
    : [...(energy === "柴油" ? ["0#柴油"] : []), ...fuelGrades.filter(g => g !== "其他" && !g.includes("柴油"))];
  return [...new Set([...counts.keys(), ...presets])].sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0));
}

export function matchGrade(name: string, options: string[]) {
  const normalized = key(canonicalGrade(name));
  if (!normalized) return "";
  const regular = normalized.match(/^(92|95|98)(?:号|#)?(?:车用汽油|汽油)?(?:\(VIB\))?$/);
  if (regular) return regular[1] + "#";
  return [...fuelGrades, ...options].find(option => key(option) === normalized) ?? "";
}
