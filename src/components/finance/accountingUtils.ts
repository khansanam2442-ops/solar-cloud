import {
  AccountType,
  ChartAccount,
  JournalEntry,
  BankAccount,
  BankTransfer,
  VendorBill,
  BudgetRecord,
  FixedAsset,
  PaymentRecord,
  ExpenseRecord,
  SalesInvoice,
  VendorSalesInvoice,
  PurchaseOrder,
  BillOfMaterials,
  SolarProject,
  SalesReturn,
  PurchaseReturn,
  FinanceMasterOption,
  TdsEntry
} from '../../types/solar';

export const round2 = (n: number): number => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;

export const getProjectReceivedInflow = (
  project: Pick<SolarProject, 'id' | 'receivedInflow'> | null | undefined,
  payments: PaymentRecord[]
): number => {
  if (!project) return 0;
  if (
    project.receivedInflow !== undefined &&
    project.receivedInflow !== null &&
    Number.isFinite(Number(project.receivedInflow))
  ) {
    return round2(Math.max(0, Number(project.receivedInflow)));
  }
  return round2(
    (payments || [])
      .filter(pay => pay.projectId === project.id && pay.status === 'PAID')
      .reduce((sum, pay) => sum + Number(pay.amount || 0), 0)
  );
};

export const formatINR = (amount: number, showSign = false): string => {
  const num = round2(Number(amount || 0));
  const abs = Math.abs(num);
  const formatted = abs.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
  if (num < 0) return `-₹${formatted}`;
  if (showSign && num > 0) return `+₹${formatted}`;
  return `₹${formatted}`;
};

export const formatDateIN = (dateStr?: string | null): string => {
  if (!dateStr) return '—';
  const clean = String(dateStr).slice(0, 10);
  const parts = clean.split('-');
  if (parts.length !== 3) return clean;
  return `${parts[2]}-${parts[1]}-${parts[0]}`;
};

export type BaseAccountGroup = 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE';

export const resolveAccountTypeClassification = (
  type: AccountType | string,
  masterOptions?: FinanceMasterOption[]
): { baseGroup: BaseAccountGroup; isDebitNormal: boolean; label: string } => {
  const code = String(type || '').trim().toUpperCase();
  const opt = (masterOptions || []).find(
    m => m.optionGroup === 'ACCOUNT_TYPE' && String(m.code || '').toUpperCase() === code
  );
  const metaBase = String(opt?.metadata?.baseGroup || '').toUpperCase();
  const builtin: BaseAccountGroup | '' =
    code === 'ASSET' || code === 'LIABILITY' || code === 'EQUITY' || code === 'REVENUE' || code === 'EXPENSE'
      ? (code as BaseAccountGroup)
      : '';
  const baseGroup: BaseAccountGroup =
    metaBase === 'ASSET' || metaBase === 'LIABILITY' || metaBase === 'EQUITY' || metaBase === 'REVENUE' || metaBase === 'EXPENSE'
      ? (metaBase as BaseAccountGroup)
      : (builtin || 'EXPENSE');

  const metaNormal = String(opt?.metadata?.normalBalance || '').toUpperCase();
  const isDebitNormal =
    metaNormal === 'DEBIT' || metaNormal === 'CREDIT'
      ? metaNormal === 'DEBIT'
      : (baseGroup === 'ASSET' || baseGroup === 'EXPENSE');

  return {
    baseGroup,
    isDebitNormal,
    label: opt?.label || (code ? code.replace(/_/g, ' ') : 'Account')
  };
};

export const OVERDRAFT_TEXT_REGEX = /\b(overdraft|od\s*a\/c|od\s*account|od\s*facility|bank\s*od|cc\s*\/?\s*od|od)\b/i;

export const isOverdraftName = (value?: string | null): boolean =>
  OVERDRAFT_TEXT_REGEX.test(String(value || '').trim());

export const resolveRegisterTypeBehavior = (
  accountType?: string | null,
  masterOptions?: FinanceMasterOption[]
): 'CASH' | 'BANK' | 'OVERDRAFT' => {
  const normalized = String(accountType || 'BANK').trim().toUpperCase();
  const found = (masterOptions || []).find(
    o => o.optionGroup === 'REGISTER_TYPE' && String(o.code || '').toUpperCase() === normalized
  );
  const metaBehav = String(found?.metadata?.baseBehavior || '').trim().toUpperCase();
  if (
    metaBehav === 'OVERDRAFT' ||
    normalized === 'OVERDRAFT' ||
    normalized === 'OD' ||
    normalized === 'BANK_OD' ||
    normalized === 'BANK_OVERDRAFT' ||
    isOverdraftName(found?.label) ||
    isOverdraftName(normalized.replace(/_/g, ' '))
  ) {
    return 'OVERDRAFT';
  }
  if (metaBehav === 'CASH' || normalized === 'CASH') {
    return 'CASH';
  }
  return 'BANK';
};

export const isDebitNormalAccount = (type: AccountType, masterOptions?: FinanceMasterOption[]): boolean =>
  resolveAccountTypeClassification(type, masterOptions).isDebitNormal;

export const getPostedJournals = (journals: JournalEntry[]): JournalEntry[] =>
  (journals || []).filter(j => j.status === 'POSTED');

// ========================
// GENERAL LEDGER
// ========================
export interface LedgerRow {
  lineId: string;
  journalId: string;
  entryNumber: string;
  entryDate: string;
  referenceType: string;
  referenceId: string;
  referenceNumber: string;
  reversedEntryId?: string | null;
  narration: string;
  partyName: string;
  projectTitle: string;
  bankAccountId?: string;
  bankAccountName?: string;
  debit: number;
  credit: number;
  runningBalance: number;
  balanceOrientation: 'Dr' | 'Cr';
}

export interface AccountLedgerResult {
  account: ChartAccount;
  openingBalance: number;
  openingOrientation: 'Dr' | 'Cr';
  rows: LedgerRow[];
  totalDebit: number;
  totalCredit: number;
  closingBalance: number;
  closingOrientation: 'Dr' | 'Cr';
}

export interface AccountLedgerFilters {
  creditorId?: string;
  bankAccountId?: string;
  bankAccounts?: BankAccount[];
  bankTransfers?: BankTransfer[];
  expenses?: ExpenseRecord[];
  tdsEntries?: TdsEntry[];
}

