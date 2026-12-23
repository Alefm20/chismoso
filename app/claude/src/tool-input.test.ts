import { describe, expect, it } from 'vitest';
import { comparableText } from './tool-input.js';

describe('medida para comparar', () => {
  it.each([
    ['5.1200', 'USD/kWh', '5.12 kWh'],
    ['5000.0000', 'USD/W', '5000 W'],
    ['100', 'USD/página', '100 página'],
    [null, 'USD/kWh', 'Falta la capacidad (kWh)'],
    [null, 'USD/W', 'Falta el dato (W)'],
  ])('%s en %s', (comparableQty, comparableUnit, expected) => {
    expect(comparableText({ comparableQty, comparableUnit })).toBe(expected);
  });
});
