import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import { mockQuickbooksClient, mockQuickbooksClientClass, mockQuickBooksInstance, resetAllMocks } from '../../mocks/quickbooks.mock';

jest.unstable_mockModule('../../../src/clients/quickbooks-client', () => ({
  quickbooksClient: mockQuickbooksClient,
  QuickbooksClient: mockQuickbooksClientClass,
}));

const { SearchBillsTool } = await import('../../../src/tools/search-bills.tool');
const { SearchCustomersTool } = await import('../../../src/tools/search-customers.tool');
const { SearchEstimatesTool } = await import('../../../src/tools/search-estimates.tool');
const { SearchVendorsTool } = await import('../../../src/tools/search-vendors.tool');
const { searchQuickbooksCustomers } = await import('../../../src/handlers/search-quickbooks-customers.handler');
const { searchQuickbooksEstimates } = await import('../../../src/handlers/search-quickbooks-estimates.handler');

const cases = [
  { tool: SearchBillsTool as any, finder: 'findBills', entity: 'Bill' },
  { tool: SearchCustomersTool as any, finder: 'findCustomers', entity: 'Customer' },
  { tool: SearchEstimatesTool as any, finder: 'findEstimates', entity: 'Estimate' },
  { tool: SearchVendorsTool as any, finder: 'findVendors', entity: 'Vendor' },
] as const;

const filter = { field: 'Id', value: '5', operator: '>' };

describe.each(cases)('$tool.name criteria', ({ tool, finder, entity }) => {
  const find = mockQuickBooksInstance[finder] as jest.Mock;
  const respond = (QueryResponse: any) =>
    find.mockImplementation((_criteria: any, cb: any) => cb(null, { QueryResponse }));

  beforeEach(() => {
    resetAllMocks();
  });

  // node-quickbooks only counts when a criteria entry has a property named `count`.
  it('sends count as its own last entry next to field filters', async () => {
    respond({ totalCount: 7 });

    const result = await tool.handler({ params: { criteria: [filter], count: true, limit: 10 } });

    expect(find.mock.calls[0][0]).toEqual([filter, { field: 'limit', value: 10 }, { count: true }]);
    expect(result.content[0].text).toBe('Count: 7');
  });

  it('maps key/value pairs and options to a plain object', async () => {
    respond({ [entity]: [{ Id: '1' }] });

    const criteria = [{ key: 'Id', value: '1' }, { key: 'Active', value: undefined }];
    const result = await tool.handler({ params: { criteria, limit: 10 } });

    expect(find.mock.calls[0][0]).toEqual({ Id: '1', limit: 10 });
    expect(result.content[1].text).toBe('{"Id":"1"}');
  });

  it('sends only the options when there are no criteria', async () => {
    respond({ [entity]: [] });

    await tool.handler({ params: { count: true } });
    await tool.handler({});

    expect(find.mock.calls.map(([criteria]) => criteria)).toEqual([{ count: true }, {}]);
  });

  it('reports zero results for an empty response', async () => {
    respond({});

    const result = await tool.handler({ params: {} });

    expect(result.content[0].text).toMatch(/^Found 0 /);
  });

  it('reports API errors', async () => {
    find.mockImplementation((_criteria: any, cb: any) => cb(new Error('boom'), null));

    const result = await tool.handler({ params: {} });

    expect(result.content[0].text).toContain('boom');
  });

  it('reports authentication errors', async () => {
    (mockQuickbooksClientClass.getInstance as any).mockRejectedValue(new Error('Auth failed'));

    const result = await tool.handler({ params: {} });

    expect(result.content[0].text).toContain('Auth failed');
  });
});

it.each([
  { fn: searchQuickbooksCustomers, finder: 'findCustomers' },
  { fn: searchQuickbooksEstimates, finder: 'findEstimates' },
] as const)('$finder searches without criteria by default', async ({ fn, finder }) => {
  resetAllMocks();
  const find = mockQuickBooksInstance[finder] as jest.Mock;
  find.mockImplementation((_criteria: any, cb: any) => cb(null, { QueryResponse: {} }));

  await fn();

  expect(find.mock.calls[0][0]).toEqual({});
});