export function buildAccountLedger(
  account: ChartAccount,
  journals: JournalEntry[],
  startDate?: string,
  endDate?: string,
  masterOptions?: FinanceMasterOption[],
  filters?: AccountLedgerFilters
): AccountLedgerResult {
  const debitNormal = isDebitNormalAccount(account.accountType, masterOptions);
  const posted = getPostedJournals(journals)
    .slice()
    .sort((a, b) => a.entryDate.localeCompare(b.entryDate) || a.entryNumber.localeCompare(b.entryNumber));

  const creditorFilter = String(filters?.creditorId || '').trim();
  const bankFilter = String(filters?.bankAccountId || '').trim();
  const hasCreditorFilter = Boolean(creditorFilter);
  const hasBankFilter = Boolean(bankFilter);

  const allBanks = filters?.bankAccounts || [];
  const bankById = new Map<string, BankAccount>(allBanks.map(b => [b.id, b]));
  const selectedBank = hasBankFilter ? bankById.get(bankFilter) || null : null;

  // Unique COA -> Bank mapping (when a COA is owned by exactly one bank register)
  const coaCounts = new Map<string, number>();
  const coaFirstBank = new Map<string, string>();
  for (const b of allBanks) {
    if (b.coaAccountId) {
      coaCounts.set(b.coaAccountId, (coaCounts.get(b.coaAccountId) || 0) + 1);
      if (!coaFirstBank.has(b.coaAccountId)) {
        coaFirstBank.set(b.coaAccountId, b.id);
      }
    }
  }
  const coaToUniqueBankId = new Map<string, string>();
  for (const [coaId, cnt] of coaCounts.entries()) {
    if (cnt === 1 && coaFirstBank.has(coaId)) {
      coaToUniqueBankId.set(coaId, coaFirstBank.get(coaId)!);
    }
  }

  const transferById = new Map<string, BankTransfer>((filters?.bankTransfers || []).map(t => [t.id, t]));
  const expenseById = new Map<string, ExpenseRecord>((filters?.expenses || []).map(e => [e.id, e]));
  const journalById = new Map<string, JournalEntry>((journals || []).map(j => [j.id, j]));
  const tdsBySourceKey = new Map<string, TdsEntry[]>();
  const tdsById = new Map<string, TdsEntry>();
  for (const tds of filters?.tdsEntries || []) {
    tdsById.set(tds.id, tds);
    if (tds.sourceId) {
      const sType = String(tds.sourceType || '').trim().toUpperCase();
      const sKey = `${sType}:${String(tds.sourceId).trim()}`;
      const list = tdsBySourceKey.get(sKey) || [];
      list.push(tds);
      tdsBySourceKey.set(sKey, list);
      if (sType === 'EXPENSE') {
        const expKey = `EXPENSE_PAYMENT:${String(tds.sourceId).trim()}`;
        const expList = tdsBySourceKey.get(expKey) || [];
        expList.push(tds);
        tdsBySourceKey.set(expKey, expList);
      }
    }
  }

  const resolveLineBankId = (j: JournalEntry, line: JournalEntry['lines'][number]): string => {
    const explicit = String(line.bankAccountId || '').trim();
    if (explicit) return explicit;

    const refType = String(j.referenceType || '').trim().toUpperCase();
    const refId = String(j.referenceId || '').trim();
    if (refType === 'CONTRA_TRANSFER' && refId) {
      const tr = transferById.get(refId);
      if (tr) {
        return Number(line.debit || 0) > 0 ? tr.toAccountId : tr.fromAccountId;
      }
    } else if (refType === 'EXPENSE_PAYMENT' && refId) {
      const exp = expenseById.get(refId);
      if (exp?.bankAccountId && (coaToUniqueBankId.has(line.accountId) || line.accountId === 'acc-1010' || line.accountId === 'acc-1020' || bankById.get(exp.bankAccountId)?.coaAccountId === line.accountId)) {
        return String(exp.bankAccountId).trim();
      }
    } else if (refType === 'REVERSAL' && refId) {
      const orig = journalById.get(refId);
      if (orig) {
        const matchOrigLine = (orig.lines || []).find(
          ol =>
            ol.accountId === line.accountId &&
            Math.abs(round2(ol.debit) - round2(line.credit)) < 0.01 &&
            Math.abs(round2(ol.credit) - round2(line.debit)) < 0.01
        );
        if (matchOrigLine) {
          const origBank = resolveLineBankId(orig, matchOrigLine);
          if (origBank) return origBank;
        }
      }
    }

    if (coaToUniqueBankId.has(line.accountId)) {
      return coaToUniqueBankId.get(line.accountId)!;
    }
    return '';
  };

  const getJournalBankIds = (j: JournalEntry, visited = new Set<string>()): Set<string> => {
    const ids = new Set<string>();
    if (visited.has(j.id)) return ids;
    visited.add(j.id);

    for (const l of j.lines || []) {
      const bid = resolveLineBankId(j, l);
      if (bid) ids.add(bid);
    }

    const refType = String(j.referenceType || '').trim().toUpperCase();
    const refId = String(j.referenceId || '').trim();
    if (refType === 'EXPENSE_PAYMENT' && refId) {
      const exp = expenseById.get(refId);
      if (exp?.bankAccountId) ids.add(String(exp.bankAccountId).trim());
    } else if (refType === 'CONTRA_TRANSFER' && refId) {
      const tr = transferById.get(refId);
      if (tr) {
        if (tr.fromAccountId) ids.add(tr.fromAccountId);
        if (tr.toAccountId) ids.add(tr.toAccountId);
      }
    } else if (refType === 'REVERSAL' && refId) {
      const orig = journalById.get(refId);
      if (orig) {
        for (const bid of getJournalBankIds(orig, visited)) {
          ids.add(bid);
        }
      }
    }
    return ids;
  };

  const getJournalCreditorIds = (j: JournalEntry, visited = new Set<string>()): Set<string> => {
    const ids = new Set<string>();
    if (visited.has(j.id)) return ids;
    visited.add(j.id);

    for (const l of j.lines || []) {
      const pId = String(l.partyId || '').trim();
      const pType = String(l.partyType || '').trim().toUpperCase();
      if (pId && (!pType || pType === 'CREDITOR')) {
        ids.add(pId);
      }
    }

    const refType = String(j.referenceType || '').trim().toUpperCase();
    const refId = String(j.referenceId || '').trim();
    if (refType === 'EXPENSE_PAYMENT' && refId) {
      const exp = expenseById.get(refId);
      if (exp?.creditorId) ids.add(String(exp.creditorId).trim());
    } else if (refType === 'TDS_CHALLAN' && refId) {
      const tds = tdsById.get(refId);
      if (tds && String(tds.partyType || '').toUpperCase() === 'CREDITOR' && tds.partyId) {
        ids.add(String(tds.partyId).trim());
      }
    } else if (refType === 'REVERSAL' && refId) {
      const orig = journalById.get(refId);
      if (orig) {
        for (const cid of getJournalCreditorIds(orig, visited)) {
          ids.add(cid);
        }
      }
    }

    if (refId) {
      for (const tds of tdsBySourceKey.get(`${refType}:${refId}`) || []) {
        if (String(tds.partyType || '').toUpperCase() === 'CREDITOR' && tds.partyId) {
          ids.add(String(tds.partyId).trim());
        }
      }
    }
    return ids;
  };

  // Track signed balance in normal orientation (+ means normal balance for the account).
  // When unfiltered, start from COA openingBalance.
  // When filtered by a specific Bank (without Creditor), start from that bank's openingBalance if it maps to this COA.
  // When filtered by a specific Creditor, COA/bank opening balances have no creditor split, so base starts at 0 and rolls forward matching pre-period movements.
  let signedOpening = 0;
  if (!hasCreditorFilter && !hasBankFilter) {
    signedOpening = round2(Number(account.openingBalance || 0));
  } else if (hasBankFilter && !hasCreditorFilter && selectedBank && selectedBank.coaAccountId === account.id) {
    signedOpening = round2(Number(selectedBank.openingBalance || 0));
  }

  let runningSigned = signedOpening;
  let runningInitialized = false;
  const rows: LedgerRow[] = [];
  let totalDebit = 0;
  let totalCredit = 0;

  // Compute movement prior to startDate to roll forward opening balance
  for (const j of posted) {
    const jBankIds = hasBankFilter ? getJournalBankIds(j) : null;
    const jCreditorIds = hasCreditorFilter ? getJournalCreditorIds(j) : null;
    const refTypeUpper = String(j.referenceType || '').trim().toUpperCase();
    const linkedExpenseCreditorId =
      refTypeUpper === 'EXPENSE_PAYMENT' && j.referenceId
        ? String(expenseById.get(j.referenceId)?.creditorId || '').trim()
        : '';

    for (const line of j.lines || []) {
      if (line.accountId !== account.id) continue;

      const resolvedLineBankId = resolveLineBankId(j, line);
      const resolvedBankObj = resolvedLineBankId ? bankById.get(resolvedLineBankId) : undefined;

      if (hasBankFilter) {
        const matchesBank = resolvedLineBankId
          ? resolvedLineBankId === bankFilter
          : Boolean(jBankIds?.has(bankFilter));
        if (!matchesBank) continue;
      }

      if (hasCreditorFilter) {
        const linePartyType = String(line.partyType || '').trim().toUpperCase();
        const linePartyId = String(line.partyId || '').trim();
        let matchesCreditor = false;
        if (linePartyId && (!linePartyType || linePartyType === 'CREDITOR')) {
          matchesCreditor = linePartyId === creditorFilter;
        } else if (linePartyId && linePartyType && linePartyType !== 'CREDITOR') {
          matchesCreditor = Boolean(linkedExpenseCreditorId && linkedExpenseCreditorId === creditorFilter);
        } else {
          matchesCreditor = Boolean(jCreditorIds?.has(creditorFilter));
        }
        if (!matchesCreditor) continue;
      }

      const dr = round2(Number(line.debit || 0));
      const cr = round2(Number(line.credit || 0));
      const delta = debitNormal ? dr - cr : cr - dr;

      if (startDate && j.entryDate < startDate) {
        signedOpening = round2(signedOpening + delta);
        runningSigned = signedOpening;
        continue;
      }
      if (endDate && j.entryDate > endDate) {
        continue;
      }

      if (!runningInitialized) {
        runningSigned = signedOpening;
        runningInitialized = true;
      }
      totalDebit = round2(totalDebit + dr);
      totalCredit = round2(totalCredit + cr);
      const nextSigned = round2(runningSigned + delta);
      runningSigned = nextSigned;
      const orientation: 'Dr' | 'Cr' = debitNormal
        ? nextSigned >= 0 ? 'Dr' : 'Cr'
        : nextSigned >= 0 ? 'Cr' : 'Dr';

      rows.push({
        lineId: line.id,
        journalId: j.id,
        entryNumber: j.entryNumber,
        entryDate: j.entryDate,
        referenceType: j.referenceType || '',
        referenceId: j.referenceId || '',
        referenceNumber: j.referenceNumber || '',
        reversedEntryId: j.reversedEntryId || null,
        narration: line.description || j.narration || '',
        partyName: line.partyName || '',
        projectTitle: line.projectTitle || '',
        bankAccountId: resolvedLineBankId || undefined,
        bankAccountName: resolvedBankObj?.accountName || undefined,
        debit: dr,
        credit: cr,
        runningBalance: Math.abs(nextSigned),
        balanceOrientation: orientation
      });
    }
  }

  const closingSigned = rows.length > 0 ? runningSigned : signedOpening;

  const openingOrientation: 'Dr' | 'Cr' = debitNormal
    ? signedOpening >= 0 ? 'Dr' : 'Cr'
    : signedOpening >= 0 ? 'Cr' : 'Dr';

  const closingOrientation: 'Dr' | 'Cr' = debitNormal
    ? closingSigned >= 0 ? 'Dr' : 'Cr'
    : closingSigned >= 0 ? 'Cr' : 'Dr';

  return {
    account,
    openingBalance: Math.abs(signedOpening),
    openingOrientation,
    rows,
    totalDebit,
    totalCredit,
    closingBalance: Math.abs(closingSigned),
    closingOrientation
  };
}

export interface BankRegisterSourceMaps {
  paymentBankById?: Map<string, string>;
  vendorPaymentBankById?: Map<string, string>;
  expenseBankById?: Map<string, string>;
  vsiPaymentBankById?: Map<string, string>;
  assetPurchaseBankById?: Map<string, string>;
  salesReturnBankById?: Map<string, string>;
  purchaseReturnBankById?: Map<string, string>;
  suspenseTransferBankById?: Map<string, string>;
}

export interface BankRegisterResult {
  bankAccountId: string;
  bankAccount: BankAccount | null;
  accountCount: number;
  openingBalance: number;
  openingOrientation: 'Dr' | 'Cr';
  rows: LedgerRow[];
  totalDebit: number;
  totalCredit: number;
  closingBalance: number;
  closingOrientation: 'Dr' | 'Cr';
}

