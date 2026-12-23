// Con qué medida se compara cada producto: solo entre equivalentes y con la medida de
// su mercado (USD por W, kWh, metro, unidad, kW o página). Un mercado puede tener
// varias: en energía, un panel se mide por W y una batería por kWh.
import { Prisma } from '../../generated/prisma/client.js';

const D = Prisma.Decimal;
export type Dec = InstanceType<typeof Prisma.Decimal>;

export const PER_ITEM = 'USD/unidad';

export type Measure = {
  /** P. ej. 'USD/W'. */
  unit: string;
  /** Cuántas unidades de medida trae el producto; null = no se sabe, no se compara por medida. */
  qty: Dec | null;
};

const inTree = (path: string, root: string) => path === root || path.startsWith(`${root}/`);

/** Medida de una categoría: `attribute` dice de qué atributo sale; null = la cantidad ya calculada del producto. */
function ruleFor(path: string, marketUnit: string): { unit: string; attribute: string | null; fixed?: number } {
  if (inTree(path, 'energia/baterias') || inTree(path, 'energia/estaciones')) return { unit: 'USD/kWh', attribute: 'capacidad_kwh' };
  // Un breaker o un conector no se venden por metro.
  if (inTree(path, 'materiales') && !inTree(path, 'materiales/cables')) return { unit: PER_ITEM, attribute: null, fixed: 1 };
  return { unit: marketUnit, attribute: null };
}

export const unitOfCategory = (path: string, marketUnit: string): string => ruleFor(path, marketUnit).unit;

/** La medida tal como sale en la API; `comparableQty` null: falta el dato y no hay precio por medida. */
export function comparableOf(product: { attributes: unknown; comparableQty: Dec | null; category: { path: string; market: { comparableUnit: string } } }) {
  const { unit, qty } = measureOf(product, product.category, product.category.market.comparableUnit);
  return { comparableQty: qty?.toFixed(4) ?? null, comparableUnit: unit };
}

export function measureOf(product: { attributes: unknown; comparableQty: Dec | null }, category: { path: string }, marketUnit: string): Measure {
  const rule = ruleFor(category.path, marketUnit);
  if (rule.fixed) return { unit: rule.unit, qty: new D(rule.fixed) };
  const attributes = (product.attributes ?? {}) as Record<string, unknown>;
  const raw = rule.attribute === null ? product.comparableQty : attributes[rule.attribute];
  if (rule.attribute !== null && (typeof raw !== 'number' || !Number.isFinite(raw))) return { unit: rule.unit, qty: null };
  const qty = raw === null ? null : new D(raw as Dec | number);
  return { unit: rule.unit, qty: qty?.greaterThan(0) ? qty : null };
}
