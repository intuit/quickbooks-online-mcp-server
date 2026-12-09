/**
 * RegisterTool's qbo_link wiring: create_/update_ tool responses get a deep
 * link appended, and a response that is not MCP-shaped passes through as-is
 * (link injection is best-effort and must never alter or fail the call).
 */
import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import { z } from 'zod';
import { mockQuickbooksClient, mockQuickbooksClientClass, mockQuickBooksInstance, resetAllMocks } from '../../mocks/quickbooks.mock';

jest.unstable_mockModule('../../../src/clients/quickbooks-client', () => ({
  quickbooksClient: mockQuickbooksClient,
  QuickbooksClient: mockQuickbooksClientClass,
}));

const { RegisterTool } = await import('../../../src/helpers/register-tool');
const { resetCompanyNameCache } = await import('../../../src/helpers/qbo-entity-link');

/** Register a tool on a fake server and return the wrapped handler the SDK would call. */
const registerAndGetHandler = (name: string, handlerResult: unknown) => {
  const server = { tool: jest.fn() };
  RegisterTool(server as any, {
    name,
    description: 'd',
    schema: z.object({ id: z.string() }),
    handler: (async () => handlerResult) as any,
  });
  return (server.tool.mock.calls[0] as any[])[3] as (args: unknown) => Promise<any>;
};

describe('RegisterTool qbo_link injection', () => {
  beforeEach(() => {
    resetAllMocks();
    resetCompanyNameCache();
    mockQuickBooksInstance.getCompanyInfo.mockImplementation((_realmId: any, cb: any) => cb(null, { CompanyName: 'Testco Inc' }));
  });

  it('appends a company-prefixed qbo_link to a create_ transaction response', async () => {
    const handler = registerAndGetHandler('create_bill', {
      content: [{ type: 'text', text: JSON.stringify({ Bill: { Id: '321' } }) }],
    });

    const result = await handler({ params: { id: 'x' } });

    expect(JSON.parse(result.content[0].text).qbo_link).toBe('[Testco Inc] https://qbo.intuit.com/app/bill?txnId=321');
  });

  it('returns a create_ result with no content array exactly as the handler produced it', async () => {
    const noContent = { isError: true, error: 'handler returned no MCP content' };
    const nonArrayContent = { content: 'plain string, not an MCP content array' };

    expect(await registerAndGetHandler('create_bill', noContent)({ params: { id: 'x' } })).toBe(noContent);
    expect(noContent).toEqual({ isError: true, error: 'handler returned no MCP content' });
    expect(await registerAndGetHandler('update_bill', nonArrayContent)({ params: { id: 'x' } })).toBe(nonArrayContent);
    expect(nonArrayContent).toEqual({ content: 'plain string, not an MCP content array' });
    expect(mockQuickBooksInstance.getCompanyInfo).not.toHaveBeenCalled();
  });
});
