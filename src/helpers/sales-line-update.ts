import { z } from "zod";
import { ToolResponse } from "../types/tool-response.js";
import { formatError } from "./format-error.js";
import {
  describeClassTrackingPreferenceHint,
  lineItemsIncludeClassRef,
  validateLineClassRefs,
} from "./sales-line-class-ref.js";

export const salesGlobalTaxCalculationSchema = z
  .enum(["TaxExcluded", "TaxInclusive", "NotApplicable"])
  .describe("Non-US companies only: whether unit prices exclude or include tax");

export type SalesGlobalTaxCalculation = z.infer<typeof salesGlobalTaxCalculationSchema>;

export const salesUpdateLineItemSchema = z.object({
  id: z
    .string()
    .min(1)
    .optional()
    .describe("Existing QuickBooks Line Id to keep or modify (omit to add a new line)"),
  item_ref: z
    .string()
    .min(1)
    .optional()
    .describe("Item ID (required for new lines; preserved from existing line if omitted)"),
  qty: z
    .number()
    .positive()
    .optional()
    .describe("Quantity (preserved from existing line if omitted)"),
  unit_price: z
    .number()
    .nonnegative()
    .optional()
    .describe("Unit price (preserved from existing line if omitted)"),
  amount: z
    .number()
    .optional()
    .describe("Line amount (recomputed as qty * unit_price when qty or unit_price changes and amount is omitted)"),
  description: z
    .string()
    .optional()
    .describe("Line description (preserved from existing line if omitted)"),
  tax_code_ref: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Tax code for this line: a TaxCode Id for non-US companies (use search_tax_codes), or 'TAX'/'NON' for US companies (preserved from existing line if omitted)"
    ),
  class_ref: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Class Id (not name). Look it up with search_classes. Requires per-line class tracking (one class per row) in QuickBooks Plus or Advanced. Preserved from existing line if omitted."
    ),
  service_date: z
    .string()
    .min(1)
    .optional()
    .describe("Date the service was performed (YYYY-MM-DD), preserved from existing line if omitted"),
});

export type SalesUpdateLineItemInput = z.infer<typeof salesUpdateLineItemSchema>;

export const SALES_DETAIL_KEYS = [
  "SalesItemLineDetail",
  "DiscountLineDetail",
  "GroupLineDetail",
  "DescriptionLineDetail",
] as const;

const PRESERVED_REFS = ["ClassRef", "TaxCodeRef"] as const;

const GENERIC_CLASS_REF_DROPPED_SUFFIX =
  "Line-level class tracking may be disabled or misconfigured in this company.";

export interface MergeLinesResult {
  lines: any[] | null;
  error: string | null;
}

