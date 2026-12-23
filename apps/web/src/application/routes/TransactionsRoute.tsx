import type { TransactionView } from "../../finance";
import { PageTour } from "../../layouts/PageTour";
import { TRANSACTIONS_PAGE_TOUR } from "../../layouts/page-tours";
import { TransactionsPage } from "../../modules/transactions/TransactionsPage";
import { useFinance } from "../../providers/FinanceProvider";
import { useToast } from "../ToastProvider";

export function TransactionsRoute({ onEdit }: { onEdit: (transaction: TransactionView) => void }) {
  const { mutate, service, snapshot } = useFinance();
  const { showToast } = useToast();

  return (
    <>
    <PageTour page="transactions" steps={TRANSACTIONS_PAGE_TOUR} />
    <TransactionsPage
      accounts={snapshot.accounts}
      categories={snapshot.categories}
      costCenters={snapshot.costCenters}
      loading={snapshot.refreshing}
      openingBalance={snapshot.transactionOpeningBalance}
      transactions={snapshot.transactions}
      onNotify={showToast}
      onEdit={onEdit}
      onDelete={async (transaction, options) => {
        const allInstallments = options?.allInstallments === true;
        await mutate(
          () => service.deleteTransaction(
            transaction.id,
            allInstallments ? "Web arayüzünden tüm taksitler silindi" : undefined,
            allInstallments ? "ALL_INSTALLMENTS" : "SINGLE",
          ),
          allInstallments
            ? "Alışverişin tüm taksitleri silindi ve ters kayıtlar oluşturuldu."
            : "İşlem silindi ve ters kayıt oluşturuldu.",
        );
      }}
      onLedgerFilterChange={(filter) => service.loadTransactions(filter).then(() => undefined)}
      onCreateFxConversion={(values) =>
        mutate(() => service.createFxConversion(values), "Döviz işlemi kaydedildi.")
      }
    />
    </>
  );
}
