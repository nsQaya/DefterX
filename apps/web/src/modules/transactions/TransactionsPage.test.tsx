import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CategoryDTO, CostCenterDTO } from "@defterx/contracts";

import type { AccountView, TransactionView } from "../../finance/finance-views";
import { chooseComboboxOption } from "../../test/combobox";
import { downloadCsv } from "../../lib/csv";
import { money } from "../../lib/format";
import type { TransactionLedgerFilter } from "./transaction-types";
import { TransactionsPage } from "./TransactionsPage";

vi.mock("../../lib/csv", async () => {
  const actual = await vi.importActual("../../lib/csv");
  return { ...actual, downloadCsv: vi.fn() };
});

const BOOK_ID = "00000000-0000-4000-8000-000000000001";
const BANK_ID = "00000000-0000-4000-8000-000000000002";
const CASH_ID = "00000000-0000-4000-8000-000000000003";
const INCOME_CATEGORY_ID = "00000000-0000-4000-8000-000000000004";
const EXPENSE_CATEGORY_ID = "00000000-0000-4000-8000-000000000005";
const INCOME_ID = "00000000-0000-4000-8000-000000000006";
const EXPENSE_ID = "00000000-0000-4000-8000-000000000007";
const COST_CENTER_ID = "00000000-0000-4000-8000-000000000008";
const TRANSFER_ID = "00000000-0000-4000-8000-000000000009";

const accounts: readonly AccountView[] = [
  account(BANK_ID, "Banka", "Banka"),
  account(CASH_ID, "Nakit", "Nakit"),
];

const categories: readonly CategoryDTO[] = [
  category(INCOME_CATEGORY_ID, "Maaş", "INCOME"),
  category(EXPENSE_CATEGORY_ID, "Market", "EXPENSE"),
];

const costCenters: readonly CostCenterDTO[] = [
  {
    id: COST_CENTER_ID,
    bookId: BOOK_ID,
    name: "Aile arabası",
    description: "Ortak araç giderleri",
    sortOrder: 10,
    isActive: true,
    version: 1,
  },
];

const transactions: readonly TransactionView[] = [
  transaction({
    id: INCOME_ID,
    type: "INCOME",
    title: "Ağustos maaşı",
    accountId: BANK_ID,
    accountName: "Banka",
    categoryId: INCOME_CATEGORY_ID,
    categoryName: "Maaş",
    date: "2026-08-05",
    amount: "1000.00",
    balanceDelta: "1000.00",
    runningBalance: "1200.25",
    uiRunningBalance: -9000,
  }),
  transaction({
    id: EXPENSE_ID,
    type: "EXPENSE",
    title: "Haftalık market",
    accountId: CASH_ID,
    accountName: "Nakit",
    categoryId: EXPENSE_CATEGORY_ID,
    categoryName: "Market",
    date: "2026-08-06",
    amount: "80.00",
    balanceDelta: "-80.00",
    runningBalance: "1120.25",
    uiRunningBalance: -8000,
    costCenterId: COST_CENTER_ID,
    costCenterName: "Aile arabası",
  }),
];

function account(
  id: string,
  name: string,
  accountTypeName: string,
): AccountView {
  return {
    id,
    bookId: BOOK_ID,
    contactId: null,
    name,
    accountTypeId: `type-${accountTypeName.toLowerCase()}`,
    accountTypeName,
    accountTypeIcon: null,
    isInvestment: false,
    normalBalance: "DEBIT",
    currencyCode: "TRY",
    allowNegativeBalance: false,
    creditLimit: null,
    isArchived: false,
    sortOrder: 0,
    version: 1,
    balance: "0",
    displayBalance: "0",
    displayBalanceTry: "0",
    openingBalance: "0",
    availableCredit: null,
    ui: {
      balance: 0,
      displayBalance: 0,
      creditLimit: null,
      availableCredit: null,
    },
  };
}

function category(
  id: string,
  name: string,
  categoryType: CategoryDTO["categoryType"],
): CategoryDTO {
  return {
    id,
    bookId: BOOK_ID,
    parentId: null,
    name,
    categoryType,
    icon: null,
    sortOrder: 0,
    isSystem: false,
    isActive: true,
    version: 1,
  };
}