export interface VerifySalesLineUpdateParams {
  quickbooks: unknown;
  entityLabel: string;
  entityId: string;
  current: any;
  updated: any;
  sentLines?: any[];
  requestedLineItems?: SalesUpdateLineItemInput[];
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isPlainObject(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function roundCurrency(value: number): number {
  const scaled = Math.abs(value) * 100;
  const rounded = Math.round(scaled + scaled * Number.EPSILON) / 100;
  return value < 0 && rounded !== 0 ? -rounded : rounded;
}

function refValue(ref: any): string | undefined {
  return ref?.value != null ? String(ref.value) : undefined;
}

function getValidLineId(line: any): string | null {
  if (line?.Id == null) return null;
  const id = String(line.Id);
  return id === "" ? null : id;
}

function indexLinesById(lines: any): Map<string, any> {
  const byId = new Map<string, any>();
  if (!Array.isArray(lines)) return byId;
  for (const line of lines) {
    const id = getValidLineId(line);
    if (id !== null) {
      byId.set(id, line);
    }
  }
  return byId;
}

function fetchPreferences(quickbooks: unknown): Promise<unknown> {
  return new Promise((resolve, reject) => {
    (quickbooks as { getPreferences: (cb: (err: unknown, prefs: unknown) => void) => void }).getPreferences(
      (err, preferences) => {
        if (err) {
          reject(err);
        } else {
          resolve(preferences);
        }
      }
    );
  });
}

function getLineClassRefValue(line: any): string | undefined {
  return (
    refValue(line?.SalesItemLineDetail?.ClassRef) ??
    refValue(line?.DiscountLineDetail?.ClassRef)
  );
}

export function validatePatchLineOptions(options: {
  patch?: Record<string, any>;
  line_items?: SalesUpdateLineItemInput[];
  global_tax_calculation?: SalesGlobalTaxCalculation;
}): string | null {
  const { patch, line_items, global_tax_calculation } = options;

  if (patch === undefined && line_items === undefined && global_tax_calculation === undefined) {
    return "Provide at least one of patch, line_items, or global_tax_calculation.";
  }
  if (line_items !== undefined && patch?.Line !== undefined) {
    return "Cannot specify both line_items and patch.Line. Use line_items for structured line updates or patch.Line for raw QuickBooks lines.";
  }
  if (global_tax_calculation !== undefined && patch?.GlobalTaxCalculation !== undefined) {
    return "Cannot specify both global_tax_calculation and patch.GlobalTaxCalculation.";
  }
  if (patch?.Line !== undefined && !Array.isArray(patch.Line)) {
    return "patch.Line must be an array of QuickBooks line objects.";
  }
  if (line_items !== undefined) {
    return validateLineClassRefs(line_items);
  }
  return null;
}

export function mergeStructuredSalesLines(
  entityLabel: string,
  entityId: string,
  current: any,
  lineItems: SalesUpdateLineItemInput[]
): MergeLinesResult {
  const currentById = indexLinesById(current?.Line);
  const seenIds = new Set<string>();
  const mergedLines: any[] = [];

  for (let idx = 0; idx < lineItems.length; idx++) {
    const item = lineItems[idx];

    if (item.id !== undefined) {
      if (seenIds.has(item.id)) {
        return {
          lines: null,
          error: `Duplicate line_items id "${item.id}" on ${entityLabel} ${entityId}. Each existing line Id may appear at most once.`,
        };
      }
      seenIds.add(item.id);

      const cur = currentById.get(item.id);
      if (!cur) {
        const available = [...currentById.keys()];
        const availableText = available.length > 0 ? available.join(", ") : "none";
        return {
          lines: null,
          error: `Line Id "${item.id}" was not found on ${entityLabel} ${entityId}. Existing line Ids: ${availableText}.`,
        };
      }

      if (cur.DetailType === "SalesItemLineDetail") {
        if (
          item.qty !== undefined &&
          item.unit_price !== undefined &&
          item.amount !== undefined &&
          roundCurrency(item.qty * item.unit_price) !== roundCurrency(item.amount)
        ) {
          return {
            lines: null,
            error:
              `Conflicting qty, unit_price, and amount on line Id "${item.id}" of ${entityLabel} ${entityId}: ` +
              `qty (${item.qty}) * unit_price (${item.unit_price}) does not equal amount (${item.amount}).`,
          };
        }

        const mergedDetail: Record<string, any> = { ...cur.SalesItemLineDetail };
        if (item.item_ref !== undefined) {
          if (refValue(cur.SalesItemLineDetail?.ItemRef) !== item.item_ref) {
            delete mergedDetail.ItemAccountRef;
          }
          mergedDetail.ItemRef = { value: item.item_ref };
        }
        if (item.qty !== undefined) mergedDetail.Qty = item.qty;
        if (item.unit_price !== undefined) mergedDetail.UnitPrice = item.unit_price;
        if (item.tax_code_ref !== undefined) mergedDetail.TaxCodeRef = { value: item.tax_code_ref };
        if (item.class_ref !== undefined) mergedDetail.ClassRef = { value: item.class_ref };
        if (item.service_date !== undefined) mergedDetail.ServiceDate = item.service_date;

        const qtyOrPriceChanged = item.qty !== undefined || item.unit_price !== undefined;
        if (qtyOrPriceChanged || item.amount !== undefined || item.tax_code_ref !== undefined) {
          delete mergedDetail.TaxInclusiveAmt;
        }

        let amount = cur.Amount;

        if (item.amount !== undefined) {
          amount = item.amount;
          if (
            isFiniteNumber(mergedDetail.Qty) &&
            isFiniteNumber(mergedDetail.UnitPrice) &&
            roundCurrency(mergedDetail.Qty * mergedDetail.UnitPrice) !== roundCurrency(item.amount)
          ) {
            if (item.qty === undefined) delete mergedDetail.Qty;
            if (item.unit_price === undefined) delete mergedDetail.UnitPrice;
          }
        } else if (qtyOrPriceChanged) {
          if (!isFiniteNumber(mergedDetail.Qty) || !isFiniteNumber(mergedDetail.UnitPrice)) {
            return {
              lines: null,
              error:
                `Cannot recompute Amount for line Id "${item.id}" on ${entityLabel} ${entityId}: ` +
                `existing line lacks both Qty and UnitPrice. Provide both qty and unit_price, or specify amount explicitly.`,
            };
          }
          amount = roundCurrency(mergedDetail.Qty * mergedDetail.UnitPrice);
        }

        const mergedLine: Record<string, any> = {
          ...cur,
          Amount: amount,
          SalesItemLineDetail: mergedDetail,
        };
        if (item.description !== undefined) {
          mergedLine.Description = item.description;
        }
        mergedLines.push(mergedLine);
      } else {
        const detailType = cur.DetailType ?? "unknown";
        const unsupported: string[] = [];
        if (item.item_ref !== undefined) unsupported.push("item_ref");
        if (item.qty !== undefined) unsupported.push("qty");
        if (item.unit_price !== undefined) unsupported.push("unit_price");
        if (item.service_date !== undefined) unsupported.push("service_date");
        if (detailType !== "DiscountLineDetail") {
          if (item.amount !== undefined) unsupported.push("amount");
          if (item.class_ref !== undefined) unsupported.push("class_ref");
          if (item.tax_code_ref !== undefined) unsupported.push("tax_code_ref");
        }
        if (unsupported.length > 0) {
          return {
            lines: null,
            error:
              `Line Id "${item.id}" on ${entityLabel} ${entityId} has DetailType "${detailType}" ` +
              `and does not support updating: ${unsupported.join(", ")}.`,
          };
        }

        const mergedLine: Record<string, any> = { ...cur };
        if (item.description !== undefined) mergedLine.Description = item.description;
        if (item.amount !== undefined) mergedLine.Amount = item.amount;
        if (
          detailType === "DiscountLineDetail" &&
          (item.amount !== undefined || item.class_ref !== undefined || item.tax_code_ref !== undefined)
        ) {
          const mergedDiscount: Record<string, any> = { ...cur.DiscountLineDetail };
          if (item.amount !== undefined) {
            mergedDiscount.PercentBased = false;
            delete mergedDiscount.DiscountPercent;
          }
          if (item.class_ref !== undefined) mergedDiscount.ClassRef = { value: item.class_ref };
          if (item.tax_code_ref !== undefined) mergedDiscount.TaxCodeRef = { value: item.tax_code_ref };
          mergedLine.DiscountLineDetail = mergedDiscount;
        }
        mergedLines.push(mergedLine);
      }
    } else {
      if (item.item_ref === undefined) {
        return {
          lines: null,
          error: `New line item at index ${idx} on ${entityLabel} ${entityId} requires item_ref (or provide id to update an existing line).`,
        };
      }
      if (item.amount === undefined && (item.qty === undefined || item.unit_price === undefined)) {
        return {
          lines: null,
          error: `New line item at index ${idx} on ${entityLabel} ${entityId} requires either amount, or both qty and unit_price.`,
        };
      }
      if (
        item.qty !== undefined &&
        item.unit_price !== undefined &&
        item.amount !== undefined &&
        roundCurrency(item.qty * item.unit_price) !== roundCurrency(item.amount)
      ) {
        return {
          lines: null,
          error:
            `Conflicting qty, unit_price, and amount on new line item at index ${idx} of ${entityLabel} ${entityId}: ` +
            `qty (${item.qty}) * unit_price (${item.unit_price}) does not equal amount (${item.amount}).`,
        };
      }

      const amount =
        item.amount !== undefined
          ? item.amount
          : roundCurrency(item.qty! * item.unit_price!);

      const detail: Record<string, any> = {
        ItemRef: { value: item.item_ref },
      };
      if (item.qty !== undefined) detail.Qty = item.qty;
      if (item.unit_price !== undefined) detail.UnitPrice = item.unit_price;
      if (item.tax_code_ref !== undefined) detail.TaxCodeRef = { value: item.tax_code_ref };
      if (item.class_ref !== undefined) detail.ClassRef = { value: item.class_ref };
      if (item.service_date !== undefined) detail.ServiceDate = item.service_date;

      const newLine: Record<string, any> = {
        Amount: amount,
        DetailType: "SalesItemLineDetail",
        SalesItemLineDetail: detail,
      };
      if (item.description !== undefined) {
        newLine.Description = item.description;
      }
      mergedLines.push(newLine);
    }
  }

  return { lines: mergedLines, error: null };
}

export function mergeRawSalesLines(current: any, incomingLines: any[]): any[] {
  const currentById = indexLinesById(current?.Line);

  return incomingLines.map((incomingLine) => {
    if (!isPlainObject(incomingLine)) return incomingLine;
    const id = getValidLineId(incomingLine);
    const currentLine = id !== null ? currentById.get(id) : undefined;
    if (!currentLine) return incomingLine;

    if (
      incomingLine.DetailType !== undefined &&
      currentLine.DetailType !== undefined &&
      incomingLine.DetailType !== currentLine.DetailType
    ) {
      return { ...incomingLine };
    }

    const merged: Record<string, any> = { ...currentLine, ...incomingLine };
    for (const key of SALES_DETAIL_KEYS) {
      const curSub = isPlainObject(currentLine[key]) ? currentLine[key] : undefined;
      const incSub = isPlainObject(incomingLine[key]) ? incomingLine[key] : undefined;
      if ((curSub || incSub) && (incomingLine[key] === undefined || incSub)) {
        merged[key] = { ...curSub, ...incSub };
      }
    }

    const incomingSales = isPlainObject(incomingLine.SalesItemLineDetail)
      ? incomingLine.SalesItemLineDetail
      : undefined;
    const mergedSales = isPlainObject(merged.SalesItemLineDetail)
      ? merged.SalesItemLineDetail
      : undefined;

    if (mergedSales) {
      if (
        (incomingSales?.Qty !== undefined ||
          incomingSales?.UnitPrice !== undefined ||
          incomingLine.Amount !== undefined ||
          incomingSales?.TaxCodeRef !== undefined) &&
        incomingSales?.TaxInclusiveAmt === undefined
      ) {
        delete mergedSales.TaxInclusiveAmt;
      }

      if (
        incomingSales?.ItemRef !== undefined &&
        refValue(currentLine.SalesItemLineDetail?.ItemRef) !== refValue(incomingSales.ItemRef) &&
        incomingSales?.ItemAccountRef === undefined
      ) {
        delete mergedSales.ItemAccountRef;
      }

      if (isFiniteNumber(incomingLine.Amount)) {
        if (
          isFiniteNumber(mergedSales.Qty) &&
          isFiniteNumber(mergedSales.UnitPrice) &&
          roundCurrency(mergedSales.Qty * mergedSales.UnitPrice) !== roundCurrency(incomingLine.Amount)
        ) {
          if (incomingSales?.Qty === undefined) delete mergedSales.Qty;
          if (incomingSales?.UnitPrice === undefined) delete mergedSales.UnitPrice;
        }
      } else if (
        incomingLine.Amount === undefined &&
        (isFiniteNumber(incomingSales?.Qty) || isFiniteNumber(incomingSales?.UnitPrice)) &&
        isFiniteNumber(mergedSales.Qty) &&
        isFiniteNumber(mergedSales.UnitPrice)
      ) {
        merged.Amount = roundCurrency(mergedSales.Qty * mergedSales.UnitPrice);
      }
    }

    return merged;
  });
}

export function findDroppedRefs(
  current: any,
  updated: any,
  sentLines?: any[]
): Record<(typeof PRESERVED_REFS)[number], string[]> {
  const updatedById = indexLinesById(updated?.Line);
  const sentById = sentLines !== undefined ? indexLinesById(sentLines) : null;
  const dropped: Record<(typeof PRESERVED_REFS)[number], string[]> = {
    ClassRef: [],
    TaxCodeRef: [],
  };

  if (!Array.isArray(current?.Line)) return dropped;

  for (const cur of current.Line) {
    const id = getValidLineId(cur);
    if (id === null) continue;
    const upd = updatedById.get(id);
    if (!upd) continue;
    const sent = sentById?.get(id);
    for (const detailKey of SALES_DETAIL_KEYS) {
      const curDetail = cur[detailKey];
      if (!curDetail) continue;
      const updDetail = upd[detailKey] || {};
      const sentDetail = sent?.[detailKey];
      for (const ref of PRESERVED_REFS) {
        if (sentById && !sentDetail?.[ref]) continue;
        if (curDetail[ref] && !updDetail[ref]) {
          dropped[ref].push(`Line ${id}`);
        }
      }
    }
  }
  return dropped;
}

export function isAutomatedSalesTax(preferences: any): boolean {
  const taxPrefs = preferences?.TaxPrefs ?? preferences?.Preferences?.TaxPrefs;
  return Boolean(taxPrefs) && Object.prototype.hasOwnProperty.call(taxPrefs, "PartnerTaxEnabled");
}

function findUnappliedClassRefs(
  updated: any,
  requestedLineItems: SalesUpdateLineItemInput[]
): string[] {
  const keptIds = new Set(
    requestedLineItems
      .filter((item) => item.id !== undefined)
      .map((item) => item.id!)
  );
  const updatedById = indexLinesById(updated?.Line);
  const updatedLines = Array.isArray(updated?.Line) ? updated.Line : [];
  const addedSalesLines = updatedLines.filter((line: any) => {
    if (!line?.SalesItemLineDetail) return false;
    const id = getValidLineId(line);
    return id === null || !keptIds.has(id);
  });

  const unapplied: string[] = [];
  let newLineCursor = 0;

  for (let i = 0; i < requestedLineItems.length; i++) {
    const item = requestedLineItems[i];
    if (item.id !== undefined) {
      if (item.class_ref !== undefined) {
        const savedLine = updatedById.get(item.id);
        if (getLineClassRefValue(savedLine) !== item.class_ref) {
          unapplied.push(`Line ${item.id}`);
        }
      }
    } else {
      const savedNewLine = addedSalesLines[newLineCursor];
      newLineCursor++;
      if (item.class_ref !== undefined && getLineClassRefValue(savedNewLine) !== item.class_ref) {
        unapplied.push(`new line ${i + 1}`);
      }
    }
  }

  return unapplied;
}

export async function verifySalesLineUpdate({
  quickbooks,
  entityLabel,
  entityId,
  current,
  updated,
  sentLines,
  requestedLineItems,
}: VerifySalesLineUpdateParams): Promise<ToolResponse<any>> {
  const dropped = findDroppedRefs(current, updated, sentLines);

  let preferences: unknown;
  let preferencesFetched = false;
  let astEnabled = false;

  if (dropped.TaxCodeRef.length > 0) {
    try {
      preferences = await fetchPreferences(quickbooks);
      preferencesFetched = true;
    } catch (err) {
      return { result: null, isError: true, error: formatError(err) };
    }
    astEnabled = isAutomatedSalesTax(preferences);
  }

  const errorRefs: string[] = [];
  for (const line of dropped.ClassRef) errorRefs.push(`${line}: ClassRef`);
  if (!astEnabled) {
    for (const line of dropped.TaxCodeRef) errorRefs.push(`${line}: TaxCodeRef`);
  }

  if (errorRefs.length > 0) {
    return {
      result: updated,
      isError: true,
      error:
        `${entityLabel} ${entityId} was updated but QuickBooks dropped these tracking fields: ` +
        `${errorRefs.join(", ")}. The transaction's class/tax coding may now be wrong — ` +
        `investigate before relying on it.`,
    };
  }

  const warnings: string[] = [];

  if (astEnabled && dropped.TaxCodeRef.length > 0) {
    warnings.push(
      `Automated Sales Tax is enabled for this company, so QuickBooks removed the ` +
        `line-level TaxCodeRef on ${dropped.TaxCodeRef.join(", ")}. This is expected — ` +
        `tax is managed centrally under AST — and the update otherwise succeeded.`
    );
  }

  if (requestedLineItems && lineItemsIncludeClassRef(requestedLineItems)) {
    const unapplied = findUnappliedClassRefs(updated, requestedLineItems);
    if (unapplied.length > 0) {
      if (!preferencesFetched) {
        try {
          preferences = await fetchPreferences(quickbooks);
        } catch {
          // Best-effort preferences lookup when class_ref was ignored on save.
        }
      }
      const hint = describeClassTrackingPreferenceHint(preferences);
      const suffix = hint
        ? hint.replace(/^Class tracking note: /, "")
        : GENERIC_CLASS_REF_DROPPED_SUFFIX;
      warnings.push(
        `Warning: QuickBooks saved ${entityLabel} ${entityId} but did not apply class_ref on ` +
          `${unapplied.join(", ")}. ${suffix}`
      );
    }
  }

  if (warnings.length > 0) {
    return {
      result: { ...updated, _warning: warnings.join(" ") },
      isError: false,
      error: null,
    };
  }

  return { result: updated, isError: false, error: null };
}
