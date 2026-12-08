import { QuickbooksClient } from "../clients/quickbooks-client.js";
import { ToolResponse } from "../types/tool-response.js";
import { formatError } from "../helpers/format-error.js";

// QBO bill updates are a FULL overwrite (sparse:false): any field omitted from the
// payload is deleted server-side. Callers routinely omit line-level ClassRef and
// TaxCodeRef, which silently strips class/tax tracking and breaks class-based P&L.
// We avoid this by reading the current bill and merging the caller's changes over it.
const DETAIL_KEYS = [
  "AccountBasedExpenseLineDetail",
  "ItemBasedExpenseLineDetail",
] as const;

// Refs we assert survive the round-trip — the silent data loss this handler prevents.
// ClassRef is never auto-stripped by QBO, so a dropped ClassRef is always real data
// loss. TaxCodeRef is different: under Automated Sales Tax (AST) QBO manages tax
// centrally and legitimately removes line-level TaxCodeRef, so a dropped TaxCodeRef
// is only data loss when the company is NOT on AST (see isAutomatedSalesTax).
const PRESERVED_REFS = ["ClassRef", "TaxCodeRef"] as const;

function mergeLine(currentLine: any, incomingLine: any): any {
  if (!currentLine) return incomingLine; // no Id match → new line, pass through as-is
  const merged: any = { ...currentLine, ...incomingLine };
  for (const key of DETAIL_KEYS) {
    if (currentLine[key] || incomingLine[key]) {
      // Merge nested detail so unspecified sub-refs (ClassRef/TaxCodeRef/...) survive,
      // while letting the caller override any field it does supply. Spreading an
      // absent side is a harmless no-op ({ ...undefined } === {}).
      merged[key] = { ...currentLine[key], ...incomingLine[key] };
    }
  }
  return merged;
}

// Two line modes, exposed as two tools:
//   "replace" (update-bill): the supplied Line array IS the bill's complete new line
//      list — QBO's own full-overwrite semantics. Existing lines merge by Id so their
//      class/tax refs survive; any existing line not in the array is removed.
//   "patch" (patch-bill-lines): existing lines not mentioned are kept; a line with an
//      Id merges into that line (or, with Delete: true, removes it); a line without an
//      Id is appended.
// Control fields (never sent to QBO): Line[].Delete (patch mode only) and
// bill.AllowTotalDecrease (both modes; see the guard in writeBill).
export type LineMode = "replace" | "patch";

function stripLineControls(line: any): any {
  const { Delete: _delete, ...rest } = line;
  return rest;
}

function mergeBill(current: any, incoming: any, mode: LineMode): any {
  // Header: start from current, override only fields the caller supplied. Always write
  // with the freshest SyncToken; a stale caller token would 5010-conflict.
  const { AllowTotalDecrease: _allow, ...header } = incoming;
  const merged: any = { ...current, ...header, SyncToken: current.SyncToken };

  if (!Array.isArray(incoming.Line)) {
    merged.Line = current.Line; // header-only update — keep the existing lines verbatim
    return merged;
  }

  const currentById = new Map<string, any>();
  for (const line of current.Line ?? []) currentById.set(String(line.Id), line);

  if (mode === "replace") {
    merged.Line = incoming.Line.map((line: any) =>
      mergeLine(line.Id != null ? currentById.get(String(line.Id)) : undefined, line)
    );
    return merged;
  }

  const incomingById = new Map<string, any>();
  const newLines: any[] = [];
  for (const line of incoming.Line) {
    if (line.Id != null && currentById.has(String(line.Id))) {
      incomingById.set(String(line.Id), line);
    } else if (line.Id != null) {
      throw new Error(
        `patch-bill-lines: Line Id ${line.Id} does not exist on bill ${current.Id}; ` +
          `omit Id to add a new line`
      );
    } else if (line.Delete !== true) {
      newLines.push(stripLineControls(line));
    }
  }

  const kept: any[] = [];
  for (const cur of current.Line ?? []) {
    const patch = incomingById.get(String(cur.Id));
    if (!patch) {
      kept.push(cur);
    } else if (patch.Delete !== true) {
      kept.push(stripLineControls(mergeLine(cur, patch)));
    }
  }
  merged.Line = [...kept, ...newLines];
  return merged;
}

// Sum of line amounts (QBO computes TotalAmt from these; bills here carry no tax lines
// beyond what is in the lines themselves).
function sumLines(lines: any[]): number {
  return Math.round(lines.reduce((t, l) => t + (Number(l.Amount) || 0), 0) * 100) / 100;
}

function hasLinkedPayments(bill: any): boolean {
  return (bill?.LinkedTxn ?? []).some((t: any) => /^BillPayment/.test(String(t.TxnType)));
}

// Any preserved ref that existed on a current line but is missing from the same-Id
// line after the write, keyed by ref type so ClassRef and TaxCodeRef can be handled
// differently (see updateQuickbooksBill). Lines the caller intentionally removed
// (no matching Id after the write) are not flagged.
function findDroppedRefs(current: any, updated: any): Record<string, string[]> {
  const updatedById = new Map<string, any>();
  for (const line of updated.Line ?? []) updatedById.set(String(line.Id), line);

  const dropped: Record<string, string[]> = {};
  for (const ref of PRESERVED_REFS) dropped[ref] = [];

  for (const cur of current.Line ?? []) {
    const upd = updatedById.get(String(cur.Id));
    if (!upd) continue; // line removed on purpose — not a regression
    for (const detailKey of DETAIL_KEYS) {
      const curDetail = cur[detailKey];
      if (!curDetail) continue;
      const updDetail = upd[detailKey] || {};
      for (const ref of PRESERVED_REFS) {
        if (curDetail[ref] && !updDetail[ref]) {
          dropped[ref].push(`Line ${cur.Id}`);
        }
      }
    }
  }
  return dropped;
}

