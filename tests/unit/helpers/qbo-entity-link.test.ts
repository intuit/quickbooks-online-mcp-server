/**
 * qbo-entity-link: the company-name cache behind every deep link, and the
 * qbo_link injection into create_/update_ responses. The happy paths live in
 * query-layer-ergonomics.test.ts; these pin the fallbacks and the response
 * shapes that must be left alone.
 */
import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import { mockQuickbooksClient, mockQuickbooksClientClass, mockQuickBooksInstance, resetAllMocks } from '../../mocks/quickbooks.mock';

jest.unstable_mockModule('../../../src/clients/quickbooks-client', () => ({
  quickbooksClient: mockQuickbooksClient,
  QuickbooksClient: mockQuickbooksClientClass,
}));

const { getCachedCompanyName, injectQboLinkIntoContent, resetCompanyNameCache } = await import('../../../src/helpers/qbo-entity-link');

const companyInfoReplies = (err: unknown, info: unknown) =>
  mockQuickBooksInstance.getCompanyInfo.mockImplementation((_realmId: any, cb: any) => cb(err, info));

describe('getCachedCompanyName', () => {
  beforeEach(() => {
    resetAllMocks();
    resetCompanyNameCache();
  });

  it('looks the company up once per process and serves later calls from the cache', async () => {
    companyInfoReplies(null, { CompanyName: 'Testco Inc' });
    expect(await getCachedCompanyName()).toBe('Testco Inc');
    expect(await getCachedCompanyName()).toBe('Testco Inc');
    expect(mockQuickBooksInstance.getCompanyInfo).toHaveBeenCalledTimes(1);
    expect((mockQuickBooksInstance.getCompanyInfo.mock.calls[0] as any[])[0]).toBe('mock-realm-id');
  });

  it('falls back to "Unknown company" when QBO answers with an error', async () => {
    companyInfoReplies(new Error('AuthorizationFault'), null);
    expect(await getCachedCompanyName()).toBe('Unknown company');
  });

  it('falls back to "Unknown company" when QBO answers with no record', async () => {
    companyInfoReplies(null, null);
    expect(await getCachedCompanyName()).toBe('Unknown company');
  });

  it('falls back to "Unknown company" when the record has no CompanyName', async () => {
    companyInfoReplies(null, { LegalName: 'Testco Holdings' });
    expect(await getCachedCompanyName()).toBe('Unknown company');
  });

  it('does not cache a failed client lookup: the next call retries and succeeds', async () => {
    mockQuickbooksClientClass.getInstance.mockRejectedValueOnce(new Error('token refresh failed'));
    companyInfoReplies(null, { CompanyName: 'Testco Inc' });

    expect(await getCachedCompanyName()).toBe('Unknown company');
    expect(await getCachedCompanyName()).toBe('Testco Inc');
    expect(mockQuickbooksClientClass.getInstance).toHaveBeenCalledTimes(2);
  });
});

describe('injectQboLinkIntoContent', () => {
  beforeEach(() => {
    resetAllMocks();
    resetCompanyNameCache();
    companyInfoReplies(null, { CompanyName: 'Testco Inc' });
  });

  it('finds the Id inside a {Entity: {...}} wrapper, skipping values that are not the entity', async () => {
    const response = { warning: null, time: '2026-09-21T10:00:00Z', meta: { page: 1 }, Invoice: { Id: '1042', DocNumber: 'INV-7' } };
    const content = [{ type: 'text', text: JSON.stringify(response) }];

    await injectQboLinkIntoContent('create_invoice', content);

    expect(JSON.parse(content[0].text)).toEqual({
      ...response,
      qbo_link: '[Testco Inc] https://qbo.intuit.com/app/invoice?txnId=1042',
    });
  });

  it('keeps a pretty-printed response pretty-printed', async () => {
    const content = [{ type: 'text', text: JSON.stringify({ Id: '7', DocNumber: 'B-7' }, null, 2) }];

    await injectQboLinkIntoContent('update-bill', content);

    expect(content[0].text).toBe(
      JSON.stringify({ Id: '7', DocNumber: 'B-7', qbo_link: '[Testco Inc] https://qbo.intuit.com/app/bill?txnId=7' }, null, 2)
    );
  });

  it('leaves a JSON response with no entity Id untouched and never looks up the company', async () => {
    const text = JSON.stringify({ Fault: { Error: [{ Message: 'Stale object' }] } });
    const content = [{ type: 'text', text }];

    await injectQboLinkIntoContent('update_bill', content);

    expect(content[0].text).toBe(text);
    expect(mockQuickBooksInstance.getCompanyInfo).not.toHaveBeenCalled();
  });

  it('leaves the whole response untouched when the first JSON-looking item is malformed', async () => {
    const valid = JSON.stringify({ Id: '99' });
    const content = [
      { type: 'text', text: '{ not json' },
      { type: 'text', text: valid },
    ];

    await injectQboLinkIntoContent('create_bill', content);

    expect(content[0].text).toBe('{ not json');
    expect(content[1].text).toBe(valid);
  });

  // Every create_/update_ transaction tool the server registers, with the web
  // slug its link must use. Regression: the payment tools were mapped to the
  // slug "recvpayment" rather than an entity-type key, the lookup missed, and
  // payment responses silently shipped without a qbo_link.
  it.each([
    ['create_bill_payment', 'billpayment'],
    ['update_bill_payment', 'billpayment'],
    ['create-bill', 'bill'],
    ['update-bill', 'bill'],
    ['create_purchase', 'expense'],
    ['update_purchase', 'expense'],
    ['create_transfer', 'transfer'],
    ['update_transfer', 'transfer'],
    ['create_journal_entry', 'journal'],
    ['update_journal_entry', 'journal'],
    ['create_deposit', 'deposit'],
    ['update_deposit', 'deposit'],
    ['create_payment', 'recvpayment'],
    ['update_payment', 'recvpayment'],
    ['create_invoice', 'invoice'],
    ['update_invoice', 'invoice'],
    ['create_credit_memo', 'creditmemo'],
    ['update_credit_memo', 'creditmemo'],
    ['create_vendor_credit', 'vendorcredit'],
    ['update_vendor_credit', 'vendorcredit'],
  ])('%s responses get a /app/%s deep link', async (toolName, slug) => {
    const content = [{ type: 'text', text: JSON.stringify({ Entity: { Id: '555' } }) }];

    await injectQboLinkIntoContent(toolName, content);

    expect(JSON.parse(content[0].text).qbo_link).toBe(`[Testco Inc] https://qbo.intuit.com/app/${slug}?txnId=555`);
  });
});
