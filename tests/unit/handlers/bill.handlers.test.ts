import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import { mockQuickbooksClient, mockQuickbooksClientClass, mockQuickBooksInstance, resetAllMocks } from '../../mocks/quickbooks.mock';

// ESM-compatible module mocking
jest.unstable_mockModule('../../../src/clients/quickbooks-client', () => ({
  quickbooksClient: mockQuickbooksClient,
  QuickbooksClient: mockQuickbooksClientClass,
}));

// Dynamic imports after mock setup
const { createQuickbooksBill } = await import('../../../src/handlers/create-quickbooks-bill.handler');
const { getQuickbooksBill } = await import('../../../src/handlers/get-quickbooks-bill.handler');
const { updateQuickbooksBill, patchQuickbooksBillLines } = await import('../../../src/handlers/update-quickbooks-bill.handler');
const { deleteQuickbooksBill } = await import('../../../src/handlers/delete-quickbooks-bill.handler');
const { searchQuickbooksBills } = await import('../../../src/handlers/search-quickbooks-bills.handler');

describe('Bill Handlers', () => {
  beforeEach(() => {
    resetAllMocks();
  });

  describe('createQuickbooksBill', () => {
    it('should create a bill successfully', async () => {
      const mockBill = { Id: '1', TotalAmt: 500, Balance: 500 };
      mockQuickBooksInstance.createBill.mockImplementation((_payload: any, cb: any) => cb(null, mockBill));

      const result = await createQuickbooksBill({
        Line: [{ Amount: 500, DetailType: 'AccountBasedExpenseLineDetail', Description: 'Office supplies', AccountRef: { value: '1' } }],
        VendorRef: { value: '56' },
        DueDate: '2026-05-01',
        Balance: 500,
        TotalAmt: 500,
      });

      expect(result.isError).toBe(false);
      expect(result.result).toEqual(mockBill);
    });

    it('should preserve already-structured line items and pass through bare lines', async () => {
      const mockBill = { Id: '2', TotalAmt: 200 };
      mockQuickBooksInstance.createBill.mockImplementation((_payload: any, cb: any) => cb(null, mockBill));

      const result = await createQuickbooksBill({
        Line: [
          // already has AccountBasedExpenseLineDetail — must be returned as-is (line 18)
          { Amount: 100, AccountBasedExpenseLineDetail: { AccountRef: { value: '1' } } },
          // already has ItemBasedExpenseLineDetail — must be returned as-is (line 18)
          { Amount: 50, ItemBasedExpenseLineDetail: { ItemRef: { value: '2' } } },
          // no AccountRef and no detail key — bare pass-through (line 27)
          { Amount: 0, DetailType: 'SubTotalLineDetail' },
        ],
        VendorRef: { value: '56' },
      });

      expect(result.isError).toBe(false);
      expect(result.result).toEqual(mockBill);
    });

    it('should handle API errors', async () => {
      mockQuickBooksInstance.createBill.mockImplementation((_payload: any, cb: any) =>
        cb(new Error('SAXParseException: Premature end of file'), null)
      );

      const result = await createQuickbooksBill({});

      expect(result.isError).toBe(true);
    });

    it('should handle authentication errors', async () => {
      (mockQuickbooksClientClass.getInstance as any).mockRejectedValue(new Error('Auth failed'));

      const result = await createQuickbooksBill({});

      expect(result.isError).toBe(true);
      expect(result.error).toContain('Error: Auth failed');
    });
  });

  describe('getQuickbooksBill', () => {
    it('should get a bill by ID', async () => {
      const mockBill = { Id: '1', TotalAmt: 500, Balance: 500 };
      mockQuickBooksInstance.getBill.mockImplementation((_id: any, cb: any) => cb(null, mockBill));

      const result = await getQuickbooksBill('1');

      expect(result.isError).toBe(false);
      expect(result.result).toEqual(mockBill);
    });

    it('should handle API errors', async () => {
      mockQuickBooksInstance.getBill.mockImplementation((_id: any, cb: any) =>
        cb(new Error('Not found'), null)
      );

      const result = await getQuickbooksBill('999');

      expect(result.isError).toBe(true);
    });

    it('should handle authentication errors', async () => {
      (mockQuickbooksClientClass.getInstance as any).mockRejectedValue(new Error('Auth failed'));

      const result = await getQuickbooksBill('1');

      expect(result.isError).toBe(true);
      expect(result.error).toContain('Error: Auth failed');
    });
  });

  describe('updateQuickbooksBill', () => {
    // Default: company is NOT on Automated Sales Tax (PartnerTaxEnabled absent),
    // so a dropped line-level TaxCodeRef is treated as real data loss. AST-specific
    // tests override this per-case.
    beforeEach(() => {
      mockQuickBooksInstance.getPreferences.mockImplementation((cb: any) =>
        cb(null, { TaxPrefs: {} })
      );
    });

    // A bill whose principal line carries the class + tax tracking that prior
    // schemas silently stripped on update.
    const currentBill = {
      Id: '1',
      SyncToken: '5',
      VendorRef: { value: '56' },
      Line: [
        {
          Id: '1',
          Amount: 500,
          DetailType: 'AccountBasedExpenseLineDetail',
          AccountBasedExpenseLineDetail: {
            AccountRef: { value: '1' },
            ClassRef: { value: '100', name: '5614' },
            TaxCodeRef: { value: 'NON' },
          },
        },
      ],
    };

    it('should update a bill via read-merge-write', async () => {
      mockQuickBooksInstance.getBill.mockImplementation((_id: any, cb: any) => cb(null, currentBill));
      const updated = { ...currentBill, SyncToken: '6' };
      mockQuickBooksInstance.updateBill.mockImplementation((_payload: any, cb: any) => cb(null, updated));

      const result = await updateQuickbooksBill({ Id: '1', DueDate: '2026-05-10' });

      expect(result.isError).toBe(false);
      expect(result.result).toEqual(updated);
    });

    it('should preserve ClassRef/TaxCodeRef when the caller omits them', async () => {
      mockQuickBooksInstance.getBill.mockImplementation((_id: any, cb: any) => cb(null, currentBill));
      let sentPayload: any;
      mockQuickBooksInstance.updateBill.mockImplementation((payload: any, cb: any) => {
        sentPayload = payload;
        cb(null, payload); // QBO echoes back the saved object
      });

      // The bug repro: caller supplies a line WITHOUT ClassRef/TaxCodeRef.
      const result = await updateQuickbooksBill({
        Id: '1',
        Line: [
          {
            Id: '1',
            Amount: 600,
            DetailType: 'AccountBasedExpenseLineDetail',
            AccountBasedExpenseLineDetail: { AccountRef: { value: '1' } },
          },
        ],
      });

      expect(result.isError).toBe(false);
      // Class + tax survived the merge into the outbound payload...
      expect(sentPayload.Line[0].AccountBasedExpenseLineDetail.ClassRef).toEqual({ value: '100', name: '5614' });
      expect(sentPayload.Line[0].AccountBasedExpenseLineDetail.TaxCodeRef).toEqual({ value: 'NON' });
      // ...while the caller's amount change applied...
      expect(sentPayload.Line[0].Amount).toBe(600);
      // ...and the freshest SyncToken was used, not the caller's.
      expect(sentPayload.SyncToken).toBe('5');
    });

    it('should let the caller explicitly override an existing ClassRef', async () => {
      mockQuickBooksInstance.getBill.mockImplementation((_id: any, cb: any) => cb(null, currentBill));
      let sentPayload: any;
      mockQuickBooksInstance.updateBill.mockImplementation((payload: any, cb: any) => {
        sentPayload = payload;
        cb(null, payload);
      });

      await updateQuickbooksBill({
        Id: '1',
        Line: [
          {
            Id: '1',
            AccountBasedExpenseLineDetail: { ClassRef: { value: '200', name: '179' } },
          },
        ],
      });

      expect(sentPayload.Line[0].AccountBasedExpenseLineDetail.ClassRef).toEqual({ value: '200', name: '179' });
      // AccountRef from current is still preserved through the override.
      expect(sentPayload.Line[0].AccountBasedExpenseLineDetail.AccountRef).toEqual({ value: '1' });
    });

    it('should error if QuickBooks drops a ClassRef on the round-trip', async () => {
      mockQuickBooksInstance.getBill.mockImplementation((_id: any, cb: any) => cb(null, currentBill));
      const strippedBack = {
        ...currentBill,
        SyncToken: '6',
        Line: [
          {
            Id: '1',
            Amount: 500,
            DetailType: 'AccountBasedExpenseLineDetail',
            AccountBasedExpenseLineDetail: { AccountRef: { value: '1' }, TaxCodeRef: { value: 'NON' } },
          },
        ],
      };
      mockQuickBooksInstance.updateBill.mockImplementation((_payload: any, cb: any) => cb(null, strippedBack));

      const result = await updateQuickbooksBill({ Id: '1', DueDate: '2026-05-10' });

      expect(result.isError).toBe(true);
      expect(result.error).toContain('ClassRef');
    });

    it('should add a new line (no Id) without disturbing existing classed lines', async () => {
      mockQuickBooksInstance.getBill.mockImplementation((_id: any, cb: any) => cb(null, currentBill));
      let sentPayload: any;
      mockQuickBooksInstance.updateBill.mockImplementation((payload: any, cb: any) => {
        sentPayload = payload;
        cb(null, payload);
      });

      await updateQuickbooksBill({
        Id: '1',
        Line: [
          // existing classed line, re-supplied by Id
          { Id: '1', AccountBasedExpenseLineDetail: { AccountRef: { value: '1' } } },
          // brand-new interest line (no Id) — passes through as authored
          {
            Amount: 112.04,
            DetailType: 'AccountBasedExpenseLineDetail',
            Description: 'interest',
            AccountBasedExpenseLineDetail: { AccountRef: { value: '184' }, ClassRef: { value: '100', name: '5614' } },
          },
        ],
      });

      // existing line kept its class via merge
      expect(sentPayload.Line[0].AccountBasedExpenseLineDetail.ClassRef).toEqual({ value: '100', name: '5614' });
      // new line preserved exactly as authored
      expect(sentPayload.Line[1].Amount).toBe(112.04);
      expect(sentPayload.Line[1].AccountBasedExpenseLineDetail.ClassRef).toEqual({ value: '100', name: '5614' });
    });

    it('should perform a header-only update without touching the line array', async () => {
      mockQuickBooksInstance.getBill.mockImplementation((_id: any, cb: any) => cb(null, currentBill));
      let sentPayload: any;
      mockQuickBooksInstance.updateBill.mockImplementation((payload: any, cb: any) => {
        sentPayload = payload;
        cb(null, payload);
      });

      const result = await updateQuickbooksBill({ Id: '1', PrivateNote: 'paid 2026-06-24' });

      expect(result.isError).toBe(false);
      expect(sentPayload.PrivateNote).toBe('paid 2026-06-24');
      // lines carried over verbatim, class intact
      expect(sentPayload.Line).toEqual(currentBill.Line);
    });

    it('should not flag a line the caller intentionally removed', async () => {
      const twoLine = {
        ...currentBill,
        Line: [
          currentBill.Line[0],
          { Id: '2', Amount: 50, DetailType: 'AccountBasedExpenseLineDetail', AccountBasedExpenseLineDetail: { AccountRef: { value: '9' }, ClassRef: { value: '100' } } },
        ],
      };
      mockQuickBooksInstance.getBill.mockImplementation((_id: any, cb: any) => cb(null, twoLine));
      // caller resubmits only line 1; QBO returns a bill with line 2 gone
      mockQuickBooksInstance.updateBill.mockImplementation((payload: any, cb: any) => cb(null, payload));

      const result = await updateQuickbooksBill({
        Id: '1',
        Line: [{ Id: '1', AccountBasedExpenseLineDetail: { AccountRef: { value: '1' } } }],
      });

      expect(result.isError).toBe(false); // dropping line 2 was intentional, not a regression
    });

    describe('line modes and the paid-bill guard', () => {
      // A paid property-tax bill: one tax line, one linked bill payment. On 2026-12-07
      // an agent sent update-bill only a new fee line, believing it would be appended;
      // the tax line was deleted and QBO shrank the linked payment to the new total.
      const paidTaxBill = {
        Id: '4384',
        SyncToken: '9',
        VendorRef: { value: '98' },
        TotalAmt: 7589.29,
        Balance: 0,
        LinkedTxn: [{ TxnId: '1300000195', TxnType: 'BillPaymentCheck' }],
        Line: [
          {
            Id: '1',
            Amount: 7589.29,
            DetailType: 'AccountBasedExpenseLineDetail',
            Description: '179 2026 Q1',
            AccountBasedExpenseLineDetail: { AccountRef: { value: '112' }, ClassRef: { value: '179' }, TaxCodeRef: { value: 'NON' } },
          },
        ],
      };
      const unpaid = { ...paidTaxBill, LinkedTxn: [] };
      const feeLine = {
        Amount: 1.5,
        DetailType: 'AccountBasedExpenseLineDetail',
        Description: 'Bill Pay processing fee',
        AccountBasedExpenseLineDetail: { AccountRef: { value: '273' }, ClassRef: { value: '179' } },
      };
      let sentPayload: any;

      beforeEach(() => {
        sentPayload = undefined;
        mockQuickBooksInstance.getBill.mockImplementation((_id: any, cb: any) => cb(null, paidTaxBill));
        mockQuickBooksInstance.updateBill.mockImplementation((payload: any, cb: any) => {
          sentPayload = payload;
          cb(null, payload);
        });
      });

      describe('update-bill (replace)', () => {
        it('refuses the 2026-12-07 incident: a lone new line on a paid bill', async () => {
          const result = await updateQuickbooksBill({ Id: '4384', Line: [feeLine] });

          expect(result.isError).toBe(true);
          expect(result.error).toContain('Refused');
          expect(result.error).toContain('1300000195');
          expect(result.error).toContain('patch-bill-lines');
          expect(mockQuickBooksInstance.updateBill).not.toHaveBeenCalled();
        });

        it('replaces the line list on an unpaid bill, as documented', async () => {
          mockQuickBooksInstance.getBill.mockImplementation((_id: any, cb: any) => cb(null, unpaid));

          const result = await updateQuickbooksBill({ Id: '4384', Line: [feeLine] });

          expect(result.isError).toBe(false);
          expect(sentPayload.Line).toHaveLength(1);
          expect(sentPayload.Line[0].Amount).toBe(1.5);
        });

        it('keeps an existing line resupplied by Id alongside a new one on a paid bill', async () => {
          const result = await updateQuickbooksBill({ Id: '4384', Line: [{ Id: '1' }, feeLine] });

          expect(result.isError).toBe(false);
          expect(sentPayload.Line).toHaveLength(2);
          expect(sentPayload.Line[0]).toEqual(paidTaxBill.Line[0]);
        });

        it('allows lowering a paid bill total with AllowTotalDecrease and never sends the flag', async () => {
          const result = await updateQuickbooksBill({ Id: '4384', AllowTotalDecrease: true, Line: [{ Id: '1', Amount: 7589.28 }] });

          expect(result.isError).toBe(false);
          expect(sentPayload.AllowTotalDecrease).toBeUndefined();
          expect(sentPayload.Line[0].Amount).toBe(7589.28);
        });
      });

      describe('patch-bill-lines (patch)', () => {
        it('appends a new line and keeps every existing line', async () => {
          const result = await patchQuickbooksBillLines({ Id: '4384', Line: [feeLine] });

          expect(result.isError).toBe(false);
          expect(sentPayload.Line).toHaveLength(2);
          expect(sentPayload.Line[0]).toEqual(paidTaxBill.Line[0]);
          expect(sentPayload.Line[1].Amount).toBe(1.5);
        });

        it('merges a supplied Id into its line and keeps the others', async () => {
          const twoLine = { ...unpaid, Line: [paidTaxBill.Line[0], { ...paidTaxBill.Line[0], Id: '2', Amount: 10 }] };
          mockQuickBooksInstance.getBill.mockImplementation((_id: any, cb: any) => cb(null, twoLine));

          await patchQuickbooksBillLines({ Id: '4384', Line: [{ Id: '2', Description: 'renamed' }] });

          expect(sentPayload.Line.map((l: any) => l.Id)).toEqual(['1', '2']);
          expect(sentPayload.Line[1].Description).toBe('renamed');
          expect(sentPayload.Line[1].Amount).toBe(10);
          expect(sentPayload.Line[1].AccountBasedExpenseLineDetail.ClassRef).toEqual({ value: '179' });
        });

        it('deletes a line only when flagged, and never sends Delete', async () => {
          const twoLine = { ...unpaid, Line: [paidTaxBill.Line[0], { ...paidTaxBill.Line[0], Id: '2', Amount: 10 }] };
          mockQuickBooksInstance.getBill.mockImplementation((_id: any, cb: any) => cb(null, twoLine));

          await patchQuickbooksBillLines({ Id: '4384', Line: [{ Id: '2', Delete: true }, { ...feeLine, Delete: false }] });

          expect(sentPayload.Line.map((l: any) => l.Id)).toEqual(['1', undefined]);
          for (const line of sentPayload.Line) expect(line.Delete).toBeUndefined();
        });

        it('ignores a new line flagged Delete', async () => {
          await patchQuickbooksBillLines({ Id: '4384', Line: [{ ...feeLine, Delete: true }] });

          expect(sentPayload.Line).toEqual(paidTaxBill.Line);
        });

        it('rejects an Id that is not on the bill', async () => {
          const result = await patchQuickbooksBillLines({ Id: '4384', Line: [{ Id: '99', Amount: 1 }] });

          expect(result.isError).toBe(true);
          expect(result.error).toContain('Line Id 99 does not exist');
          expect(mockQuickBooksInstance.updateBill).not.toHaveBeenCalled();
        });

        it('refuses a Delete that lowers the total of a paid bill', async () => {
          const result = await patchQuickbooksBillLines({ Id: '4384', Line: [{ Id: '1', Delete: true }] });

          expect(result.isError).toBe(true);
          expect(result.error).toContain('Delete: true removes a line');
          expect(mockQuickBooksInstance.updateBill).not.toHaveBeenCalled();
        });

        it('handles a bill with no lines and no TotalAmt', async () => {
          const bare = { Id: '7', SyncToken: '0', VendorRef: { value: '98' } };
          mockQuickBooksInstance.getBill.mockImplementation((_id: any, cb: any) => cb(null, bare));
          // QBO echoes the bill; a header-only write of a line-less bill has no Line at all.

          const added = await patchQuickbooksBillLines({
            Id: '7',
            Line: [{ DetailType: 'AccountBasedExpenseLineDetail', AccountBasedExpenseLineDetail: { AccountRef: { value: '1' } } }],
          });
          expect(added.isError).toBe(false);
          expect(sentPayload.Line).toHaveLength(1);

          const headerOnly = await patchQuickbooksBillLines({ Id: '7', PrivateNote: 'x' });
          expect(headerOnly.isError).toBe(false);

          const replaced = await updateQuickbooksBill({ Id: '7', Line: [] });
          expect(replaced.isError).toBe(false);
        });

        it('requires bill.Id', async () => {
          const result = await patchQuickbooksBillLines({ Line: [feeLine] });
          expect(result.isError).toBe(true);
          expect(result.error).toContain('patch-bill-lines requires bill.Id');
        });
      });
    });

    it('should error if the whole line detail is dropped on the round-trip', async () => {
      mockQuickBooksInstance.getBill.mockImplementation((_id: any, cb: any) => cb(null, currentBill));
      // updated line lost its entire AccountBasedExpenseLineDetail
      const wiped = { ...currentBill, Line: [{ Id: '1', Amount: 500, DetailType: 'AccountBasedExpenseLineDetail' }] };
      mockQuickBooksInstance.updateBill.mockImplementation((_payload: any, cb: any) => cb(null, wiped));

      const result = await updateQuickbooksBill({ Id: '1', PrivateNote: 'x' });

      expect(result.isError).toBe(true);
      expect(result.error).toContain('ClassRef');
      expect(result.error).toContain('TaxCodeRef');
    });

    it('should require bill.Id', async () => {
      const missingId = await updateQuickbooksBill({ DueDate: '2026-05-10' });
      expect(missingId.isError).toBe(true);
      expect(missingId.error).toContain('Id');

      const noBill = await updateQuickbooksBill(undefined as any);
      expect(noBill.isError).toBe(true);
      expect(noBill.error).toContain('Id');
    });

    it('should surface an error if the initial read fails', async () => {
      mockQuickBooksInstance.getBill.mockImplementation((_id: any, cb: any) =>
        cb(new Error('Bill 1 not found'), null)
      );

      const result = await updateQuickbooksBill({ Id: '1', PrivateNote: 'x' });

      expect(result.isError).toBe(true);
      expect(result.error).toContain('not found');
    });

    it('should handle API errors', async () => {
      mockQuickBooksInstance.getBill.mockImplementation((_id: any, cb: any) => cb(null, currentBill));
      mockQuickBooksInstance.updateBill.mockImplementation((_payload: any, cb: any) =>
        cb(new Error('Update failed'), null)
      );

      const result = await updateQuickbooksBill({ Id: '1' });

      expect(result.isError).toBe(true);
    });

    it('should handle authentication errors', async () => {
      (mockQuickbooksClientClass.getInstance as any).mockRejectedValue(new Error('Auth failed'));

      const result = await updateQuickbooksBill({ Id: '1' });

      expect(result.isError).toBe(true);
      expect(result.error).toContain('Error: Auth failed');
    });

    // ── Automated Sales Tax (AST) handling ────────────────────────────────────
    // Under AST, QBO manages tax centrally and legitimately removes line-level
    // TaxCodeRef. A dropped TaxCodeRef must be a non-blocking warning, not an error.
    // A line whose TaxCodeRef QBO strips on the round-trip (no ClassRef involved).
    const taxOnlyBill = {
      Id: '1',
      SyncToken: '5',
      VendorRef: { value: '56' },
      Line: [
        {
          Id: '1',
          Amount: 500,
          DetailType: 'AccountBasedExpenseLineDetail',
          AccountBasedExpenseLineDetail: { AccountRef: { value: '1' }, TaxCodeRef: { value: 'NON' } },
        },
      ],
    };
    const taxStrippedBack = {
      ...taxOnlyBill,
      SyncToken: '6',
      Line: [
        {
          Id: '1',
          Amount: 500,
          DetailType: 'AccountBasedExpenseLineDetail',
          AccountBasedExpenseLineDetail: { AccountRef: { value: '1' } }, // TaxCodeRef gone
        },
      ],
    };

    it('warns (does not error) when AST is on and QBO drops a TaxCodeRef', async () => {
      mockQuickBooksInstance.getPreferences.mockImplementation((cb: any) =>
        cb(null, { TaxPrefs: { PartnerTaxEnabled: true } })
      );
      mockQuickBooksInstance.getBill.mockImplementation((_id: any, cb: any) => cb(null, taxOnlyBill));
      mockQuickBooksInstance.updateBill.mockImplementation((_payload: any, cb: any) => cb(null, taxStrippedBack));

      const result = await updateQuickbooksBill({ Id: '1', PrivateNote: 'x' });

      expect(result.isError).toBe(false);
      expect((result.result as any)._warning).toContain('Automated Sales Tax');
      expect((result.result as any)._warning).toContain('Line 1');
    });

    it('treats PartnerTaxEnabled:false as AST-enabled (attribute present)', async () => {
      mockQuickBooksInstance.getPreferences.mockImplementation((cb: any) =>
        cb(null, { TaxPrefs: { PartnerTaxEnabled: false } })
      );
      mockQuickBooksInstance.getBill.mockImplementation((_id: any, cb: any) => cb(null, taxOnlyBill));
      mockQuickBooksInstance.updateBill.mockImplementation((_payload: any, cb: any) => cb(null, taxStrippedBack));

      const result = await updateQuickbooksBill({ Id: '1', PrivateNote: 'x' });

      expect(result.isError).toBe(false);
      expect((result.result as any)._warning).toContain('Automated Sales Tax');
    });

    it('still errors on a dropped ClassRef even when AST is on', async () => {
      mockQuickBooksInstance.getPreferences.mockImplementation((cb: any) =>
        cb(null, { TaxPrefs: { PartnerTaxEnabled: true } })
      );
      mockQuickBooksInstance.getBill.mockImplementation((_id: any, cb: any) => cb(null, currentBill));
      // ClassRef dropped, TaxCodeRef also dropped — only ClassRef should error under AST.
      const wiped = { ...currentBill, Line: [{ Id: '1', Amount: 500, DetailType: 'AccountBasedExpenseLineDetail', AccountBasedExpenseLineDetail: { AccountRef: { value: '1' } } }] };
      mockQuickBooksInstance.updateBill.mockImplementation((_payload: any, cb: any) => cb(null, wiped));

      const result = await updateQuickbooksBill({ Id: '1', PrivateNote: 'x' });

      expect(result.isError).toBe(true);
      expect(result.error).toContain('ClassRef');
      expect(result.error).not.toContain('TaxCodeRef'); // suppressed under AST
    });

    it('surfaces an error if reading Preferences fails', async () => {
      // Preferences is only read when a TaxCodeRef was actually dropped, so drive that path.
      mockQuickBooksInstance.getBill.mockImplementation((_id: any, cb: any) => cb(null, taxOnlyBill));
      mockQuickBooksInstance.updateBill.mockImplementation((_payload: any, cb: any) => cb(null, taxStrippedBack));
      mockQuickBooksInstance.getPreferences.mockImplementation((cb: any) =>
        cb(new Error('Preferences read failed'), null)
      );

      const result = await updateQuickbooksBill({ Id: '1', PrivateNote: 'x' });

      expect(result.isError).toBe(true);
      expect(result.error).toContain('Preferences read failed');
    });
  });

  describe('deleteQuickbooksBill', () => {
    it('should delete a bill', async () => {
      const mockDeleted = { Id: '1', status: 'Deleted' };
      mockQuickBooksInstance.deleteBill.mockImplementation((_payload: any, cb: any) => cb(null, mockDeleted));

      const result = await deleteQuickbooksBill({ Id: '1', SyncToken: '0' });

      expect(result.isError).toBe(false);
      expect(result.result).toEqual(mockDeleted);
    });

    it('should handle API errors', async () => {
      mockQuickBooksInstance.deleteBill.mockImplementation((_payload: any, cb: any) =>
        cb(new Error('Delete failed'), null)
      );

      const result = await deleteQuickbooksBill({ Id: '1', SyncToken: '0' });

      expect(result.isError).toBe(true);
    });

    it('should handle authentication errors', async () => {
      (mockQuickbooksClientClass.getInstance as any).mockRejectedValue(new Error('Auth failed'));

      const result = await deleteQuickbooksBill({ Id: '1', SyncToken: '0' });

      expect(result.isError).toBe(true);
      expect(result.error).toContain('Error: Auth failed');
    });
  });

  describe('searchQuickbooksBills', () => {
    it('should search bills', async () => {
      const mockBills = [{ Id: '1', TotalAmt: 500 }, { Id: '2', TotalAmt: 300 }];
      mockQuickBooksInstance.findBills.mockImplementation((_criteria: any, cb: any) =>
        cb(null, { QueryResponse: { Bill: mockBills } })
      );

      const result = await searchQuickbooksBills({});

      expect(result.isError).toBe(false);
      expect(result.result).toEqual(mockBills);
    });

    it('should search bills with array criteria', async () => {
      mockQuickBooksInstance.findBills.mockImplementation((_criteria: any, cb: any) =>
        cb(null, { QueryResponse: { Bill: [{ Id: '1', TotalAmt: 500 }] } })
      );

      const result = await searchQuickbooksBills([
        { field: 'TotalAmt', value: '500', operator: '>' },
      ]);

      expect(result.isError).toBe(false);
      expect(result.result).toHaveLength(1);
    });

    it('should use default empty criteria when none provided', async () => {
      mockQuickBooksInstance.findBills.mockImplementation((_criteria: any, cb: any) =>
        cb(null, { QueryResponse: { Bill: [] } })
      );

      const result = await searchQuickbooksBills();

      expect(result.isError).toBe(false);
      expect(result.result).toEqual([]);
    });

    it('should return totalCount for count queries', async () => {
      mockQuickBooksInstance.findBills.mockImplementation((_criteria: any, cb: any) =>
        cb(null, { QueryResponse: { totalCount: 42 } })
      );

      const result = await searchQuickbooksBills({});

      expect(result.isError).toBe(false);
      expect(result.result).toBe(42);
    });

    it('should handle empty QueryResponse', async () => {
      mockQuickBooksInstance.findBills.mockImplementation((_criteria: any, cb: any) =>
        cb(null, { QueryResponse: {} })
      );

      const result = await searchQuickbooksBills({});

      expect(result.isError).toBe(false);
      expect(result.result).toEqual([]);
    });

    it('should handle API errors', async () => {
      mockQuickBooksInstance.findBills.mockImplementation((_criteria: any, cb: any) =>
        cb(new Error('Search failed'), null)
      );

      const result = await searchQuickbooksBills({});

      expect(result.isError).toBe(true);
    });

    it('should handle authentication errors', async () => {
      (mockQuickbooksClientClass.getInstance as any).mockRejectedValue(new Error('Auth failed'));

      const result = await searchQuickbooksBills({});

      expect(result.isError).toBe(true);
      expect(result.error).toContain('Error: Auth failed');
    });
  });
});