// AST is enabled when Preferences.TaxPrefs.PartnerTaxEnabled is PRESENT (true or
// false). If the attribute is absent, the company is not enabled for automated
// sales tax. Per QBO docs: true => AST on and sales tax set up; false => AST on but
// sales tax not yet set up; absent => not AST.
function isAutomatedSalesTax(preferences: any): boolean {
  const taxPrefs = preferences?.TaxPrefs;
  return !!taxPrefs && Object.prototype.hasOwnProperty.call(taxPrefs, "PartnerTaxEnabled");
}

/**
 * Update a bill in QuickBooks Online using read-merge-write.
 *
 * Steps: (1) fetch the current bill, (2) merge the caller's changes over it so fields
 * they omit — notably line-level ClassRef/TaxCodeRef — survive the full overwrite,
 * (3) write, (4) verify no preserved ref was dropped. A dropped ClassRef is always an
 * error. A dropped TaxCodeRef is an error only when the company is NOT on Automated
 * Sales Tax; under AST, QBO manages tax centrally and removing line-level TaxCodeRef
 * is expected, so it is surfaced as a non-blocking warning instead. Pass bill.Id plus
 * only the fields to change.
 */
async function writeBill(bill: any, mode: LineMode): Promise<ToolResponse<any>> {
  try {
    const quickbooks = await QuickbooksClient.getInstance();

    if (!bill?.Id) {
      return { result: null, isError: true, error: `${mode === "replace" ? "update-bill" : "patch-bill-lines"} requires bill.Id` };
    }

    const current = await new Promise<any>((resolve, reject) => {
      quickbooks.getBill(String(bill.Id), (err: any, b: any) =>
        err ? reject(err) : resolve(b)
      );
    });

    const merged = mergeBill(current, bill, mode);

    // Guard: lowering the total of a bill that already has bill payments makes QBO
    // silently shrink those payments' applied amounts and leave the rest unapplied.
    // Refuse unless the caller says so explicitly.
    const currentTotal = Number(current.TotalAmt) || sumLines(current.Line ?? []);
    const newTotal = sumLines(merged.Line ?? []);
    if (
      hasLinkedPayments(current) &&
      newTotal < currentTotal - 0.004 &&
      bill.AllowTotalDecrease !== true
    ) {
      return {
        result: null,
        isError: true,
        error:
          `Refused: this update would lower bill ${bill.Id}'s total from ${currentTotal.toFixed(2)} ` +
          `to ${newTotal.toFixed(2)}, and the bill has linked bill payments ` +
          `(${current.LinkedTxn.map((t: any) => t.TxnId).join(", ")}). QuickBooks would ` +
          `reduce those payments' applied amounts. Check ` +
          (mode === "replace"
            ? `the Line array — update-bill REPLACES all lines, so include every line to keep ` +
              `(or use patch-bill-lines to add/change lines), or pass AllowTotalDecrease: true if intended.`
            : `the Line array (Delete: true removes a line), or pass AllowTotalDecrease: true if intended.`),
      };
    }

    const updated = await new Promise<any>((resolve, reject) => {
      quickbooks.updateBill(merged, (err: any, b: any) =>
        err ? reject(err) : resolve(b)
      );
    });

    const dropped = findDroppedRefs(current, updated);

    // Only when a TaxCodeRef was actually dropped do we need the company's tax mode to
    // decide error-vs-warning — so fetch Preferences lazily, avoiding an extra API call
    // on the common case where nothing was dropped.
    let astEnabled = false;
    if (dropped.TaxCodeRef.length > 0) {
      const preferences = await new Promise<any>((resolve, reject) => {
        (quickbooks as any).getPreferences((err: any, p: any) =>
          err ? reject(err) : resolve(p)
        );
      });
      astEnabled = isAutomatedSalesTax(preferences);
    }

    // ClassRef is never legitimately auto-stripped — a dropped one is always data loss.
    // A dropped TaxCodeRef is data loss only when NOT on AST.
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
          `Bill ${bill.Id} was updated but QuickBooks dropped these tracking fields: ` +
          `${errorRefs.join(", ")}. The bill's class/tax coding may now be wrong — ` +
          `investigate before relying on it.`,
      };
    }

    // Under AST, a dropped TaxCodeRef is expected — surface it as a non-blocking
    // warning attached to the returned bill (ToolResponse has no warning channel).
    if (astEnabled && dropped.TaxCodeRef.length > 0) {
      return {
        result: {
          ...updated,
          _warning:
            `Automated Sales Tax is enabled for this company, so QuickBooks removed the ` +
            `line-level TaxCodeRef on ${dropped.TaxCodeRef.join(", ")}. This is expected — ` +
            `tax is managed centrally under AST — and the update otherwise succeeded.`,
        },
        isError: false,
        error: null,
      };
    }

    return { result: updated, isError: false, error: null };
  } catch (error) {
    return { result: null, isError: true, error: formatError(error) };
  }
}

/** update-bill: the supplied Line array replaces all of the bill's lines (see writeBill). */
export async function updateQuickbooksBill(bill: any): Promise<ToolResponse<any>> {
  return writeBill(bill, "replace");
}

/** patch-bill-lines: add, change or delete individual lines; unmentioned lines are kept. */
export async function patchQuickbooksBillLines(bill: any): Promise<ToolResponse<any>> {
  return writeBill(bill, "patch");
}
