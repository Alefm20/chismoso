import { Prisma } from '../../generated/prisma/client.js';
import { comparableOf, measureOf, unitOfCategory } from './comparable-unit.js';

const qty = (v: string) => new Prisma.Decimal(v);
const measure = (path: string, unit: string, attributes: object, comparableQty: string | null = null) => {
  const m = measureOf({ attributes, comparableQty: comparableQty === null ? null : qty(comparableQty) }, { path }, unit);
  return [m.unit, m.qty?.toString() ?? null];
};

describe('medida comparable', () => {
  it.each([
    ['energia/paneles', 'USD/W', {}, '550', ['USD/W', '550']],
    ['energia/baterias/litio', 'USD/W', { capacidad_kwh: 5.12, potencia_w: 5000 }, '5000', ['USD/kWh', '5.12']],
    ['energia/estaciones', 'USD/W', { potencia_w: 1000 }, '1000', ['USD/kWh', null]],
    ['materiales/cables/solar-dc', 'USD/m', {}, '100', ['USD/m', '100']],
    ['materiales/protecciones/breakers', 'USD/m', {}, null, ['USD/unidad', '1']],
    ['instalaciones/residencial', 'USD/kW', {}, '5', ['USD/kW', '5']],
    ['toners/laser/compatibles', 'USD/página', {}, '1600', ['USD/página', '1600']],
  ])('%s', (path, unit, attributes, comparable, expected) => {
    expect(measure(path, unit, attributes, comparable)).toEqual(expected);
  });

  it('sin cantidad, con cero o con un texto no se compara por medida', () => {
    expect(measure('energia/paneles', 'USD/W', {})).toEqual(['USD/W', null]);
    expect(measure('energia/paneles', 'USD/W', {}, '0')).toEqual(['USD/W', null]);
    expect(measure('energia/baterias', 'USD/W', { capacidad_kwh: '5' })).toEqual(['USD/kWh', null]);
  });

  it('como sale en la API: 4 decimales, y null si falta la capacidad', () => {
    const battery = (attributes: object) => comparableOf({ attributes, comparableQty: qty('5000'), category: { path: 'energia/baterias/litio', market: { comparableUnit: 'USD/W' } } });
    expect(battery({ capacidad_kwh: 5.12 })).toEqual({ comparableQty: '5.1200', comparableUnit: 'USD/kWh' });
    expect(battery({ potencia_w: 5000 })).toEqual({ comparableQty: null, comparableUnit: 'USD/kWh' });
  });

  it('un nombre parecido no hereda la medida', () => {
    expect(unitOfCategory('energia/baterias-usadas', 'USD/W')).toBe('USD/W');
  });
});