export function buildBankRegisterLedger(
  selectedBankId: string,
  bankAccounts: BankAccount[],
  journals: JournalEntry[],
  bankTransfers: BankTransfer[] = [],
  sourceBankMaps?: BankRegisterSourceMaps,
  startDate?: string,
  endDate?: string
): BankRegisterResult {
  const cleanSelectedId = String(selectedBankId || '').trim();
  const isAll = cleanSelectedId === 'ALL';
  const allBanks = bankAccounts || [];
  const bankById = new Map<string, BankAccount>(allBanks.map(b => [b.id, b]));
  const targetBank = !isAll && cleanSelectedId ? bankById.get(cleanSelectedId) || null : null;

  if (!isAll && !targetBank) {
    return {
      bankAccountId: cleanSelectedId,
      bankAccount: null,
      accountCount: 0,
      openingBalance: 0,
      openingOrientation: 'Dr',
      rows: [],
      totalDebit: 0,
      totalCredit: 0,
      closingBalance: 0,
      closingOrientation: 'Dr'
    };
  }

  // Only map a COA account to a bank automatically when that COA is uniquely owned by 1 bank register
  const coaCounts = new Map<string, number>();
  const coaFirstBank = new Map<string, string>();
  const bankCoaSet = new Set<string>(['acc-1010', 'acc-1020']);
  for (const b of allBanks) {
    if (b.coaAccountId) {
      bankCoaSet.add(b.coaAccountId);
      coaCounts.set(b.coaAccountId, (coaCounts.get(b.coaAccountId) || 0) + 1);
      if (!coaFirstBank.has(b.coaAccountId)) {
        coaFirstBank.set(b.coaAccountId, b.id);
      }
    }
  }
  const coaToUniqueBankId = new Map<string, string>();
  for (const [coaId, cnt] of coaCounts.entries()) {
    if (cnt === 1 && coaFirstBank.has(coaId)) {
      coaToUniqueBankId.set(coaId, coaFirstBank.get(coaId)!);
    }
  }

  const transferById = new Map<string, BankTransfer>((bankTransfers || []).map(t => [t.id, t]));
  const journalById = new Map<string, JournalEntry>((journals || []).map(j => [j.id, j]));

  const resolveLineBankId = (j: JournalEntry, line: JournalEntry['lines'][number]): string => {
    const explicit = String(line.bankAccountId || '').trim();
    if (explicit) return explicit;

    const refType = String(j.referenceType || '').trim().toUpperCase();
    const refId = String(j.referenceId || '').trim();
    if (refType === 'CUSTOMER_RECEIPT' && refId) {
      const bid = sourceBankMaps?.paymentBankById?.get(refId);
      if (bid) return bid;
    } else if (refType === 'VENDOR_PAYMENT' && refId) {
      const bid = sourceBankMaps?.vendorPaymentBankById?.get(refId);
      if (bid) return bid;
    } else if (refType === 'VENDOR_SALES_RECEIPT' && refId) {
      const bid = sourceBankMaps?.vsiPaymentBankById?.get(refId);
      if (bid) return bid;
    } else if (refType === 'EXPENSE_PAYMENT' && refId) {
      const bid = sourceBankMaps?.expenseBankById?.get(refId);
      if (bid) return bid;
    } else if (refType === 'ASSET_PURCHASE' && refId) {
      const bid = sourceBankMaps?.assetPurchaseBankById?.get(refId);
      if (bid) return bid;
    } else if (refType === 'SALES_RETURN_REFUND' && refId) {
      const bid = sourceBankMaps?.salesReturnBankById?.get(refId);
      if (bid) return bid;
    } else if (refType === 'PURCHASE_RETURN_REFUND' && refId) {
      const bid = sourceBankMaps?.purchaseReturnBankById?.get(refId);
      if (bid) return bid;
    } else if (refType === 'SUSPENSE_TRANSFER' && refId) {
      const bid = sourceBankMaps?.suspenseTransferBankById?.get(refId);
      if (bid) return bid;
    } else if (refType === 'CONTRA_TRANSFER' && refId) {
      const tr = transferById.get(refId);
      if (tr) {
        return Number(line.debit || 0) > 0 ? tr.toAccountId : tr.fromAccountId;
      }
    } else if (refType === 'REVERSAL' && refId) {
      const orig = journalById.get(refId);
      if (orig) {
        const matchOrigLine = (orig.lines || []).find(
          ol =>
            ol.accountId === line.accountId &&
            Math.abs(round2(ol.debit) - round2(line.credit)) < 0.01 &&
            Math.abs(round2(ol.credit) - round2(line.debit)) < 0.01
        );
        if (matchOrigLine) {
          const origBank = resolveLineBankId(orig, matchOrigLine);
          if (origBank) return origBank;
        }
      }
    }

    if (coaToUniqueBankId.has(line.accountId)) {
      return coaToUniqueBankId.get(line.accountId)!;
    }
    return '';
  };

  interface RawMovement {
    lineId: string;
    journalId: string;
    entryNumber: string;
    entryDate: string;
    referenceType: string;
    referenceId: string;
    referenceNumber: string;
    reversedEntryId?: string | null;
    narration: string;
    partyName: string;
    projectTitle: string;
    bankAccountId: string;
    bankAccountName: string;
    debit: number;
    credit: number;
  }

  const movements: RawMovement[] = [];
  const postedContraIds = new Set<string>();
  const posted = (journals || []).filter(j => j.status === 'POSTED' || j.status === 'REVERSED');

  for (const j of posted) {
    if (String(j.referenceType || '').trim().toUpperCase() === 'CONTRA_TRANSFER' && j.referenceId) {
      postedContraIds.add(j.referenceId);
    }
    for (const line of j.lines || []) {
      const resolvedBankId = resolveLineBankId(j, line);
      const lineBank = resolvedBankId ? bankById.get(resolvedBankId) : undefined;
      const isCashBankCoa =
        bankCoaSet.has(line.accountId) ||
        Boolean(lineBank && lineBank.coaAccountId === line.accountId);
      if (!isCashBankCoa) continue;

      if (isAll) {
        const belongsToRegisteredBank = Boolean(resolvedBankId && bankById.has(resolvedBankId));
        if (!belongsToRegisteredBank && !bankCoaSet.has(line.accountId)) continue;
      } else {
        if (!resolvedBankId || resolvedBankId !== targetBank!.id) continue;
      }

      movements.push({
        lineId: line.id,
        journalId: j.id,
        entryNumber: j.entryNumber,
        entryDate: j.entryDate,
        referenceType: j.referenceType || '',
        referenceId: j.referenceId || '',
        referenceNumber: j.referenceNumber || '',
        reversedEntryId: j.reversedEntryId || null,
        narration: line.description || j.narration || '',
        partyName: line.partyName || '',
        projectTitle: line.projectTitle || '',
        bankAccountId: resolvedBankId,
        bankAccountName: lineBank?.accountName || '',
        debit: round2(Number(line.debit || 0)),
        credit: round2(Number(line.credit || 0))
      });
    }
  }

  // Synthesize historical same-COA contra transfers stored in solar_acc_bank_transfers without a posted journal
  for (const tr of bankTransfers || []) {
    if (!tr || postedContraIds.has(tr.id)) continue;
    if (tr.journalEntryId) {
      const linkedJe = journalById.get(tr.journalEntryId);
      if (linkedJe && (linkedJe.status === 'POSTED' || linkedJe.status === 'REVERSED')) {
        continue;
      }
    }
    const amt = round2(Number(tr.amount || 0));
    if (amt <= 0) continue;

    const fromBank = bankById.get(tr.fromAccountId);
    const toBank = bankById.get(tr.toAccountId);
    const fromName = fromBank?.accountName || tr.fromAccountName || tr.fromAccountId;
    const toName = toBank?.accountName || tr.toAccountName || tr.toAccountId;

    if ((isAll && Boolean(fromBank)) || (!isAll && tr.fromAccountId === targetBank!.id)) {
      movements.push({
        lineId: `xfer-out-${tr.id}`,
        journalId: tr.journalEntryId || '',
        entryNumber: tr.transferNumber,
        entryDate: tr.transferDate,
        referenceType: 'CONTRA_TRANSFER',
        referenceId: tr.id,
        referenceNumber: tr.transferNumber,
        reversedEntryId: null,
        narration: `Contra Transfer Out → ${toName}${tr.notes ? ` (${tr.notes})` : ''}`,
        partyName: toName,
        projectTitle: '',
        bankAccountId: tr.fromAccountId,
        bankAccountName: fromName,
        debit: 0,
        credit: amt
      });
    }

    if ((isAll && Boolean(toBank)) || (!isAll && tr.toAccountId === targetBank!.id)) {
      movements.push({
        lineId: `xfer-in-${tr.id}`,
        journalId: tr.journalEntryId || '',
        entryNumber: tr.transferNumber,
        entryDate: tr.transferDate,
        referenceType: 'CONTRA_TRANSFER',
        referenceId: tr.id,
        referenceNumber: tr.transferNumber,
        reversedEntryId: null,
        narration: `Contra Transfer In ← ${fromName}${tr.notes ? ` (${tr.notes})` : ''}`,
        partyName: fromName,
        projectTitle: '',
        bankAccountId: tr.toAccountId,
        bankAccountName: toName,
        debit: amt,
        credit: 0
      });
    }
  }

  movements.sort(
    (a, b) =>
      a.entryDate.localeCompare(b.entryDate) ||
      a.entryNumber.localeCompare(b.entryNumber) ||
      a.lineId.localeCompare(b.lineId)
  );

  let signedOpening = isAll
    ? round2(allBanks.reduce((s, b) => s + Number(b.openingBalance || 0), 0))
    : round2(Number(targetBank!.openingBalance || 0));
  let runningSigned = signedOpening;
  let runningInitialized = false;
  const rows: LedgerRow[] = [];
  let totalDebit = 0;
  let totalCredit = 0;

  for (const m of movements) {
    const delta = round2(m.debit - m.credit);
    if (startDate && m.entryDate < startDate) {
      signedOpening = round2(signedOpening + delta);
      runningSigned = signedOpening;
      continue;
    }
    if (endDate && m.entryDate > endDate) {
      continue;
    }
    if (!runningInitialized) {
      runningSigned = signedOpening;
      runningInitialized = true;
    }
    totalDebit = round2(totalDebit + m.debit);
    totalCredit = round2(totalCredit + m.credit);
    const nextSigned = round2(runningSigned + delta);
    runningSigned = nextSigned;

    rows.push({
      lineId: m.lineId,
      journalId: m.journalId,
      entryNumber: m.entryNumber,
      entryDate: m.entryDate,
      referenceType: m.referenceType,
      referenceId: m.referenceId,
      referenceNumber: m.referenceNumber,
      reversedEntryId: m.reversedEntryId,
      narration: m.narration,
      partyName: m.partyName,
      projectTitle: m.projectTitle,
      bankAccountId: m.bankAccountId,
      bankAccountName: m.bankAccountName,
      debit: m.debit,
      credit: m.credit,
      runningBalance: Math.abs(nextSigned),
      balanceOrientation: nextSigned >= 0 ? 'Dr' : 'Cr'
    });
  }

  const closingSigned = rows.length > 0 ? runningSigned : signedOpening;

  return {
    bankAccountId: isAll ? 'ALL' : targetBank!.id,
    bankAccount: targetBank,
    accountCount: isAll ? allBanks.length : 1,
    openingBalance: Math.abs(signedOpening),
    openingOrientation: signedOpening >= 0 ? 'Dr' : 'Cr',
    rows,
    totalDebit,
    totalCredit,
    closingBalance: Math.abs(closingSigned),
    closingOrientation: closingSigned >= 0 ? 'Dr' : 'Cr'
  };
}

