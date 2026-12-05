import * as fs from 'fs';
import { validateAgainstSchema } from '../src/schema/schema-validator';

jest.mock('fs', () => ({
  ...jest.requireActual('fs'),
  existsSync: jest.fn(),
  readFileSync: jest.fn(),
}));

describe('Schema validator', () => {
  const schemaPath = 'unit-test.schema.json';

  const schema = {
    title: 'Test event',
    type: 'object',
    additionalProperties: false,
    required: ['name', 'rating'],
    properties: {
      name: { type: 'string', minLength: 2 },
      rating: { type: 'number', minimum: 1, maximum: 5 },
      active: { type: 'boolean' },
      metadata: { type: 'object' },
      event: { const: 'review.created' },
      status: { enum: ['pending', 'completed'] },
      timestamp: { type: 'string', format: 'date-time' },
    },
  };

  const validPayload = {
    name: 'Alice',
    rating: 4,
    active: true,
    metadata: {},
    event: 'review.created',
    status: 'completed',
    timestamp: '2026-01-01T12:00:00Z',
  };

  beforeEach(() => {
    (fs.existsSync as jest.Mock).mockReturnValue(true);

    (fs.readFileSync as jest.Mock)
      .mockReturnValue(JSON.stringify(schema));
  });

  it('accepts a valid payload', () => {
    expect(validateAgainstSchema(schemaPath, validPayload))
      .toEqual({ valid: true });
  });

  it('accepts a payload containing only required fields', () => {
    expect(validateAgainstSchema(schemaPath, {
      name: 'Alice',
      rating: 4,
    })).toEqual({ valid: true });
  });

  it.each([null, [], 'invalid', 123])(
    'rejects a nonobject payload: %p',
    (payload) => {
      expect(validateAgainstSchema(schemaPath, payload))
        .toMatchObject({ valid: false });
    },
  );

  it('rejects a missing required field', () => {
    expect(validateAgainstSchema(schemaPath, {
      rating: 4,
    })).toEqual({
      valid: false,
      error: 'name is required',
    });
  });

  it.each([
    [{ name: null }, 'name is required'],
    [{ name: 123 }, 'name must be a string'],
    [{ name: 'A' }, 'name must be at least 2 characters'],
    [{ rating: '4' }, 'rating must be a number'],
    [{ rating: NaN }, 'rating must be a number'],
    [{ rating: 0 }, 'rating must be >= 1'],
    [{ rating: 6 }, 'rating must be <= 5'],
    [{ active: 'true' }, 'active must be a boolean'],
    [{ metadata: [] }, 'metadata must be an object'],
    [{ event: 'wrong' }, 'event must equal "review.created"'],
    [{ status: 'wrong' }, 'status must be one of "pending", "completed"'],
    [{ timestamp: 'invalid' }, 'timestamp must be a valid date-time'],
    [{ extra: true }, 'extra is not allowed'],
  ] as Array<[Record<string, unknown>, string]>)(
    'rejects invalid fields: %p',
    (changes, error) => {
      expect(validateAgainstSchema(schemaPath, {
        ...validPayload,
        ...changes,
      })).toEqual({
        valid: false,
        error,
      });
    },
  );

  it('throws an error for a missing schema', () => {
    (fs.existsSync as jest.Mock).mockReturnValue(false);

    expect(() => validateAgainstSchema(
      'missing-test-schema.json',
      validPayload,
    )).toThrow('Schema not found');
  });
});
