import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import { mockQuickbooksClient, mockQuickbooksClientClass, mockQuickBooksInstance, resetAllMocks } from '../../mocks/quickbooks.mock';

// The tool modules import their handlers, which import the quickbooks-client.
// Mock the client so importing the tool doesn't spin up real auth/config.
jest.unstable_mockModule('../../../src/clients/quickbooks-client', () => ({
  quickbooksClient: mockQuickbooksClient,
  QuickbooksClient: mockQuickbooksClientClass,
}));

const { CreateVendorTool } = await import('../../../src/tools/create-vendor.tool');
const { UpdateVendorTool } = await import('../../../src/tools/update-vendor.tool');

describe('update-vendor schema', () => {
  it('keeps Active so a vendor can be made inactive with only Id and SyncToken', () => {
    const result = UpdateVendorTool.schema.safeParse({ vendor: { Id: '56', SyncToken: '0', Active: false } });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.vendor).toEqual({ Id: '56', SyncToken: '0', Active: false });
  });

  it('rejects a non-boolean Active', () => {
    const result = UpdateVendorTool.schema.safeParse({ vendor: { Id: '56', SyncToken: '0', Active: 'no' } });
    expect(result.success).toBe(false);
  });
});

describe('create-vendor schema', () => {
  it('accepts currency_ref and CompanyName', () => {
    const result = CreateVendorTool.schema.safeParse({
      vendor: { DisplayName: 'Acme Corp', CompanyName: 'Acme Corp' },
      currency_ref: 'USD',
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.currency_ref).toBe('USD');
      expect(result.data.vendor.CompanyName).toBe('Acme Corp');
    }
  });
});

// The tool handlers' typed signature is the MCP ToolCallback (args, extra); the
// implementation ignores `extra`, so they are invoked as plain functions here.
const createHandler = CreateVendorTool.handler as (args: any) => Promise<any>;
const updateHandler = UpdateVendorTool.handler as (args: any) => Promise<any>;

describe('vendor tool handlers', () => {
  beforeEach(() => {
    resetAllMocks();
  });

  it('create handler returns the created vendor on success', async () => {
    mockQuickBooksInstance.createVendor.mockImplementation((_p: any, cb: any) => cb(null, { Id: '56', CurrencyRef: { value: 'USD' } }));

    const result = await createHandler({ params: { vendor: { DisplayName: 'Acme Corp' }, currency_ref: 'USD' } });

    expect(result.content[0].text).toContain('"Id":"56"');
  });

  it('create handler returns an error message on failure', async () => {
    mockQuickBooksInstance.createVendor.mockImplementation((_p: any, cb: any) => cb(new Error('boom')));

    const result = await createHandler({ params: { vendor: { DisplayName: 'Acme Corp' } } });

    expect(result.content[0].text).toContain('Error creating vendor');
  });

  it('update handler returns the updated vendor on success', async () => {
    mockQuickBooksInstance.updateVendor.mockImplementation((_p: any, cb: any) => cb(null, { Id: '56', Active: false }));

    const result = await updateHandler({ params: { vendor: { Id: '56', SyncToken: '0', Active: false } } });

    expect(result.content[0].text).toContain('"Active":false');
  });

  it('update handler returns an error message on failure', async () => {
    mockQuickBooksInstance.updateVendor.mockImplementation((_p: any, cb: any) => cb(new Error('boom')));

    const result = await updateHandler({ params: { vendor: { Id: '56', SyncToken: '0', Active: false } } });

    expect(result.content[0].text).toContain('Error updating vendor');
  });
});