// ========================
// TRIAL BALANCE
// ========================
export interface TrialBalanceRow {
  accountId: string;
  code: string;
  name: string;
  accountType: AccountType;
  subType: string;
  openingSigned: number;
  periodDebit: number;
  periodCredit: number;
  closingDebit: number;
  closingCredit: number;
}

export interface TrialBalanceResult {
  rows: TrialBalanceRow[];
  totalDebit: number;
  totalCredit: number;
  difference: number;
  isBalanced: boolean;
}

export function buildTrialBalance(
  accounts: ChartAccount[],
  journals: JournalEntry[],
  asOfDate?: string,
  masterOptions?: FinanceMasterOption[]
): TrialBalanceResult {
  const posted = getPostedJournals(journals).filter(j => !asOfDate || j.entryDate <= asOfDate);

  const movMap = new Map<string, { dr: number; cr: number }>();
  for (const j of posted) {
    for (const line of j.lines || []) {
      const prev = movMap.get(line.accountId) || { dr: 0, cr: 0 };
      prev.dr = round2(prev.dr + Number(line.debit || 0));
      prev.cr = round2(prev.cr + Number(line.credit || 0));
      movMap.set(line.accountId, prev);
    }
  }

  const rows: TrialBalanceRow[] = [];
  let totalDebit = 0;
  let totalCredit = 0;

  for (const acc of (accounts || []).slice().sort((a, b) => a.code.localeCompare(b.code))) {
    const mov = movMap.get(acc.id) || { dr: 0, cr: 0 };
    const ob = round2(Number(acc.openingBalance || 0));
    const debitNormal = isDebitNormalAccount(acc.accountType, masterOptions);

    // Express everything as signed debit (+) / credit (-)
    const obNet = debitNormal ? ob : -ob;
    const net = round2(obNet + mov.dr - mov.cr);

    if (Math.abs(net) < 0.005 && mov.dr === 0 && mov.cr === 0 && ob === 0) {
      continue;
    }

    const closingDebit = net > 0 ? round2(net) : 0;
    const closingCredit = net < 0 ? round2(Math.abs(net)) : 0;

    totalDebit = round2(totalDebit + closingDebit);
    totalCredit = round2(totalCredit + closingCredit);

    rows.push({
      accountId: acc.id,
      code: acc.code,
      name: acc.name,
      accountType: acc.accountType,
      subType: acc.subType,
      openingSigned: obNet,
      periodDebit: mov.dr,
      periodCredit: mov.cr,
      closingDebit,
      closingCredit
    });
  }

  const difference = round2(Math.abs(totalDebit - totalCredit));
  return {
    rows,
    totalDebit,
    totalCredit,
    difference,
    isBalanced: difference < 0.05
  };
}

// ========================
// PROFIT & LOSS STATEMENT
// ========================
export interface StatementLine {
  accountId: string;
  code: string;
  name: string;
  subType: string;
  amount: number;
}

export interface ProfitAndLossResult {
  revenueLines: StatementLine[];
  cogsLines: StatementLine[];
  operatingExpenseLines: StatementLine[];
  depreciationLines: StatementLine[];
  totalRevenue: number;
  totalCogs: number;
  grossProfit: number;
  grossMarginPercent: number;
  totalOperatingExpenses: number;
  totalDepreciation: number;
  totalExpenses: number;
  netProfit: number;
  netMarginPercent: number;
}

export function buildProfitAndLoss(
  accounts: ChartAccount[],
  journals: JournalEntry[],
  startDate?: string,
  endDate?: string,
  masterOptions?: FinanceMasterOption[]
): ProfitAndLossResult {
  const posted = getPostedJournals(journals).filter(
    j => (!startDate || j.entryDate >= startDate) && (!endDate || j.entryDate <= endDate)
  );

  const movMap = new Map<string, { dr: number; cr: number }>();
  for (const j of posted) {
    for (const line of j.lines || []) {
      const prev = movMap.get(line.accountId) || { dr: 0, cr: 0 };
      prev.dr = round2(prev.dr + Number(line.debit || 0));
      prev.cr = round2(prev.cr + Number(line.credit || 0));
      movMap.set(line.accountId, prev);
    }
  }

  const revenueLines: StatementLine[] = [];
  const cogsLines: StatementLine[] = [];
  const operatingExpenseLines: StatementLine[] = [];
  const depreciationLines: StatementLine[] = [];

  for (const acc of (accounts || []).slice().sort((a, b) => a.code.localeCompare(b.code))) {
    const cls = resolveAccountTypeClassification(acc.accountType, masterOptions);
    if (cls.baseGroup !== 'REVENUE' && cls.baseGroup !== 'EXPENSE') continue;
    const mov = movMap.get(acc.id) || { dr: 0, cr: 0 };
    const ob = !startDate ? Number(acc.openingBalance || 0) : 0;

    if (cls.baseGroup === 'REVENUE') {
      const amount = round2(ob + mov.cr - mov.dr);
      if (Math.abs(amount) >= 0.01) {
        revenueLines.push({ accountId: acc.id, code: acc.code, name: acc.name, subType: acc.subType, amount });
      }
    } else {
      const amount = round2(ob + mov.dr - mov.cr);
      if (Math.abs(amount) >= 0.01) {
        const sub = (acc.subType || '').toLowerCase();
        if (sub.includes('cogs') || sub.includes('direct') || acc.code.startsWith('500')) {
          cogsLines.push({ accountId: acc.id, code: acc.code, name: acc.name, subType: acc.subType, amount });
        } else if (sub.includes('depreciation') || acc.name.toLowerCase().includes('depreciation')) {
          depreciationLines.push({ accountId: acc.id, code: acc.code, name: acc.name, subType: acc.subType, amount });
        } else {
          operatingExpenseLines.push({ accountId: acc.id, code: acc.code, name: acc.name, subType: acc.subType, amount });
        }
      }
    }
  }

  const totalRevenue = round2(revenueLines.reduce((s, r) => s + r.amount, 0));
  const totalCogs = round2(cogsLines.reduce((s, r) => s + r.amount, 0));
  const grossProfit = round2(totalRevenue - totalCogs);
  const grossMarginPercent = totalRevenue > 0 ? round2((grossProfit / totalRevenue) * 100) : 0;
  const totalOperatingExpenses = round2(operatingExpenseLines.reduce((s, r) => s + r.amount, 0));
  const totalDepreciation = round2(depreciationLines.reduce((s, r) => s + r.amount, 0));
  const totalExpenses = round2(totalCogs + totalOperatingExpenses + totalDepreciation);
  const netProfit = round2(totalRevenue - totalExpenses);
  const netMarginPercent = totalRevenue > 0 ? round2((netProfit / totalRevenue) * 100) : 0;

  return {
    revenueLines,
    cogsLines,
    operatingExpenseLines,
    depreciationLines,
    totalRevenue,
    totalCogs,
    grossProfit,
    grossMarginPercent,
    totalOperatingExpenses,
    totalDepreciation,
    totalExpenses,
    netProfit,
    netMarginPercent
  };
}

// ========================
// BALANCE SHEET
// ========================
export interface BalanceSheetResult {
  assetLines: StatementLine[];
  liabilityLines: StatementLine[];
  equityLines: StatementLine[];
  currentPeriodNetProfit: number;
  totalAssets: number;
  totalLiabilities: number;
  totalEquity: number;
  totalLiabilitiesAndEquity: number;
  difference: number;
  isBalanced: boolean;
}

