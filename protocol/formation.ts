// PACK-001: only the admission and pricing slice of a content pack, not combat stats.
export interface Admission {
  cityProtoIds: string[];
  facilityIds: string[];
  techIds: string[];
  sites: {
    cityId: string;
    cityProtoId: string;
    facilities: { facilityId: string; level: number; damaged: boolean }[];
  }[];
  grants: { factionId: string; techIds: string[] }[];
  formations: {
    id: string;
    unlock: {
      allTechIds: string[];
      anyCityProtoIds: string[];
      anyFacilitySets: { facilityId: string; minLevel: number }[][];
    };
    // Exact whole-order prices. Each successful order also spends one city letter.
    quotes: { amount: number; gold: number }[];
  }[];
  bindings: { unitId: string; formationId: string }[];
}

// Share the closed shape between the embedded JSON Schema and the data-only reader.
const id = { $ref: '#/$defs/id' } as const;
const flag = { type: 'boolean' } as const;
const integer = (minimum: number, maximum: number) => ({ type: 'integer' as const, minimum, maximum });
const positive = integer(1, 1_000_000_000);
function list<T>(items: T, minItems = 1) {
  return { type: 'array' as const, minItems, items };
}
function record<T extends object>(properties: T) {
  return { type: 'object' as const, additionalProperties: false, required: Object.keys(properties), properties };
}

export const admissionSchema = record({
  cityProtoIds: list(id), facilityIds: list(id), techIds: list(id),
  sites: list(record({ cityId: id, cityProtoId: id,
    facilities: list(record({ facilityId: id, level: integer(0, 3), damaged: flag }), 0),
  }), 0),
  grants: list(record({ factionId: id, techIds: list(id) }), 0),
  formations: list(record({
    id,
    unlock: record({
      allTechIds: list(id), anyCityProtoIds: list(id),
      anyFacilitySets: list(list(record({ facilityId: id, minLevel: integer(1, 3) }))),
    }),
    quotes: list(record({ amount: positive, gold: positive })),
  })),
  bindings: list(record({ unitId: id, formationId: id })),
});

type Shape = typeof id | typeof flag | typeof positive |
  { type: 'array'; minItems: number; items: Shape } |
  { type: 'object'; properties: Record<string, Shape> };

function invalid(path: string): never {
  throw new TypeError(`schema ${path}: invalid admission data`);
}

function field(raw: object, key: string, shape: Shape, path: string): unknown {
  const d = Object.getOwnPropertyDescriptor(raw, key);
  if (!d?.enumerable || !Object.hasOwn(d, 'value')) invalid(path);
  return read(d.value, shape, path);
}

function read(raw: unknown, shape: Shape, path: string): unknown {
  if ('$ref' in shape) {
    if (typeof raw !== 'string' || !/^[a-zA-Z0-9_.-]{1,64}$/.test(raw) ||
        raw === '__proto__' || raw === 'prototype' || raw === 'constructor') invalid(path);
    return raw;
  }
  switch (shape.type) {
    case 'boolean': return typeof raw === 'boolean' ? raw : invalid(path);
    case 'integer':
      if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || Object.is(raw, -0) ||
          raw < shape.minimum || raw > shape.maximum) invalid(path);
      return raw;
    case 'array': {
      if (!Array.isArray(raw) || Object.getPrototypeOf(raw) !== Array.prototype ||
          raw.length < shape.minItems || Reflect.ownKeys(raw).length !== raw.length + 1) invalid(path);
      const result: unknown[] = [];
      for (let i = 0; i < raw.length; i++) result.push(field(raw, String(i), shape.items, `${path}[${i}]`));
      return result;
    }
    case 'object': {
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) invalid(path);
      const proto = Object.getPrototypeOf(raw);
      if (proto !== null && proto !== Object.prototype) invalid(path);
      for (const key of Reflect.ownKeys(raw)) if (!Object.hasOwn(shape.properties, key)) invalid(`${path}.${String(key)}`);
      const result: Record<string, unknown> = {};
      for (const [key, child] of Object.entries(shape.properties)) result[key] = field(raw, key, child, `${path}.${key}`);
      return result;
    }
  }
}

export function parseAdmission(raw: unknown): Admission {
  return read(raw, admissionSchema, 'genesis.admission') as Admission;
}
