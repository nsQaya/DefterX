import { deriveUuid, sha256 } from "../../common/crypto";
import { AppError } from "../../common/errors";
import { inTransaction, type DbClient } from "../../infrastructure/database";
import { assertBalancedEntries, mapTransactionToEntries } from "../ledger/ledger-mapper";
import {
  relinkScheduledAfterTransactionCorrection,
  reopenScheduledAfterTransactionReversal,
} from "../scheduled-transactions/scheduled-reversal.service";
import { assertAccountPostingLimits, insertPostedTransaction, resolveLedgerAccounts, type InstallmentLink } from "./transaction.repository";
import type { TransactionMutationInput } from "./transaction.schemas";

export async function createTransactionWithClient(client: DbClient, userId: string, input: TransactionMutationInput, options:{allowInactiveCostCenter?:boolean;installment?:InstallmentLink}={}) {
  const duplicate = await client.query(
    `SELECT id,book_id AS "bookId",transaction_no::text AS "transactionNo",
            transaction_type AS type,account_id AS "accountId",target_account_id AS "targetAccountId",
            cost_center_id AS "costCenterId",
            title,status,currency_code AS "currencyCode",client_operation_id AS "clientOperationId",
            version,created_at AS "createdAt"
     FROM transactions WHERE book_id=$1 AND client_operation_id=$2`,
    [input.bookId,input.clientOperationId],
  );
  if (duplicate.rows[0]) return duplicate.rows[0];
  const resolved = await resolveLedgerAccounts(client,input,options);
  const entries = mapTransactionToEntries({...input,...resolved});
  assertBalancedEntries(entries);
  return insertPostedTransaction(client,userId,input,entries,options.installment);
}

export async function createTransaction(pool: DbClient, userId: string, input: TransactionMutationInput, idempotencyKey?: string) {
  return inTransaction(pool,async (client) => {
    const requestHash = await sha256(JSON.stringify(input));
    let ownsKey = false;
    if (idempotencyKey) {
      if (idempotencyKey.length > 200) throw new AppError(422,"INVALID_IDEMPOTENCY_KEY","Idempotency-Key is too long");
      const inserted = await client.query(
        `INSERT INTO idempotency_keys(user_id,key,request_hash,locked_until,expires_at)
         VALUES($1,$2,$3,now()+interval '30 seconds',now()+interval '24 hours')
         ON CONFLICT DO NOTHING RETURNING id`,
        [userId,idempotencyKey,requestHash],
      );
      ownsKey = Boolean(inserted.rowCount);
      if (!ownsKey) {
        const existing = await client.query<{request_hash:string;response_body:unknown}>(
          `SELECT request_hash,response_body FROM idempotency_keys WHERE user_id=$1 AND key=$2 FOR UPDATE`,
          [userId,idempotencyKey],
        );
        const key = existing.rows[0]!;
        if (key.request_hash !== requestHash) throw new AppError(409,"IDEMPOTENCY_KEY_REUSED","Idempotency-Key was used with another payload");
        if (key.response_body) return key.response_body;
        throw new AppError(409,"REQUEST_IN_PROGRESS","A request with this key is still being processed");
      }
    }
    const result = await createTransactionWithClient(client,userId,input);
    if (idempotencyKey && ownsKey) {
      await client.query(
        `UPDATE idempotency_keys SET status_code=201,response_body=$3 WHERE user_id=$1 AND key=$2`,
        [userId,idempotencyKey,JSON.stringify(result)],
      );
    }
    return result;
  });
}

