import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

import { createInstallmentExpense } from "../../src/modules/scheduled-transactions/scheduled.service";
import { getAccountStatement } from "../../src/modules/accounts/account.service";
import { correctTransaction, createTransaction, reverseTransaction } from "../../src/modules/transactions/transaction.service";

const connectionString = process.env.TEST_DATABASE_URL;
const suite = describe.skipIf(!connectionString);
const migrationsDirectory = fileURLToPath(
  new URL("../../../../packages/database/migrations/", import.meta.url),
);

let schema: string;
let pool: pg.Pool;
let ownerId: string;
let bookId: string;
let bankAccountId: string;
let cardAccountId: string;
let categoryId: string;

async function cardBalance(): Promise<number> {
  const result = await pool.query<{ balance: string }>(
    `SELECT COALESCE(SUM(CASE WHEN e.direction='CREDIT' THEN e.amount ELSE -e.amount END),0)::text AS balance
     FROM transaction_entries e JOIN transactions t ON t.id=e.transaction_id AND t.status IN ('POSTED','REVERSED')
     WHERE e.account_id=$1`,
    [cardAccountId],
  );
  return Number(result.rows[0]!.balance);
}

async function installmentRows(groupId: string) {
  const result = await pool.query<{ id: string; status: string; installment_no: number; installment_count: number; amount: string; day: string }>(
    `SELECT t.id,t.status,t.installment_no,t.installment_count,
            (SELECT e.amount::text FROM transaction_entries e WHERE e.transaction_id=t.id AND e.account_id=t.account_id) AS amount,
            to_char(t.transaction_date AT TIME ZONE 'UTC','YYYY-MM-DD') AS day
     FROM transactions t WHERE t.installment_group_id=$1 ORDER BY t.installment_no`,
    [groupId],
  );
  return result.rows;
}

const dayOf = (value: string) => new Date(value).toISOString().slice(0, 10);

