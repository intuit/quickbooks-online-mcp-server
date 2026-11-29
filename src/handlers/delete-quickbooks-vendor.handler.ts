import { ToolResponse } from "../types/tool-response.js";

export const VENDOR_DELETE_UNSUPPORTED =
  "QuickBooks Online cannot delete vendors. Make the vendor inactive instead: " +
  "call update-vendor with { Id, SyncToken, Active: false }.";

/**
 * QuickBooks Online has no delete operation for vendors (and node-quickbooks
 * has no deleteVendor), so this returns an error pointing to update-vendor.
 */
export async function deleteQuickbooksVendor(_vendor: any): Promise<ToolResponse<any>> {
  return { result: null, isError: true, error: VENDOR_DELETE_UNSUPPORTED };
}
