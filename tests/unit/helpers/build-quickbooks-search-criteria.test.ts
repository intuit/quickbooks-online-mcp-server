import { describe, it, expect } from '@jest/globals';
import { buildQuickbooksSearchCriteria, shapeSearchResults } from '../../../src/helpers/build-quickbooks-search-criteria';

describe('buildQuickbooksSearchCriteria – Fixes #13', () => {
  it('should pass through a simple criteria object', () => {
    const input = { Name: 'Foo' };
    expect(buildQuickbooksSearchCriteria(input)).toEqual(input);
  });

  it('should pass through an array as-is', () => {
    const input = [{ field: 'Name', value: 'Foo', operator: '=' }];
    expect(buildQuickbooksSearchCriteria(input)).toEqual(input);
  });

  it('should convert advanced options with filters', () => {
    const input = {
      filters: [{ field: 'TxnDate', value: '2026-01-01', operator: '>=' }],
      limit: 10,
      asc: 'TxnDate',
    };
    const result = buildQuickbooksSearchCriteria(input) as Array<Record<string, any>>;

    expect(Array.isArray(result)).toBe(true);
    expect(result).toContainEqual({ field: 'TxnDate', value: '2026-01-01', operator: '>=' });
    expect(result).toContainEqual({ field: 'asc', value: 'TxnDate' });
    expect(result).toContainEqual({ field: 'limit', value: 10 });
  });

  it('should accept "criteria" as an alias for "filters" and not drop them', () => {
    // This is the exact scenario from issue #13: criteria + pagination params
    const input = {
      criteria: [{ field: 'TxnDate', value: '2026-01-01', operator: '>=' }],
      limit: 10,
      asc: 'TxnDate',
    };
    const result = buildQuickbooksSearchCriteria(input) as Array<Record<string, any>>;

    expect(Array.isArray(result)).toBe(true);
    // The filter must NOT be silently dropped
    expect(result).toContainEqual({ field: 'TxnDate', value: '2026-01-01', operator: '>=' });
    expect(result).toContainEqual({ field: 'asc', value: 'TxnDate' });
    expect(result).toContainEqual({ field: 'limit', value: 10 });
  });

  it('should prefer "filters" over "criteria" if both are provided', () => {
    const input = {
      filters: [{ field: 'Name', value: 'A', operator: '=' }],
      criteria: [{ field: 'Name', value: 'B', operator: '=' }],
    };
    const result = buildQuickbooksSearchCriteria(input) as Array<Record<string, any>>;

    expect(result).toContainEqual({ field: 'Name', value: 'A', operator: '=' });
    expect(result).not.toContainEqual({ field: 'Name', value: 'B', operator: '=' });
  });

  it('should handle desc, offset, count, and fetchAll options', () => {
    const input = { desc: 'MetaData.CreateTime', offset: 5, count: true, fetchAll: true };
    const result = buildQuickbooksSearchCriteria(input) as Array<Record<string, any>>;

    expect(result).toContainEqual({ field: 'desc', value: 'MetaData.CreateTime' });
    expect(result).toContainEqual({ field: 'offset', value: 5 });
    // node-quickbooks only recognises a count request by a property named `count`
    expect(result).toContainEqual({ count: true });
    expect(result).not.toContainEqual({ field: 'count', value: true });
    expect(result).toContainEqual({ field: 'fetchAll', value: true });
  });

  it('should keep the count marker last so node-quickbooks removes only that entry (Fixes #133)', () => {
    const input = { filters: [{ field: 'Name', value: 'A' }], limit: 5, count: true, fetchAll: true };
    const result = buildQuickbooksSearchCriteria(input) as Array<Record<string, any>>;

    expect(result[result.length - 1]).toEqual({ count: true });
  });

  it('should not emit a count entry when count is false (Fixes #133)', () => {
    const result = buildQuickbooksSearchCriteria({ limit: 5, count: false }) as Array<Record<string, any>>;

    expect(result).toEqual([{ field: 'limit', value: 5 }]);
  });

  it('should return empty object when advanced options are all empty', () => {
    const input = { filters: [] };
    const result = buildQuickbooksSearchCriteria(input);
    expect(result).toEqual({});
  });

  it('should pass through null/undefined as a simple criteria object', () => {
    // Not advanced, so returned as-is per the pass-through logic
    expect(buildQuickbooksSearchCriteria(null as any)).toBeNull();
    expect(buildQuickbooksSearchCriteria(undefined as any)).toBeUndefined();
  });

  it('coerces {field,value} entries of a raw array and forwards any other entry untouched', () => {
    const rawEntry = { Name: 'Foo' };
    const result = buildQuickbooksSearchCriteria([
      { field: 'Active', value: 'false' }, // boolean field: "false" must reach QBO as false
      { field: 'Taxable', value: 'yes' }, // boolean field, but not a boolean string: left alone
      rawEntry,
    ]) as Array<Record<string, any>>;

    expect(result[0]).toEqual({ field: 'Active', value: false });
    expect(result[1]).toEqual({ field: 'Taxable', value: 'yes' });
    expect(result[2]).toBe(rawEntry);
  });
});

describe('shapeSearchResults', () => {
  it('returns the results unchanged when neither summary nor fields is requested', () => {
    const entities = [{ Id: '1', Line: [{ Amount: 5 }] }];
    expect(shapeSearchResults(entities, {})).toBe(entities);
    expect(shapeSearchResults(entities, { fields: [] })).toBe(entities);
  });

  it('omits a projected field whose path does not exist on an entity', () => {
    const shaped = shapeSearchResults(
      [{ Id: '1' }, { Id: '2', VendorRef: { name: 'Acme', value: '41' } }],
      { fields: ['Id', 'VendorRef.name'] }
    );
    expect(shaped).toEqual([{ Id: '1' }, { Id: '2', 'VendorRef.name': 'Acme' }]);
    expect(shaped[0]).not.toHaveProperty(['VendorRef.name']);
  });
});