export async function reverseWithClient(
  client: DbClient,
  userId: string,
  bookId: string,
  transactionId: string,
  clientOperationId: string,
  reason: string,
  enforceLimits = true,
  scheduledPlanMode: "REOPEN" | "PRESERVE_FOR_CORRECTION" = "REOPEN",
) {
  const originalResult = await client.query<any>(
    `SELECT * FROM transactions WHERE id=$1 AND book_id=$2 AND deleted_at IS NULL FOR UPDATE`,
    [transactionId,bookId],
  );
  const original = originalResult.rows[0];
  if (!original) throw new AppError(404,"TRANSACTION_NOT_FOUND","Transaction was not found");
  if (original.status === "REVERSED") {
    const prior = await client.query(
      `SELECT id,book_id AS "bookId",transaction_type AS type,title,
              transaction_date AS "transactionDate",status,currency_code AS "currencyCode",
              client_operation_id AS "clientOperationId",cost_center_id AS "costCenterId",version
       FROM transactions WHERE reverses_transaction_id=$1`,
      [transactionId],
    );
    if (prior.rows[0] && scheduledPlanMode === "REOPEN") {
      await reopenScheduledAfterTransactionReversal(
        client,userId,bookId,transactionId,prior.rows[0].id,
      );
    }
    return prior.rows[0];
  }
  if (original.status !== "POSTED" || original.transaction_type === "REVERSAL") {
    throw new AppError(409,"TRANSACTION_NOT_POSTED","Only posted transactions can be reversed");
  }
  const duplicate = await client.query(`SELECT id FROM transactions WHERE book_id=$1 AND client_operation_id=$2`,[bookId,clientOperationId]);
  if (duplicate.rows[0]) throw new AppError(409,"CLIENT_OPERATION_REUSED","Client operation id was already used");
  if (enforceLimits) {
    const originalEntries = await client.query<{account_id:string;direction:"DEBIT"|"CREDIT";amount:string;currency_code:string;base_amount:string}>(
      `SELECT account_id,direction,amount::text,currency_code,base_amount::text FROM transaction_entries WHERE transaction_id=$1`,
      [transactionId],
    );
    await assertAccountPostingLimits(client,originalEntries.rows.map(entry=>({
      accountId:entry.account_id,direction:entry.direction==="DEBIT"?"CREDIT":"DEBIT",
      amount:entry.amount,currencyCode:entry.currency_code,baseAmount:entry.base_amount,
    })));
  }

  const reversal = await client.query(
    `INSERT INTO transactions(
       book_id,transaction_type,account_id,target_account_id,cost_center_id,title,description,transaction_date,
       status,currency_code,client_operation_id,reverses_transaction_id,created_by
     ) VALUES($1,'REVERSAL',$2,$3,$4,$5,$6,now(),'POSTED',$7,$8,$9,$10)
     RETURNING id,book_id AS "bookId",transaction_no::text AS "transactionNo",transaction_type AS type,
       account_id AS "accountId",target_account_id AS "targetAccountId",cost_center_id AS "costCenterId",title,
       transaction_date AS "transactionDate",status,currency_code AS "currencyCode",
       client_operation_id AS "clientOperationId",version,created_at AS "createdAt"`,
    [bookId,original.account_id,original.target_account_id,original.cost_center_id,`İptal: ${original.title}`,reason,original.currency_code,clientOperationId,transactionId,userId],
  );
  const sourceEntry = await client.query<{account_id:string;amount:string}>(
    `SELECT account_id,amount::text FROM transaction_entries
     WHERE transaction_id=$1 ORDER BY (account_id=$2) DESC,created_at,id LIMIT 1`,
    [transactionId,original.account_id],
  );
  await client.query(
    `INSERT INTO transaction_entries(transaction_id,account_id,direction,amount,currency_code,base_amount)
     SELECT $1,account_id,CASE direction WHEN 'DEBIT' THEN 'CREDIT' ELSE 'DEBIT' END,
            amount,currency_code,base_amount
     FROM transaction_entries WHERE transaction_id=$2`,
    [reversal.rows[0].id,transactionId],
  );
  await client.query(`UPDATE transactions SET status='REVERSED',updated_at=now(),version=version+1 WHERE id=$1`,[transactionId]);
  const common = {amount:sourceEntry.rows[0]!.amount,accountId:original.account_id,targetAccountId:original.target_account_id};
  const originalPayload = {
    id:original.id,bookId:original.book_id,type:original.transaction_type,title:original.title,
    transactionDate:original.transaction_date,status:"REVERSED",currencyCode:original.currency_code,
    clientOperationId:original.client_operation_id,categoryId:original.category_id,costCenterId:original.cost_center_id,contactId:original.contact_id,
    version:original.version+1,...common,
  };
  const reversalPayload = {...reversal.rows[0],categoryId:null,costCenterId:original.cost_center_id,contactId:null,...common};
  await client.query(
    `INSERT INTO audit_logs(book_id,actor_user_id,entity_type,entity_id,action,old_values,new_values)
     VALUES($1,$2,'TRANSACTION',$3,'REVERSE',$4,$5)`,
    [bookId,userId,transactionId,JSON.stringify({status:"POSTED"}),JSON.stringify({status:"REVERSED",reversalId:reversal.rows[0].id,reason})],
  );
  if (scheduledPlanMode === "REOPEN") {
    await reopenScheduledAfterTransactionReversal(
      client,userId,bookId,transactionId,reversal.rows[0].id,
    );
  }
  await client.query(
    `INSERT INTO sync_changes(book_id,entity_type,entity_id,action,entity_version,payload)
     VALUES($1,'TRANSACTION',$2,'UPSERT',$3,$4),($1,'TRANSACTION',$5,'UPSERT',1,$6)`,
    [bookId,transactionId,original.version+1,JSON.stringify(originalPayload),reversal.rows[0].id,JSON.stringify(reversalPayload)],
  );
  return reversalPayload;
}

