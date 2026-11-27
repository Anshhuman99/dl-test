export interface ItemCalibration {
  id: string;
  a: number;
  b: number;
  c: number;
}

export const DEFAULT_SELECTION_WINDOW = 10;
export const MAX_SELECTION_WINDOW = 50;

export interface AdaptiveSettings {
  scale: string;
  minItems: number;
  maxItems: number;
  targetError: number;
  selectionWindow?: number;
  items: ItemCalibration[];
}

export interface AbilityEstimate {
  theta: number;
  standardError: number;
}

export function probabilityCorrect(item: ItemCalibration, theta: number): number {
  const logistic = 1 / (1 + Math.exp(-item.a * (theta - item.b)));
  return item.c + (1 - item.c) * logistic;
}

export function itemInformation(item: ItemCalibration, theta: number): number {
  const logistic = 1 / (1 + Math.exp(-item.a * (theta - item.b)));
  const p = probabilityCorrect(item, theta);
  if (p <= 0 || p >= 1) return 0;
  const derivative = item.a * (1 - item.c) * logistic * (1 - logistic);
  return derivative ** 2 / (p * (1 - p));
}

const grid = Array.from({ length: 161 }, (_, index) => (index - 80) / 10);

export function estimateAbility(responses: { item: ItemCalibration; correct: boolean }[]): AbilityEstimate {
  const logWeights = grid.map(theta => responses.reduce((weight, { item, correct }) => {
    const p = probabilityCorrect(item, theta);
    return weight + Math.log(Math.max(Number.EPSILON, correct ? p : 1 - p));
  }, -(theta ** 2) / 2));
  const peak = Math.max(...logWeights);
  const weights = logWeights.map(weight => Math.exp(weight - peak));
  const sum = weights.reduce((total, weight) => total + weight, 0);
  const theta = grid.reduce((total, value, index) => total + value * weights[index], 0) / sum;
  const variance = grid.reduce((total, value, index) => total + (value - theta) ** 2 * weights[index], 0) / sum;
  return { theta, standardError: Math.sqrt(variance) };
}

export function selectItem<T extends ItemCalibration>(
  items: T[],
  used: Set<string>,
  theta: number,
  selection?: { window: number; draw: (count: number) => number },
): T | undefined {
  const ranked = items.filter(item => !used.has(item.id)).map(item => ({
    item, information: itemInformation(item, theta),
  }));
  ranked.sort((left, right) =>
    right.information - left.information || left.item.id.localeCompare(right.item.id),
  );
  const count = Math.min(selection?.window ?? 1, ranked.length);
  if (count === 0) return undefined;
  return ranked[selection && count > 1 ? selection.draw(count) : 0].item;
}
