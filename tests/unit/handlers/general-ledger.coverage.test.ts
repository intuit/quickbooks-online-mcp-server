/**
 * get_general_ledger summary/fields modes and the flattenReportRows walker.
 *
 * The raw pass-through and the account/source_account params are pinned in
 * query-layer-ergonomics.test.ts. These pin when the handler flattens, how the
 * `fields` projection behaves, and how the walker copes with the irregular
 * shapes QBO reports actually take (untitled columns, short/long ColData,
 * section rows without headers, empty reports).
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

const { getQuickbooksGeneralLedger, flattenReportRows } = await import(
  '../../../src/handlers/get-quickbooks-general-ledger.handler'
);

// A cut-down GeneralLedger report: one account section with two detail rows.
const glReport = {
  Header: { ReportName: 'GeneralLedger' },
  Columns: { Column: [{ ColTitle: 'Date' }, { ColTitle: 'Memo' }, { ColTitle: 'Amount' }] },
  Rows: {
    Row: [
      {
        Header: { ColData: [{ value: 'Accounts Payable' }] },
        Rows: {
          Row: [
            { ColData: [{ value: '2026-09-01' }, { value: 'Example Grocers' }, { value: '120.00' }] },
            { ColData: [{ value: '2026-09-15' }, { value: 'Sample Foods' }, { value: '-40.00' }] },
          ],
        },
      },
    ],
  },
};

describe('getQuickbooksGeneralLedger output modes', () => {
  beforeEach(() => {
    resetAllMocks();
    mockQuickBooksInstance.reportGeneralLedgerDetail.mockImplementation((_p: any, cb: any) => cb(null, glReport));
  });

  it('summary:true returns flattened rows instead of the nested report', async () => {
    const result = await getQuickbooksGeneralLedger({ start_date: '2026-09-01', end_date: '2026-09-30', summary: true });

    // summary/fields are output options, not Reports API parameters.
    expect(mockQuickBooksInstance.reportGeneralLedgerDetail.mock.calls[0][0]).toEqual({
      start_date: '2026-09-01',
      end_date: '2026-09-30',
    });
    expect(result).toEqual({
      result: {
        columns: ['Date', 'Memo', 'Amount'],
        rows: [
          { Date: '2026-09-01', Memo: 'Example Grocers', Amount: '120.00', _section: 'Accounts Payable' },
          { Date: '2026-09-15', Memo: 'Sample Foods', Amount: '-40.00', _section: 'Accounts Payable' },
        ],
      },
      isError: false,
      error: null,
    });
  });

  it('a non-empty fields list alone implies the flattened mode and projects to those columns', async () => {
    const result = await getQuickbooksGeneralLedger({ fields: ['Date', 'Amount'] });

    expect(result.result).toEqual({
      columns: ['Date', 'Memo', 'Amount'],
      rows: [
        { Date: '2026-09-01', Amount: '120.00', _section: 'Accounts Payable' },
        { Date: '2026-09-15', Amount: '-40.00', _section: 'Accounts Payable' },
      ],
    });
  });

  it('an empty fields list without summary returns the raw report untouched', async () => {
    const result = await getQuickbooksGeneralLedger({ fields: [] });

    expect(result).toEqual({ result: glReport, isError: false, error: null });
  });

  it('summary with an empty fields list keeps every column', async () => {
    const result = await getQuickbooksGeneralLedger({ summary: true, fields: [] });

    expect(result.result.rows[0]).toEqual({
      Date: '2026-09-01',
      Memo: 'Example Grocers',
      Amount: '120.00',
      _section: 'Accounts Payable',
    });
  });
});

describe('flattenReportRows on irregular report shapes', () => {
  it('returns no columns and no rows for a missing or empty report', () => {
    expect(flattenReportRows(undefined)).toEqual({ columns: [], rows: [] });
    expect(flattenReportRows({ Columns: {}, Rows: {} })).toEqual({ columns: [], rows: [] });
  });

  it('names columns by ColTitle, then ColType, then position', () => {
    const { columns } = flattenReportRows({
      Columns: { Column: [{ ColTitle: 'Date' }, { ColTitle: '', ColType: 'Money' }, {}, null] },
    });

    expect(columns).toEqual(['Date', 'Money', 'col2', 'col3']);
  });

  it('keys ColData beyond the declared columns by position and blanks missing values', () => {
    const { rows } = flattenReportRows({
      Columns: { Column: [{ ColTitle: 'Date' }] },
      Rows: { Row: [{ ColData: [{ value: '2026-09-01' }, { value: 'extra' }, {}, null] }] },
    });

    // A top-level data row has no section, so no _section key is added.
    expect(rows).toEqual([{ Date: '2026-09-01', col1: 'extra', col2: '', col3: '' }]);
  });

  it('carries the enclosing section down through sub-sections that have no header', () => {
    const { rows } = flattenReportRows({
      Columns: { Column: [{ ColTitle: 'Amount' }] },
      Rows: {
        Row: [
          {
            Header: { ColData: [{ value: 'Cost of Goods Sold' }] },
            Rows: {
              Row: [
                // Headerless grouping row: its children stay in the parent section.
                { Rows: { Row: [{ ColData: [{ value: '10.00' }] }] } },
                // Headed sub-section: its children take the new section name.
                {
                  Header: { ColData: [{ value: 'Freight In' }] },
                  Rows: { Row: [{ ColData: [{ value: '4.50' }] }] },
                },
              ],
            },
          },
        ],
      },
    });

    expect(rows).toEqual([
      { Amount: '10.00', _section: 'Cost of Goods Sold' },
      { Amount: '4.50', _section: 'Freight In' },
    ]);
  });

  it('drops columns not named in fields, including positional ones', () => {
    const { rows } = flattenReportRows(
      {
        Columns: { Column: [{ ColTitle: 'Date' }, { ColTitle: 'Amount' }] },
        Rows: { Row: [{ ColData: [{ value: '2026-09-01' }, { value: '9.99' }, { value: 'extra' }] }] },
      },
      ['Amount']
    );

    expect(rows).toEqual([{ Amount: '9.99' }]);
  });
});