interface TransactionFixtureInput {
  id: string;
  type: "INCOME" | "EXPENSE" | "TRANSFER";
  title: string;
  accountId: string;
  accountName: string;
  categoryId?: string;
  categoryName?: string;
  targetAccountId?: string;
  targetAccountName?: string;
  date: string;
  amount: string;
  balanceDelta: string;
  runningBalance: string;
  uiRunningBalance: number;
  costCenterId?: string;
  costCenterName?: string;
  installmentGroupId?: string;
  installmentNo?: number;
  installmentCount?: number;
}

function transaction(input: TransactionFixtureInput): TransactionView {
  return {
    id: input.id,
    transactionNo: { INCOME: "1", EXPENSE: "2", TRANSFER: "3" }[input.type],
    type: input.type,
    accountId: input.accountId,
    accountName: input.accountName,
    targetAccountId: input.targetAccountId ?? null,
    targetAccountName: input.targetAccountName ?? null,
    title: input.title,
    description: null,
    transactionDate: `${input.date}T12:00:00.000Z`,
    dueDate: null,
    status: "POSTED",
    currencyCode: "TRY",
    categoryId: input.categoryId ?? null,
    categoryName: input.categoryName ?? null,
    costCenterId: input.costCenterId ?? null,
    costCenterName: input.costCenterName ?? null,
    contactId: null,
    version: 1,
    amount: input.amount,
    balanceDelta: input.balanceDelta,
    runningBalance: input.runningBalance,
    ...(input.installmentGroupId
      ? {
          installmentGroupId: input.installmentGroupId,
          installmentNo: input.installmentNo ?? 1,
          installmentCount: input.installmentCount ?? 2,
        }
      : {}),
    ui: {
      kind: input.type.toLowerCase() as "income" | "expense" | "transfer",
      description: input.title,
      date: input.date,
      amount: Number(input.amount),
      balanceDelta: Number(input.balanceDelta),
      runningBalance: input.uiRunningBalance,
    },
  };
}

function renderPage(options: {
  onDelete?: (transaction: TransactionView, deleteOptions?: { allInstallments: boolean }) => Promise<void>;
  transactions?: readonly TransactionView[];
} = {}) {
  const onLedgerFilterChange = vi.fn<
    (filter: TransactionLedgerFilter) => Promise<void>
  >();
  onLedgerFilterChange.mockResolvedValue(undefined);
  const onNotify = vi.fn<(message: string) => void>();
  const onDelete = options.onDelete ?? vi.fn().mockResolvedValue(undefined);

  const result = render(
    <TransactionsPage
      accounts={accounts}
      categories={categories}
      costCenters={costCenters}
      onDelete={onDelete}
      onEdit={vi.fn()}
      onLedgerFilterChange={onLedgerFilterChange}
      onNotify={onNotify}
      openingBalance="200.25"
      transactions={options.transactions ?? transactions}
    />,
  );

  return { ...result, onDelete, onLedgerFilterChange, onNotify };
}

beforeEach(() => {
  vi.mocked(downloadCsv).mockClear();
});