export function buildBalanceSheet(
  accounts: ChartAccount[],
  journals: JournalEntry[],
  asOfDate?: string,
  masterOptions?: FinanceMasterOption[]
): BalanceSheetResult {
  const tb = buildTrialBalance(accounts, journals, asOfDate, masterOptions);
  const pnl = buildProfitAndLoss(accounts, journals, undefined, asOfDate, masterOptions);

  const tbMap = new Map(tb.rows.map(r => [r.accountId, r]));
  const assetLines: StatementLine[] = [];
  const liabilityLines: StatementLine[] = [];
  const equityLines: StatementLine[] = [];

  for (const acc of (accounts || []).slice().sort((a, b) => a.code.localeCompare(b.code))) {
    const row = tbMap.get(acc.id);
    if (!row) continue;

    const cls = resolveAccountTypeClassification(acc.accountType, masterOptions);
    if (cls.baseGroup === 'ASSET') {
      const amount = round2(row.closingDebit - row.closingCredit);
      if (Math.abs(amount) >= 0.01) {
        assetLines.push({ accountId: acc.id, code: acc.code, name: acc.name, subType: acc.subType, amount });
      }
    } else if (cls.baseGroup === 'LIABILITY') {
      const amount = round2(row.closingCredit - row.closingDebit);
      if (Math.abs(amount) >= 0.01) {
        liabilityLines.push({ accountId: acc.id, code: acc.code, name: acc.name, subType: acc.subType, amount });
      }
    } else if (cls.baseGroup === 'EQUITY') {
      const amount = round2(row.closingCredit - row.closingDebit);
      if (Math.abs(amount) >= 0.01) {
        equityLines.push({ accountId: acc.id, code: acc.code, name: acc.name, subType: acc.subType, amount });
      }
    }
  }

  // Note: If Trial Balance includes unbalanced opening balances (e.g., initial Cash/Bank before contra Equity opening balance),
  // keep track transparently via difference.
  const totalAssets = round2(assetLines.reduce((s, r) => s + r.amount, 0));
  const totalLiabilities = round2(liabilityLines.reduce((s, r) => s + r.amount, 0));
  const baseEquity = round2(equityLines.reduce((s, r) => s + r.amount, 0));
  const totalEquity = round2(baseEquity + pnl.netProfit);
  const totalLiabilitiesAndEquity = round2(totalLiabilities + totalEquity);
  const difference = round2(totalAssets - totalLiabilitiesAndEquity);

  return {
    assetLines,
    liabilityLines,
    equityLines,
    currentPeriodNetProfit: pnl.netProfit,
    totalAssets,
    totalLiabilities,
    totalEquity,
    totalLiabilitiesAndEquity,
    difference,
    isBalanced: Math.abs(difference) < 0.05
  };
}

// ========================
// CASH FLOW STATEMENT (Direct Ledger Method)
// ========================
export interface CashFlowResult {
  operatingInflows: number;
  operatingOutflows: number;
  netOperatingCashFlow: number;
  investingInflows: number;
  investingOutflows: number;
  netInvestingCashFlow: number;
  financingInflows: number;
  financingOutflows: number;
  netFinancingCashFlow: number;
  netCashChange: number;
  openingCashBalance: number;
  closingCashBalance: number;
  monthlyTrend: { month: string; label: string; inflow: number; outflow: number; net: number }[];
}

export function buildCashFlowStatement(
  accounts: ChartAccount[],
  bankAccounts: BankAccount[],
  journals: JournalEntry[],
  startDate?: string,
  endDate?: string,
  masterOptions?: FinanceMasterOption[]
): CashFlowResult {
  const accById = new Map((accounts || []).map(a => [a.id, a]));
  const cashCoaIds = new Set<string>(
    (accounts || [])
      .filter(a => {
        const cls = resolveAccountTypeClassification(a.accountType, masterOptions);
        if (cls.baseGroup !== 'ASSET') return false;
        const sub = (a.subType || '').toLowerCase();
        return sub.includes('cash') || sub.includes('bank') || a.code === '1010' || a.code === '1020';
      })
      .map(a => a.id)
  );
  (bankAccounts || []).forEach(b => {
    if (!b.coaAccountId) return;
    const regBehavior = resolveRegisterTypeBehavior(b.accountType, masterOptions);
    if (regBehavior === 'OVERDRAFT') return;
    const linkedCoa = accById.get(b.coaAccountId);
    if (linkedCoa && resolveAccountTypeClassification(linkedCoa.accountType, masterOptions).baseGroup !== 'ASSET') {
      return;
    }
    cashCoaIds.add(b.coaAccountId);
  });

  const posted = getPostedJournals(journals);

  // Opening cash balance: CoA opening balances + movements before startDate
  let openingCashBalance = (accounts || [])
    .filter(a => cashCoaIds.has(a.id))
    .reduce((s, a) => s + Number(a.openingBalance || 0), 0);

  let operatingInflows = 0;
  let operatingOutflows = 0;
  let investingInflows = 0;
  let investingOutflows = 0;
  let financingInflows = 0;
  let financingOutflows = 0;

  const monthlyMap = new Map<string, { inflow: number; outflow: number }>();

  for (const j of posted) {
    const cashLines = (j.lines || []).filter(l => cashCoaIds.has(l.accountId));
    if (cashLines.length === 0) continue;

    const cashDelta = cashLines.reduce((s, l) => s + Number(l.debit || 0) - Number(l.credit || 0), 0);

    if (startDate && j.entryDate < startDate) {
      openingCashBalance = round2(openingCashBalance + cashDelta);
      continue;
    }
    if (endDate && j.entryDate > endDate) {
      continue;
    }

    // Check if contra transfer (only cash/bank accounts involved)
    const nonCashLines = (j.lines || []).filter(l => !cashCoaIds.has(l.accountId));
    if (nonCashLines.length === 0) {
      // Internal contra transfer doesn't change total cash balance
      continue;
    }

    // Classify cash impact by counterpart accounts
    const hasFixedAssetCounterpart = nonCashLines.some(l => {
      const a = accById.get(l.accountId);
      return a && resolveAccountTypeClassification(a.accountType, masterOptions).baseGroup === 'ASSET' && a.subType.toLowerCase().includes('fixed');
    });
    const hasEquityOrLoanCounterpart = nonCashLines.some(l => {
      const a = accById.get(l.accountId);
      if (!a) return false;
      const cls = resolveAccountTypeClassification(a.accountType, masterOptions);
      const sub = (a.subType || '').toLowerCase();
      return (
        cls.baseGroup === 'EQUITY' ||
        sub.includes('loan') ||
        sub.includes('borrowing') ||
        isOverdraftName(a.name)
      );
    });

    const absAmt = Math.abs(round2(cashDelta));
    if (hasFixedAssetCounterpart) {
      if (cashDelta >= 0) investingInflows = round2(investingInflows + absAmt);
      else investingOutflows = round2(investingOutflows + absAmt);
    } else if (hasEquityOrLoanCounterpart) {
      if (cashDelta >= 0) financingInflows = round2(financingInflows + absAmt);
      else financingOutflows = round2(financingOutflows + absAmt);
    } else {
      if (cashDelta >= 0) operatingInflows = round2(operatingInflows + absAmt);
      else operatingOutflows = round2(operatingOutflows + absAmt);
    }

    const monthKey = (j.entryDate || '').slice(0, 7);
    if (monthKey) {
      const m = monthlyMap.get(monthKey) || { inflow: 0, outflow: 0 };
      if (cashDelta >= 0) m.inflow = round2(m.inflow + absAmt);
      else m.outflow = round2(m.outflow + absAmt);
      monthlyMap.set(monthKey, m);
    }
  }

  const netOperatingCashFlow = round2(operatingInflows - operatingOutflows);
  const netInvestingCashFlow = round2(investingInflows - investingOutflows);
  const netFinancingCashFlow = round2(financingInflows - financingOutflows);
  const netCashChange = round2(netOperatingCashFlow + netInvestingCashFlow + netFinancingCashFlow);
  const closingCashBalance = round2(openingCashBalance + netCashChange);

  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthlyTrend = Array.from(monthlyMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-12)
    .map(([month, val]) => {
      const [y, m] = month.split('-');
      const idx = Math.max(0, Math.min(11, Number(m) - 1));
      return {
        month,
        label: `${monthNames[idx]} ${y.slice(2)}`,
        inflow: val.inflow,
        outflow: val.outflow,
        net: round2(val.inflow - val.outflow)
      };
    });

  return {
    operatingInflows,
    operatingOutflows,
    netOperatingCashFlow,
    investingInflows,
    investingOutflows,
    netInvestingCashFlow,
    financingInflows,
    financingOutflows,
    netFinancingCashFlow,
    netCashChange,
    openingCashBalance: round2(openingCashBalance),
    closingCashBalance,
    monthlyTrend
  };
}

// ========================
// AGEING REPORTS
// ========================
export interface AgeingPartyRow {
  partyName: string;
  partyType: 'CUSTOMER' | 'VENDOR';
  docCount: number;
  current: number;
  days1_30: number;
  days31_60: number;
  days61_90: number;
  days90Plus: number;
  totalOutstanding: number;
}

const daysBetween = (dueDateStr: string, asOfDateStr: string): number => {
  const d1 = new Date(`${dueDateStr.slice(0, 10)}T00:00:00Z`).getTime();
  const d2 = new Date(`${asOfDateStr.slice(0, 10)}T00:00:00Z`).getTime();
  if (Number.isNaN(d1) || Number.isNaN(d2)) return 0;
  return Math.floor((d2 - d1) / (1000 * 60 * 60 * 24));
};

