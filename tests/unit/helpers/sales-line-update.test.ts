import { describe, it, expect, jest } from '@jest/globals';
import {
  findDroppedRefs,
  isAutomatedSalesTax,
  mergeRawSalesLines,
  mergeStructuredSalesLines,
  roundCurrency,
  salesGlobalTaxCalculationSchema,
  salesUpdateLineItemSchema,
  validatePatchLineOptions,
  verifySalesLineUpdate,
} from '../../../src/helpers/sales-line-update';
import { NON_NUMERIC_CLASS_REF_ERROR } from '../../../src/helpers/sales-line-class-ref';

describe('sales-line-update helpers', () => {
  describe('roundCurrency', () => {
    it('rounds midpoint and negative values accurately without producing -0', () => {
      expect(roundCurrency(35.855)).toBe(35.86);
      expect(roundCurrency(1.005)).toBe(1.01);
      expect(roundCurrency(-1.005)).toBe(-1.01);
      expect(roundCurrency(3 * 19.99)).toBe(59.97);
      expect(roundCurrency(0)).toBe(0);
      expect(Object.is(roundCurrency(-0.001), 0)).toBe(true);
    });
  });

  describe('schemas', () => {
    it('validates salesUpdateLineItemSchema fields and rejects invalid types', () => {
      expect(
        salesUpdateLineItemSchema.safeParse({
          id: '1',
          item_ref: '10',
          qty: 2,
          unit_price: 0,
          amount: 0,
          description: '',
          tax_code_ref: 'TAX',
          class_ref: '100',
          service_date: '2026-05-01',
        }).success
      ).toBe(true);
      expect(salesUpdateLineItemSchema.safeParse({ qty: 0 }).success).toBe(false);
      expect(salesUpdateLineItemSchema.safeParse({ unit_price: -1 }).success).toBe(false);
      expect(salesGlobalTaxCalculationSchema.safeParse('TaxExcluded').success).toBe(true);
      expect(salesGlobalTaxCalculationSchema.safeParse('Invalid').success).toBe(false);
    });
  });

  describe('validatePatchLineOptions', () => {
    it('rejects when patch, line_items, and global_tax_calculation are all omitted', () => {
      const err = validatePatchLineOptions({});
      expect(err).toContain('Provide at least one');
    });

    it('allows explicit empty patch object', () => {
      expect(validatePatchLineOptions({ patch: {} })).toBeNull();
    });

    it('rejects specifying both line_items and patch.Line', () => {
      const err = validatePatchLineOptions({
        patch: { Line: [] },
        line_items: [{ id: '1' }],
      });
      expect(err).toContain('Cannot specify both line_items and patch.Line');
    });

    it('rejects specifying both global_tax_calculation and patch.GlobalTaxCalculation', () => {
      const err = validatePatchLineOptions({
        patch: { GlobalTaxCalculation: 'TaxExcluded' },
        global_tax_calculation: 'TaxInclusive',
      });
      expect(err).toContain('Cannot specify both global_tax_calculation and patch.GlobalTaxCalculation');
    });

    it('rejects non-array patch.Line', () => {
      const err = validatePatchLineOptions({ patch: { Line: 'not-an-array' } });
      expect(err).toContain('patch.Line must be an array');
    });

    it('validates numeric class_ref on line_items', () => {
      expect(validatePatchLineOptions({ line_items: [{ id: '1', class_ref: 'Operations' }] })).toBe(
        NON_NUMERIC_CLASS_REF_ERROR
      );
      expect(validatePatchLineOptions({ line_items: [{ id: '1', class_ref: '100' }] })).toBeNull();
      expect(validatePatchLineOptions({ global_tax_calculation: 'NotApplicable' })).toBeNull();
    });
  });

  describe('mergeStructuredSalesLines', () => {
    const baseCurrent = {
      Id: '456',
      Line: [
        {
          Id: '1',
          LineNum: 1,
          Description: 'Consulting',
          Amount: 500,
          DetailType: 'SalesItemLineDetail',
          SalesItemLineDetail: {
            ItemRef: { value: '10', name: 'Consulting' },
            ItemAccountRef: { value: '79', name: 'Sales of Product Income' },
            Qty: 5,
            UnitPrice: 100,
            TaxInclusiveAmt: 550,
            ClassRef: { value: '100', name: 'Ops' },
            TaxCodeRef: { value: 'TAX' },
            ServiceDate: '2026-01-15',
          },
        },
        {
          Id: '2',
          Description: 'Flat fee line',
          Amount: 250,
          DetailType: 'SalesItemLineDetail',
          SalesItemLineDetail: {
            ItemRef: { value: '11' },
          },
        },
        {
          Id: '3',
          Description: '10% Discount',
          Amount: 50,
          DetailType: 'DiscountLineDetail',
          DiscountLineDetail: {
            PercentBased: true,
            DiscountPercent: 10,
            ClassRef: { value: '100' },
          },
        },
        {
          Id: '4',
          Description: 'Thank you for your business',
          DetailType: 'DescriptionOnly',
          DescriptionLineDetail: {},
        },
        {
          Id: '5',
          Description: 'Bundle',
          Amount: 300,
          DetailType: 'GroupLineDetail',
          GroupLineDetail: { GroupItemRef: { value: '99' } },
        },
        {
          Id: '6',
          Amount: 10,
        },
        {
          Id: '',
          Amount: 0,
          DetailType: 'SubTotalLineDetail',
        },
        {
          Amount: 750,
          DetailType: 'SubTotalLineDetail',
          SubTotalLineDetail: {},
        },
      ],
    };

    it('rejects duplicate line_items ids', () => {
      const res = mergeStructuredSalesLines('Invoice', '456', baseCurrent, [
        { id: '1', qty: 2 },
        { id: '1', qty: 3 },
      ]);
      expect(res.lines).toBeNull();
      expect(res.error).toContain('Duplicate line_items id "1"');
    });

    it('rejects unknown line ids and lists available existing ids', () => {
      const res = mergeStructuredSalesLines('Invoice', '456', baseCurrent, [{ id: '999' }]);
      expect(res.lines).toBeNull();
      expect(res.error).toContain('Line Id "999" was not found on Invoice 456');
      expect(res.error).toContain('1, 2, 3, 4, 5, 6');
    });

    it('reports "none" when current has no addressable lines', () => {
      const res = mergeStructuredSalesLines('Invoice', '456', { Id: '456' }, [{ id: '1' }]);
      expect(res.lines).toBeNull();
      expect(res.error).toContain('Existing line Ids: none');
    });

    it('coerces numeric current.Line[].Id when matching structured edits', () => {
      const numericCurrent = {
        Id: '456',
        Line: [
          {
            Id: 1,
            Amount: 100,
            DetailType: 'SalesItemLineDetail',
            SalesItemLineDetail: { ItemRef: { value: '10' }, Qty: 1, UnitPrice: 100 },
          },
        ],
      };
      const res = mergeStructuredSalesLines('Invoice', '456', numericCurrent, [{ id: '1', qty: 2 }]);
      expect(res.error).toBeNull();
      expect(res.lines![0].Amount).toBe(200);
    });

    it('preserves omitted sub-fields, updates every supplied field, and strips stale TaxInclusiveAmt and ItemAccountRef', () => {
      const res = mergeStructuredSalesLines('Invoice', '456', baseCurrent, [
        {
          id: '1',
          item_ref: '20',
          qty: 3,
          unit_price: 33.335,
          description: '',
          tax_code_ref: 'NON',
          class_ref: '200',
          service_date: '2026-02-01',
        },
      ]);
      expect(res.error).toBeNull();
      expect(res.lines).toHaveLength(1);
      expect(res.lines![0]).toEqual({
        Id: '1',
        LineNum: 1,
        Description: '',
        Amount: 100.01,
        DetailType: 'SalesItemLineDetail',
        SalesItemLineDetail: {
          ItemRef: { value: '20' },
          Qty: 3,
          UnitPrice: 33.335,
          ClassRef: { value: '200' },
          TaxCodeRef: { value: 'NON' },
          ServiceDate: '2026-02-01',
        },
      });
      expect(res.lines![0].SalesItemLineDetail.TaxInclusiveAmt).toBeUndefined();
      expect(res.lines![0].SalesItemLineDetail.ItemAccountRef).toBeUndefined();
    });

    it('preserves TaxInclusiveAmt and ItemAccountRef when pricing, tax, and item do not change', () => {
      const sameItem = mergeStructuredSalesLines('Invoice', '456', baseCurrent, [
        { id: '1', item_ref: '10', description: 'Renamed', class_ref: '200' },
      ]);
      expect(sameItem.error).toBeNull();
      expect(sameItem.lines![0].SalesItemLineDetail.TaxInclusiveAmt).toBe(550);
      expect(sameItem.lines![0].SalesItemLineDetail.ItemAccountRef).toEqual({
        value: '79',
        name: 'Sales of Product Income',
      });

      const taxChanged = mergeStructuredSalesLines('Invoice', '456', baseCurrent, [
        { id: '1', tax_code_ref: 'NON' },
      ]);
      expect(taxChanged.error).toBeNull();
      expect(taxChanged.lines![0].SalesItemLineDetail.TaxInclusiveAmt).toBeUndefined();
      expect(taxChanged.lines![0].SalesItemLineDetail.ItemAccountRef).toEqual({
        value: '79',
        name: 'Sales of Product Income',
      });
    });

    it('handles falsy unit_price: 0 and recomputes Amount to 0', () => {
      const res = mergeStructuredSalesLines('Invoice', '456', baseCurrent, [
        { id: '1', unit_price: 0 },
      ]);
      expect(res.error).toBeNull();
      expect(res.lines![0].Amount).toBe(0);
      expect(res.lines![0].SalesItemLineDetail.UnitPrice).toBe(0);
      expect(res.lines![0].SalesItemLineDetail.Qty).toBe(5);
    });

    it('keeps existing SalesItemLineDetail line verbatim when only id is provided', () => {
      const res = mergeStructuredSalesLines('Invoice', '456', baseCurrent, [{ id: '1' }]);
      expect(res.error).toBeNull();
      expect(res.lines![0]).toEqual(baseCurrent.Line[0]);
    });

    it('drops stale Qty and/or UnitPrice when amount conflicts with inherited pricing, and validates all-three consistency', () => {
      // amount only -> drops both stale Qty and stale UnitPrice
      const amountOnly = mergeStructuredSalesLines('Invoice', '456', baseCurrent, [
        { id: '1', amount: 0 },
      ]);
      expect(amountOnly.error).toBeNull();
      expect(amountOnly.lines![0].Amount).toBe(0);
      expect(amountOnly.lines![0].SalesItemLineDetail.Qty).toBeUndefined();
      expect(amountOnly.lines![0].SalesItemLineDetail.UnitPrice).toBeUndefined();
      expect(amountOnly.lines![0].SalesItemLineDetail.TaxInclusiveAmt).toBeUndefined();
      expect(amountOnly.lines![0].SalesItemLineDetail.ClassRef).toEqual({ value: '100', name: 'Ops' });

      // qty + amount -> keeps caller Qty, drops stale inherited UnitPrice
      const qtyAndAmount = mergeStructuredSalesLines('Invoice', '456', baseCurrent, [
        { id: '1', qty: 4, amount: 390 },
      ]);
      expect(qtyAndAmount.error).toBeNull();
      expect(qtyAndAmount.lines![0].Amount).toBe(390);
      expect(qtyAndAmount.lines![0].SalesItemLineDetail.Qty).toBe(4);
      expect(qtyAndAmount.lines![0].SalesItemLineDetail.UnitPrice).toBeUndefined();

      // unit_price + amount -> keeps caller UnitPrice, drops stale inherited Qty
      const priceAndAmount = mergeStructuredSalesLines('Invoice', '456', baseCurrent, [
        { id: '1', unit_price: 75, amount: 300 },
      ]);
      expect(priceAndAmount.error).toBeNull();
      expect(priceAndAmount.lines![0].Amount).toBe(300);
      expect(priceAndAmount.lines![0].SalesItemLineDetail.Qty).toBeUndefined();
      expect(priceAndAmount.lines![0].SalesItemLineDetail.UnitPrice).toBe(75);

      // amount matching inherited Qty * UnitPrice -> keeps both
      const matching = mergeStructuredSalesLines('Invoice', '456', baseCurrent, [
        { id: '1', amount: 500 },
      ]);
      expect(matching.error).toBeNull();
      expect(matching.lines![0].SalesItemLineDetail.Qty).toBe(5);
      expect(matching.lines![0].SalesItemLineDetail.UnitPrice).toBe(100);

      // all three supplied and matching (including repeating decimals) -> succeeds
      const repeating = mergeStructuredSalesLines('Invoice', '456', baseCurrent, [
        { id: '1', qty: 3, unit_price: 33.3333, amount: 100 },
      ]);
      expect(repeating.error).toBeNull();
      expect(repeating.lines![0].Amount).toBe(100);
      expect(repeating.lines![0].SalesItemLineDetail.Qty).toBe(3);
      expect(repeating.lines![0].SalesItemLineDetail.UnitPrice).toBe(33.3333);

      // all three supplied and conflicting -> fails fast
      const conflicting = mergeStructuredSalesLines('Invoice', '456', baseCurrent, [
        { id: '1', qty: 4, unit_price: 100, amount: 390 },
      ]);
      expect(conflicting.lines).toBeNull();
      expect(conflicting.error).toContain('Conflicting qty, unit_price, and amount');
    });

    it('rejects partial qty or unit_price edit without amount on a flat-amount line lacking Qty/UnitPrice', () => {
      const onlyQty = mergeStructuredSalesLines('Invoice', '456', baseCurrent, [
        { id: '2', qty: 2 },
      ]);
      expect(onlyQty.lines).toBeNull();
      expect(onlyQty.error).toContain('Cannot recompute Amount for line Id "2"');

      const onlyPrice = mergeStructuredSalesLines('Invoice', '456', baseCurrent, [
        { id: '2', unit_price: 50 },
      ]);
      expect(onlyPrice.lines).toBeNull();
      expect(onlyPrice.error).toContain('Cannot recompute Amount for line Id "2"');

      // Supplying both qty and unit_price on a flat-amount line succeeds
      const both = mergeStructuredSalesLines('Invoice', '456', baseCurrent, [
        { id: '2', qty: 2, unit_price: 125 },
      ]);
      expect(both.error).toBeNull();
      expect(both.lines![0].Amount).toBe(250);
    });

    it('supports DiscountLineDetail edits, switches PercentBased to false on amount override, and rejects sales-item fields', () => {
      const keep = mergeStructuredSalesLines('Invoice', '456', baseCurrent, [{ id: '3' }]);
      expect(keep.error).toBeNull();
      expect(keep.lines![0]).toEqual(baseCurrent.Line[2]);

      const updated = mergeStructuredSalesLines('Invoice', '456', baseCurrent, [
        { id: '3', description: 'Loyalty discount', amount: 75, class_ref: '200', tax_code_ref: 'NON' },
      ]);
      expect(updated.error).toBeNull();
      expect(updated.lines![0].Description).toBe('Loyalty discount');
      expect(updated.lines![0].Amount).toBe(75);
      expect(updated.lines![0].DiscountLineDetail).toEqual({
        PercentBased: false,
        ClassRef: { value: '200' },
        TaxCodeRef: { value: 'NON' },
      });
      expect(updated.lines![0].DiscountLineDetail.DiscountPercent).toBeUndefined();

      const onlyTax = mergeStructuredSalesLines('Invoice', '456', baseCurrent, [
        { id: '3', tax_code_ref: 'TAX' },
      ]);
      expect(onlyTax.error).toBeNull();
      expect(onlyTax.lines![0].DiscountLineDetail.PercentBased).toBe(true);
      expect(onlyTax.lines![0].DiscountLineDetail.DiscountPercent).toBe(10);
      expect(onlyTax.lines![0].DiscountLineDetail.ClassRef).toEqual({ value: '100' });
      expect(onlyTax.lines![0].DiscountLineDetail.TaxCodeRef).toEqual({ value: 'TAX' });

      const onlyClass = mergeStructuredSalesLines('Invoice', '456', baseCurrent, [
        { id: '3', class_ref: '300' },
      ]);
      expect(onlyClass.error).toBeNull();
      expect(onlyClass.lines![0].DiscountLineDetail.PercentBased).toBe(true);
      expect(onlyClass.lines![0].DiscountLineDetail.DiscountPercent).toBe(10);
      expect(onlyClass.lines![0].DiscountLineDetail.ClassRef).toEqual({ value: '300' });
      expect(onlyClass.lines![0].DiscountLineDetail.TaxCodeRef).toBeUndefined();

      const bad = mergeStructuredSalesLines('Invoice', '456', baseCurrent, [
        { id: '3', item_ref: '1', qty: 2, unit_price: 10, service_date: '2026-01-01' },
      ]);
      expect(bad.lines).toBeNull();
      expect(bad.error).toContain('DetailType "DiscountLineDetail"');
      expect(bad.error).toContain('item_ref, qty, unit_price, service_date');
    });

    it('supports DescriptionOnly and GroupLineDetail preservation/description and rejects amount, class_ref, tax_code_ref', () => {
      const okDesc = mergeStructuredSalesLines('Invoice', '456', baseCurrent, [
        { id: '4', description: 'Updated note' },
      ]);
      expect(okDesc.error).toBeNull();
      expect(okDesc.lines![0].Description).toBe('Updated note');

      const badDesc = mergeStructuredSalesLines('Invoice', '456', baseCurrent, [
        { id: '4', amount: 10, class_ref: '100', tax_code_ref: 'TAX' },
      ]);
      expect(badDesc.lines).toBeNull();
      expect(badDesc.error).toContain('DetailType "DescriptionOnly"');
      expect(badDesc.error).toContain('amount, class_ref, tax_code_ref');

      const keepGroup = mergeStructuredSalesLines('Invoice', '456', baseCurrent, [
        { id: '5', description: 'Updated bundle' },
      ]);
      expect(keepGroup.error).toBeNull();
      expect(keepGroup.lines![0].Description).toBe('Updated bundle');
      expect(keepGroup.lines![0].Amount).toBe(300);

      const badGroup = mergeStructuredSalesLines('Invoice', '456', baseCurrent, [
        { id: '5', amount: 350 },
      ]);
      expect(badGroup.lines).toBeNull();
      expect(badGroup.error).toContain('DetailType "GroupLineDetail"');
      expect(badGroup.error).toContain('amount');

      const unknownDetail = mergeStructuredSalesLines('Invoice', '456', baseCurrent, [
        { id: '6', class_ref: '100' },
      ]);
      expect(unknownDetail.lines).toBeNull();
      expect(unknownDetail.error).toContain('DetailType "unknown"');
    });

    it('validates and builds newly added lines without Id, including all-three consistency checks', () => {
      const missingItem = mergeStructuredSalesLines('Invoice', '456', baseCurrent, [
        { qty: 1, unit_price: 10 },
      ]);
      expect(missingItem.lines).toBeNull();
      expect(missingItem.error).toContain('requires item_ref');

      const missingAmountAndPrice = mergeStructuredSalesLines('Invoice', '456', baseCurrent, [
        { item_ref: '10', qty: 1 },
      ]);
      expect(missingAmountAndPrice.lines).toBeNull();
      expect(missingAmountAndPrice.error).toContain('requires either amount, or both qty and unit_price');

      const missingQty = mergeStructuredSalesLines('Invoice', '456', baseCurrent, [
        { item_ref: '10', unit_price: 10 },
      ]);
      expect(missingQty.lines).toBeNull();

      const conflictingNew = mergeStructuredSalesLines('Invoice', '456', baseCurrent, [
        { item_ref: '10', qty: 3, unit_price: 100, amount: 250 },
      ]);
      expect(conflictingNew.lines).toBeNull();
      expect(conflictingNew.error).toContain('Conflicting qty, unit_price, and amount on new line item at index 0');

      const repeatingNew = mergeStructuredSalesLines('Invoice', '456', baseCurrent, [
        { item_ref: '10', qty: 3, unit_price: 33.3333, amount: 100 },
      ]);
      expect(repeatingNew.error).toBeNull();
      expect(repeatingNew.lines![0].Amount).toBe(100);
      expect(repeatingNew.lines![0].SalesItemLineDetail.Qty).toBe(3);
      expect(repeatingNew.lines![0].SalesItemLineDetail.UnitPrice).toBe(33.3333);

      const validComputed = mergeStructuredSalesLines('Invoice', '456', baseCurrent, [
        {
          item_ref: '10',
          qty: 3,
          unit_price: 19.99,
          description: '',
          tax_code_ref: 'TAX',
          class_ref: '100',
          service_date: '2026-03-01',
        },
      ]);
      expect(validComputed.error).toBeNull();
      expect(validComputed.lines![0]).toEqual({
        Amount: 59.97,
        DetailType: 'SalesItemLineDetail',
        Description: '',
        SalesItemLineDetail: {
          ItemRef: { value: '10' },
          Qty: 3,
          UnitPrice: 19.99,
          TaxCodeRef: { value: 'TAX' },
          ClassRef: { value: '100' },
          ServiceDate: '2026-03-01',
        },
      });
      expect(validComputed.lines![0].Id).toBeUndefined();

      const validFlat = mergeStructuredSalesLines('Invoice', '456', baseCurrent, [
        { item_ref: '10', amount: 0 },
      ]);
      expect(validFlat.error).toBeNull();
      expect(validFlat.lines![0]).toEqual({
        Amount: 0,
        DetailType: 'SalesItemLineDetail',
        SalesItemLineDetail: {
          ItemRef: { value: '10' },
        },
      });
    });

    it('never mutates current or caller line_items inputs across delete paths', () => {
      const currentCopy = structuredClone(baseCurrent);
      const currentSnapshot = structuredClone(baseCurrent);
      const inputs = [
        { id: '1', item_ref: '20', amount: 150 },
        { id: '3', amount: 25 },
      ];
      const inputsSnapshot = structuredClone(inputs);

      const res = mergeStructuredSalesLines('Invoice', '456', currentCopy, inputs);

      expect(res.error).toBeNull();
      expect(currentCopy).toEqual(currentSnapshot);
      expect(inputs).toEqual(inputsSnapshot);
    });
  });

  describe('mergeRawSalesLines', () => {
    const current = {
      Id: '10',
      Line: [
        {
          Id: '1',
          Amount: 500,
          DetailType: 'SalesItemLineDetail',
          SalesItemLineDetail: {
            ItemRef: { value: '1' },
            ItemAccountRef: { value: '79' },
            Qty: 5,
            UnitPrice: 100,
            TaxInclusiveAmt: 550,
            ClassRef: { value: '100' },
            TaxCodeRef: { value: 'TAX' },
          },
        },
        {
          Id: '2',
          Amount: 50,
          DetailType: 'DiscountLineDetail',
          DiscountLineDetail: {
            PercentBased: false,
            ClassRef: { value: '100' },
          },
        },
        {
          Id: '3',
          Amount: 200,
          DetailType: 'SalesItemLineDetail',
          SalesItemLineDetail: {
            ItemRef: { value: '2' },
          },
        },
      ],
    };

    it('merges existing lines by Id, preserves sub-fields, recomputes Amount, and passes through new lines', () => {
      const merged = mergeRawSalesLines(current, [
        { Id: '1', SalesItemLineDetail: { Qty: 2 } },
        { Id: '2', Description: 'Promo', DiscountLineDetail: { TaxCodeRef: { value: 'NON' } } },
        { Amount: 75, DetailType: 'SalesItemLineDetail', SalesItemLineDetail: { ItemRef: { value: '9' } } },
        { Id: '999', Amount: 10, DetailType: 'DescriptionOnly' },
      ]);

      expect(merged[0].Amount).toBe(200);
      expect(merged[0].SalesItemLineDetail.ClassRef).toEqual({ value: '100' });
      expect(merged[0].SalesItemLineDetail.TaxCodeRef).toEqual({ value: 'TAX' });
      expect(merged[0].SalesItemLineDetail.UnitPrice).toBe(100);
      expect(merged[0].SalesItemLineDetail.TaxInclusiveAmt).toBeUndefined();
      expect(merged[0].SalesItemLineDetail.ItemAccountRef).toEqual({ value: '79' });
      expect(merged[1].DiscountLineDetail).toEqual({
        PercentBased: false,
        ClassRef: { value: '100' },
        TaxCodeRef: { value: 'NON' },
      });
      expect(merged[2]).toEqual({
        Amount: 75,
        DetailType: 'SalesItemLineDetail',
        SalesItemLineDetail: { ItemRef: { value: '9' } },
      });
      expect(merged[3]).toEqual({ Id: '999', Amount: 10, DetailType: 'DescriptionOnly' });
    });

    it('drops stale Qty/UnitPrice on partial Amount overrides, strips stale TaxInclusiveAmt/ItemAccountRef, and preserves explicit caller values', () => {
      // UnitPrice change recomputes Amount and strips TaxInclusiveAmt
      const priceChange = mergeRawSalesLines(current, [
        { Id: '1', SalesItemLineDetail: { UnitPrice: 120 } },
        { Id: '3', SalesItemLineDetail: { Qty: 2 } },
      ]);
      expect(priceChange[0].Amount).toBe(600);
      expect(priceChange[0].SalesItemLineDetail.TaxInclusiveAmt).toBeUndefined();
      expect(priceChange[1].Amount).toBe(200);

      // Amount only -> drops both stale Qty & UnitPrice and stale TaxInclusiveAmt
      const amountOnly = mergeRawSalesLines(current, [{ Id: '1', Amount: 250 }]);
      expect(amountOnly[0].Amount).toBe(250);
      expect(amountOnly[0].SalesItemLineDetail.Qty).toBeUndefined();
      expect(amountOnly[0].SalesItemLineDetail.UnitPrice).toBeUndefined();
      expect(amountOnly[0].SalesItemLineDetail.TaxInclusiveAmt).toBeUndefined();

      // Amount + Qty -> keeps caller Qty, drops stale UnitPrice
      const amountWithQty = mergeRawSalesLines(current, [
        { Id: '1', Amount: 450, SalesItemLineDetail: { Qty: 5 } },
      ]);
      expect(amountWithQty[0].Amount).toBe(450);
      expect(amountWithQty[0].SalesItemLineDetail.Qty).toBe(5);
      expect(amountWithQty[0].SalesItemLineDetail.UnitPrice).toBeUndefined();

      // Amount + UnitPrice -> keeps caller UnitPrice, drops stale Qty
      const amountWithPrice = mergeRawSalesLines(current, [
        { Id: '1', Amount: 300, SalesItemLineDetail: { UnitPrice: 75 } },
      ]);
      expect(amountWithPrice[0].Amount).toBe(300);
      expect(amountWithPrice[0].SalesItemLineDetail.Qty).toBeUndefined();
      expect(amountWithPrice[0].SalesItemLineDetail.UnitPrice).toBe(75);

      // Amount matching Qty * UnitPrice -> keeps both
      const matchingAmount = mergeRawSalesLines(current, [{ Id: '1', Amount: 500 }]);
      expect(matchingAmount[0].SalesItemLineDetail.Qty).toBe(5);
      expect(matchingAmount[0].SalesItemLineDetail.UnitPrice).toBe(100);

      // ItemRef change strips ItemAccountRef unless caller provides ItemAccountRef; TaxInclusiveAmt preserved if caller provides it
      const itemChanged = mergeRawSalesLines(current, [
        { Id: '1', SalesItemLineDetail: { ItemRef: { value: '99' }, TaxCodeRef: { value: 'NON' } } },
      ]);
      expect(itemChanged[0].SalesItemLineDetail.ItemAccountRef).toBeUndefined();
      expect(itemChanged[0].SalesItemLineDetail.TaxInclusiveAmt).toBeUndefined();

      const explicitOverride = mergeRawSalesLines(current, [
        {
          Id: '1',
          Amount: 600,
          SalesItemLineDetail: {
            ItemRef: { value: '99' },
            ItemAccountRef: { value: '88' },
            TaxInclusiveAmt: 660,
          },
        },
      ]);
      expect(explicitOverride[0].SalesItemLineDetail.ItemAccountRef).toEqual({ value: '88' });
      expect(explicitOverride[0].SalesItemLineDetail.TaxInclusiveAmt).toBe(660);

      // Untouched pricing/item preserves TaxInclusiveAmt and ItemAccountRef
      const untouched = mergeRawSalesLines(current, [
        { Id: '1', Description: 'Note', SalesItemLineDetail: { ItemRef: { value: '1' } } },
      ]);
      expect(untouched[0].SalesItemLineDetail.TaxInclusiveAmt).toBe(550);
      expect(untouched[0].SalesItemLineDetail.ItemAccountRef).toEqual({ value: '79' });

      const noCurrentLines = mergeRawSalesLines({}, [{ Id: '1', Amount: 10 }]);
      expect(noCurrentLines).toEqual([{ Id: '1', Amount: 10 }]);
    });

    it('guards against null, non-numeric, and non-object raw patch.Line values and handles DetailType changes', () => {
      const merged = mergeRawSalesLines(current, [
        null,
        'raw-string',
        { Id: '1', SalesItemLineDetail: { Qty: null } },
        { Id: '1', SalesItemLineDetail: { Qty: 'abc' } },
        { Id: '1', Amount: null },
        { Id: '1', SalesItemLineDetail: 'bad' },
        { Id: '1', DetailType: 'DescriptionOnly', Description: 'Converted to description' },
      ]);

      expect(merged[0]).toBeNull();
      expect(merged[1]).toBe('raw-string');
      // null/string Qty must not compute Amount = 0 or NaN
      expect(merged[2].Amount).toBe(500);
      expect(merged[3].Amount).toBe(500);
      // null Amount must not drop Qty/UnitPrice or recompute
      expect(merged[4].Amount).toBeNull();
      expect(merged[4].SalesItemLineDetail.Qty).toBe(5);
      expect(merged[4].SalesItemLineDetail.UnitPrice).toBe(100);
      // primitive SalesItemLineDetail must not spread string character indices
      expect(merged[5].SalesItemLineDetail).toBe('bad');
      // DetailType change replaces line without carrying old SalesItemLineDetail
      expect(merged[6]).toEqual({
        Id: '1',
        DetailType: 'DescriptionOnly',
        Description: 'Converted to description',
      });
    });

    it('coerces numeric current.Line[].Id and never mutates current or caller raw inputs', () => {
      const numericCurrent = {
        Id: '10',
        Line: [
          {
            Id: 1,
            Amount: 500,
            DetailType: 'SalesItemLineDetail',
            SalesItemLineDetail: {
              ItemRef: { value: '1' },
              ItemAccountRef: { value: '79' },
              Qty: 5,
              UnitPrice: 100,
              TaxInclusiveAmt: 550,
            },
          },
        ],
      };
      const currentSnapshot = structuredClone(numericCurrent);
      const rawInputs = [
        { Id: '1', Amount: 250, SalesItemLineDetail: { ItemRef: { value: '2' } } },
      ];
      const rawSnapshot = structuredClone(rawInputs);

      const merged = mergeRawSalesLines(numericCurrent, rawInputs);

      expect(merged[0].Amount).toBe(250);
      expect(merged[0].SalesItemLineDetail.Qty).toBeUndefined();
      expect(merged[0].SalesItemLineDetail.UnitPrice).toBeUndefined();
      expect(merged[0].SalesItemLineDetail.TaxInclusiveAmt).toBeUndefined();
      expect(merged[0].SalesItemLineDetail.ItemAccountRef).toBeUndefined();
      expect(numericCurrent).toEqual(currentSnapshot);
      expect(rawInputs).toEqual(rawSnapshot);
    });
  });

  describe('isAutomatedSalesTax & findDroppedRefs', () => {
    it('detects AST across top-level TaxPrefs and nested Preferences.TaxPrefs', () => {
      expect(isAutomatedSalesTax({ TaxPrefs: { PartnerTaxEnabled: true } })).toBe(true);
      expect(isAutomatedSalesTax({ TaxPrefs: { PartnerTaxEnabled: false } })).toBe(true);
      expect(isAutomatedSalesTax({ Preferences: { TaxPrefs: { PartnerTaxEnabled: true } } })).toBe(true);
      expect(isAutomatedSalesTax({ TaxPrefs: {} })).toBe(false);
      expect(isAutomatedSalesTax({})).toBe(false);
      expect(isAutomatedSalesTax(null)).toBe(false);
    });

    it('detects dropped refs while ignoring ID-less lines, removed lines, intentionally cleared refs, and missing Line arrays', () => {
      expect(findDroppedRefs({}, {})).toEqual({ ClassRef: [], TaxCodeRef: [] });

      const current = {
        Line: [
          {
            Id: 1,
            DetailType: 'SalesItemLineDetail',
            SalesItemLineDetail: { ClassRef: { value: '100' }, TaxCodeRef: { value: 'TAX' } },
          },
          {
            Id: '2',
            DetailType: 'DiscountLineDetail',
            DiscountLineDetail: { ClassRef: { value: '100' } },
          },
          {
            Id: '3',
            DetailType: 'SalesItemLineDetail',
            SalesItemLineDetail: { ClassRef: { value: '100' } },
          },
          {
            DetailType: 'SubTotalLineDetail',
            SubTotalLineDetail: {},
          },
        ],
      };
      const updated = {
        Line: [
          // Line 1 lost its entire SalesItemLineDetail
          { Id: '1', DetailType: 'SalesItemLineDetail' },
          // Line 2 kept ClassRef
          { Id: '2', DetailType: 'DiscountLineDetail', DiscountLineDetail: { ClassRef: { value: '100' } } },
          // Line 3 was intentionally removed
          { DetailType: 'SubTotalLineDetail', SubTotalLineDetail: {} },
        ],
      };

      expect(findDroppedRefs(current, updated)).toEqual({
        ClassRef: ['Line 1'],
        TaxCodeRef: ['Line 1'],
      });

      // When sentLines explicitly cleared ClassRef (null) but sent TaxCodeRef, only TaxCodeRef counts as dropped
      const sentLines = [
        {
          Id: '1',
          DetailType: 'SalesItemLineDetail',
          SalesItemLineDetail: { ClassRef: null, TaxCodeRef: { value: 'TAX' } },
        },
      ];
      expect(findDroppedRefs(current, updated, sentLines)).toEqual({
        ClassRef: [],
        TaxCodeRef: ['Line 1'],
      });
    });
  });

  describe('verifySalesLineUpdate', () => {
    const baseCurrent = {
      Id: '456',
      Line: [
        {
          Id: '1',
          DetailType: 'SalesItemLineDetail',
          SalesItemLineDetail: {
            ItemRef: { value: '10' },
            ClassRef: { value: '100' },
            TaxCodeRef: { value: 'TAX' },
          },
        },
        {
          Id: '2',
          DetailType: 'DiscountLineDetail',
          DiscountLineDetail: {
            PercentBased: false,
          },
        },
      ],
    };

    it('returns updated entity untouched without calling getPreferences when everything survives', async () => {
      const quickbooks = { getPreferences: jest.fn() };
      const updated = {
        Id: '456',
        Line: [
          baseCurrent.Line[0],
          {
            Id: '2',
            DetailType: 'DiscountLineDetail',
            DiscountLineDetail: { PercentBased: false, ClassRef: { value: '200' } },
          },
          {
            Id: '3',
            DetailType: 'SalesItemLineDetail',
            SalesItemLineDetail: { ItemRef: { value: '11' }, ClassRef: { value: '300' } },
          },
        ],
      };

      const res = await verifySalesLineUpdate({
        quickbooks,
        entityLabel: 'Invoice',
        entityId: '456',
        current: baseCurrent,
        updated,
        sentLines: updated.Line,
        requestedLineItems: [
          { id: '1', class_ref: '100' },
          { id: '2', class_ref: '200' },
          { item_ref: '11', qty: 1, unit_price: 10, class_ref: '300' },
        ],
      });

      expect(res.isError).toBe(false);
      expect(res.result).toEqual(updated);
      expect(quickbooks.getPreferences).not.toHaveBeenCalled();
    });

    it('does not warn when a newly added line receives an Id previously held by a deleted line', async () => {
      const quickbooks = { getPreferences: jest.fn() };
      const currentTwoSales = {
        Id: '456',
        Line: [
          {
            Id: '1',
            DetailType: 'SalesItemLineDetail',
            SalesItemLineDetail: { ItemRef: { value: '10' } },
          },
          {
            Id: '2',
            DetailType: 'SalesItemLineDetail',
            SalesItemLineDetail: { ItemRef: { value: '11' } },
          },
        ],
      };
      // Caller deleted Line 2 and added a new line; QBO reassigned Id "2" to the new line
      const updatedReusedId = {
        Id: '456',
        Line: [
          {
            Id: '1',
            DetailType: 'SalesItemLineDetail',
            SalesItemLineDetail: { ItemRef: { value: '10' } },
          },
          {
            Id: '2',
            DetailType: 'SalesItemLineDetail',
            SalesItemLineDetail: { ItemRef: { value: '12' }, ClassRef: { value: '300' } },
          },
        ],
      };

      const res = await verifySalesLineUpdate({
        quickbooks,
        entityLabel: 'Invoice',
        entityId: '456',
        current: currentTwoSales,
        updated: updatedReusedId,
        requestedLineItems: [
          { id: '1' },
          { item_ref: '12', qty: 1, unit_price: 50, class_ref: '300' },
        ],
      });

      expect(res.isError).toBe(false);
      expect(res.result._warning).toBeUndefined();
      expect(quickbooks.getPreferences).not.toHaveBeenCalled();
    });

    it('does not error when raw patch.Line intentionally cleared ClassRef via sentLines', async () => {
      const quickbooks = { getPreferences: jest.fn() };
      const sentLines = [
        {
          Id: '1',
          DetailType: 'SalesItemLineDetail',
          SalesItemLineDetail: { ItemRef: { value: '10' }, ClassRef: null, TaxCodeRef: { value: 'TAX' } },
        },
      ];
      const updated = {
        Id: '456',
        Line: [
          {
            Id: '1',
            DetailType: 'SalesItemLineDetail',
            SalesItemLineDetail: { ItemRef: { value: '10' }, TaxCodeRef: { value: 'TAX' } },
          },
        ],
      };

      const res = await verifySalesLineUpdate({
        quickbooks,
        entityLabel: 'Invoice',
        entityId: '456',
        current: baseCurrent,
        updated,
        sentLines,
      });

      expect(res.isError).toBe(false);
      expect(res.result).toEqual(updated);
      expect(quickbooks.getPreferences).not.toHaveBeenCalled();
    });

    it('errors on dropped ClassRef without calling getPreferences when TaxCodeRef survived', async () => {
      const quickbooks = { getPreferences: jest.fn() };
      const updated = {
        Id: '456',
        Line: [
          {
            Id: '1',
            DetailType: 'SalesItemLineDetail',
            SalesItemLineDetail: { ItemRef: { value: '10' }, TaxCodeRef: { value: 'TAX' } },
          },
        ],
      };

      const res = await verifySalesLineUpdate({
        quickbooks,
        entityLabel: 'Invoice',
        entityId: '456',
        current: baseCurrent,
        updated,
      });

      expect(res.isError).toBe(true);
      expect(res.result).toEqual(updated);
      expect(res.error).toContain('Line 1: ClassRef');
      expect(quickbooks.getPreferences).not.toHaveBeenCalled();
    });

    it('errors on dropped TaxCodeRef when not on AST, and errors if getPreferences fails', async () => {
      const updated = {
        Id: '456',
        Line: [
          {
            Id: '1',
            DetailType: 'SalesItemLineDetail',
            SalesItemLineDetail: { ItemRef: { value: '10' }, ClassRef: { value: '100' } },
          },
        ],
      };

      const nonAstQb = {
        getPreferences: (cb: (err: null, prefs: unknown) => void) => cb(null, { TaxPrefs: {} }),
      };
      const nonAstRes = await verifySalesLineUpdate({
        quickbooks: nonAstQb,
        entityLabel: 'Invoice',
        entityId: '456',
        current: baseCurrent,
        updated,
      });
      expect(nonAstRes.isError).toBe(true);
      expect(nonAstRes.error).toContain('Line 1: TaxCodeRef');

      const failingQb = {
        getPreferences: (cb: (err: Error, prefs: null) => void) => cb(new Error('prefs boom'), null),
      };
      const failRes = await verifySalesLineUpdate({
        quickbooks: failingQb,
        entityLabel: 'Invoice',
        entityId: '456',
        current: baseCurrent,
        updated,
      });
      expect(failRes.isError).toBe(true);
      expect(failRes.result).toBeNull();
      expect(failRes.error).toContain('prefs boom');
    });

    it('attaches AST warning on dropped TaxCodeRef (including Preferences.TaxPrefs) and still errors if ClassRef also dropped', async () => {
      const taxDroppedOnly = {
        Id: '456',
        Line: [
          {
            Id: '1',
            DetailType: 'SalesItemLineDetail',
            SalesItemLineDetail: { ItemRef: { value: '10' }, ClassRef: { value: '100' } },
          },
        ],
      };
      const astQb = {
        getPreferences: (cb: (err: null, prefs: unknown) => void) =>
          cb(null, { Preferences: { TaxPrefs: { PartnerTaxEnabled: false } } }),
      };

      const warnRes = await verifySalesLineUpdate({
        quickbooks: astQb,
        entityLabel: 'Invoice',
        entityId: '456',
        current: baseCurrent,
        updated: taxDroppedOnly,
      });
      expect(warnRes.isError).toBe(false);
      expect(warnRes.result._warning).toContain('Automated Sales Tax');
      expect(warnRes.result._warning).toContain('Line 1');

      const bothDropped = {
        Id: '456',
        Line: [
          {
            Id: '1',
            DetailType: 'SalesItemLineDetail',
            SalesItemLineDetail: { ItemRef: { value: '10' } },
          },
        ],
      };
      const errRes = await verifySalesLineUpdate({
        quickbooks: astQb,
        entityLabel: 'Invoice',
        entityId: '456',
        current: baseCurrent,
        updated: bothDropped,
      });
      expect(errRes.isError).toBe(true);
      expect(errRes.error).toContain('ClassRef');
      expect(errRes.error).not.toContain('TaxCodeRef');
    });

    it('attaches update-specific warning (never create-retry prose) when newly requested class_ref is ignored', async () => {
      const currentNoClass = {
        Id: '456',
        Line: [
          {
            Id: '1',
            DetailType: 'SalesItemLineDetail',
            SalesItemLineDetail: { ItemRef: { value: '10' } },
          },
        ],
      };
      const updatedIgnored = {
        Id: '456',
        Line: [
          { Id: '1', DetailType: 'SalesItemLineDetail', SalesItemLineDetail: { ItemRef: { value: '10' } } },
          { DetailType: 'SubTotalLineDetail', SubTotalLineDetail: {} },
          { DetailType: 'SalesItemLineDetail', SalesItemLineDetail: { ItemRef: { value: '11' } } },
          { Id: '9', DetailType: 'SalesItemLineDetail', SalesItemLineDetail: { ItemRef: { value: '12' } } },
        ],
      };
      const qbOff = {
        getPreferences: jest.fn((cb: (err: null, prefs: unknown) => void) =>
          cb(null, { AccountingInfoPrefs: { ClassTrackingPerTxn: false, ClassTrackingPerTxnLine: false } })
        ),
      };

      const res = await verifySalesLineUpdate({
        quickbooks: qbOff,
        entityLabel: 'CreditMemo',
        entityId: '456',
        current: currentNoClass,
        updated: updatedIgnored,
        requestedLineItems: [
          { id: '1', class_ref: '100' },
          { item_ref: '11', qty: 1, unit_price: 5 },
          { item_ref: '12', qty: 1, unit_price: 10, class_ref: '200' },
        ],
      });

      expect(res.isError).toBe(false);
      expect(res.result._warning).toContain('QuickBooks saved CreditMemo 456 but did not apply class_ref');
      expect(res.result._warning).toContain('Line 1, new line 3');
      expect(res.result._warning).toContain('Class tracking appears to be off');
      expect(res.result._warning).not.toContain('do not retry the create');
      expect(qbOff.getPreferences).toHaveBeenCalledTimes(1);
    });

    it('reuses fetched preferences when both AST TaxCodeRef drop and ignored class_ref occur', async () => {
      const updated = {
        Id: '456',
        Line: [
          {
            Id: '1',
            DetailType: 'SalesItemLineDetail',
            SalesItemLineDetail: { ItemRef: { value: '10' }, ClassRef: { value: '100' } },
          },
          {
            Id: '2',
            DetailType: 'DiscountLineDetail',
            DiscountLineDetail: { PercentBased: false },
          },
        ],
      };
      const getPreferences = jest.fn((cb: (err: null, prefs: unknown) => void) =>
        cb(null, {
          TaxPrefs: { PartnerTaxEnabled: true },
          AccountingInfoPrefs: { ClassTrackingPerTxn: true, ClassTrackingPerTxnLine: false },
        })
      );

      const res = await verifySalesLineUpdate({
        quickbooks: { getPreferences },
        entityLabel: 'Invoice',
        entityId: '456',
        current: baseCurrent,
        updated,
        requestedLineItems: [
          { id: '1' },
          { id: '2', class_ref: '500' },
        ],
      });

      expect(res.isError).toBe(false);
      expect(getPreferences).toHaveBeenCalledTimes(1);
      expect(res.result._warning).toContain('Automated Sales Tax');
      expect(res.result._warning).toContain('did not apply class_ref on Line 2');
      expect(res.result._warning).toContain('one class per transaction');
    });

    it('falls back to generic class tracking suffix on preferences failure or unrecognized shape and when updated.Line is missing', async () => {
      const qbFail = {
        getPreferences: (cb: (err: Error, prefs: null) => void) => cb(new Error('prefs down'), null),
      };
      const res = await verifySalesLineUpdate({
        quickbooks: qbFail,
        entityLabel: 'Estimate',
        entityId: '42',
        current: { Id: '42', Line: [] },
        updated: { Id: '42' },
        requestedLineItems: [{ item_ref: '1', qty: 1, unit_price: 10, class_ref: '100' }],
      });

      expect(res.isError).toBe(false);
      expect(res.result._warning).toContain('new line 1');
      expect(res.result._warning).toContain('Line-level class tracking may be disabled or misconfigured');
    });
  });
});