describe("TransactionsPage ledger controls", () => {
  it("sends the remaining account IDs when a user changes the multi-account filter", async () => {
    const user = userEvent.setup();
    const { onLedgerFilterChange } = renderPage();

    await user.click(screen.getByText("Hesaplar"));
    expect(screen.getByRole("checkbox", { name: "Tüm hesaplar" })).toBeChecked();

    await user.click(screen.getByRole("checkbox", { name: "Nakit" }));

    await waitFor(() => {
      expect(onLedgerFilterChange).toHaveBeenLastCalledWith({
        accountIds: [BANK_ID],
        from: "",
        to: "",
      });
    });
  });

  it("adds a carry row for a start date and displays server-authored balances", async () => {
    const user = userEvent.setup();
    const { container, onLedgerFilterChange } = renderPage();

    await user.type(screen.getByLabelText("Başlangıç"), "2026-08-01");

    await waitFor(() => {
      expect(onLedgerFilterChange).toHaveBeenLastCalledWith({
        accountIds: [BANK_ID, CASH_ID],
        from: "2026-08-01",
        to: "",
      });
    });

    const carryRow = container.querySelector<HTMLElement>("[data-carry-row]");
    const incomeRow = container.querySelector<HTMLElement>(`[data-transaction-id="${INCOME_ID}"]`);
    expect(carryRow).not.toBeNull();
    expect(incomeRow).not.toBeNull();
    expect(within(carryRow!).getByText("Devir")).toBeInTheDocument();
    expect(carryRow).toHaveTextContent(money("200.25"));
    expect(within(incomeRow!).getByText(money("1200.25"))).toHaveClass("running-balance");

    const ledgerChildren = Array.from(container.querySelector("#all-transactions")!.children);
    expect(ledgerChildren.indexOf(carryRow!)).toBeLessThan(ledgerChildren.indexOf(incomeRow!));
  });

  it("shows only the selected transaction type and updates the result count", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.selectOptions(screen.getByLabelText("Tür", { selector: "select" }), "expense");

    expect(screen.queryByText("Ağustos maaşı")).not.toBeInTheDocument();
    expect(screen.getByText("Haftalık market")).toBeInTheDocument();
    expect(screen.getByText("1 kayıt bulundu")).toBeInTheDocument();
  });

  it("filters the ledger locally and at the API boundary by cost center", async () => {
    const user = userEvent.setup();
    const { onLedgerFilterChange } = renderPage();

    await chooseComboboxOption(user, "Masraf merkezi", "Aile arabası");

    await waitFor(() => {
      expect(onLedgerFilterChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ costCenterId: COST_CENTER_ID }),
      );
    });
    expect(screen.queryByText("Ağustos maaşı")).not.toBeInTheDocument();
    expect(screen.getByText("Haftalık market")).toBeInTheDocument();
    expect(screen.getByText("1 kayıt bulundu")).toBeInTheDocument();
  });

  it("exports the filtered rows with carry and server running-balance values", async () => {
    const user = userEvent.setup();
    const { onNotify } = renderPage();

    await user.type(screen.getByLabelText("Başlangıç"), "2026-08-01");
    await user.selectOptions(screen.getByLabelText("Tür", { selector: "select" }), "expense");
    await user.click(screen.getByRole("button", { name: "Dışa aktar (.csv)" }));

    expect(downloadCsv).toHaveBeenCalledOnce();
    const [filename, rows] = vi.mocked(downloadCsv).mock.calls[0]!;
    expect(filename).toMatch(/^defterx-islemler-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(rows).toEqual([
      ["Tarih", "Tür", "Açıklama", "Kaynak hesap", "Hedef hesap", "Masraf merkezi", "Kategori", "Tutar", "Yürüyen bakiye"],
      ["2026-08-01", "devir", "Başlangıç öncesi devir", "", "", "", "", 0, "200.25"],
      ["2026-08-06", "expense", "Haftalık market", "Nakit", "", "Aile arabası", "Market", "-80.00", "1120.25"],
    ]);
    expect(onNotify).toHaveBeenCalledWith("1 işlem dışa aktarıldı.");
  });
});

describe("TransactionsPage transfer amount", () => {
  const transferRow = (balanceDelta: string) =>
    transaction({
      id: TRANSFER_ID,
      type: "TRANSFER",
      title: "Bade basket için transfer",
      accountId: BANK_ID,
      accountName: "Banka",
      targetAccountId: CASH_ID,
      targetAccountName: "Nakit",
      date: "2026-08-07",
      amount: "2000.00",
      balanceDelta,
      runningBalance: "1120.25",
      uiRunningBalance: -8000,
    });

  const renderWith = (rows: readonly TransactionView[]) => {
    const onNotify = vi.fn<(message: string) => void>();
    const result = render(
      <TransactionsPage
        accounts={accounts}
        categories={categories}
        costCenters={costCenters}
        onDelete={vi.fn().mockResolvedValue(undefined)}
        onEdit={vi.fn()}
        onLedgerFilterChange={vi.fn().mockResolvedValue(undefined)}
        onNotify={onNotify}
        openingBalance="0"
        transactions={rows}
      />,
    );
    return { ...result, onNotify };
  };

  it("shows the moved amount when both legs net to zero in the current scope", () => {
    const { container } = renderWith([transferRow("0.00")]);
    const row = container.querySelector<HTMLElement>(`[data-transaction-id="${TRANSFER_ID}"]`)!;
    expect(row).toHaveTextContent(money("2000.00"));
    expect(row).not.toHaveTextContent(money(0));
  });

  it("keeps the signed delta when only one leg is in scope", () => {
    const { container } = renderWith([transferRow("-2000.00")]);
    const row = container.querySelector<HTMLElement>(`[data-transaction-id="${TRANSFER_ID}"]`)!;
    expect(row).toHaveTextContent(`−${money("2000.00")}`);
  });

  it("exports the moved amount for a netted transfer", async () => {
    const user = userEvent.setup();
    renderWith([transferRow("0.00")]);

    await user.click(screen.getByRole("button", { name: "Dışa aktar (.csv)" }));

    const [, rows] = vi.mocked(downloadCsv).mock.calls[0]!;
    expect(rows[1]).toEqual([
      "2026-08-07", "transfer", "Bade basket için transfer", "Banka", "Nakit", "", "", "2000.00", "1120.25",
    ]);
  });
});

