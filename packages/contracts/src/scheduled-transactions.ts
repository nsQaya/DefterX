import type {
  CurrencyCode,
  DeletedEntityResponse,
  ISODateTimeString,
  MoneyString,
  UUID,
  Version,
} from "./common.js";
import type { TransactionMutationResultDTO } from "./transactions.js";

export type ScheduledTransactionType =
  | "INCOME"
  | "EXPENSE"
  | "TRANSFER"
  | "SALE"
  | "PURCHASE"
  | "COLLECTION"
  | "PAYMENT";

export type ScheduledStatus = "PENDING" | "COMPLETED" | "SKIPPED" | "CANCELLED" | "OVERDUE";
export type ScheduledRecurrenceFrequency = "WEEKLY" | "MONTHLY" | "YEARLY";

export interface ScheduledRecurrenceRequest {
  frequency: ScheduledRecurrenceFrequency;
  interval?: number;
  until: ISODateTimeString;
}

export interface ScheduledTransactionDTO {
  id: UUID;
  bookId: UUID;
  accountId: UUID;
  targetAccountId: UUID | null;
  transactionType: ScheduledTransactionType;
  categoryId: UUID | null;
  costCenterId: UUID | null;
  costCenterName: string | null;
  contactId: UUID | null;
  title: string;
  amount: MoneyString;
  currencyCode: CurrencyCode;
  scheduledAt: ISODateTimeString;
  reminderAt: ISODateTimeString | null;
  status: ScheduledStatus;
  seriesId: UUID | null;
  recurrenceFrequency: ScheduledRecurrenceFrequency | null;
  recurrenceInterval: number | null;
  recurrenceEndAt: ISODateTimeString | null;
  completedTransactionId: UUID | null;
  version: Version;
}

export interface CreateScheduledTransactionRequest {
  bookId: UUID;
  accountId: UUID;
  targetAccountId?: UUID | null;
  transactionType: ScheduledTransactionType;
  categoryId?: UUID | null;
  costCenterId?: UUID | null;
  contactId?: UUID | null;
  title: string;
  amount: MoneyString;
  currencyCode: CurrencyCode;
  scheduledAt: ISODateTimeString;
  reminderAt?: ISODateTimeString | null;
  recurrence?: ScheduledRecurrenceRequest;
}

export interface UpdateScheduledTransactionRequest {
  accountId?: UUID;
  targetAccountId?: UUID | null;
  transactionType?: ScheduledTransactionType;
  categoryId?: UUID | null;
  costCenterId?: UUID | null;
  contactId?: UUID | null;
  title?: string;
  amount?: MoneyString;
  scheduledAt?: ISODateTimeString;
  reminderAt?: ISODateTimeString | null;
  version: Version;
}

export interface SetScheduledStatusRequest {
  status: "SKIPPED" | "CANCELLED";
  version: Version;
}

export interface RealizeScheduledTransactionRequest {
  version: Version;
  transactionDate?: ISODateTimeString;
  clientOperationId: UUID;
  /**
   * Optional edits applied over the plan's own values when posting the
   * transaction. Any field left undefined keeps the plan's value. When the
   * resolved type is TRANSFER the category and cost center are dropped and a
   * target account is required; otherwise the target account is dropped.
   */
  transactionType?: Exclude<ScheduledTransactionType, "SALE" | "PURCHASE" | "COLLECTION" | "PAYMENT">;
  accountId?: UUID;
  targetAccountId?: UUID | null;
  categoryId?: UUID | null;
  costCenterId?: UUID | null;
  title?: string;
  amount?: MoneyString;
}

export interface ScheduledTransactionGroups {
  overdue: ScheduledTransactionDTO[];
  today: ScheduledTransactionDTO[];
  thisWeek: ScheduledTransactionDTO[];
  thisMonth: ScheduledTransactionDTO[];
  later: ScheduledTransactionDTO[];
}

export interface ScheduledTransactionListResponse {
  items: ScheduledTransactionDTO[];
  groups: ScheduledTransactionGroups;
}

