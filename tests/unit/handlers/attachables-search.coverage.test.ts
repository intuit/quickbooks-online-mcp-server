/**
 * search_attachables criteria building and get_entity_attachments scanning.
 *
 * Existing tests pin the newest-first default and a single-page filter. These
 * pin the remaining criteria (LIKE, created_before, ascending order), the
 * multi-page scan with its max_scan cap, tolerance of malformed AttachableRef
 * entries, and the failure paths of the scan.
 */
import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import {
  mockQuickbooksClient,
  mockQuickbooksClientClass,
  mockQuickBooksInstance,
  resetAllMocks,
} from '../../mocks/quickbooks.mock';

jest.unstable_mockModule('../../../src/clients/quickbooks-client', () => ({
  quickbooksClient: mockQuickbooksClient,
  QuickbooksClient: mockQuickbooksClientClass,
}));

const { searchQuickbooksAttachables, getQuickbooksEntityAttachments } = await import(
  '../../../src/handlers/search-quickbooks-attachables.handler'
);

const criteriaOfCall = (n: number) => mockQuickBooksInstance.findAttachables.mock.calls[n][0] as any[];
const unrelated = (i: number) => ({ Id: `u${i}`, AttachableRef: [{ EntityRef: { type: 'Bill', value: 'other' } }] });

describe('searchQuickbooksAttachables criteria', () => {
  beforeEach(() => {
    resetAllMocks();
    mockQuickBooksInstance.findAttachables.mockImplementation((_c: any, cb: any) =>
      cb(null, { QueryResponse: { Attachable: [{ Id: '5' }] } })
    );
  });

  it('wraps file_name_like in % wildcards, bounds created_before, and honours ascending order', async () => {
    const result = await searchQuickbooksAttachables({
      file_name_like: 'inserra',
      created_before: '2026-09-01',
      orderby: 'FileName ASC',
    });

    expect(criteriaOfCall(0)).toEqual([
      { field: 'FileName', value: '%inserra%', operator: 'LIKE' },
      { field: 'MetaData.CreateTime', value: '2026-09-01', operator: '<=' },
      { field: 'asc', value: 'FileName' },
    ]);
    expect(result).toEqual({ result: [{ Id: '5' }], isError: false, error: null });
  });

  it('treats an orderby with no direction as ascending', async () => {
    await searchQuickbooksAttachables({ orderby: 'MetaData.LastUpdatedTime' });

    expect(criteriaOfCall(0)).toEqual([{ field: 'asc', value: 'MetaData.LastUpdatedTime' }]);
  });

  it('trims the orderby and matches the direction case-insensitively', async () => {
    await searchQuickbooksAttachables({ orderby: '  FileName desc  ' });

    expect(criteriaOfCall(0)).toEqual([{ field: 'desc', value: 'FileName' }]);
  });
});

describe('getQuickbooksEntityAttachments scan', () => {
  beforeEach(() => {
    resetAllMocks();
  });

  it('pages through full 1000-row pages until a short page, collecting matches from every page', async () => {
    const page1 = Array.from({ length: 1000 }, (_, i) => unrelated(i));
    page1[10] = { Id: 'hit-1', AttachableRef: [{ EntityRef: { type: 'PurchaseOrder', value: '31' } }] };
    const page2 = [unrelated(1000), { Id: 'hit-2', AttachableRef: [{ EntityRef: { type: 'PurchaseOrder', value: '31' } }] }];
    mockQuickBooksInstance.findAttachables
      .mockImplementationOnce((_c: any, cb: any) => cb(null, { QueryResponse: { Attachable: page1 } }))
      .mockImplementationOnce((_c: any, cb: any) => cb(null, { QueryResponse: { Attachable: page2 } }));

    // entity_type is normalised (case, spaces, _ and -) before comparing.
    const result = await getQuickbooksEntityAttachments({ entity_type: 'Purchase_Order', entity_id: '31' });

    expect(mockQuickBooksInstance.findAttachables).toHaveBeenCalledTimes(2);
    expect(criteriaOfCall(0)).toEqual([
      { field: 'desc', value: 'MetaData.CreateTime' },
      { field: 'limit', value: 1000 },
      { field: 'offset', value: 1 },
    ]);
    expect(criteriaOfCall(1)).toContainEqual({ field: 'offset', value: 1001 });
    expect(result.isError).toBe(false);
    expect(result.result.matches.map((m: any) => m.Id)).toEqual(['hit-1', 'hit-2']);
    expect(result.result.scanned).toBe(1002);
    expect(result.result.complete).toBe(true);
  });

  it('stops at max_scan and reports the result as incomplete', async () => {
    const fullPage = Array.from({ length: 1000 }, (_, i) => unrelated(i));
    mockQuickBooksInstance.findAttachables.mockImplementation((_c: any, cb: any) =>
      cb(null, { QueryResponse: { Attachable: fullPage } })
    );

    const result = await getQuickbooksEntityAttachments({ entity_type: 'Bill', entity_id: '1', max_scan: 1000 });

    expect(mockQuickBooksInstance.findAttachables).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      result: { matches: [], scanned: 1000, complete: false },
      isError: false,
      error: null,
    });
  });

  it('skips attachables whose AttachableRef is missing or malformed instead of throwing', async () => {
    const page = [
      { Id: 'no-refs' }, // metadata-only upload, never linked
      { Id: 'no-entity', AttachableRef: [{}] },
      { Id: 'no-type', AttachableRef: [{ EntityRef: { value: '24238' } }] },
      { Id: 'match', AttachableRef: [{ EntityRef: { value: '24238', type: 'Bill' } }] },
    ];
    mockQuickBooksInstance.findAttachables.mockImplementation((_c: any, cb: any) =>
      cb(null, { QueryResponse: { Attachable: page } })
    );

    const result = await getQuickbooksEntityAttachments({ entity_type: 'Bill', entity_id: '24238' });

    expect(result.isError).toBe(false);
    expect(result.result.matches.map((m: any) => m.Id)).toEqual(['match']);
    expect(result.result.scanned).toBe(4);
  });

  it('treats a QueryResponse with no Attachable key as an empty file', async () => {
    mockQuickBooksInstance.findAttachables.mockImplementation((_c: any, cb: any) => cb(null, { QueryResponse: {} }));

    const result = await getQuickbooksEntityAttachments({ entity_type: 'Bill', entity_id: '1' });

    expect(result).toEqual({ result: { matches: [], scanned: 0, complete: true }, isError: false, error: null });
  });

  it('fails the whole call when a later page errors, rather than returning a partial list', async () => {
    const page1 = Array.from({ length: 1000 }, (_, i) => unrelated(i));
    page1[0] = { Id: 'hit', AttachableRef: [{ EntityRef: { type: 'Bill', value: '9' } }] };
    mockQuickBooksInstance.findAttachables
      .mockImplementationOnce((_c: any, cb: any) => cb(null, { QueryResponse: { Attachable: page1 } }))
      .mockImplementationOnce((_c: any, cb: any) => cb(new Error('ThrottleExceeded'), null));

    const result = await getQuickbooksEntityAttachments({ entity_type: 'Bill', entity_id: '9' });

    expect(mockQuickBooksInstance.findAttachables).toHaveBeenCalledTimes(2);
    expect(result).toEqual({ result: null, isError: true, error: 'Error: ThrottleExceeded' });
  });
});
