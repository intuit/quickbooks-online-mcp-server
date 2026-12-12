import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import { mockQuickbooksClient, mockQuickbooksClientClass, mockQuickBooksInstance, resetAllMocks } from '../../mocks/quickbooks.mock';

// The tool module imports its handler, which imports the quickbooks-client.
// Mock the client so importing the tool doesn't spin up real auth/config.
jest.unstable_mockModule('../../../src/clients/quickbooks-client', () => ({
  quickbooksClient: mockQuickbooksClient,
  QuickbooksClient: mockQuickbooksClientClass,
}));

const { CreateVendorTool } = await import('../../../src/tools/create-vendor.tool');

// The tool handler's typed signature is the MCP ToolCallback (args, extra); the
// implementation ignores `extra`, so it is invoked as a plain function here.
const createHandler = CreateVendorTool.handler as (args: any) => Promise<any>;

describe('create-vendor', () => {
  beforeEach(() => {
    resetAllMocks();
  });

  it('accepts currency_ref', () => {
    const result = CreateVendorTool.schema.safeParse({
      vendor: { DisplayName: 'Acme Corp' },
      currency_ref: 'USD',
    });

    expect(result.success).toBe(true);
    if (result.success) expect(result.data.currency_ref).toBe('USD');
  });

  it('sends currency_ref to QuickBooks as CurrencyRef', async () => {
    let captured: any;
    mockQuickBooksInstance.createVendor.mockImplementation((payload: any, cb: any) => {
      captured = payload;
      cb(null, { Id: '56', ...payload });
    });

    const result = await createHandler({ params: { vendor: { DisplayName: 'Acme Corp' }, currency_ref: 'USD' } });

    expect(captured).toEqual({ DisplayName: 'Acme Corp', CurrencyRef: { value: 'USD' } });
    expect(result.content[0].text).toContain('"Id":"56"');
  });

  it('returns an error message when QuickBooks refuses the vendor', async () => {
    mockQuickBooksInstance.createVendor.mockImplementation((_payload: any, cb: any) => cb(new Error('boom'), null));

    const result = await createHandler({ params: { vendor: { DisplayName: 'Acme Corp' }, currency_ref: 'USD' } });

    expect(result.content[0].text).toContain('Error creating vendor');
  });
});