describe("TransactionsPage delete confirmation", () => {
  it("uses the React confirmation and preserves the transaction delete callback", async () => {
    const user = userEvent.setup();
    const browserConfirm = vi.spyOn(globalThis, "confirm").mockReturnValue(true);
    const onDelete = vi.fn<(transaction: TransactionView) => Promise<void>>();
    onDelete.mockResolvedValue(undefined);
    const { container } = renderPage({ onDelete });

    await user.click(
      container.querySelector<HTMLButtonElement>(`[data-delete-transaction="${EXPENSE_ID}"]`)!,
    );
    let dialog = await screen.findByRole("dialog", { name: "İşlemi sil" });
    expect(within(dialog).getByText(/Haftalık market/)).toBeInTheDocument();
    expect(within(dialog).getByText(/ters kayıt oluşturulacaktır/)).toBeInTheDocument();
    expect(browserConfirm).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole("button", { name: "Vazgeç" }));
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog", { name: "İşlemi sil" })).not.toBeInTheDocument();

    await user.click(
      container.querySelector<HTMLButtonElement>(`[data-delete-transaction="${EXPENSE_ID}"]`)!,
    );
    dialog = await screen.findByRole("dialog", { name: "İşlemi sil" });
    await user.click(within(dialog).getByRole("button", { name: "Ters kayıtla sil" }));

    await waitFor(() => expect(onDelete).toHaveBeenCalledWith(transactions[1]));
    expect(screen.queryByRole("dialog", { name: "İşlemi sil" })).not.toBeInTheDocument();
    browserConfirm.mockRestore();
  });

  it("keeps a delete failure in the active confirmation dialog", async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn<(transaction: TransactionView) => Promise<void>>();
    onDelete.mockRejectedValue(new Error("İşlem başka bir yerde değişti."));
    const { container } = renderPage({ onDelete });

    await user.click(
      container.querySelector<HTMLButtonElement>(`[data-delete-transaction="${INCOME_ID}"]`)!,
    );
    const dialog = await screen.findByRole("dialog", { name: "İşlemi sil" });
    await user.click(within(dialog).getByRole("button", { name: "Ters kayıtla sil" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "İşlem başka bir yerde değişti.",
    );
    expect(dialog).toHaveAttribute("open");
    expect(onDelete).toHaveBeenCalledWith(transactions[0]);
  });
});

const INSTALLMENT_GROUP_ID = "00000000-0000-4000-8000-0000000000aa";
const PAST_INSTALLMENT_ID = "00000000-0000-4000-8000-0000000000a1";
const FUTURE_INSTALLMENT_ID = "00000000-0000-4000-8000-0000000000a2";

const installmentTransactions: readonly TransactionView[] = [
  transaction({
    id: FUTURE_INSTALLMENT_ID,
    type: "EXPENSE",
    title: "Kasko (taksit 2/2)",
    accountId: CASH_ID,
    accountName: "Nakit",
    categoryId: EXPENSE_CATEGORY_ID,
    categoryName: "Market",
    date: "2099-03-04",
    amount: "1452.85",
    balanceDelta: "-1452.85",
    runningBalance: "-1000",
    uiRunningBalance: -1000,
    installmentGroupId: INSTALLMENT_GROUP_ID,
    installmentNo: 2,
    installmentCount: 2,
  }),
  transaction({
    id: PAST_INSTALLMENT_ID,
    type: "EXPENSE",
    title: "Kasko (taksit 1/2)",
    accountId: CASH_ID,
    accountName: "Nakit",
    categoryId: EXPENSE_CATEGORY_ID,
    categoryName: "Market",
    date: "2026-01-04",
    amount: "1452.85",
    balanceDelta: "-1452.85",
    runningBalance: "500",
    uiRunningBalance: 500,
    installmentGroupId: INSTALLMENT_GROUP_ID,
    installmentNo: 1,
    installmentCount: 2,
  }),
];