export function buildReceivablesAgeing(
  salesInvoices: SalesInvoice[],
  vendorSalesInvoices: VendorSalesInvoice[],
  payments: PaymentRecord[],
  asOfDate = new Date().toISOString().slice(0, 10)
): { rows: AgeingPartyRow[]; totals: Omit<AgeingPartyRow, 'partyName' | 'partyType'> } {
  const map = new Map<string, AgeingPartyRow>();

  const addBucket = (partyName: string, partyType: 'CUSTOMER' | 'VENDOR', dueDate: string, amount: number) => {
    if (amount <= 0.01) return;
    const key = `${partyType}:${partyName}`;
    const existing = map.get(key) || {
      partyName,
      partyType,
      docCount: 0,
      current: 0,
      days1_30: 0,
      days31_60: 0,
      days61_90: 0,
      days90Plus: 0,
      totalOutstanding: 0
    };
    const overdue = daysBetween(dueDate || asOfDate, asOfDate);
    if (overdue <= 0) existing.current = round2(existing.current + amount);
    else if (overdue <= 30) existing.days1_30 = round2(existing.days1_30 + amount);
    else if (overdue <= 60) existing.days31_60 = round2(existing.days31_60 + amount);
    else if (overdue <= 90) existing.days61_90 = round2(existing.days61_90 + amount);
    else existing.days90Plus = round2(existing.days90Plus + amount);

    existing.docCount += 1;
    existing.totalOutstanding = round2(existing.totalOutstanding + amount);
    map.set(key, existing);
  };

  // Compute linked paid amounts for customer invoices when paidAmount is not stored directly
  const paidByInv = new Map<string, number>();
  for (const p of payments || []) {
    if (p.status === 'PAID' && p.invoiceId) {
      paidByInv.set(p.invoiceId, round2((paidByInv.get(p.invoiceId) || 0) + Number(p.amount || 0)));
    }
  }

  for (const inv of salesInvoices || []) {
    if (inv.status === 'CANCELLED' || inv.status === 'DRAFT' || inv.status === 'PAID') continue;
    const paid = Number(inv.paidAmount ?? paidByInv.get(inv.id) ?? 0);
    const returned = Number(inv.returnedAmount || 0);
    const refunded = Number(inv.refundedAmount || 0);
    const netPaid = Math.max(0, round2(paid - refunded));
    const bal =
      inv.balanceAmount != null
        ? Number(inv.balanceAmount)
        : Math.max(0, round2(Number(inv.totalAmount || 0) - returned - netPaid));
    if (bal > 0.01) {
      addBucket(inv.customerName || 'Customer', 'CUSTOMER', inv.dueDate || inv.invoiceDate, bal);
    }
  }

  // Also include pending/overdue milestone payment records without linked invoice
  for (const p of payments || []) {
    if (!p.invoiceId && (p.status === 'PENDING' || p.status === 'OVERDUE' || p.status === 'PARTIAL')) {
      addBucket(p.customerName || 'Customer', 'CUSTOMER', p.dueDate, Number(p.amount || 0));
    }
  }

  for (const vsi of vendorSalesInvoices || []) {
    if (vsi.status === 'DRAFT' || vsi.status === 'PAID') continue;
    const netPaid = Math.max(0, round2(Number(vsi.paidAmount || 0) - Number(vsi.refundedAmount || 0)));
    const bal = Number(
      vsi.balanceAmount ??
        Math.max(0, round2(Number(vsi.totalAmount || 0) - Number(vsi.returnedAmount || 0) - netPaid))
    );
    if (bal > 0.01) {
      addBucket(vsi.vendorName || 'Vendor', 'VENDOR', vsi.dueDate || vsi.invoiceDate, bal);
    }
  }

  const rows = Array.from(map.values()).sort((a, b) => b.totalOutstanding - a.totalOutstanding);
  const totals = rows.reduce(
    (acc, r) => ({
      docCount: acc.docCount + r.docCount,
      current: round2(acc.current + r.current),
      days1_30: round2(acc.days1_30 + r.days1_30),
      days31_60: round2(acc.days31_60 + r.days31_60),
      days61_90: round2(acc.days61_90 + r.days61_90),
      days90Plus: round2(acc.days90Plus + r.days90Plus),
      totalOutstanding: round2(acc.totalOutstanding + r.totalOutstanding)
    }),
    { docCount: 0, current: 0, days1_30: 0, days31_60: 0, days61_90: 0, days90Plus: 0, totalOutstanding: 0 }
  );
  return { rows, totals };
}

export function buildPayablesAgeing(
  vendorBills: VendorBill[],
  purchaseOrders: PurchaseOrder[],
  asOfDate = new Date().toISOString().slice(0, 10)
): { rows: AgeingPartyRow[]; totals: Omit<AgeingPartyRow, 'partyName' | 'partyType'> } {
  const map = new Map<string, AgeingPartyRow>();
  const billedPoIds = new Set((vendorBills || []).map(b => b.poId).filter(Boolean) as string[]);

  const addBucket = (vendorName: string, dueDate: string, amount: number) => {
    if (amount <= 0.01) return;
    const existing = map.get(vendorName) || {
      partyName: vendorName,
      partyType: 'VENDOR' as const,
      docCount: 0,
      current: 0,
      days1_30: 0,
      days31_60: 0,
      days61_90: 0,
      days90Plus: 0,
      totalOutstanding: 0
    };
    const overdue = daysBetween(dueDate || asOfDate, asOfDate);
    if (overdue <= 0) existing.current = round2(existing.current + amount);
    else if (overdue <= 30) existing.days1_30 = round2(existing.days1_30 + amount);
    else if (overdue <= 60) existing.days31_60 = round2(existing.days31_60 + amount);
    else if (overdue <= 90) existing.days61_90 = round2(existing.days61_90 + amount);
    else existing.days90Plus = round2(existing.days90Plus + amount);

    existing.docCount += 1;
    existing.totalOutstanding = round2(existing.totalOutstanding + amount);
    map.set(vendorName, existing);
  };

  for (const bill of vendorBills || []) {
    if (bill.status === 'DRAFT' || bill.status === 'PAID') continue;
    const netPaid = Math.max(0, round2(Number(bill.paidAmount || 0) - Number(bill.refundedAmount || 0)));
    const bal = Number(
      bill.balanceAmount ??
        Math.max(0, round2(Number(bill.totalAmount || 0) - Number(bill.returnedAmount || 0) - netPaid))
    );
    addBucket(bill.vendorName || 'Vendor', bill.dueDate || bill.billDate, bal);
  }

  // Include unbilled received POs as accrued payables only if not yet converted to a vendor bill
  for (const po of purchaseOrders || []) {
    if (billedPoIds.has(po.id)) continue;
    if ((po.status === 'RECEIVED' || po.status === 'PARTIALLY_RECEIVED') && po.paymentStatus !== 'PAID') {
      const netPaid = Math.max(0, round2(Number(po.paidAmount || 0) - Number(po.refundedAmount || 0)));
      const bal =
        po.balanceAmount != null
          ? Number(po.balanceAmount)
          : Math.max(0, round2(Number(po.totalAmount || 0) - Number(po.returnedAmount || 0) - netPaid));
      addBucket(po.vendorName || 'Vendor', po.paymentDueDate || po.purchaseDate, bal);
    }
  }

  const rows = Array.from(map.values()).sort((a, b) => b.totalOutstanding - a.totalOutstanding);
  const totals = rows.reduce(
    (acc, r) => ({
      docCount: acc.docCount + r.docCount,
      current: round2(acc.current + r.current),
      days1_30: round2(acc.days1_30 + r.days1_30),
      days31_60: round2(acc.days31_60 + r.days31_60),
      days61_90: round2(acc.days61_90 + r.days61_90),
      days90Plus: round2(acc.days90Plus + r.days90Plus),
      totalOutstanding: round2(acc.totalOutstanding + r.totalOutstanding)
    }),
    { docCount: 0, current: 0, days1_30: 0, days31_60: 0, days61_90: 0, days90Plus: 0, totalOutstanding: 0 }
  );
  return { rows, totals };
}

// ========================
// GST & TAX SUMMARY
// ========================
export interface GstSummaryResult {
  grossOutputTaxable: number;
  grossOutputTotalTax: number;
  salesReturnTaxable: number;
  salesReturnCgst: number;
  salesReturnSgst: number;
  salesReturnIgst: number;
  salesReturnTotalTax: number;
  outputTaxable: number;
  outputCgst: number;
  outputSgst: number;
  outputIgst: number;
  outputTotalTax: number;
  grossInputTaxable: number;
  grossInputTotalItc: number;
  purchaseReturnTaxable: number;
  purchaseReturnCgst: number;
  purchaseReturnSgst: number;
  purchaseReturnIgst: number;
  purchaseReturnTotalTax: number;
  inputTaxable: number;
  inputCgst: number;
  inputSgst: number;
  inputIgst: number;
  inputTotalItc: number;
  netPayable: number;
  itcCarryForward: number;
  b2bInvoicesCount: number;
  b2cInvoicesCount: number;
  einvoiceGeneratedCount: number;
  einvoicePendingCount: number;
}

