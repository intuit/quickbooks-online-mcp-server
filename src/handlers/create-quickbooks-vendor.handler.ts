import { QuickbooksClient } from "../clients/quickbooks-client.js";
import { ToolResponse } from "../types/tool-response.js";
import { formatError } from "../helpers/format-error.js";

/**
 * Create a vendor in QuickBooks Online
 */
export async function createQuickbooksVendor(vendor: any, currencyRef?: string): Promise<ToolResponse<any>> {
  try {
    const quickbooks = await QuickbooksClient.getInstance();
    if (currencyRef) vendor = { ...vendor, CurrencyRef: { value: currencyRef } };

    return new Promise((resolve) => {
      quickbooks.createVendor(vendor, (err: any, createdVendor: any) => {
        if (err) {
          resolve({
            result: null,
            isError: true,
            error: formatError(err),
          });
        } else {
          resolve({
            result: createdVendor,
            isError: false,
            error: null,
          });
        }
      });
    });
  } catch (error) {
    return {
      result: null,
      isError: true,
      error: formatError(error),
    };
  }
} 
