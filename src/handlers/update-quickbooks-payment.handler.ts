import { QuickbooksClient } from "../clients/quickbooks-client.js";
import { ToolResponse } from "../types/tool-response.js";
import { formatError } from "../helpers/format-error.js";

export interface UpdatePaymentInput {
  id: string;
  sync_token: string;
  customer_ref?: string;
  total_amt?: number;
  payment_method_ref?: string;
  private_note?: string;
  deposit_to_account_ref?: string;
  line?: Array<{
    amount: number;
    linked_txn: Array<{
      txn_id: string;
      txn_type: string;
    }>;
  }>;
}

// Never echoed back from the fetched payment on a full update: derived amounts
// and read-only metadata. SyncToken is the caller's, so a stale write still
// fails with a conflict instead of overwriting a newer version.
const STRIP_FROM_CURRENT = [
  "TxnTaxDetail",
  "HomeTotalAmt",
  "Balance",
  "HomeBalance",
  "MetaData",
  "domain",
  "sparse",
  "SyncToken",
];

export async function updateQuickbooksPayment(data: UpdatePaymentInput): Promise<ToolResponse<any>> {
  try {
    const quickbooks = await QuickbooksClient.getInstance();

    const paymentPayload: any = {
      Id: data.id,
      SyncToken: data.sync_token,
      sparse: true,
    };

    if (data.customer_ref) {
      paymentPayload.CustomerRef = { value: data.customer_ref };
    }
    if (data.total_amt !== undefined) {
      paymentPayload.TotalAmt = data.total_amt;
    }
    if (data.payment_method_ref) {
      paymentPayload.PaymentMethodRef = { value: data.payment_method_ref };
    }
    if (data.private_note) {
      paymentPayload.PrivateNote = data.private_note;
    }
    if (data.deposit_to_account_ref) {
      paymentPayload.DepositToAccountRef = { value: data.deposit_to_account_ref };
    }

    let payload = paymentPayload;
    if (data.line) {
      // Applications (Payment.Line[].LinkedTxn), mapped like create_payment, so
      // an unapplied payment can be settled against an invoice. QBO treats Line
      // as the complete set of applications, so this REPLACES the existing ones;
      // the tool description tells callers to re-send any they want to keep.
      //
      // A Line array is sent as a FULL update, like update_vendor_credit's line
      // replacement, so the current payment is read and merged first. TotalAmt
      // is kept from it: for a Payment it is the money received, not a total QBO
      // should re-derive from the lines, so applying $300 of a $500 payment must
      // not rewrite the payment as $300. An explicit total_amt still wins.
      const current: any = await new Promise((resolve, reject) => {
        (quickbooks as any).getPayment(data.id, (err: any, found: any) => (err ? reject(err) : resolve(found)));
      });
      const base: Record<string, any> = { ...current };
      for (const field of STRIP_FROM_CURRENT) delete base[field];
      payload = {
        ...base,
        ...paymentPayload,
        Line: data.line.map((l) => ({
          Amount: l.amount,
          LinkedTxn: l.linked_txn.map((lt) => ({ TxnId: lt.txn_id, TxnType: lt.txn_type })),
        })),
        sparse: false,
      };
    }

    return new Promise((resolve) => {
      (quickbooks as any).updatePayment(payload, (err: any, updated: any) => {
        if (err) {
          resolve({ result: null, isError: true, error: formatError(err) });
        } else {
          resolve({ result: updated, isError: false, error: null });
        }
      });
    });
  } catch (error) {
    return { result: null, isError: true, error: formatError(error) };
  }
}

