// Motor determinista de puntuación (DEC-008): cada criterio es una clave
// conocida evaluada por una función 0..1. La puntuación es el promedio
// ponderado de los criterios configurados; los criterios eliminatorios
// usan el mismo evaluador y descalifican si su resultado es < 0.5.

export interface CandidateSkills {
  confirmedTechnologies: string[];
  confirmedFactIdsByTech: Record<string, string>;
  preferredModality?: string;
  preferredLocations: string[];
  preferredSalaryMin?: number;
}

export interface JobOpportunityFacts {
  technologies: string[];
  modality: string | null;
  location: string | null;
  salaryMin: number | null;
}

export interface CompanyTargetFacts {
  hiringSignalCount: number;
  averageSignalConfidence: number; // 0..1
}

export type CriterionEvaluator = (
  candidate: CandidateSkills,
  opportunity?: JobOpportunityFacts,
  companyTarget?: CompanyTargetFacts,
) => { value: number; usedFactIds: string[] };

function normalize(value: string) {
  return value.trim().toLowerCase();
}

export const CRITERION_EVALUATORS: Record<string, CriterionEvaluator> = {
  technology_overlap: (candidate, opportunity) => {
    if (!opportunity || opportunity.technologies.length === 0) {
      return { value: 0, usedFactIds: [] };
    }
    const required = opportunity.technologies.map(normalize);
    const have = new Set(candidate.confirmedTechnologies.map(normalize));
    const matched = required.filter((t) => have.has(t));
    const usedFactIds = matched
      .map((t) => candidate.confirmedFactIdsByTech[t])
      .filter((id): id is string => Boolean(id));
    return { value: matched.length / required.length, usedFactIds };
  },

  modality_match: (candidate, opportunity) => {
    if (!opportunity?.modality || !candidate.preferredModality) {
      return { value: 0.5, usedFactIds: [] };
    }
    return {
      value: normalize(opportunity.modality) === normalize(candidate.preferredModality) ? 1 : 0,
      usedFactIds: [],
    };
  },

  location_match: (candidate, opportunity) => {
    if (!opportunity?.location || candidate.preferredLocations.length === 0) {
      return { value: 0.5, usedFactIds: [] };
    }
    const have = candidate.preferredLocations.map(normalize);
    return { value: have.includes(normalize(opportunity.location)) ? 1 : 0, usedFactIds: [] };
  },

  salary_match: (candidate, opportunity) => {
    if (!opportunity?.salaryMin || !candidate.preferredSalaryMin) {
      return { value: 0.5, usedFactIds: [] };
    }
    return {
      value: opportunity.salaryMin >= candidate.preferredSalaryMin ? 1 : 0,
      usedFactIds: [],
    };
  },

  has_hiring_signal: (_candidate, _opportunity, companyTarget) => {
    if (!companyTarget) return { value: 0, usedFactIds: [] };
    return { value: companyTarget.hiringSignalCount > 0 ? 1 : 0, usedFactIds: [] };
  },

  signal_confidence: (_candidate, _opportunity, companyTarget) => {
    if (!companyTarget) return { value: 0, usedFactIds: [] };
    return { value: companyTarget.averageSignalConfidence, usedFactIds: [] };
  },
};

export interface ScoringCriterion {
  key: string;
  label: string;
  weight: number;
}

export interface ScoringResult {
  score: number;
  disqualified: boolean;
  breakdown: Array<{ key: string; label: string; weight: number; value: number }>;
  factIds: string[];
}

export function computeScore(
  criteria: ScoringCriterion[],
  disqualifyingCriteria: Array<{ key: string; label: string }>,
  candidate: CandidateSkills,
  opportunity?: JobOpportunityFacts,
  companyTarget?: CompanyTargetFacts,
): ScoringResult {
  const breakdown = criteria.map((c) => {
    const evaluator = CRITERION_EVALUATORS[c.key];
    const { value } = evaluator
      ? evaluator(candidate, opportunity, companyTarget)
      : { value: 0 };
    return { key: c.key, label: c.label, weight: c.weight, value };
  });

  const totalWeight = criteria.reduce((sum, c) => sum + c.weight, 0) || 1;
  const weightedSum = breakdown.reduce((sum, b) => sum + b.value * b.weight, 0);
  const score = Math.round((weightedSum / totalWeight) * 100);

  const disqualified = disqualifyingCriteria.some((dq) => {
    const evaluator = CRITERION_EVALUATORS[dq.key];
    if (!evaluator) return false;
    const { value } = evaluator(candidate, opportunity, companyTarget);
    return value < 0.5;
  });

  const factIds = Array.from(
    new Set(
      criteria.flatMap((c) => {
        const evaluator = CRITERION_EVALUATORS[c.key];
        return evaluator
          ? evaluator(candidate, opportunity, companyTarget).usedFactIds
          : [];
      }),
    ),
  );

  return { score, disqualified, breakdown, factIds };
}
