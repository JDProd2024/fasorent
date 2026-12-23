import { AttributeType } from '@prisma/client';
import { AttributeWithOptions } from '../categories/categories.service';
import { decodeAttribute, encodeAttribute } from './attributes';

function attr(type: AttributeType, options: string[] = []): AttributeWithOptions {
  return {
    id: 'a',
    categoryId: 'c',
    key: 'k',
    type,
    unit: null,
    labels: { fr: 'K' },
    isRequired: false,
    isFilterable: false,
    isVisible: true,
    isSensitive: false,
    requiresValidation: false,
    position: 0,
    isActive: true,
    attributeOptions: options.map((v, i) => ({
      id: `o${i}`,
      attributeId: 'a',
      value: v,
      labels: { fr: v },
      position: i,
      isActive: true,
    })),
  };
}

const roundTrip = (a: AttributeWithOptions, v: unknown) =>
  decodeAttribute(a, {
    listingId: 'l',
    attributeId: 'a',
    valueText: null,
    valueNumber: null,
    valueBool: null,
    valueDate: null,
    valueDateTo: null,
    optionIds: [],
    mediaId: null,
    validatedAt: null,
    ...encodeAttribute(a, v),
  } as never);

describe('attributs dynamiques', () => {
  it.each([
    ['TEXT', 'Toyota'],
    ['INTEGER', 7],
    ['DECIMAL', 2.5],
    ['MEASURE', 120],
    ['BOOLEAN', true],
    ['DATE', '2027-03-01'],
    ['DATE_RANGE', { from: '2027-03-01', to: '2027-03-05' }],
  ] as const)('%s : aller-retour', (type, v) => expect(roundTrip(attr(type), v)).toEqual(v));

  it('listes : valeurs connues seulement', () => {
    expect(roundTrip(attr('SELECT', ['diesel', 'essence']), 'diesel')).toBe('diesel');
    expect(roundTrip(attr('MULTI_SELECT', ['a', 'b', 'c']), ['c', 'a', 'c'])).toEqual(['c', 'a']);
    expect(() => encodeAttribute(attr('SELECT', ['diesel']), 'kerosene')).toThrow();
    expect(() => encodeAttribute(attr('MULTI_SELECT', ['a']), [])).toThrow();
  });

  it.each([
    ['INTEGER', 2.5],
    ['INTEGER', '7'],
    ['BOOLEAN', 'oui'],
    ['DATE', '2027-02-30x'],
    ['DATE_RANGE', { from: '2027-03-05', to: '2027-03-01' }],
    ['TEXT', ''],
    ['PHOTO', 'pas-un-uuid'],
  ] as const)('%s refuse %p', (type, v) => expect(() => encodeAttribute(attr(type), v)).toThrow());
});