/** Ids of the still-posted installments that belong to the same purchase as `transactionId` (itself excluded). */
export async function siblingInstallmentIds(client: DbClient, bookId: string, transactionId: string) {
  const result = await client.query<{ id: string }>(
    `SELECT sibling.id FROM transactions picked
     JOIN transactions sibling ON sibling.installment_group_id=picked.installment_group_id AND sibling.book_id=picked.book_id
     WHERE picked.id=$1 AND picked.book_id=$2 AND picked.deleted_at IS NULL
       AND sibling.id<>picked.id AND sibling.deleted_at IS NULL AND sibling.status='POSTED'
     ORDER BY sibling.installment_no`,
    [transactionId,bookId],
  );
  return result.rows.map((row) => row.id);
}

/**
 * `scope: "ALL_INSTALLMENTS"` also reverses every other still-posted installment
 * of the same purchase, all in this one database transaction, so a cancelled
 * installment purchase never leaves some of its installments behind. The
 * returned reversal is always the one for `transactionId` itself.
 */
export async function reverseTransaction(
  pool: DbClient,
  userId: string,
  bookId: string,
  transactionId: string,
  clientOperationId: string,
  reason: string,
  scope: "SINGLE" | "ALL_INSTALLMENTS" = "SINGLE",
) {
  return inTransaction(pool,async (client) => {
    const reversal = await reverseWithClient(client,userId,bookId,transactionId,clientOperationId,reason);
    if (scope === "ALL_INSTALLMENTS") {
      for (const siblingId of await siblingInstallmentIds(client,bookId,transactionId)) {
        await reverseWithClient(client,userId,bookId,siblingId,await deriveUuid(clientOperationId,siblingId),reason);
      }
    }
    return reversal;
  });
}

export async function correctTransaction(
  pool: DbClient,
  userId: string,
  bookId: string,
  transactionId: string,
  reversalClientOperationId: string,
  reason: string,
  replacement: TransactionMutationInput,
) {
  if (replacement.bookId !== bookId) throw new AppError(422,"BOOK_MISMATCH","Replacement must belong to the same book");
  return inTransaction(pool,async (client) => {
    const original = await client.query<{
      cost_center_id: string | null;
      installment_group_id: string | null;
      installment_no: number | null;
      installment_count: number | null;
    }>(
      `SELECT cost_center_id,installment_group_id,installment_no,installment_count
       FROM transactions WHERE id=$1 AND book_id=$2 AND deleted_at IS NULL`,
      [transactionId,bookId],
    );
    const originalRow = original.rows[0];
    // A corrected installment stays part of its purchase (so "delete all
    // installments" still finds it) as long as it remains a plain expense.
    const installment: InstallmentLink | undefined =
      originalRow?.installment_group_id && replacement.type === "EXPENSE"
        ? { groupId: originalRow.installment_group_id, no: originalRow.installment_no!, count: originalRow.installment_count! }
        : undefined;
    const reversal = await reverseWithClient(
      client,userId,bookId,transactionId,reversalClientOperationId,reason,false,
      "PRESERVE_FOR_CORRECTION",
    );
    const corrected = await createTransactionWithClient(client,userId,replacement,{
      allowInactiveCostCenter:Boolean(replacement.costCenterId&&replacement.costCenterId===originalRow?.cost_center_id),
      ...(installment?{installment}:{}),
    });
    await relinkScheduledAfterTransactionCorrection(
      client,userId,bookId,transactionId,corrected.id,
    );
    return {reversal,transaction:corrected};
  });
}