describe("TransactionsPage future-dated rows", () => {
  it("hides rows dated after today until the user asks for them, and says how many are hidden", async () => {
    const user = userEvent.setup();
    renderPage({ transactions: installmentTransactions });

    expect(screen.getByText("Kasko (taksit 1/2)")).toBeInTheDocument();
    expect(screen.queryByText("Kasko (taksit 2/2)")).not.toBeInTheDocument();
    expect(screen.getByText(/1 kayıt bulundu · 1 gelecek tarihli kayıt gizli/)).toBeInTheDocument();

    await user.click(screen.getByLabelText("Gelecek tarihliler"));
    expect(screen.getByText("Kasko (taksit 2/2)")).toBeInTheDocument();
    expect(screen.getByText("2 kayıt bulundu")).toBeInTheDocument();

    await user.click(screen.getByLabelText("Gelecek tarihliler"));
    expect(screen.queryByText("Kasko (taksit 2/2)")).not.toBeInTheDocument();
  });

  it("shows future rows when the user picks an explicit end date, and Temizle hides them again", async () => {
    const user = userEvent.setup();
    const { container } = renderPage({ transactions: installmentTransactions });

    const to = container.querySelector<HTMLInputElement>("#transaction-to")!;
    await user.type(to, "2099-12-31");
    expect(screen.getByText("Kasko (taksit 2/2)")).toBeInTheDocument();

    await user.click(screen.getByLabelText("Gelecek tarihliler"));
    await user.click(screen.getByRole("button", { name: "Temizle" }));
    expect(screen.queryByText("Kasko (taksit 2/2)")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Gelecek tarihliler")).not.toBeChecked();
  });
});

describe("TransactionsPage installment deletion", () => {
  it("offers to delete every installment of the purchase by default and passes the choice on", async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn<(transaction: TransactionView, options?: { allInstallments: boolean }) => Promise<void>>();
    onDelete.mockResolvedValue(undefined);
    const { container } = renderPage({ onDelete, transactions: installmentTransactions });

    await user.click(
      container.querySelector<HTMLButtonElement>(`[data-delete-transaction="${PAST_INSTALLMENT_ID}"]`)!,
    );
    let dialog = await screen.findByRole("dialog", { name: "İşlemi sil" });
    const everything = within(dialog).getByLabelText(/2 taksitli alışverişin tüm taksitlerini birlikte sil/);
    expect(everything).toBeChecked();
    await user.click(within(dialog).getByRole("button", { name: "Ters kayıtla sil" }));
    await waitFor(() => expect(onDelete).toHaveBeenCalledWith(installmentTransactions[1], { allInstallments: true }));

    await user.click(
      container.querySelector<HTMLButtonElement>(`[data-delete-transaction="${PAST_INSTALLMENT_ID}"]`)!,
    );
    dialog = await screen.findByRole("dialog", { name: "İşlemi sil" });
    await user.click(within(dialog).getByLabelText(/tüm taksitlerini birlikte sil/));
    await user.click(within(dialog).getByRole("button", { name: "Ters kayıtla sil" }));
    await waitFor(() => expect(onDelete).toHaveBeenLastCalledWith(installmentTransactions[1], { allInstallments: false }));
  });

  it("does not show the installment option for an ordinary transaction", async () => {
    const user = userEvent.setup();
    const { container } = renderPage();
    await user.click(
      container.querySelector<HTMLButtonElement>(`[data-delete-transaction="${EXPENSE_ID}"]`)!,
    );
    const dialog = await screen.findByRole("dialog", { name: "İşlemi sil" });
    expect(within(dialog).queryByLabelText(/tüm taksitlerini birlikte sil/)).not.toBeInTheDocument();
  });
});