export interface ListScheduledTransactionsQuery {
  bookId: UUID;
  /** The endpoint only includes completed records when view is "all". */
  view?: "all";
}

export type CreateScheduledTransactionResponse = ScheduledTransactionDTO & { createdCount: number };
export type UpdateScheduledTransactionResponse = ScheduledTransactionDTO;

export interface SetScheduledStatusResponse {
  id: UUID;
  status: "SKIPPED" | "CANCELLED";
  version: Version;
}

export interface AlreadyRealizedScheduledTransactionResponse {
  id: UUID;
  status: "COMPLETED";
  version: Version;
  completedTransactionId: UUID;
}

export interface NewlyRealizedScheduledTransactionResponse {
  scheduled: ScheduledTransactionDTO & { status: "COMPLETED"; completedTransactionId: UUID };
  transaction: TransactionMutationResultDTO;
}

export type RealizeScheduledTransactionResponse =
  | AlreadyRealizedScheduledTransactionResponse
  | NewlyRealizedScheduledTransactionResponse;

export type DeleteScheduledTransactionResponse = DeletedEntityResponse;

/**
 * Splits a card purchase into `installmentCount` (2-36) EXPENSE records on the
 * card, all posted now so the card's debt and limit reflect the whole purchase
 * immediately. Installment 1 carries `transactionDate`; each later one is dated
 * into the card's following statement periods (its `statementDay` on AccountDTO
 * must be set), so the statement and the monthly reports see each share in the
 * month it is billed. Shares are rounded to the kuruş, the leftover on the last.
 * Nothing is scheduled: the card is paid by its statement, not per installment.
 */
export interface CreateInstallmentExpenseRequest {
  bookId: UUID;
  accountId: UUID;
  categoryId: UUID;
  costCenterId?: UUID | null;
  title: string;
  amount: MoneyString;
  currencyCode: CurrencyCode;
  transactionDate: ISODateTimeString;
  installmentCount: number;
  clientOperationId: UUID;
}

export interface CreateInstallmentExpenseResponse {
  /** Shared by every installment record; equals the request's clientOperationId. */
  installmentGroupId: UUID;
  /** One posted EXPENSE per installment, in installment order. */
  transactions: TransactionMutationResultDTO[];
}

export type RecurringFrequency = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY" | "CUSTOM";

export interface RecurringTransactionDTO {
  id: UUID;
  bookId: UUID;
  accountId: UUID;
  targetAccountId: UUID | null;
  transactionType: ScheduledTransactionType;
  categoryId: UUID | null;
  contactId: UUID | null;
  title: string;
  amount: MoneyString;
  currencyCode: CurrencyCode;
  startDate: ISODateTimeString;
  endDate: ISODateTimeString | null;
  nextRunAt: ISODateTimeString;
  frequency: RecurringFrequency;
  interval: number;
  isActive: boolean;
  version: Version;
}

export type RecurringTransactionListResponse = { items: RecurringTransactionDTO[] };

export interface ListRecurringTransactionsQuery {
  bookId: UUID;
}

export interface CreateRecurringTransactionRequest {
  bookId: UUID;
  accountId: UUID;
  targetAccountId?: UUID;
  transactionType: ScheduledTransactionType;
  categoryId?: UUID;
  contactId?: UUID;
  title: string;
  amount: MoneyString;
  currencyCode: CurrencyCode;
  startDate: ISODateTimeString;
  endDate?: ISODateTimeString;
  nextRunAt: ISODateTimeString;
  frequency: RecurringFrequency;
  interval: number;
}

/** The legacy recurring create endpoint returns a smaller projection than list. */
export interface CreateRecurringTransactionResponse {
  id: UUID;
  bookId: UUID;
  title: string;
  amount: MoneyString;
  currencyCode: CurrencyCode;
  nextRunAt: ISODateTimeString;
  frequency: RecurringFrequency;
  interval: number;
  isActive: boolean;
  version: Version;
}
