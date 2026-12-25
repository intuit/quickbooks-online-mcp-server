import { QuickbooksClient } from "../clients/quickbooks-client.js";
import { ToolResponse } from "../types/tool-response.js";
import { formatError } from "../helpers/format-error.js";
import { formatSalesCreateError, validateLineClassRefs } from "../helpers/sales-line-class-ref.js";
import {
  mergeStructuredSalesLines,
  SalesGlobalTaxCalculation,
  SalesUpdateLineItemInput,
  verifySalesLineUpdate,
} from "../helpers/sales-line-update.js";

export interface UpdateRefundReceiptInput {
  id: string;
  sync_token?: string;
  customer_ref?: string;
  private_note?: string;
  doc_number?: string;
  line_items?: SalesUpdateLineItemInput[];
  global_tax_calculation?: SalesGlobalTaxCalculation;
}

export async function updateQuickbooksRefundReceipt(data: UpdateRefundReceiptInput): Promise<ToolResponse<any>> {
  try {
    if (data.line_items !== undefined) {
      const classRefError = validateLineClassRefs(data.line_items);
      if (classRefError) {
        return { result: null, isError: true, error: classRefError };
      }
    }

    const quickbooks = await QuickbooksClient.getInstance();

    let current: any;
    if (data.line_items !== undefined || !data.sync_token) {
      current = await new Promise((resolve, reject) => {
        (quickbooks as any).getRefundReceipt(data.id, (err: any, found: any) =>
          err ? reject(err) : resolve(found)
        );
      });
    }

    const payload: Record<string, any> = {
      Id: data.id,
      SyncToken: data.sync_token || current.SyncToken,
      sparse: true,
    };

    if (data.customer_ref) {
      payload.CustomerRef = { value: data.customer_ref };
    }
    if (data.private_note !== undefined) {
      payload.PrivateNote = data.private_note;
    }
    if (data.doc_number !== undefined) {
      payload.DocNumber = data.doc_number;
    }
    if (data.global_tax_calculation) {
      payload.GlobalTaxCalculation = data.global_tax_calculation;
    }

    if (data.line_items !== undefined) {
      const merged = mergeStructuredSalesLines("RefundReceipt", data.id, current, data.line_items);
      if (merged.error) {
        return { result: null, isError: true, error: merged.error };
      }
      payload.Line = merged.lines;
    }

    let updated: any;
    try {
      updated = await new Promise((resolve, reject) => {
        (quickbooks as any).updateRefundReceipt(payload, (err: any, res: any) =>
          err ? reject(err) : resolve(res)
        );
      });
    } catch (err) {
      return {
        result: null,
        isError: true,
        error: await formatSalesCreateError(quickbooks, err, data.line_items ?? []),
      };
    }

    if (data.line_items !== undefined) {
      return verifySalesLineUpdate({
        quickbooks,
        entityLabel: "RefundReceipt",
        entityId: data.id,
        current,
        updated,
        sentLines: payload.Line,
        requestedLineItems: data.line_items,
      });
    }

    return { result: updated, isError: false, error: null };
  } catch (error) {
    return { result: null, isError: true, error: formatError(error) };
  }
}