export function buildGstSummary(
  salesInvoices: SalesInvoice[],
  vendorSalesInvoices: VendorSalesInvoice[],
  vendorBills: VendorBill[],
  expenses: ExpenseRecord[],
  salesReturns: SalesReturn[] = [],
  purchaseReturns: PurchaseReturn[] = []
): GstSummaryResult {
  let grossOutputTaxable = 0;
  let grossOutputCgst = 0;
  let grossOutputSgst = 0;
  let grossOutputIgst = 0;
  let b2bInvoicesCount = 0;
  let b2cInvoicesCount = 0;
  let einvoiceGeneratedCount = 0;
  let einvoicePendingCount = 0;

  for (const inv of salesInvoices || []) {
    if (inv.status === 'CANCELLED' || inv.status === 'DRAFT') continue;
    grossOutputTaxable = round2(grossOutputTaxable + Number(inv.subtotal || 0));
    const tax = Number(inv.taxAmount || 0);
    const cgst = inv.cgstAmount != null ? Number(inv.cgstAmount) : round2(tax / 2);
    const sgst = inv.sgstAmount != null ? Number(inv.sgstAmount) : round2(tax - cgst);
    const igst = Number(inv.igstAmount || 0);
    grossOutputCgst = round2(grossOutputCgst + cgst);
    grossOutputSgst = round2(grossOutputSgst + sgst);
    grossOutputIgst = round2(grossOutputIgst + igst);

    if ((inv.customerGst || '').trim().length >= 10) {
      b2bInvoicesCount++;
      if (inv.einvoiceStatus === 'GENERATED' && inv.einvoiceIrn) einvoiceGeneratedCount++;
      else einvoicePendingCount++;
    } else {
      b2cInvoicesCount++;
    }
  }

  for (const vsi of vendorSalesInvoices || []) {
    if (vsi.status === 'DRAFT') continue;
    grossOutputTaxable = round2(grossOutputTaxable + Number(vsi.subtotal || 0));
    grossOutputCgst = round2(grossOutputCgst + Number(vsi.cgstAmount || 0));
    grossOutputSgst = round2(grossOutputSgst + Number(vsi.sgstAmount || 0));
    grossOutputIgst = round2(grossOutputIgst + Number(vsi.igstAmount || 0));
    if ((vsi.vendorGst || '').trim().length >= 10) b2bInvoicesCount++;
    else b2cInvoicesCount++;
  }

  let salesReturnTaxable = 0;
  let salesReturnCgst = 0;
  let salesReturnSgst = 0;
  let salesReturnIgst = 0;

  for (const sr of salesReturns || []) {
    if (sr.status === 'REVERSED' || sr.status === 'CANCELLED') continue;
    salesReturnTaxable = round2(salesReturnTaxable + Number(sr.subtotal || 0));
    const cgst = Number(sr.cgstAmount || 0);
    const sgst = Number(sr.sgstAmount || 0);
    const igst = Number(sr.igstAmount || 0);
    if (cgst + sgst + igst > 0) {
      salesReturnCgst = round2(salesReturnCgst + cgst);
      salesReturnSgst = round2(salesReturnSgst + sgst);
      salesReturnIgst = round2(salesReturnIgst + igst);
    } else if (Number(sr.taxAmount || 0) > 0) {
      const half = round2(Number(sr.taxAmount) / 2);
      salesReturnCgst = round2(salesReturnCgst + half);
      salesReturnSgst = round2(salesReturnSgst + round2(Number(sr.taxAmount) - half));
    }
  }

  let grossInputTaxable = 0;
  let grossInputCgst = 0;
  let grossInputSgst = 0;
  let grossInputIgst = 0;

  const billMap = new Map((vendorBills || []).map(b => [b.id, b]));

  for (const bill of vendorBills || []) {
    if (bill.status === 'DRAFT' || !bill.itcEligible) continue;
    grossInputTaxable = round2(grossInputTaxable + Number(bill.subtotal || 0));
    const cgst = Number(bill.cgstAmount || 0);
    const sgst = Number(bill.sgstAmount || 0);
    const igst = Number(bill.igstAmount || 0);
    if (cgst + sgst + igst > 0) {
      grossInputCgst = round2(grossInputCgst + cgst);
      grossInputSgst = round2(grossInputSgst + sgst);
      grossInputIgst = round2(grossInputIgst + igst);
    } else if (Number(bill.gstAmount || 0) > 0) {
      const half = round2(Number(bill.gstAmount) / 2);
      grossInputCgst = round2(grossInputCgst + half);
      grossInputSgst = round2(grossInputSgst + round2(Number(bill.gstAmount) - half));
    }
  }

  for (const exp of expenses || []) {
    if (exp.status === 'REJECTED' || exp.status === 'DRAFT') continue;
    if (exp.itcEligible && Number(exp.gstAmount || 0) > 0) {
      const g = Number(exp.gstAmount || 0);
      const half = round2(g / 2);
      grossInputCgst = round2(grossInputCgst + half);
      grossInputSgst = round2(grossInputSgst + round2(g - half));
      grossInputTaxable = round2(grossInputTaxable + Math.max(0, Number(exp.amount || 0) - g));
    }
  }

  let purchaseReturnTaxable = 0;
  let purchaseReturnCgst = 0;
  let purchaseReturnSgst = 0;
  let purchaseReturnIgst = 0;

  for (const pr of purchaseReturns || []) {
    if (pr.status === 'REVERSED' || pr.status === 'CANCELLED') continue;
    const linkedBill = pr.vendorBillId ? billMap.get(pr.vendorBillId) : undefined;
    if (linkedBill && linkedBill.itcEligible === false) continue;

    purchaseReturnTaxable = round2(purchaseReturnTaxable + Number(pr.subtotal || 0));
    const cgst = Number(pr.cgstAmount || 0);
    const sgst = Number(pr.sgstAmount || 0);
    const igst = Number(pr.igstAmount || 0);
    if (cgst + sgst + igst > 0) {
      purchaseReturnCgst = round2(purchaseReturnCgst + cgst);
      purchaseReturnSgst = round2(purchaseReturnSgst + sgst);
      purchaseReturnIgst = round2(purchaseReturnIgst + igst);
    } else if (Number(pr.taxAmount || 0) > 0) {
      const half = round2(Number(pr.taxAmount) / 2);
      purchaseReturnCgst = round2(purchaseReturnCgst + half);
      purchaseReturnSgst = round2(purchaseReturnSgst + round2(Number(pr.taxAmount) - half));
    }
  }

  const grossOutputTotalTax = round2(grossOutputCgst + grossOutputSgst + grossOutputIgst);
  const salesReturnTotalTax = round2(salesReturnCgst + salesReturnSgst + salesReturnIgst);
  const outputTaxable = round2(grossOutputTaxable - salesReturnTaxable);
  const outputCgst = round2(grossOutputCgst - salesReturnCgst);
  const outputSgst = round2(grossOutputSgst - salesReturnSgst);
  const outputIgst = round2(grossOutputIgst - salesReturnIgst);
  const outputTotalTax = round2(outputCgst + outputSgst + outputIgst);

  const grossInputTotalItc = round2(grossInputCgst + grossInputSgst + grossInputIgst);
  const purchaseReturnTotalTax = round2(purchaseReturnCgst + purchaseReturnSgst + purchaseReturnIgst);
  const inputTaxable = round2(grossInputTaxable - purchaseReturnTaxable);
  const inputCgst = round2(grossInputCgst - purchaseReturnCgst);
  const inputSgst = round2(grossInputSgst - purchaseReturnSgst);
  const inputIgst = round2(grossInputIgst - purchaseReturnIgst);
  const inputTotalItc = round2(inputCgst + inputSgst + inputIgst);

  const diff = round2(outputTotalTax - inputTotalItc);

  return {
    grossOutputTaxable,
    grossOutputTotalTax,
    salesReturnTaxable,
    salesReturnCgst,
    salesReturnSgst,
    salesReturnIgst,
    salesReturnTotalTax,
    outputTaxable,
    outputCgst,
    outputSgst,
    outputIgst,
    outputTotalTax,
    grossInputTaxable,
    grossInputTotalItc,
    purchaseReturnTaxable,
    purchaseReturnCgst,
    purchaseReturnSgst,
    purchaseReturnIgst,
    purchaseReturnTotalTax,
    inputTaxable,
    inputCgst,
    inputSgst,
    inputIgst,
    inputTotalItc,
    netPayable: diff > 0 ? diff : 0,
    itcCarryForward: diff < 0 ? Math.abs(diff) : 0,
    b2bInvoicesCount,
    b2cInvoicesCount,
    einvoiceGeneratedCount,
    einvoicePendingCount
  };
}

// ========================
// BUDGETS & FORECASTING
// ========================
export interface BudgetAnalysisRow {
  budget: BudgetRecord;
  actualSpend: number;
  variance: number;
  utilizationPercent: number;
  projectedSpend: number;
  statusFlag: 'UNDER_BUDGET' | 'NEAR_LIMIT' | 'OVER_BUDGET';
}