suite("PostgreSQL installment-expense integration", () => {
  beforeAll(async () => {
    schema = `test_${crypto.randomUUID().replaceAll("-", "")}`;
    const scoped = new URL(connectionString!);
    scoped.searchParams.set("options", `-c search_path=${schema},public`);

    const admin = new pg.Client({ connectionString });
    await admin.connect();
    await admin.query(`CREATE SCHEMA ${schema}`);
    await admin.query(`SET search_path TO ${schema},public`);
    const migrations = (await readdir(migrationsDirectory))
      .filter((name) => name.endsWith(".sql"))
      .sort();
    for (const filename of migrations) {
      await admin.query(await readFile(join(migrationsDirectory, filename), "utf8"));
    }

    const owner = await admin.query<{ id: string }>(
      `INSERT INTO users(email,display_name,status)
       VALUES('owner@example.com','Hesap Sahibi','ACTIVE') RETURNING id`,
    );
    ownerId = owner.rows[0]!.id;

    const book = await admin.query<{ id: string }>(
      `INSERT INTO books(name,book_type,base_currency,owner_user_id)
       VALUES('Sahip Defteri','PERSONAL','TRY',$1) RETURNING id`,
      [ownerId],
    );
    bookId = book.rows[0]!.id;
    await admin.query(
      `INSERT INTO book_members(book_id,user_id,role,status) VALUES($1,$2,'OWNER','ACTIVE')`,
      [bookId, ownerId],
    );
    await admin.query(`SELECT seed_default_account_types($1)`, [bookId]);
    await admin.query(`SELECT seed_default_categories($1,'TRY')`, [bookId]);

    const equity = await admin.query<{ id: string }>(
      `INSERT INTO accounts(book_id,name,account_type_id,normal_balance,currency_code,is_system)
       VALUES($1,'Opening Equity',(SELECT id FROM account_types WHERE book_id=$1 AND purpose='SYSTEM_EQUITY'),'CREDIT','TRY',true)
       RETURNING id`,
      [bookId],
    );
    const systemEquityAccountId = equity.rows[0]!.id;

    const bank = await admin.query<{ id: string }>(
      `INSERT INTO accounts(book_id,name,account_type_id,normal_balance,currency_code,is_system)
       VALUES($1,'Banka',(SELECT id FROM account_types WHERE book_id=$1 AND name='Banka'),'DEBIT','TRY',false)
       RETURNING id`,
      [bookId],
    );
    bankAccountId = bank.rows[0]!.id;
    // The balance-check trigger is DEFERRABLE INITIALLY DEFERRED, so it fires at
    // end-of-transaction - these two inserts must share one explicit transaction,
    // or the trigger sees the posting before its entries exist and rejects it.
    await admin.query("BEGIN");
    const opening = await admin.query<{ id: string }>(
      `INSERT INTO transactions(book_id,transaction_type,account_id,title,transaction_date,status,currency_code,client_operation_id,created_by)
       VALUES($1,'OPENING_BALANCE',$2,'Açılış',now(),'POSTED','TRY',gen_random_uuid(),$3) RETURNING id`,
      [bookId, bankAccountId, ownerId],
    );
    await admin.query(
      `INSERT INTO transaction_entries(transaction_id,account_id,direction,amount,currency_code,base_amount)
       VALUES($1,$2,'DEBIT',5000,'TRY',5000),($1,$3,'CREDIT',5000,'TRY',5000)`,
      [opening.rows[0]!.id, bankAccountId, systemEquityAccountId],
    );
    await admin.query("COMMIT");

    const card = await admin.query<{ id: string }>(
      `INSERT INTO accounts(book_id,name,account_type_id,normal_balance,currency_code,is_system,
         allow_negative_balance,credit_limit,statement_day,payment_due_offset_days)
       VALUES($1,'Kredi Kartı',(SELECT id FROM account_types WHERE book_id=$1 AND name='Kredi Kartı'),'CREDIT','TRY',false,
         true,5000,10,10)
       RETURNING id`,
      [bookId],
    );
    cardAccountId = card.rows[0]!.id;

    const category = await admin.query<{ id: string }>(
      `SELECT id FROM categories WHERE book_id=$1 AND category_type='EXPENSE' LIMIT 1`,
      [bookId],
    );
    categoryId = category.rows[0]!.id;

    await admin.end();
    pool = new pg.Pool({ connectionString, options: `-c search_path=${schema},public` });
  }, 120000);

  afterAll(async () => {
    if (pool) await pool.end();
    if (connectionString && schema) {
      const cleanup = new pg.Client({ connectionString });
      await cleanup.connect();
      await cleanup.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await cleanup.end();
    }
  }, 120000);

  it("rejects an account with no statement cycle configured", async () => {
    await expect(
      createInstallmentExpense(pool, ownerId, {
        bookId, accountId: bankAccountId, categoryId,
        title: "Taksit denemesi", amount: "100", currencyCode: "TRY",
        transactionDate: "2026-03-05T12:00:00.000Z", installmentCount: 2,
        clientOperationId: crypto.randomUUID(),
      }),
    ).rejects.toMatchObject({ code: "STATEMENT_CYCLE_NOT_CONFIGURED" });
  });

  it("posts every installment as its own expense on the card right now, dated into the following statement periods", async () => {
    const before = await cardBalance();
    const result = await createInstallmentExpense(pool, ownerId, {
      bookId, accountId: cardAccountId, categoryId,
      title: "Televizyon", amount: "1000", currencyCode: "TRY",
      transactionDate: "2026-03-05T12:00:00.000Z", installmentCount: 3,
      clientOperationId: crypto.randomUUID(),
    });

    expect(result.transactions).toHaveLength(3);
    for (const transaction of result.transactions as any[]) expect(transaction.type).toBe("EXPENSE");
    expect(result.transactions.map((item: any) => item.title)).toEqual([
      "Televizyon (taksit 1/3)", "Televizyon (taksit 2/3)", "Televizyon (taksit 3/3)",
    ]);
    // Kuruş-rounded shares; the leftover lands on the last one and they sum back exactly.
    expect(result.transactions.map((item: any) => item.amount)).toEqual(["333.33", "333.33", "333.34"]);
    // Installment 1 is the purchase date, the rest repeat its day-of-month.
    expect(result.transactions.map((item: any) => dayOf(item.transactionDate))).toEqual(["2026-03-05", "2026-04-05", "2026-05-05"]);
    // The whole purchase is on the card's debt (and so its limit) immediately.
    expect(await cardBalance()).toBeCloseTo(before + 1000, 6);

    const rows = await installmentRows(result.installmentGroupId);
    expect(rows.map((row) => [row.installment_no, row.installment_count, row.status])).toEqual([[1, 3, "POSTED"], [2, 3, "POSTED"], [3, 3, "POSTED"]]);
    expect(new Set((result.transactions as any[]).map((item) => item.installmentGroupId))).toEqual(new Set([result.installmentGroupId]));

    // Nothing is planned as a payment: the card is paid by its statement, not per installment.
    const planned = await pool.query(`SELECT count(*)::int AS count FROM scheduled_transactions WHERE book_id=$1`, [bookId]);
    expect(planned.rows[0].count).toBe(0);
  });

  it("rejects a purchase that would exceed the card's limit without leaving any installment behind", async () => {
    const before = await cardBalance();
    await expect(
      createInstallmentExpense(pool, ownerId, {
        bookId, accountId: cardAccountId, categoryId,
        title: "Limit aşan alışveriş", amount: "99000", currencyCode: "TRY",
        transactionDate: "2026-03-05T12:00:00.000Z", installmentCount: 6,
        clientOperationId: crypto.randomUUID(),
      }),
    ).rejects.toMatchObject({ code: "ACCOUNT_LIMIT_EXCEEDED" });
    expect(await cardBalance()).toBe(before);
    const leftovers = await pool.query(`SELECT count(*)::int AS count FROM transactions WHERE title LIKE 'Limit aşan alışveriş%'`);
    expect(leftovers.rows[0].count).toBe(0);
  });

  it("does not post a second copy when the same request is retried", async () => {
    const input = {
      bookId, accountId: cardAccountId, categoryId,
      title: "Tekrarlanan istek", amount: "200", currencyCode: "TRY",
      transactionDate: "2029-06-05T12:00:00.000Z", installmentCount: 2,
      clientOperationId: crypto.randomUUID(),
    };
    await createInstallmentExpense(pool, ownerId, input);
    const afterFirst = await cardBalance();
    await createInstallmentExpense(pool, ownerId, input);
    expect(await cardBalance()).toBe(afterFirst);
    const copies = await pool.query(`SELECT count(*)::int AS count FROM transactions WHERE title LIKE 'Tekrarlanan istek%'`);
    expect(copies.rows[0].count).toBe(2);
  });

  it("rejects a statement request for an account with no statement cycle configured", async () => {
    await expect(getAccountStatement(pool, bankAccountId)).rejects.toMatchObject({ code: "STATEMENT_CYCLE_NOT_CONFIGURED" });
  });

  it("shows each installment on the statement of the period it is billed in, next to one-shot purchases", async () => {
    // Dated well clear of the other tests' installments in this shared book.
    await createTransaction(pool, ownerId, {
      bookId, type: "EXPENSE", accountId: cardAccountId, categoryId,
      title: "Tek çekim kahve makinesi", amount: "150", currencyCode: "TRY",
      transactionDate: "2026-09-05T12:00:00.000Z", clientOperationId: crypto.randomUUID(),
    });
    await createInstallmentExpense(pool, ownerId, {
      bookId, accountId: cardAccountId, categoryId,
      title: "Laptop", amount: "300", currencyCode: "TRY",
      transactionDate: "2026-09-05T12:00:00.000Z", installmentCount: 3,
      clientOperationId: crypto.randomUUID(),
    });

    const september: any = await getAccountStatement(pool, cardAccountId, "2026-09");
    expect(september.closingDate.slice(0, 10)).toBe("2026-09-10");
    expect(september.dueDate.slice(0, 10)).toBe("2026-09-20");
    const onePayment = september.items.find((item: any) => item.title === "Tek çekim kahve makinesi");
    expect(onePayment).toMatchObject({ kind: "PURCHASE", status: "POSTED" });
    expect(Number(onePayment.amount)).toBe(150);
    const first = september.items.find((item: any) => item.title === "Laptop (taksit 1/3)");
    expect(first).toMatchObject({ kind: "INSTALLMENT", status: "POSTED" });
    expect(Number(first.amount)).toBe(100);
    // Only this period's share, never the later ones or a full-price posting.
    expect(september.items.find((item: any) => item.title === "Laptop (taksit 2/3)")).toBeUndefined();
    expect(Number(september.total)).toBe(250);

    const october: any = await getAccountStatement(pool, cardAccountId, "2026-10");
    expect(october.items.map((item: any) => item.title)).toEqual(["Laptop (taksit 2/3)"]);
    const november: any = await getAccountStatement(pool, cardAccountId, "2026-11");
    expect(november.items.map((item: any) => item.title)).toEqual(["Laptop (taksit 3/3)"]);
  });

  it("puts a purchase made on the statement day itself on that statement, and a purchase after it on the next one", async () => {
    await createInstallmentExpense(pool, ownerId, {
      bookId, accountId: cardAccountId, categoryId,
      title: "Statement günü alışverişi", amount: "200", currencyCode: "TRY",
      transactionDate: "2027-03-10T12:00:00.000Z", installmentCount: 2,
      clientOperationId: crypto.randomUUID(),
    });
    await createInstallmentExpense(pool, ownerId, {
      bookId, accountId: cardAccountId, categoryId,
      title: "Statement sonrası alışveriş", amount: "200", currencyCode: "TRY",
      transactionDate: "2027-03-11T12:00:00.000Z", installmentCount: 2,
      clientOperationId: crypto.randomUUID(),
    });
    const march: any = await getAccountStatement(pool, cardAccountId, "2027-03");
    expect(march.items.map((item: any) => item.title)).toEqual(["Statement günü alışverişi (taksit 1/2)"]);
    const april: any = await getAccountStatement(pool, cardAccountId, "2027-04");
    expect(april.items.map((item: any) => item.title).sort()).toEqual([
      "Statement günü alışverişi (taksit 2/2)", "Statement sonrası alışveriş (taksit 1/2)",
    ]);
  });

  it("keeps installments of a day-31 purchase on consecutive statements even through short months", async () => {
    const result = await createInstallmentExpense(pool, ownerId, {
      bookId, accountId: cardAccountId, categoryId,
      title: "Ayın sonu alışverişi", amount: "300", currencyCode: "TRY",
      transactionDate: "2027-10-31T12:00:00.000Z", installmentCount: 3,
      clientOperationId: crypto.randomUUID(),
    });
    expect(result.transactions.map((item: any) => dayOf(item.transactionDate))).toEqual(["2027-10-31", "2027-11-30", "2027-12-31"]);
    // Bought after the 10th, so installment 1 is on the Nov statement, 2 on Dec's, 3 on Jan's.
    for (const [period, title] of [["2027-11", "(taksit 1/3)"], ["2027-12", "(taksit 2/3)"], ["2028-01", "(taksit 3/3)"]] as const) {
      const statement: any = await getAccountStatement(pool, cardAccountId, period);
      expect(statement.items.map((item: any) => item.title)).toEqual([`Ayın sonu alışverişi ${title}`]);
    }
  });

  it("cancels a single installment, or every remaining installment of the purchase, atomically", async () => {
    const before = await cardBalance();
    const result = await createInstallmentExpense(pool, ownerId, {
      bookId, accountId: cardAccountId, categoryId,
      title: "İptal edilecek", amount: "1200", currencyCode: "TRY",
      transactionDate: "2027-02-05T12:00:00.000Z", installmentCount: 4,
      clientOperationId: crypto.randomUUID(),
    });
    expect(await cardBalance()).toBe(before + 1200);
    const [one, two, three, four] = result.transactions as any[];

    await reverseTransaction(pool, ownerId, bookId, two.id, crypto.randomUUID(), "Tek taksit iptal");
    expect(await cardBalance()).toBe(before + 900);
    expect((await installmentRows(result.installmentGroupId)).map((row) => row.status)).toEqual(["POSTED", "REVERSED", "POSTED", "POSTED"]);
    const afterSingle: any = await getAccountStatement(pool, cardAccountId, "2027-03");
    expect(afterSingle.items.find((item: any) => item.title === "İptal edilecek (taksit 2/4)")).toBeUndefined();

    // Picking installment 1 with ALL_INSTALLMENTS takes 3 and 4 down too, and skips the already-reversed 2.
    await reverseTransaction(pool, ownerId, bookId, one.id, crypto.randomUUID(), "Alışveriş iptal", "ALL_INSTALLMENTS");
    expect(await cardBalance()).toBe(before);
    expect((await installmentRows(result.installmentGroupId)).map((row) => row.status)).toEqual(["REVERSED", "REVERSED", "REVERSED", "REVERSED"]);
    expect(three.id).not.toBe(four.id);
  });

  it("keeps a corrected installment part of its purchase", async () => {
    const result = await createInstallmentExpense(pool, ownerId, {
      bookId, accountId: cardAccountId, categoryId,
      title: "Düzeltilecek", amount: "200", currencyCode: "TRY",
      transactionDate: "2027-05-05T12:00:00.000Z", installmentCount: 2,
      clientOperationId: crypto.randomUUID(),
    });
    const second = result.transactions[1] as any;
    const corrected = await correctTransaction(pool, ownerId, bookId, second.id, crypto.randomUUID(), "Tutar düzeltildi", {
      bookId, type: "EXPENSE", accountId: cardAccountId, categoryId,
      title: "Düzeltilecek (taksit 2/2)", amount: "120", currencyCode: "TRY",
      transactionDate: second.transactionDate, clientOperationId: crypto.randomUUID(),
    });
    expect(corrected.transaction).toMatchObject({ installmentGroupId: result.installmentGroupId, installmentNo: 2, installmentCount: 2 });
    const rows = await installmentRows(result.installmentGroupId);
    expect(rows.map((row) => [row.installment_no, row.status, Number(row.amount)])).toEqual([[1, "POSTED", 100], [2, "REVERSED", 100], [2, "POSTED", 120]]);
  });

  it("still lists an older scheduled installment plan on its statement without double-counting the original purchase", async () => {
    const origin = await createTransaction(pool, ownerId, {
      bookId, type: "EXPENSE", accountId: cardAccountId, categoryId,
      title: "Eski plan TV", amount: "600", currencyCode: "TRY",
      transactionDate: "2027-08-05T12:00:00.000Z", clientOperationId: crypto.randomUUID(),
    }) as any;
    await pool.query(
      `INSERT INTO scheduled_transactions(book_id,account_id,target_account_id,transaction_type,title,amount,currency_code,scheduled_at,origin_transaction_id)
       VALUES($1,$2,$3,'TRANSFER','Eski plan TV (taksit 1/3)',200,'TRY','2027-08-20T00:00:00.000Z',$4)`,
      [bookId, bankAccountId, cardAccountId, origin.id],
    );
    const august: any = await getAccountStatement(pool, cardAccountId, "2027-08");
    expect(august.items.map((item: any) => [item.title, item.kind, item.status])).toEqual([["Eski plan TV (taksit 1/3)", "INSTALLMENT", "PENDING"]]);
    expect(Number(august.total)).toBe(200);
  });
});