export function buildBudgetAnalysis(
  budgets: BudgetRecord[],
  expenses: ExpenseRecord[],
  vendorBills: VendorBill[],
  journals: JournalEntry[]
): BudgetAnalysisRow[] {
  const monthProgress = Math.max(1, new Date().getMonth() + 1); // 1..12 run-rate factor
  const posted = getPostedJournals(journals);

  return (budgets || []).map(b => {
    let actual = 0;

    if (b.accountId) {
      for (const j of posted) {
        for (const l of j.lines || []) {
          if (l.accountId === b.accountId && (!b.projectId || l.projectId === b.projectId)) {
            actual = round2(actual + Number(l.debit || 0) - Number(l.credit || 0));
          }
        }
      }
    }

    // Also incorporate project / category bills & approved expenses if no CoA ledger movement captured
    if (actual === 0) {
      for (const bill of vendorBills || []) {
        if (bill.status === 'DRAFT') continue;
        const matchProj = b.projectId && bill.projectId === b.projectId;
        const matchCat = b.category && bill.category.toLowerCase() === b.category.toLowerCase();
        if (matchProj || (!b.projectId && matchCat)) {
          actual = round2(actual + Number(bill.subtotal || bill.totalAmount || 0));
        }
      }
      for (const exp of expenses || []) {
        if (exp.status === 'REJECTED' || exp.status === 'DRAFT') continue;
        const matchProj = b.projectId && exp.projectId === b.projectId;
        const matchCat = b.category && exp.category.toLowerCase() === b.category.toLowerCase();
        if (matchProj || (!b.projectId && matchCat)) {
          actual = round2(actual + Number(exp.amount || 0));
        }
      }
    }

    const allocated = Number(b.allocatedAmount || 0);
    const variance = round2(allocated - actual);
    const utilizationPercent = allocated > 0 ? round2((actual / allocated) * 100) : 0;
    const monthsRemaining = b.periodType === 'MONTHLY' ? 1 : b.periodType === 'QUARTERLY' ? 3 : 12;
    const elapsed = Math.min(monthsRemaining, Math.max(1, monthProgress % (monthsRemaining + 1) || 1));
    const projectedSpend = round2((actual / elapsed) * monthsRemaining);

    let statusFlag: 'UNDER_BUDGET' | 'NEAR_LIMIT' | 'OVER_BUDGET' = 'UNDER_BUDGET';
    if (utilizationPercent > 100) statusFlag = 'OVER_BUDGET';
    else if (utilizationPercent >= 80) statusFlag = 'NEAR_LIMIT';

    return {
      budget: b,
      actualSpend: Math.max(0, actual),
      variance,
      utilizationPercent,
      projectedSpend: Math.max(0, projectedSpend),
      statusFlag
    };
  });
}

// ========================
// PROJECT COSTING
// ========================
export interface ProjectCostingRow {
  projectId: string;
  projectCode: string;
  projectTitle: string;
  customerName: string;
  status: string;
  capacityKw: number;
  contractValue: number;
  billedRevenue: number;
  collectedRevenue: number;
  bomEstimatedCost: number;
  vendorBillsCost: number;
  expensesCost: number;
  poCommittedCost: number;
  actualTotalCost: number;
  grossProfit: number;
  marginPercent: number;
  budgetAllocated: number;
  isOverBudget: boolean;
}

export function buildProjectCosting(
  projects: SolarProject[],
  salesInvoices: SalesInvoice[],
  payments: PaymentRecord[],
  boms: BillOfMaterials[],
  purchaseOrders: PurchaseOrder[],
  vendorBills: VendorBill[],
  expenses: ExpenseRecord[],
  budgets: BudgetRecord[],
  salesReturns: SalesReturn[] = [],
  purchaseReturns: PurchaseReturn[] = []
): ProjectCostingRow[] {
  const srByInv = new Map<string, number>();
  for (const sr of salesReturns || []) {
    if (sr.status === 'REVERSED' || sr.status === 'CANCELLED') continue;
    if (sr.targetType === 'CUSTOMER_INVOICE' && sr.invoiceId) {
      srByInv.set(sr.invoiceId, round2((srByInv.get(sr.invoiceId) || 0) + Number(sr.totalAmount || 0)));
    }
  }

  const prByBill = new Map<string, number>();
  const prByPo = new Map<string, number>();
  for (const pr of purchaseReturns || []) {
    if (pr.status === 'REVERSED' || pr.status === 'CANCELLED') continue;
    if (pr.vendorBillId) {
      prByBill.set(pr.vendorBillId, round2((prByBill.get(pr.vendorBillId) || 0) + Number(pr.totalAmount || 0)));
    }
    const poKey = pr.poId || pr.purchaseOrderId;
    if (poKey) {
      prByPo.set(poKey, round2((prByPo.get(poKey) || 0) + Number(pr.totalAmount || 0)));
    }
  }

  return (projects || []).map(p => {
    const billedRevenue = round2(
      (salesInvoices || [])
        .filter(i => i.projectId === p.id && i.status !== 'CANCELLED' && i.status !== 'DRAFT')
        .reduce((s, i) => {
          const ret = Math.max(Number(i.returnedAmount || 0), srByInv.get(i.id) || 0);
          return s + Math.max(0, Number(i.totalAmount || 0) - ret);
        }, 0)
    );
    const baseCollected = getProjectReceivedInflow(p, payments);
    const fallbackBankRefunds =
      p.receivedInflow !== undefined && p.receivedInflow !== null
        ? 0
        : (salesReturns || [])
            .filter(
              sr =>
                sr.status !== 'REVERSED' &&
                sr.status !== 'CANCELLED' &&
                sr.settlementMode === 'BANK_REFUND' &&
                sr.projectId === p.id
            )
            .reduce((s, sr) => s + Number(sr.refundAmount || 0), 0);
    const collectedRevenue = round2(Math.max(0, baseCollected - fallbackBankRefunds));

    const bomEstimatedCost = round2(
      (boms || [])
        .filter(b => b.projectId === p.id)
        .reduce((s, b) => s + Number(b.totalCost || 0), 0)
    );
    const projectBills = (vendorBills || []).filter(b => b.projectId === p.id && b.status !== 'DRAFT');
    const billedPoIds = new Set(projectBills.map(b => b.poId).filter(Boolean) as string[]);
    const vendorBillsCost = round2(
      projectBills.reduce((s, b) => {
        const ret = Math.max(Number(b.returnedAmount || 0), prByBill.get(b.id) || 0);
        return s + Math.max(0, Number(b.totalAmount || 0) - ret);
      }, 0)
    );

    const expensesCost = round2(
      (expenses || [])
        .filter(e => e.projectId === p.id && e.status !== 'REJECTED' && e.status !== 'DRAFT')
        .reduce((s, e) => s + Number(e.amount || 0), 0)
    );

    const poCommittedCost = round2(
      (purchaseOrders || [])
        .filter(po => po.projectId === p.id && po.status !== 'CANCELLED' && !billedPoIds.has(po.id))
        .reduce((s, po) => {
          const ret = Math.max(Number(po.returnedAmount || 0), prByPo.get(po.id) || 0);
          return s + Math.max(0, Number(po.totalAmount || 0) - ret);
        }, 0)
    );

    const actualTotalCost = round2(vendorBillsCost + expensesCost);
    const recognizedRevenue = billedRevenue > 0 ? billedRevenue : Number(p.totalValue || 0);
    const grossProfit = round2(recognizedRevenue - actualTotalCost);
    const marginPercent = recognizedRevenue > 0 ? round2((grossProfit / recognizedRevenue) * 100) : 0;

    const budgetAllocated = round2(
      (budgets || [])
        .filter(b => b.projectId === p.id && b.status === 'ACTIVE')
        .reduce((s, b) => s + Number(b.allocatedAmount || 0), 0)
    );
    const benchmark = budgetAllocated > 0 ? budgetAllocated : bomEstimatedCost;
    const isOverBudget = benchmark > 0 && actualTotalCost > benchmark;

    return {
      projectId: p.id,
      projectCode: p.projectCode,
      projectTitle: p.title,
      customerName: p.customerName,
      status: p.status,
      capacityKw: Number(p.capacityKw || 0),
      contractValue: Number(p.totalValue || 0),
      billedRevenue,
      collectedRevenue,
      bomEstimatedCost,
      vendorBillsCost,
      expensesCost,
      poCommittedCost,
      actualTotalCost,
      grossProfit,
      marginPercent,
      budgetAllocated,
      isOverBudget
    };
  });
}

// ========================
// ASSET DEPRECIATION & DISPOSAL PREVIEW
// ========================
export function calculateDepreciationPreview(asset: FixedAsset, months = 1): {
  depreciableRemaining: number;
  chargeAmount: number;
  closingBookValue: number;
} {
  if (asset.status !== 'ACTIVE') {
    return { depreciableRemaining: 0, chargeAmount: 0, closingBookValue: asset.bookValue };
  }
  const depreciableRemaining = Math.max(0, round2(asset.bookValue - asset.salvageValue));
  if (depreciableRemaining <= 0) {
    return { depreciableRemaining: 0, chargeAmount: 0, closingBookValue: asset.bookValue };
  }

  let rawCharge = 0;
  if (asset.depreciationMethod === 'WDV') {
    const rate = asset.depreciationRate > 0 ? asset.depreciationRate : 100 / Math.max(1, asset.usefulLifeYears);
    rawCharge = round2(asset.bookValue * (rate / 100) * (months / 12));
  } else {
    const annualSlm = (asset.purchaseCost - asset.salvageValue) / Math.max(1, asset.usefulLifeYears);
    rawCharge = round2(annualSlm * (months / 12));
  }

  const chargeAmount = Math.min(depreciableRemaining, Math.max(0, rawCharge));
  return {
    depreciableRemaining,
    chargeAmount,
    closingBookValue: round2(asset.bookValue - chargeAmount)
  };
}

export function calculateDisposalPreview(asset: FixedAsset, proceeds: number): {
  bookValue: number;
  gainLoss: number;
  isGain: boolean;
} {
  const gainLoss = round2(Number(proceeds || 0) - Number(asset.bookValue || 0));
  return {
    bookValue: round2(asset.bookValue),
    gainLoss,
    isGain: gainLoss >= 0
  };
}

// ========================
// CSV EXPORT HELPER
// ========================
export function downloadCsv(filename: string, headers: string[], rows: (string | number)[][]): void {
  const escape = (val: string | number) => {
    const str = String(val ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csv = [headers.map(escape).join(','), ...rows.map(r => r.map(escape).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename.endsWith('.csv') ? filename : `${filename}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
