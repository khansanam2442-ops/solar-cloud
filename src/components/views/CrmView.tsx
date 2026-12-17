import React, { useState, useMemo, useEffect } from 'react';
import { useApp } from '../../context/AppContext';
import { useAuth } from '../../context/AuthContext';
import { storageService } from '../../services/storage';
import { useModuleData } from '../../hooks/useModuleData';
import { Lead, LeadStatus, Customer, Quotation } from '../../types/solar';
import { StatusBadge } from '../common/StatusBadge';
import { validateCustomer, DuplicateRecordError } from '../../services/validation';
import { QuotationModal } from '../crm/QuotationModal';
import { QuotationPdfPreviewModal } from '../crm/QuotationPdfPreviewModal';
import { generateQuotationPdf } from '../../utils/quotationPdfGenerator';
import { formatINR } from '../../utils/indianNumberWords';
import { extractStateCodeFromGstin, INDIAN_GST_STATE_CODES } from '../../utils/gstTaxUtils';
import { StateAutocomplete, CityAutocomplete } from '../common/IndiaLocationAutocomplete';
import {
  inferIndiaStateFromCity,
  isCityInIndiaState,
  normalizeIndiaStateName,
  resolveIndiaStateFromGstin
} from '../../utils/indiaLocations';
import {
  Users,
  Building2,
  FileText,
  Plus,
  Search,
  Filter,
  ArrowRight,
  Phone,
  Mail,
  MapPin,
  MessageSquare,
  Sparkles,
  Download,
  CheckCircle2,
  FileSpreadsheet,
  X,
  Calculator,
  Kanban,
  Eye,
  EyeOff,
  KeyRound,
  Pencil,
  Copy,
  Trash2,
  AlertTriangle,
  Ban,
  RotateCcw,
  Loader2,
  ChevronLeft,
  ChevronRight,
  Hash
} from 'lucide-react';

export const CrmView: React.FC<{ defaultTab?: 'LEADS' | 'CUSTOMERS' | 'QUOTATIONS' }> = ({
  defaultTab = 'LEADS'
}) => {
  const {
    activeView,
    openCustomerControlCenter,
    openWhatsAppModal,
    openEmailModal,
    openImportExportModal,
    showToast,
    triggerRefresh,
    refreshTrigger,
    setActiveView
  } = useApp();
  const { currentUser, canAccessModule, hasPermission } = useAuth();

  const canLeadsTab = canAccessModule('crm_leads');
  const canCustomersTab = canAccessModule('crm_customers');
  const canQuotationsTab = canAccessModule('crm_quotations');

  const canManageLeads = hasPermission('crm.leads.manage');
  const canDeleteLeads = hasPermission('crm.leads.delete');
  const canManageCustomers = hasPermission('crm.customers.manage');
  const canCreateQuotations = hasPermission('crm.quotations.create');
  const canDeleteQuotations = hasPermission('crm.quotations.delete');

  const getInitialTab = (): 'LEADS' | 'CUSTOMERS' | 'QUOTATIONS' => {
    if (activeView === 'crm_customers' && canCustomersTab) return 'CUSTOMERS';
    if (activeView === 'crm_quotations' && canQuotationsTab) return 'QUOTATIONS';
    if (activeView === 'crm_leads' && canLeadsTab) return 'LEADS';
    if (defaultTab === 'CUSTOMERS' && canCustomersTab) return 'CUSTOMERS';
    if (defaultTab === 'QUOTATIONS' && canQuotationsTab) return 'QUOTATIONS';
    if (canLeadsTab) return 'LEADS';
    if (canCustomersTab) return 'CUSTOMERS';
    return 'QUOTATIONS';
  };

  const [activeTab, setActiveTab] = useState<'LEADS' | 'CUSTOMERS' | 'QUOTATIONS'>(getInitialTab);

  // Synchronize internal activeTab when defaultTab prop or activeView changes
  useEffect(() => {
    if (activeView === 'crm_customers' && canCustomersTab) {
      setActiveTab('CUSTOMERS');
    } else if (activeView === 'crm_quotations' && canQuotationsTab) {
      setActiveTab('QUOTATIONS');
    } else if (activeView === 'crm_leads' && canLeadsTab) {
      setActiveTab('LEADS');
    } else if (defaultTab && activeTab !== defaultTab) {
      if (defaultTab === 'LEADS' && canLeadsTab) setActiveTab('LEADS');
      else if (defaultTab === 'CUSTOMERS' && canCustomersTab) setActiveTab('CUSTOMERS');
      else if (defaultTab === 'QUOTATIONS' && canQuotationsTab) setActiveTab('QUOTATIONS');
    }
  }, [activeView, defaultTab, canLeadsTab, canCustomersTab, canQuotationsTab]);
  const [searchTerm, setSearchTerm] = useState('');
  const [leadViewMode, setLeadViewMode] = useState<'KANBAN' | 'LIST'>('KANBAN');

  // Lead Create / Edit Modal state
  const emptyLeadForm = {
    customerName: '',
    companyName: '',
    phone: '',
    email: '',
    address: '',
    city: '',
    solarCapacityKw: 0,
    estimatedValue: 0,
    source: 'Direct Referral',
    assignedSalespersonId: '',
    assignedSalespersonName: '',
    status: 'NEW' as LeadStatus,
    nextFollowUpDate: '',
    notes: ''
  };
  const [isNewLeadOpen, setIsNewLeadOpen] = useState(false);
  const [editingLead, setEditingLead] = useState<Lead | null>(null);
  const [isSavingLead, setIsSavingLead] = useState(false);
  const [leadFormError, setLeadFormError] = useState('');
  const [leadForm, setLeadForm] = useState(emptyLeadForm);

  // Create / Edit Customer Modal state
  const emptyCustomerForm = {
    name: '',
    companyName: '',
    customerType: 'Commercial' as 'Residential' | 'Commercial' | 'Industrial' | 'Agricultural',
    phone: '',
    email: '',
    password: '',
    siteAddress: '',
    city: 'Ahmedabad',
    state: 'Gujarat',
    pincode: '',
    gstType: 'REGULAR' as 'REGULAR' | 'UNREGISTERED' | 'EXEMPT' | 'COMPOSITION',
    gstNumber: '',
    gstApplicable: true,
    defaultGstRate: '',
    electricityConsumerNo: '',
    sanctionedLoadKw: '',
    status: 'ACTIVE' as Customer['status'],
    capacityKw: 25,
    estimatedValue: 1250000
  };
  const [isNewCustomerOpen, setIsNewCustomerOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [isSavingCustomer, setIsSavingCustomer] = useState(false);
  const [showCreatePassword, setShowCreatePassword] = useState(false);
  const [customerErrors, setCustomerErrors] = useState<Record<string, string>>({});
  const [customerForm, setCustomerForm] = useState(emptyCustomerForm);

  // Customer Directory filters & pagination
  const [customerStatusFilter, setCustomerStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE' | 'ON HOLD' | 'COMPLETED'>('ALL');
  const [customerTypeFilter, setCustomerTypeFilter] = useState<'ALL' | 'Commercial' | 'Industrial' | 'Residential' | 'Agricultural'>('ALL');
  const [customerPage, setCustomerPage] = useState(1);
  const CUSTOMERS_PER_PAGE = 9;

  // Delete / Deactivate Customer Confirmation Modal state
  const [deleteModalCustomer, setDeleteModalCustomer] = useState<Customer | null>(null);
  const [isCheckingCustomerDeps, setIsCheckingCustomerDeps] = useState(false);
  const [customerDeps, setCustomerDeps] = useState<{
    totalLinked: number;
    hasLinks: boolean;
    summaryText: string;
    links: Record<string, number>;
  } | null>(null);
  const [deleteDepsError, setDeleteDepsError] = useState('');
  const [isProcessingDelete, setIsProcessingDelete] = useState(false);

  // Update Customer Password Modal state
  const [isUpdatePasswordOpen, setIsUpdatePasswordOpen] = useState(false);
  const [passwordModalCustomer, setPasswordModalCustomer] = useState<Customer | null>(null);
  const [newCustomerPassword, setNewCustomerPassword] = useState('');
  const [confirmCustomerPassword, setConfirmCustomerPassword] = useState('');
  const [showUpdatePassword, setShowUpdatePassword] = useState(false);
  const [passwordError, setPasswordError] = useState('');

  // Quotation Builder & Preview Modal states
  const [isNewQuotationOpen, setIsNewQuotationOpen] = useState(false);
  const [editQuotation, setEditQuotation] = useState<Quotation | null>(null);
  const [previewQuotation, setPreviewQuotation] = useState<Quotation | null>(null);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);

  const crmCollections = useMemo(() => {
    if (activeTab === 'LEADS') return ['leads', 'employees'];
    if (activeTab === 'CUSTOMERS') return ['customers', 'projects', 'employees'];
    return ['quotations', 'customers', 'products', 'projects'];
  }, [activeTab]);
  const { revision: crmRevision } = useModuleData(crmCollections);

  const leads = useMemo(() => storageService.getLeads(), [refreshTrigger, crmRevision]);
  const customers = useMemo(() => storageService.getCustomers(), [refreshTrigger, crmRevision]);
  const quotations = useMemo(() => storageService.getQuotations(), [refreshTrigger, crmRevision]);
  const employees = useMemo(() => storageService.getEmployees(), [refreshTrigger, crmRevision]);

  // Filtered lists
  const filteredLeads = useMemo(() => {
    const term = (searchTerm || '').toLowerCase().trim();
    if (!term) return leads;
    return leads.filter(l =>
      (l.customerName || '').toLowerCase().includes(term) ||
      (l.phone || '').includes(term) ||
      ((l.companyName || '').toLowerCase().includes(term))
    );
  }, [leads, searchTerm]);

  const filteredCustomers = useMemo(() => {
    const term = (searchTerm || '').toLowerCase().trim();
    const digitsOnly = term.replace(/\D/g, '');
    return customers.filter(c => {
      const st = String(c.status || 'ACTIVE').toUpperCase();
      const isInactive = ['INACTIVE', 'DISABLED', 'CANCELLED'].includes(st);
      if (customerStatusFilter === 'INACTIVE' && !isInactive) return false;
      if (customerStatusFilter === 'ACTIVE' && st !== 'ACTIVE') return false;
      if (customerStatusFilter === 'ON HOLD' && st !== 'ON HOLD') return false;
      if (customerStatusFilter === 'COMPLETED' && st !== 'COMPLETED') return false;
      if (customerTypeFilter !== 'ALL' && c.customerType !== customerTypeFilter) return false;

      if (!term) return true;
      const textFields = [
        c.name,
        c.companyName,
        c.customerCode,
        c.phone,
        c.email,
        c.city,
        c.state,
        c.gstNumber
      ]
        .filter(Boolean)
        .map(v => String(v).toLowerCase());
      if (textFields.some(f => f.includes(term))) return true;
      if (digitsOnly.length >= 3) {
        const pDigits = String(c.phone || '').replace(/\D/g, '');
        if (pDigits.includes(digitsOnly)) return true;
      }
      return false;
    });
  }, [customers, searchTerm, customerStatusFilter, customerTypeFilter]);

  const totalCustomerPages = Math.max(1, Math.ceil(filteredCustomers.length / CUSTOMERS_PER_PAGE));

  useEffect(() => {
    setCustomerPage(1);
  }, [searchTerm, customerStatusFilter, customerTypeFilter]);

  useEffect(() => {
    if (customerPage > totalCustomerPages) {
      setCustomerPage(totalCustomerPages);
    }
  }, [customerPage, totalCustomerPages]);

  const paginatedCustomers = useMemo(() => {
    const start = (customerPage - 1) * CUSTOMERS_PER_PAGE;
    return filteredCustomers.slice(start, start + CUSTOMERS_PER_PAGE);
  }, [filteredCustomers, customerPage]);

  const filteredQuotations = useMemo(() => {
    const term = (searchTerm || '').toLowerCase().trim();
    if (!term) return quotations;
    return quotations.filter(q =>
      (q.quotationNumber || '').toLowerCase().includes(term) ||
      (q.customerName || '').toLowerCase().includes(term)
    );
  }, [quotations, searchTerm]);

  const openNewLeadModal = () => {
    setEditingLead(null);
    setLeadFormError('');
    setLeadForm({
      ...emptyLeadForm,
      assignedSalespersonId: currentUser?.id || '',
      assignedSalespersonName: currentUser?.name || '',
      nextFollowUpDate: new Date(Date.now() + 86400000 * 2).toISOString().slice(0, 10)
    });
    setIsNewLeadOpen(true);
  };

  const openEditLeadModal = (lead: Lead) => {
    setEditingLead(lead);
    setLeadFormError('');
    setLeadForm({
      customerName: lead.customerName || '',
      companyName: lead.companyName || '',
      phone: lead.phone || '',
      email: lead.email || '',
      address: lead.address || '',
      city: lead.city || '',
      solarCapacityKw: Number(lead.solarCapacityKw) || 0,
      estimatedValue: Number(lead.estimatedValue) || 0,
      source: lead.source || 'Direct Referral',
      assignedSalespersonId: lead.assignedSalespersonId || lead.assignedToId || '',
      assignedSalespersonName: lead.assignedSalespersonName || lead.assignedToName || '',
      status: (lead.status as LeadStatus) || 'NEW',
      nextFollowUpDate: lead.nextFollowUpDate ? String(lead.nextFollowUpDate).slice(0, 10) : '',
      notes: lead.notes || ''
    });
    setIsNewLeadOpen(true);
  };

  const handleSaveLead = async (e: React.FormEvent) => {
    e.preventDefault();
    setLeadFormError('');
    if (!leadForm.customerName.trim() || !leadForm.phone.trim()) {
      const msg = 'Customer name and phone are required';
      setLeadFormError(msg);
      showToast(msg, 'error');
      return;
    }

    setIsSavingLead(true);
    try {
      const cleanedPayload = {
        customerName: leadForm.customerName.trim(),
        companyName: leadForm.companyName.trim(),
        phone: leadForm.phone.trim(),
        email: leadForm.email.trim(),
        address: leadForm.address.trim(),
        city: leadForm.city.trim(),
        solarCapacityKw: Number(leadForm.solarCapacityKw) || 0,
        estimatedValue: Number(leadForm.estimatedValue) || 0,
        source: leadForm.source.trim() || 'Direct Referral',
        assignedSalespersonId: leadForm.assignedSalespersonId || '',
        assignedSalespersonName: leadForm.assignedSalespersonName.trim(),
        status: leadForm.status || 'NEW',
        nextFollowUpDate: leadForm.nextFollowUpDate ? String(leadForm.nextFollowUpDate).slice(0, 10) : '',
        notes: leadForm.notes.trim()
      };

      if (editingLead) {
        await storageService.updateLeadAsync({
          ...editingLead,
          ...cleanedPayload
        });
        setEditingLead(null);
        setLeadForm(emptyLeadForm);
        setIsNewLeadOpen(false);
        showToast('Lead updated in MySQL successfully', 'success');
      } else {
        await storageService.addLeadAsync({
          ...cleanedPayload,
          assignedToId: cleanedPayload.assignedSalespersonId,
          assignedToName: cleanedPayload.assignedSalespersonName
        });
        setLeadForm(emptyLeadForm);
        setIsNewLeadOpen(false);
        showToast('New solar lead saved to MySQL successfully', 'success');
      }
      triggerRefresh();
    } catch (err: any) {
      const msg = err?.message || 'Failed to save lead to MySQL database';
      setLeadFormError(msg);
      showToast(msg, 'error');
    } finally {
      setIsSavingLead(false);
    }
  };

  const handleDeleteLead = async (lead: Lead) => {
    if (!window.confirm(`Delete lead "${lead.customerName}" from MySQL? This cannot be undone.`)) {
      return;
    }
    try {
      await storageService.deleteLeadAsync(lead.id);
      showToast(`Lead "${lead.customerName}" deleted from MySQL`, 'info');
      triggerRefresh();
    } catch (err: any) {
      showToast(err?.message || 'Failed to delete lead from MySQL', 'error');
    }
  };

  const handleConvertToCustomerAndProject = (lead: Lead) => {
    // Pre-validate for duplicate customer
    const validation = validateCustomer(
      {
        name: lead.customerName,
        companyName: lead.companyName,
        phone: lead.phone,
        email: lead.email,
        city: lead.city
      },
      customers
    );

    if (!validation.valid) {
      showToast(validation.message || 'Cannot convert: A customer with these details already exists.', 'error');
      return;
    }

    try {
      const result = storageService.convertLeadToCustomerAndProject(
        lead.id,
        currentUser?.name || 'Administrator',
        currentUser?.role || 'Admin'
      );
      if (!result?.customer?.id || !result?.project?.id) {
        throw new Error('Failed to convert lead: Missing customer or project identifier.');
      }
      showToast(`Lead converted! Created Customer & Project ${result.project.projectCode}`, 'success');
      triggerRefresh();
      openCustomerControlCenter(result.customer.id, result.project.id);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error converting lead to customer';
      showToast(msg, 'error');
    }
  };

  const openCreateCustomerModal = () => {
    setEditingCustomer(null);
    setCustomerForm({
      ...emptyCustomerForm,
      phone: '+91 '
    });
    setShowCreatePassword(false);
    setCustomerErrors({});
    setIsNewCustomerOpen(true);
  };

  const openEditCustomerModal = (cust: Customer) => {
    setEditingCustomer(cust);
    const resolvedState = cust.state
      ? normalizeIndiaStateName(cust.state)
      : inferIndiaStateFromCity(cust.city) || 'Gujarat';
    setCustomerForm({
      name: cust.name || '',
      companyName: cust.companyName || '',
      customerType: (cust.customerType as any) || 'Commercial',
      phone: cust.phone || '',
      email: cust.email || '',
      password: '',
      siteAddress: cust.siteAddress || '',
      city: cust.city || '',
      state: resolvedState,
      pincode: cust.pincode || '',
      gstType: (cust.gstType as any) || 'REGULAR',
      gstNumber: cust.gstNumber || '',
      gstApplicable: cust.gstApplicable !== false,
      defaultGstRate:
        cust.defaultGstRate !== undefined && cust.defaultGstRate !== null
          ? String(cust.defaultGstRate)
          : '',
      electricityConsumerNo: cust.electricityConsumerNo || '',
      sanctionedLoadKw:
        cust.sanctionedLoadKw !== undefined && cust.sanctionedLoadKw !== null && cust.sanctionedLoadKw !== 0
          ? String(cust.sanctionedLoadKw)
          : '',
      status: (cust.status as Customer['status']) || 'ACTIVE',
      capacityKw: Number(cust.sanctionedLoadKw) || 25,
      estimatedValue: (Number(cust.sanctionedLoadKw) || 25) * 50000
    });
    setShowCreatePassword(false);
    setCustomerErrors({});
    setIsNewCustomerOpen(true);
  };

  const handleCustomerStateChange = (nextState: string) => {
    setCustomerForm(prev => ({
      ...prev,
      state: nextState,
      city: nextState && isCityInIndiaState(prev.city, nextState) ? prev.city : ''
    }));
  };

  const openDeleteCustomerModal = async (cust: Customer) => {
    setDeleteModalCustomer(cust);
    setCustomerDeps(null);
    setDeleteDepsError('');
    setIsCheckingCustomerDeps(true);
    try {
      const deps = await storageService.getCustomerDependenciesAsync(cust.id);
      setCustomerDeps({
        totalLinked: Number(deps?.totalLinked || 0),
        hasLinks: Boolean(deps?.hasLinks),
        summaryText: deps?.summaryText || '',
        links: deps?.links || {}
      });
    } catch (err: any) {
      setDeleteDepsError(err?.message || 'Could not verify linked records before deletion.');
    } finally {
      setIsCheckingCustomerDeps(false);
    }
  };

  const handleConfirmPermanentDelete = async () => {
    if (!deleteModalCustomer || isProcessingDelete) return;
    setIsProcessingDelete(true);
    setDeleteDepsError('');
    try {
      await storageService.deleteCustomerAsync(deleteModalCustomer.id);
      showToast(`Customer "${deleteModalCustomer.name}" permanently deleted from MySQL`, 'info');
      setDeleteModalCustomer(null);
      triggerRefresh();
    } catch (err: any) {
      if (err?.code === 'CUSTOMER_HAS_LINKED_RECORDS' || err?.status === 409) {
        const links = err?.links || {};
        setCustomerDeps({
          totalLinked: Number(err?.totalLinked || Object.values(links).reduce((a: number, b: any) => a + (Number(b) || 0), 0) || 1),
          hasLinks: true,
          summaryText: err?.message || 'Linked records exist',
          links
        });
        setDeleteDepsError(err?.message || 'Customer has linked records and cannot be permanently deleted.');
      } else {
        setDeleteDepsError(err?.message || 'Failed to delete customer from MySQL.');
        showToast(err?.message || 'Failed to delete customer', 'error');
      }
    } finally {
      setIsProcessingDelete(false);
    }
  };

  const handleDeactivateCustomerFromModal = async () => {
    if (!deleteModalCustomer || isProcessingDelete) return;
    setIsProcessingDelete(true);
    setDeleteDepsError('');
    try {
      await storageService.setCustomerStatusAsync(deleteModalCustomer.id, 'INACTIVE');
      showToast(`Customer "${deleteModalCustomer.name}" safely deactivated. Historical records preserved.`, 'success');
      setDeleteModalCustomer(null);
      triggerRefresh();
    } catch (err: any) {
      setDeleteDepsError(err?.message || 'Failed to deactivate customer in MySQL.');
      showToast(err?.message || 'Failed to deactivate customer', 'error');
    } finally {
      setIsProcessingDelete(false);
    }
  };

  const handleReactivateCustomer = async (cust: Customer) => {
    try {
      await storageService.setCustomerStatusAsync(cust.id, 'ACTIVE');
      showToast(`Customer "${cust.name}" reactivated successfully.`, 'success');
      triggerRefresh();
    } catch (err: any) {
      showToast(err?.message || 'Failed to reactivate customer', 'error');
    }
  };

  const handleSaveCustomerForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingCustomer) return;
    setCustomerErrors({});

    const errs: Record<string, string> = {};
    const trimmedName = customerForm.name.trim();
    const trimmedPhone = customerForm.phone.trim();
    const trimmedEmail = customerForm.email.trim();
    const cleanGst = customerForm.gstNumber.trim().toUpperCase();

    if (!trimmedName) errs.name = 'Customer name is required';
    if (trimmedPhone && trimmedPhone.replace(/\D/g, '').length < 7) {
      errs.phone = 'If provided, phone number must have at least 7 digits';
    }
    if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      errs.email = 'Please enter a valid email address';
    }
    if (cleanGst && !/^[0-9A-Z]{15}$/.test(cleanGst.replace(/[\s-]/g, ''))) {
      errs.gstNumber = 'GSTIN must be 15 alphanumeric characters';
    }
    if (customerForm.defaultGstRate.trim() !== '') {
      const r = Number(customerForm.defaultGstRate);
      if (!Number.isFinite(r) || r < 0 || r > 100) {
        errs.defaultGstRate = 'Default GST % must be between 0 and 100';
      }
    }
    if (!editingCustomer && !customerForm.password.trim()) {
      errs.password = 'Portal login password is required';
    }

    if (Object.keys(errs).length > 0) {
      setCustomerErrors(errs);
      showToast('Please fix the highlighted customer form fields.', 'error');
      return;
    }

    // Duplicate validation
    const validation = validateCustomer(
      {
        name: trimmedName,
        companyName: customerForm.companyName.trim(),
        phone: trimmedPhone,
        email: trimmedEmail,
        gstNumber: cleanGst,
        city: customerForm.city.trim(),
        defaultGstRate:
          customerForm.defaultGstRate.trim() !== ''
            ? Number(customerForm.defaultGstRate)
            : null
      },
      customers,
      editingCustomer?.id
    );
    if (!validation.valid) {
      setCustomerErrors({ [validation.field || 'general']: validation.message || 'Duplicate customer details detected' });
      showToast(validation.message || 'Duplicate customer details detected', 'error');
      return;
    }

    if (editingCustomer) {
      setIsSavingCustomer(true);
      try {
        const parsedGstRate =
          customerForm.defaultGstRate.trim() !== ''
            ? Number(customerForm.defaultGstRate)
            : (!customerForm.gstApplicable || customerForm.gstType === 'EXEMPT' ? 0 : null);

        await storageService.saveCustomerAsync({
          ...editingCustomer,
          name: trimmedName,
          companyName: customerForm.companyName.trim(),
          customerType: customerForm.customerType,
          phone: trimmedPhone,
          email: trimmedEmail,
          siteAddress: customerForm.siteAddress.trim(),
          city: customerForm.city.trim(),
          state: normalizeIndiaStateName(customerForm.state.trim()),
          pincode: customerForm.pincode.trim(),
          gstType: customerForm.gstType,
          gstNumber: cleanGst,
          gstApplicable: customerForm.gstApplicable,
          defaultGstRate: parsedGstRate,
          electricityConsumerNo: customerForm.electricityConsumerNo.trim(),
          sanctionedLoadKw: Number(customerForm.sanctionedLoadKw) || 0,
          status: customerForm.status || 'ACTIVE'
        });
        showToast(`Customer "${trimmedName}" updated in MySQL`, 'success');
        setIsNewCustomerOpen(false);
        setEditingCustomer(null);
        triggerRefresh();
      } catch (err: any) {
        const msg = err?.message || 'Failed to update customer in MySQL';
        setCustomerErrors({ [err?.field || 'general']: msg });
        showToast(msg, 'error');
      } finally {
        setIsSavingCustomer(false);
      }
      return;
    }

    try {
      const result = storageService.createCustomerAndProject(
        customerForm,
        currentUser?.name || 'Administrator',
        currentUser?.role || 'Admin'
      );

      if (!result?.customer?.id || !result?.project?.id) {
        throw new Error('Failed to create customer: Missing customer or project identifier.');
      }

      setIsNewCustomerOpen(false);
      showToast(`Created Customer "${result.customer.name}" & Project ${result.project.projectCode}. Stage 1 initialized.`, 'success');
      triggerRefresh();
      openCustomerControlCenter(result.customer.id, result.project.id);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error creating customer';
      showToast(msg, 'error');
      if (err instanceof DuplicateRecordError) {
        setCustomerErrors({ [err.field]: err.message });
      }
    }
  };

  const handleSaveQuotation = (quotation: Quotation, previewNow?: boolean) => {
    storageService.saveQuotation(quotation);
    setIsNewQuotationOpen(false);
    setEditQuotation(null);
    showToast(`Quotation ${quotation.quotationNumber} saved successfully`, 'success');
    triggerRefresh();

    if (previewNow) {
      setPreviewQuotation(quotation);
      setIsPreviewOpen(true);
    }
  };

  const handleDuplicateQuotation = (q: Quotation) => {
    const nextNum = storageService.getNextQuotationNumber();
    const duplicated: Quotation = {
      ...q,
      id: `quote-${Date.now()}`,
      quotationNumber: nextNum,
      quotationDate: new Date().toISOString().split('T')[0],
      createdAt: new Date().toISOString().split('T')[0],
      status: 'DRAFT',
      validTill: new Date(Date.now() + 15 * 86400000).toISOString().split('T')[0]
    };
    storageService.saveQuotation(duplicated);
    showToast(`Cloned proposal as ${nextNum}`, 'success');
    triggerRefresh();
  };

  const handleDeleteQuotation = (id: string, qNum: string) => {
    if (window.confirm(`Are you sure you want to delete quotation ${qNum}?`)) {
      storageService.deleteQuotation(id);
      showToast(`Quotation ${qNum} deleted`, 'info');
      triggerRefresh();
    }
  };

  const handleDirectDownloadPdf = (q: Quotation) => {
    try {
      generateQuotationPdf(q);
      showToast(`Downloaded PDF for ${q.quotationNumber}`, 'success');
    } catch (err: any) {
      showToast(`Failed to generate PDF: ${err.message || err}`, 'error');
    }
  };

  const kanbanColumns = [
    { key: 'NEW', title: 'New Inquiries', color: 'bg-slate-100 text-slate-700' },
    { key: 'CONTACTED', title: 'Contacted', color: 'bg-blue-100 text-blue-800' },
    { key: 'QUALIFIED', title: 'Survey / Qualified', color: 'bg-purple-100 text-purple-800' },
    { key: 'PROPOSAL', title: 'Proposal Sent', color: 'bg-amber-100 text-amber-800' },
    { key: 'WON', title: 'Won / Customer', color: 'bg-emerald-100 text-emerald-800' }
  ];

  return (
    <div className="space-y-6 animate-in fade-in duration-150">
      {/* Top Header */}
      <div className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-200/80 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md">
              Sales Pipeline
            </span>
            <span className="text-xs text-slate-400">•</span>
            <span className="text-xs text-slate-500 font-medium">Inquiry to Commercial Solar EPC Conversion</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight mt-1">
            CRM & Commercial Pipeline
          </h1>
        </div>

        {/* Action buttons */}
        <div className="flex flex-wrap items-center gap-2">
          {activeTab === 'LEADS' && canManageLeads && (
            <button
              onClick={openNewLeadModal}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-amber-500 hover:bg-amber-600 rounded-xl transition-all shadow-2xs"
            >
              <Plus className="w-4 h-4" />
              <span>Add Solar Lead</span>
            </button>
          )}

          {activeTab === 'CUSTOMERS' && canManageCustomers && (
            <button
              type="button"
              onClick={openCreateCustomerModal}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-amber-500 hover:bg-amber-600 rounded-xl transition-all shadow-2xs cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Add Customer</span>
            </button>
          )}

          {activeTab === 'QUOTATIONS' && canCreateQuotations && (
            <button
              onClick={() => {
                setEditQuotation(null);
                setIsNewQuotationOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-amber-500 hover:bg-amber-600 rounded-xl transition-all shadow-2xs"
            >
              <Calculator className="w-4 h-4" />
              <span>Generate Quotation</span>
            </button>
          )}

          <button
            onClick={() => openImportExportModal(activeTab === 'CUSTOMERS' ? 'Customers' : 'Leads')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl shadow-2xs transition-colors"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-slate-500" />
            <span>Excel Hub</span>
          </button>
        </div>
      </div>

      {/* View Tabs & Search Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-3.5 rounded-2xl border border-slate-200/80 shadow-2xs">
        {/* Tab Buttons */}
        <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
          {canLeadsTab && (
            <button
              type="button"
              onClick={() => {
                setActiveTab('LEADS');
                setActiveView('crm_leads');
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'LEADS' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Leads Pipeline ({leads.length})
            </button>
          )}
          {canCustomersTab && (
            <button
              type="button"
              onClick={() => {
                setActiveTab('CUSTOMERS');
                setActiveView('crm_customers');
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'CUSTOMERS' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Customers Directory ({customers.length})
            </button>
          )}
          {canQuotationsTab && (
            <button
              type="button"
              onClick={() => {
                setActiveTab('QUOTATIONS');
                setActiveView('crm_quotations');
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'QUOTATIONS' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Quotations & Proposals ({quotations.length})
            </button>
          )}
        </div>

        {/* Search & Layout toggle */}
        <div className="flex items-center gap-2">
          <div className="relative flex-1 sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={`Search ${(activeTab || '').toLowerCase()}...`}
              className="w-full text-xs pl-8 pr-3 py-2 border border-slate-200 rounded-xl bg-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
            />
          </div>

          {activeTab === 'LEADS' && (
            <div className="flex items-center bg-slate-100 p-1 rounded-xl">
              <button
                onClick={() => setLeadViewMode('KANBAN')}
                className={`p-1.5 rounded-lg ${leadViewMode === 'KANBAN' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500'}`}
                title="Kanban Board"
              >
                <Kanban className="w-4 h-4" />
              </button>
              <button
                onClick={() => setLeadViewMode('LIST')}
                className={`p-1.5 rounded-lg ${leadViewMode === 'LIST' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500'}`}
                title="List View"
              >
                <FileText className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* TAB 1: LEADS VIEW */}
      {activeTab === 'LEADS' && (
        <>
          {leadViewMode === 'KANBAN' ? (
            <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-4">
              {kanbanColumns.map((col) => {
                const columnLeads = filteredLeads.filter(l => {
                  if (l.status === col.key) return true;
                  if (col.key === 'QUALIFIED' && l.status === 'SITE SURVEY') return true;
                  if (col.key === 'PROPOSAL' && l.status === 'NEGOTIATION') return true;
                  return false;
                });

                return (
                  <div key={col.key} className="bg-slate-100/70 rounded-2xl p-3 border border-slate-200/80 flex flex-col min-h-[500px]">
                    <div className="flex items-center justify-between mb-3 px-1">
                      <span className={`text-[11px] font-bold px-2 py-0.5 rounded-md ${col.color}`}>
                        {col.title}
                      </span>
                      <span className="text-xs font-bold text-slate-500">{columnLeads.length}</span>
                    </div>

                    <div className="space-y-3 flex-1 overflow-y-auto">
                      {columnLeads.map((lead) => (
                        <div
                          key={lead.id}
                          className="bg-white rounded-xl p-3.5 border border-slate-200/80 shadow-2xs hover:border-amber-300 transition-all flex flex-col justify-between group"
                        >
                          <div>
                            <div className="flex items-start justify-between gap-1 mb-1">
                              <h4 className="font-bold text-xs text-slate-900 group-hover:text-amber-700 leading-tight">
                                {lead.customerName}
                              </h4>
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-sm bg-amber-50 text-amber-800 border border-amber-200 shrink-0">
                                {lead.solarCapacityKw} kW
                              </span>
                            </div>

                            {lead.companyName && (
                              <p className="text-[11px] text-slate-500 truncate">{lead.companyName}</p>
                            )}

                            <p className="text-xs font-black text-slate-800 mt-2">
                              ₹{(lead.estimatedValue / 100000).toFixed(1)} Lakh
                            </p>

                            <p className="text-[11px] text-slate-400 mt-1 line-clamp-2">
                              {lead.notes}
                            </p>
                          </div>

                          {/* Card bottom actions */}
                          <div className="pt-3 mt-3 border-t border-slate-100 flex items-center justify-between gap-1">
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() =>
                                  openWhatsAppModal(lead.phone, lead.customerName, 'LEAD_WELCOME', {
                                    capacityKw: lead.solarCapacityKw
                                  })
                                }
                                className="p-1.5 text-emerald-600 hover:bg-emerald-50 rounded-lg transition-colors"
                                title="Send WhatsApp Welcome"
                              >
                                <MessageSquare className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  openEmailModal({
                                    recipientEmail: lead.email || '',
                                    recipientName: lead.customerName,
                                    type: 'LEAD_WELCOME',
                                    data: { capacityKw: lead.solarCapacityKw }
                                  })
                                }
                                className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                                title="Send Email via Gmail"
                              >
                                <Mail className="w-4 h-4" />
                              </button>
                              {canManageLeads && (
                                <button
                                  type="button"
                                  onClick={() => openEditLeadModal(lead)}
                                  className="p-1.5 text-slate-500 hover:text-amber-700 hover:bg-amber-50 rounded-lg transition-colors"
                                  title="Edit Lead"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {canDeleteLeads && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteLead(lead)}
                                  className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                                  title="Delete Lead from MySQL"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>

                            {lead.status !== 'WON' ? (
                              <button
                                type="button"
                                onClick={() => handleConvertToCustomerAndProject(lead)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-lg text-[10px] font-bold transition-colors"
                              >
                                <span>Convert</span>
                                <ArrowRight className="w-3 h-3" />
                              </button>
                            ) : (
                              <span className="text-[10px] font-bold text-emerald-700 flex items-center gap-0.5">
                                <CheckCircle2 className="w-3 h-3" /> Project Active
                              </span>
                            )}
                          </div>
                        </div>
                      ))}

                      {columnLeads.length === 0 && (
                        <div className="h-28 border border-dashed border-slate-200 rounded-xl flex items-center justify-center text-[11px] text-slate-400">
                          No inquiries in this stage
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            /* List View */
            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-500 font-bold uppercase tracking-wider border-b border-slate-200">
                    <tr>
                      <th className="py-3 px-4">Lead Name</th>
                      <th className="py-3 px-4">Company</th>
                      <th className="py-3 px-4">Capacity</th>
                      <th className="py-3 px-4">Est. Value</th>
                      <th className="py-3 px-4">City</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4">Source</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredLeads.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-12 text-center text-slate-400">
                          <Users className="w-8 h-8 mx-auto mb-2 opacity-40 text-slate-400" />
                          <p className="font-semibold text-slate-600">No leads found in MySQL</p>
                          <p className="text-[11px] text-slate-400 mt-1">Register a new solar inquiry or import leads via Excel Hub</p>
                        </td>
                      </tr>
                    ) : (
                      filteredLeads.map(lead => (
                      <tr key={lead.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-3.5 px-4 font-bold text-slate-900">{lead.customerName}</td>
                        <td className="py-3.5 px-4 text-slate-600">{lead.companyName || '—'}</td>
                        <td className="py-3.5 px-4 font-bold text-amber-800">{lead.solarCapacityKw} kW</td>
                        <td className="py-3.5 px-4 font-bold text-slate-900">₹{lead.estimatedValue.toLocaleString('en-IN')}</td>
                        <td className="py-3.5 px-4 text-slate-500">{lead.city}</td>
                        <td className="py-3.5 px-4">
                          <StatusBadge status={lead.status} size="sm" />
                        </td>
                        <td className="py-3.5 px-4 text-slate-500">{lead.source}</td>
                        <td className="py-3.5 px-4 text-right space-x-2">
                          <button
                            type="button"
                            onClick={() =>
                              openWhatsAppModal(lead.phone, lead.customerName, 'LEAD_WELCOME', {
                                capacityKw: lead.solarCapacityKw
                              })
                            }
                            className="p-1 text-emerald-600 hover:bg-emerald-50 rounded-md"
                            title="Send WhatsApp Welcome"
                          >
                            <MessageSquare className="w-4 h-4 inline" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              openEmailModal({
                                recipientEmail: lead.email || '',
                                recipientName: lead.customerName,
                                type: 'LEAD_WELCOME',
                                data: { capacityKw: lead.solarCapacityKw }
                              })
                            }
                            className="p-1 text-blue-600 hover:bg-blue-50 rounded-md"
                            title="Send Email via Gmail"
                          >
                            <Mail className="w-4 h-4 inline" />
                          </button>
                          {canManageLeads && (
                            <button
                              type="button"
                              onClick={() => openEditLeadModal(lead)}
                              className="p-1 text-slate-500 hover:text-amber-700 hover:bg-amber-50 rounded-md"
                              title="Edit Lead"
                            >
                              <Pencil className="w-4 h-4 inline" />
                            </button>
                          )}
                          {canDeleteLeads && (
                            <button
                              type="button"
                              onClick={() => handleDeleteLead(lead)}
                              className="p-1 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-md"
                              title="Delete Lead from MySQL"
                            >
                              <Trash2 className="w-4 h-4 inline" />
                            </button>
                          )}
                          {lead.status !== 'WON' && (
                            <button
                              type="button"
                              onClick={() => handleConvertToCustomerAndProject(lead)}
                              className="px-2.5 py-1 bg-amber-500 hover:bg-amber-600 text-white rounded-lg font-bold text-[11px]"
                            >
                              Convert to Project
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {/* TAB 2: CUSTOMERS DIRECTORY */}
      {activeTab === 'CUSTOMERS' && (
        <div className="space-y-4">
          {/* Customer Directory Filter Bar */}
          <div className="bg-white rounded-2xl p-3.5 border border-slate-200/80 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-bold text-slate-500 mr-1 inline-flex items-center gap-1">
                <Filter className="w-3.5 h-3.5" />
                Status:
              </span>
              {(
                [
                  { key: 'ALL', label: 'All' },
                  { key: 'ACTIVE', label: 'Active' },
                  { key: 'INACTIVE', label: 'Inactive' },
                  { key: 'ON HOLD', label: 'On Hold' },
                  { key: 'COMPLETED', label: 'Completed' }
                ] as const
              ).map(opt => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setCustomerStatusFilter(opt.key)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    customerStatusFilter === opt.key
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex items-center gap-1.5">
                <label className="text-[11px] font-bold text-slate-500">Type:</label>
                <select
                  value={customerTypeFilter}
                  onChange={e => setCustomerTypeFilter(e.target.value as any)}
                  className="text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white text-slate-800 font-medium"
                >
                  <option value="ALL">All Types</option>
                  <option value="Commercial">Commercial</option>
                  <option value="Industrial">Industrial</option>
                  <option value="Residential">Residential</option>
                  <option value="Agricultural">Agricultural</option>
                </select>
              </div>
              <span className="text-xs font-medium text-slate-500 px-2.5 py-1 bg-slate-50 border border-slate-200 rounded-lg">
                {filteredCustomers.length} customer{filteredCustomers.length === 1 ? '' : 's'}
              </span>
            </div>
          </div>

          {filteredCustomers.length === 0 ? (
            <div className="bg-white rounded-2xl p-12 text-center border border-slate-200/80 shadow-2xs">
              <Building2 className="w-12 h-12 text-slate-300 mx-auto mb-3" />
              <h3 className="text-sm font-bold text-slate-800">No Customers Found</h3>
              <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
                No customers match your search or filter criteria. Adjust filters or add a customer to get started.
              </p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {paginatedCustomers.map((cust) => {
                  const st = String(cust.status || 'ACTIVE').toUpperCase();
                  const isInactive = ['INACTIVE', 'DISABLED', 'CANCELLED'].includes(st);
                  const statusBadgeCls = isInactive
                    ? 'bg-slate-100 text-slate-600 border-slate-300'
                    : st === 'ON HOLD'
                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                    : st === 'COMPLETED'
                    ? 'bg-blue-50 text-blue-700 border-blue-200'
                    : 'bg-emerald-50 text-emerald-700 border-emerald-200';

                  return (
                    <div
                      key={cust.id}
                      onClick={() => openCustomerControlCenter(cust.id, cust.activeProjectId)}
                      className={`bg-white rounded-2xl p-5 border shadow-2xs hover:border-amber-400 hover:shadow-md cursor-pointer transition-all flex flex-col justify-between group ${
                        isInactive ? 'border-slate-200/90 opacity-85 bg-slate-50/40' : 'border-slate-200/80'
                      }`}
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2 mb-2.5 flex-wrap">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-sm bg-blue-50 text-blue-700 border border-blue-200 uppercase">
                              {cust.customerType}
                            </span>
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-sm border uppercase ${statusBadgeCls}`}>
                              {st}
                            </span>
                          </div>
                          <span className="text-xs font-bold text-amber-700 group-hover:underline flex items-center gap-1 shrink-0">
                            <span>Control Center</span>
                            <ArrowRight className="w-3 h-3" />
                          </span>
                        </div>

                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <h3 className="font-bold text-base text-slate-900 group-hover:text-amber-700 transition-colors truncate">
                              {cust.name}
                            </h3>
                            {cust.companyName && (
                              <p className="text-xs text-slate-500 mt-0.5 truncate">{cust.companyName}</p>
                            )}
                          </div>
                          {cust.customerCode && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-mono font-semibold text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded shrink-0">
                              <Hash className="w-2.5 h-2.5" />
                              {cust.customerCode}
                            </span>
                          )}
                        </div>

                        <div className="space-y-1.5 mt-3.5 text-xs text-slate-600">
                          <p className="flex items-center gap-2 truncate">
                            <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span className="tabular-nums">{cust.phone}</span>
                          </p>
                          <p className="flex items-center gap-2 truncate">
                            <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span className="truncate">{cust.email || 'No portal email'}</span>
                          </p>
                          <p className="flex items-center gap-2 truncate">
                            <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span className="truncate">
                              {[cust.siteAddress, cust.city, cust.state].filter(Boolean).join(', ')}
                            </span>
                          </p>
                          {(cust.gstNumber || (cust.defaultGstRate !== null && cust.defaultGstRate !== undefined)) && (
                            <p className="flex items-center gap-2 text-[11px] text-slate-500 truncate pt-0.5">
                              {cust.gstNumber && <span className="font-mono">GSTIN: {cust.gstNumber}</span>}
                              {cust.defaultGstRate !== null && cust.defaultGstRate !== undefined && (
                                <span className="text-emerald-700 font-semibold">GST {cust.defaultGstRate}%</span>
                              )}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="pt-3.5 mt-4 border-t border-slate-100 flex items-center justify-between text-xs gap-2 flex-wrap">
                        <span className="text-slate-500 text-[11px]">
                          Load: {cust.sanctionedLoadKw ? `${cust.sanctionedLoadKw} kW` : '—'}
                        </span>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openEmailModal({
                                recipientEmail: cust.email || '',
                                recipientName: cust.name,
                                type: 'CUSTOMER_MESSAGE'
                              });
                            }}
                            className="p-1.5 text-blue-600 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-xl transition-colors cursor-pointer"
                            title="Send Email via Gmail"
                          >
                            <Mail className="w-3.5 h-3.5" />
                          </button>

                          {canManageCustomers && (
                            <>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openEditCustomerModal(cust);
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-xl transition-colors cursor-pointer"
                                title="Edit Customer Details"
                              >
                                <Pencil className="w-3 h-3" />
                                <span>Edit</span>
                              </button>

                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setPasswordModalCustomer(cust);
                                  setNewCustomerPassword('');
                                  setConfirmCustomerPassword('');
                                  setPasswordError('');
                                  setShowUpdatePassword(false);
                                  setIsUpdatePasswordOpen(true);
                                }}
                                className="p-1.5 text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-xl transition-all cursor-pointer"
                                title="Update Customer Portal Password"
                              >
                                <KeyRound className="w-3.5 h-3.5 text-amber-600" />
                              </button>

                              {isInactive ? (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleReactivateCustomer(cust);
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-xl transition-colors cursor-pointer"
                                  title="Reactivate Customer"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  <span>Activate</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void openDeleteCustomerModal(cust);
                                  }}
                                  className="p-1.5 text-rose-600 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-xl transition-colors cursor-pointer"
                                  title="Delete or Deactivate Customer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}

                              {isInactive && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void openDeleteCustomerModal(cust);
                                  }}
                                  className="p-1.5 text-rose-600 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-xl transition-colors cursor-pointer"
                                  title="Delete Customer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Pagination Controls */}
              {totalCustomerPages > 1 && (
                <div className="bg-white rounded-2xl px-4 py-3 border border-slate-200/80 shadow-2xs flex flex-col sm:flex-row items-center justify-between gap-3">
                  <span className="text-xs text-slate-600">
                    Showing {(customerPage - 1) * CUSTOMERS_PER_PAGE + 1}–
                    {Math.min(customerPage * CUSTOMERS_PER_PAGE, filteredCustomers.length)} of{' '}
                    <strong>{filteredCustomers.length}</strong> customers
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={customerPage <= 1}
                      onClick={() => setCustomerPage(p => Math.max(1, p - 1))}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold border border-slate-200 rounded-lg bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      Prev
                    </button>
                    <span className="text-xs font-bold text-slate-700 px-2.5">
                      Page {customerPage} / {totalCustomerPages}
                    </span>
                    <button
                      type="button"
                      disabled={customerPage >= totalCustomerPages}
                      onClick={() => setCustomerPage(p => Math.min(totalCustomerPages, p + 1))}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold border border-slate-200 rounded-lg bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                    >
                      Next
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* TAB 3: QUOTATIONS & PROPOSALS */}
      {activeTab === 'QUOTATIONS' && (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden">
          {filteredQuotations.length === 0 ? (
            <div className="text-center py-16 px-4">
              <FileText className="w-12 h-12 text-slate-300 mx-auto mb-3" />
              <h3 className="text-sm font-bold text-slate-800">No Quotations Found</h3>
              <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
                No solar proposals match your search. Generate a professional 6-page turnkey quotation proposal for your clients.
              </p>
              {canCreateQuotations && (
                <button
                  onClick={() => {
                    setEditQuotation(null);
                    setIsNewQuotationOpen(true);
                  }}
                  className="mt-4 px-4 py-2 text-xs font-bold text-slate-950 bg-amber-500 hover:bg-amber-400 rounded-xl shadow-xs transition-colors inline-flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  <span>Create First Quotation</span>
                </button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 font-bold uppercase tracking-wider border-b border-slate-200 text-[11px]">
                  <tr>
                    <th className="py-3 px-4">Quotation #</th>
                    <th className="py-3 px-4">Client / Enterprise</th>
                    <th className="py-3 px-4">Plant Technical Specs</th>
                    <th className="py-3 px-3 text-center">BOM Items</th>
                    <th className="py-3 px-4 text-right">Project Value & Subsidy</th>
                    <th className="py-3 px-4 text-center">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredQuotations.map((q) => {
                    const totalCost = q.totalProjectCost || q.totalAmount || 0;
                    const subsidy = q.totalSubsidy || (q.centralSubsidy || 0) + (q.stateSubsidy || 0);
                    const netInvestment = q.finalProjectInvestment || (totalCost - subsidy);
                    const itemsCount = q.items?.length || 0;

                    return (
                      <tr key={q.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-3.5 px-4">
                          <span className="font-bold text-slate-900 block">{q.quotationNumber}</span>
                          <span className="text-[10px] text-slate-400 block mt-0.5">
                            {q.quotationDate || q.createdAt || 'N/A'}
                          </span>
                        </td>

                        <td className="py-3.5 px-4">
                          <span className="font-bold text-slate-800 block">{q.customerName}</span>
                          {q.companyName && (
                            <span className="text-[11px] text-slate-500 block truncate max-w-[180px]">
                              {q.companyName}
                            </span>
                          )}
                          <span className="text-[10px] text-slate-400 block truncate max-w-[180px]">
                            {q.city || '—'}
                          </span>
                        </td>

                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-1.5">
                            <span className="font-extrabold text-amber-800 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                              {q.capacityKw} kW
                            </span>
                            <span className="text-[11px] font-semibold text-slate-600">
                              {q.systemType || 'On-Grid'}
                            </span>
                          </div>
                          <span className="text-[10px] text-slate-500 block mt-1 truncate max-w-[200px]">
                            {q.panelBrand || '—'}
                          </span>
                        </td>

                        <td className="py-3.5 px-3 text-center">
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-700">
                            {itemsCount} {itemsCount === 1 ? 'part' : 'items'}
                          </span>
                        </td>

                        <td className="py-3.5 px-4 text-right">
                          <span className="font-black text-slate-900 block text-xs">
                            {formatINR(totalCost)}
                          </span>
                          {subsidy > 0 ? (
                            <div className="text-[10px] mt-0.5">
                              <span className="text-emerald-700 font-bold block">
                                Net: {formatINR(netInvestment)}
                              </span>
                              <span className="text-slate-400">
                                (Subsidy: {formatINR(subsidy)})
                              </span>
                            </div>
                          ) : (
                            <span className="text-[10px] text-slate-400">Turnkey EPC with GST</span>
                          )}
                        </td>

                        <td className="py-3.5 px-4 text-center">
                          <StatusBadge status={q.status} size="sm" />
                          {q.validTill && (
                            <span className="text-[9px] text-slate-400 block mt-1">
                              Till: {q.validTill}
                            </span>
                          )}
                        </td>

                        <td className="py-3.5 px-4 text-right">
                          <div className="flex items-center justify-end gap-1">
                            {/* View PDF */}
                            <button
                              onClick={() => {
                                setPreviewQuotation(q);
                                setIsPreviewOpen(true);
                              }}
                              className="px-2.5 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-800 font-bold rounded-lg transition-colors flex items-center gap-1 border border-amber-200 text-[11px]"
                              title="Interactive 6-Page PDF Preview"
                            >
                              <Eye className="w-3.5 h-3.5 text-amber-600" />
                              <span>View PDF</span>
                            </button>

                            {/* Direct Download PDF */}
                            <button
                              onClick={() => handleDirectDownloadPdf(q)}
                              className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
                              title="Download PDF directly"
                            >
                              <Download className="w-4 h-4" />
                            </button>

                            {/* Edit */}
                            {canCreateQuotations && (
                              <button
                                onClick={() => {
                                  setEditQuotation(q);
                                  setIsNewQuotationOpen(true);
                                }}
                                className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                                title="Edit Quotation & BOM"
                              >
                                <Pencil className="w-4 h-4" />
                              </button>
                            )}

                            {/* Clone / Duplicate */}
                            {canCreateQuotations && (
                              <button
                                onClick={() => handleDuplicateQuotation(q)}
                                className="p-1.5 text-purple-600 hover:bg-purple-50 rounded-lg transition-colors"
                                title="Clone as New Proposal"
                              >
                                <Copy className="w-4 h-4" />
                              </button>
                            )}

                            {/* WhatsApp */}
                            <button
                              onClick={() => {
                                const matchedCust = customers.find(
                                  c => (q.customerId && c.id === q.customerId) || c.name === q.customerName
                                );
                                openWhatsAppModal(matchedCust?.phone || '', q.customerName, 'QUOTATION_SHARE', {
                                  quotationNumber: q.quotationNumber,
                                  capacityKw: q.capacityKw,
                                  amount: totalCost
                                });
                              }}
                              className="p-1.5 text-emerald-600 hover:bg-emerald-50 rounded-lg transition-colors"
                              title="Share on WhatsApp"
                            >
                              <MessageSquare className="w-4 h-4" />
                            </button>

                            {/* Email Quotation */}
                            <button
                              onClick={() => {
                                const matchedCust = customers.find(
                                  c => (q.customerId && c.id === q.customerId) || c.name === q.customerName
                                );
                                openEmailModal({
                                  recipientEmail: matchedCust?.email || '',
                                  recipientName: q.customerName,
                                  type: 'QUOTATION_SHARE',
                                  data: {
                                    quotationNumber: q.quotationNumber,
                                    capacityKw: q.capacityKw,
                                    amount: totalCost,
                                    validUntil: q.validUntil
                                  }
                                });
                              }}
                              className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                              title="Email Quotation via Gmail"
                            >
                              <Mail className="w-4 h-4" />
                            </button>

                            {/* Delete */}
                            {canDeleteQuotations && (
                              <button
                                onClick={() => handleDeleteQuotation(q.id, q.quotationNumber)}
                                className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                                title="Delete Quotation"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* NEW / EDIT LEAD MODAL */}
      {isNewLeadOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs animate-in fade-in">
          <div className="w-full max-w-2xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden max-h-[92vh] flex flex-col">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 bg-slate-50 shrink-0">
              <h3 className="font-bold text-base text-slate-900">
                {editingLead ? 'Edit Solar Lead' : 'Add New Solar Inquiry'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setIsNewLeadOpen(false);
                  setEditingLead(null);
                  setLeadFormError('');
                }}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveLead} className="p-5 space-y-4 overflow-y-auto">
              {leadFormError && (
                <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-700">
                  {leadFormError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Contact Person *</label>
                  <input
                    type="text"
                    required
                    value={leadForm.customerName}
                    onChange={e => setLeadForm({ ...leadForm, customerName: e.target.value })}
                    className="w-full text-xs border border-slate-200 rounded-xl p-2.5 focus:ring-2 focus:ring-amber-500"
                    placeholder="e.g. Ramesh Patel"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Company / Facility Name</label>
                  <input
                    type="text"
                    value={leadForm.companyName}
                    onChange={e => setLeadForm({ ...leadForm, companyName: e.target.value })}
                    className="w-full text-xs border border-slate-200 rounded-xl p-2.5"
                    placeholder="e.g. Acme Polymers"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Phone Number *</label>
                  <input
                    type="tel"
                    required
                    value={leadForm.phone}
                    onChange={e => setLeadForm({ ...leadForm, phone: e.target.value })}
                    className="w-full text-xs border border-slate-200 rounded-xl p-2.5"
                    placeholder="+91 98250 12345"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Email</label>
                  <input
                    type="email"
                    value={leadForm.email}
                    onChange={e => setLeadForm({ ...leadForm, email: e.target.value })}
                    className="w-full text-xs border border-slate-200 rounded-xl p-2.5"
                    placeholder="info@acme.com"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Site Address</label>
                  <input
                    type="text"
                    value={leadForm.address}
                    onChange={e => setLeadForm({ ...leadForm, address: e.target.value })}
                    placeholder="e.g. Plot 42, GIDC Phase II"
                    className="w-full text-xs border border-slate-200 rounded-xl p-2.5"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">City / Region</label>
                  <input
                    type="text"
                    value={leadForm.city}
                    onChange={e => setLeadForm({ ...leadForm, city: e.target.value })}
                    placeholder="e.g. Ahmedabad"
                    className="w-full text-xs border border-slate-200 rounded-xl p-2.5"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Est. Solar Capacity (kW)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    value={leadForm.solarCapacityKw || ''}
                    onChange={e => {
                      const kw = Number(e.target.value) || 0;
                      setLeadForm(prev => ({
                        ...prev,
                        solarCapacityKw: kw,
                        estimatedValue: !editingLead || !prev.estimatedValue ? kw * 48000 : prev.estimatedValue
                      }));
                    }}
                    placeholder="e.g. 10"
                    className="w-full text-xs border border-slate-200 rounded-xl p-2.5 font-bold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Est. Project Value (₹)</label>
                  <input
                    type="number"
                    min="0"
                    value={leadForm.estimatedValue || ''}
                    onChange={e => setLeadForm({ ...leadForm, estimatedValue: Number(e.target.value) || 0 })}
                    placeholder="e.g. 480000"
                    className="w-full text-xs border border-slate-200 rounded-xl p-2.5"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Lead Status</label>
                  <select
                    value={leadForm.status}
                    onChange={e => setLeadForm({ ...leadForm, status: e.target.value as LeadStatus })}
                    className="w-full text-xs border border-slate-200 rounded-xl p-2.5 bg-white"
                  >
                    <option value="NEW">NEW</option>
                    <option value="CONTACTED">CONTACTED</option>
                    <option value="QUALIFIED">QUALIFIED</option>
                    <option value="SITE SURVEY">SITE SURVEY</option>
                    <option value="PROPOSAL">PROPOSAL</option>
                    <option value="NEGOTIATION">NEGOTIATION</option>
                    <option value="WON">WON</option>
                    <option value="LOST">LOST</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Lead Source</label>
                  <select
                    value={
                      [
                        'Direct Referral',
                        'Website',
                        'Google Ads',
                        'IndiaMART',
                        'Justdial',
                        'Exhibition',
                        'Cold Call',
                        'Channel Partner',
                        'Other'
                      ].includes(leadForm.source)
                        ? leadForm.source
                        : 'CUSTOM'
                    }
                    onChange={e => {
                      if (e.target.value !== 'CUSTOM') {
                        setLeadForm({ ...leadForm, source: e.target.value });
                      }
                    }}
                    className="w-full text-xs border border-slate-200 rounded-xl p-2.5 bg-white"
                  >
                    <option value="Direct Referral">Direct Referral</option>
                    <option value="Website">Website</option>
                    <option value="Google Ads">Google Ads</option>
                    <option value="IndiaMART">IndiaMART</option>
                    <option value="Justdial">Justdial</option>
                    <option value="Exhibition">Exhibition</option>
                    <option value="Cold Call">Cold Call</option>
                    <option value="Channel Partner">Channel Partner</option>
                    <option value="Other">Other</option>
                    {![
                      'Direct Referral',
                      'Website',
                      'Google Ads',
                      'IndiaMART',
                      'Justdial',
                      'Exhibition',
                      'Cold Call',
                      'Channel Partner',
                      'Other'
                    ].includes(leadForm.source) && (
                      <option value="CUSTOM">{leadForm.source}</option>
                    )}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Assigned Salesperson</label>
                  <select
                    value={leadForm.assignedSalespersonId}
                    onChange={e => {
                      const empId = e.target.value;
                      if (!empId) {
                        setLeadForm({ ...leadForm, assignedSalespersonId: '', assignedSalespersonName: '' });
                        return;
                      }
                      const emp = employees.find(em => em.id === empId);
                      setLeadForm({
                        ...leadForm,
                        assignedSalespersonId: empId,
                        assignedSalespersonName: emp ? emp.name : leadForm.assignedSalespersonName
                      });
                    }}
                    className="w-full text-xs border border-slate-200 rounded-xl p-2.5 bg-white"
                  >
                    <option value="">Unassigned</option>
                    {employees.map(emp => (
                      <option key={emp.id} value={emp.id}>
                        {emp.name}{emp.designation ? ` (${emp.designation})` : ''}
                      </option>
                    ))}
                    {leadForm.assignedSalespersonId &&
                      !employees.some(emp => emp.id === leadForm.assignedSalespersonId) && (
                        <option value={leadForm.assignedSalespersonId}>
                          {leadForm.assignedSalespersonName || leadForm.assignedSalespersonId}
                        </option>
                      )}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Next Follow-Up Date</label>
                  <input
                    type="date"
                    value={leadForm.nextFollowUpDate}
                    onChange={e => setLeadForm({ ...leadForm, nextFollowUpDate: e.target.value })}
                    className="w-full text-xs border border-slate-200 rounded-xl p-2.5"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Requirement / Inquiry Notes</label>
                <textarea
                  rows={2}
                  value={leadForm.notes}
                  onChange={e => setLeadForm({ ...leadForm, notes: e.target.value })}
                  placeholder="e.g. Rooftop solar requirement, sanctioned load, phase details..."
                  className="w-full text-xs border border-slate-200 rounded-xl p-2.5"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => {
                    setIsNewLeadOpen(false);
                    setEditingLead(null);
                    setLeadFormError('');
                  }}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingLead}
                  className="px-5 py-2 text-xs font-bold text-white bg-amber-500 hover:bg-amber-600 disabled:opacity-50 rounded-xl shadow-2xs"
                >
                  {isSavingLead
                    ? 'Saving to MySQL...'
                    : editingLead
                    ? 'Save Lead Changes'
                    : 'Register Lead'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* DYNAMIC SOLAR QUOTATION GENERATOR MODAL */}
      <QuotationModal
        isOpen={isNewQuotationOpen}
        onClose={() => {
          setIsNewQuotationOpen(false);
          setEditQuotation(null);
        }}
        onSave={handleSaveQuotation}
        editQuotation={editQuotation}
        customers={customers}
      />

      {/* 6-PAGE PROFESSIONAL PDF PREVIEW MODAL */}
      <QuotationPdfPreviewModal
        isOpen={isPreviewOpen}
        onClose={() => {
          setIsPreviewOpen(false);
          setPreviewQuotation(null);
        }}
        quotation={previewQuotation}
      />

      {/* CREATE / EDIT CUSTOMER MODAL */}
      {isNewCustomerOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs animate-in fade-in overflow-y-auto">
          <div className="w-full max-w-2xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden my-auto">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 bg-slate-50">
              <div className="flex items-center gap-2.5">
                <Building2 className="w-5 h-5 text-amber-500" />
                <div>
                  <h3 className="font-bold text-base text-slate-900">
                    {editingCustomer
                      ? `Edit Customer — ${editingCustomer.name}`
                      : 'Add New Commercial / Industrial Customer'}
                  </h3>
                  {editingCustomer?.customerCode && (
                    <p className="text-[11px] font-mono text-slate-500">
                      Code: {editingCustomer.customerCode}
                    </p>
                  )}
                </div>
              </div>
              <button
                type="button"
                disabled={isSavingCustomer}
                onClick={() => {
                  setIsNewCustomerOpen(false);
                  setEditingCustomer(null);
                }}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveCustomerForm} className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
              {customerErrors.general && (
                <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl flex items-center gap-2">
                  <span className="font-bold">Error:</span> {customerErrors.general}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Customer / Contact Person *</label>
                  <input
                    type="text"
                    required
                    value={customerForm.name}
                    onChange={e => {
                      setCustomerForm({ ...customerForm, name: e.target.value });
                      if (customerErrors.name) setCustomerErrors({ ...customerErrors, name: '' });
                    }}
                    className={`w-full text-xs border rounded-xl p-2.5 focus:ring-2 focus:ring-amber-500 ${
                      customerErrors.name ? 'border-red-400 bg-red-50/50' : 'border-slate-200'
                    }`}
                    placeholder="e.g. Ramesh Patel"
                  />
                  {customerErrors.name && (
                    <p className="text-[11px] text-red-600 font-medium mt-1">{customerErrors.name}</p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Company / Enterprise Name</label>
                  <input
                    type="text"
                    value={customerForm.companyName}
                    onChange={e => {
                      setCustomerForm({ ...customerForm, companyName: e.target.value });
                      if (customerErrors.companyName) setCustomerErrors({ ...customerErrors, companyName: '' });
                    }}
                    className={`w-full text-xs border rounded-xl p-2.5 ${
                      customerErrors.companyName ? 'border-red-400 bg-red-50/50' : 'border-slate-200'
                    }`}
                    placeholder="e.g. Acme Polymers Ltd"
                  />
                  {customerErrors.companyName && (
                    <p className="text-[11px] text-red-600 font-medium mt-1">{customerErrors.companyName}</p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Phone Number</label>
                  <input
                    type="tel"
                    value={customerForm.phone}
                    onChange={e => {
                      setCustomerForm({ ...customerForm, phone: e.target.value });
                      if (customerErrors.phone) setCustomerErrors({ ...customerErrors, phone: '' });
                    }}
                    className={`w-full text-xs border rounded-xl p-2.5 ${
                      customerErrors.phone ? 'border-red-400 bg-red-50/50' : 'border-slate-200'
                    }`}
                    placeholder="+91 98250 12345"
                  />
                  {customerErrors.phone && (
                    <p className="text-[11px] text-red-600 font-medium mt-1">{customerErrors.phone}</p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Email Address (Portal Username)</label>
                  <input
                    type="email"
                    value={customerForm.email}
                    onChange={e => {
                      setCustomerForm({ ...customerForm, email: e.target.value });
                      if (customerErrors.email) setCustomerErrors({ ...customerErrors, email: '' });
                    }}
                    className={`w-full text-xs border rounded-xl p-2.5 ${
                      customerErrors.email ? 'border-red-400 bg-red-50/50' : 'border-slate-200'
                    }`}
                    placeholder="contact@acme.com"
                  />
                  {customerErrors.email && (
                    <p className="text-[11px] text-red-600 font-medium mt-1">{customerErrors.email}</p>
                  )}
                </div>
              </div>

              {/* Portal Login Password Input (Create Mode Only) */}
              {!editingCustomer && (
                <div className="p-3.5 bg-amber-50/60 rounded-2xl border border-amber-200/80 space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5 text-amber-600" />
                      <label className="block text-xs font-bold text-slate-800">
                        Customer Portal Login Password *
                      </label>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const gen = 'SolarUrja@' + Math.floor(1000 + Math.random() * 9000);
                        setCustomerForm({ ...customerForm, password: gen });
                        setShowCreatePassword(true);
                        if (customerErrors.password) setCustomerErrors({ ...customerErrors, password: '' });
                      }}
                      className="text-[11px] font-bold text-amber-700 hover:text-amber-800 hover:underline cursor-pointer"
                    >
                      Generate Random
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      type={showCreatePassword ? 'text' : 'password'}
                      required
                      value={customerForm.password}
                      onChange={e => {
                        setCustomerForm({ ...customerForm, password: e.target.value });
                        if (customerErrors.password) setCustomerErrors({ ...customerErrors, password: '' });
                      }}
                      className={`w-full text-xs border bg-white rounded-xl p-2.5 pr-8 focus:ring-2 focus:ring-amber-500 ${
                        customerErrors.password ? 'border-red-400 bg-red-50/50' : 'border-slate-200'
                      }`}
                      placeholder="Set customer portal login password (min 6 chars)"
                    />
                    <button
                      type="button"
                      onClick={() => setShowCreatePassword(!showCreatePassword)}
                      className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                      title={showCreatePassword ? 'Hide password' : 'Show password'}
                    >
                      {showCreatePassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                  {customerErrors.password && (
                    <p className="text-[11px] text-red-600 font-medium">{customerErrors.password}</p>
                  )}
                  <p className="text-[11px] text-slate-500 leading-normal">
                    The customer will use their email and this password to sign into the Customer Portal to view project timelines and documents.
                  </p>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Customer Type</label>
                  <select
                    value={customerForm.customerType}
                    onChange={e => setCustomerForm({ ...customerForm, customerType: e.target.value as any })}
                    className="w-full text-xs border border-slate-200 rounded-xl p-2.5 bg-white"
                  >
                    <option value="Commercial">Commercial</option>
                    <option value="Industrial">Industrial</option>
                    <option value="Residential">Residential</option>
                    <option value="Agricultural">Agricultural</option>
                  </select>
                </div>
                {editingCustomer && (
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Account Status</label>
                    <select
                      value={customerForm.status}
                      onChange={e => setCustomerForm({ ...customerForm, status: e.target.value as Customer['status'] })}
                      className="w-full text-xs border border-slate-200 rounded-xl p-2.5 bg-white font-semibold"
                    >
                      <option value="ACTIVE">ACTIVE</option>
                      <option value="INACTIVE">INACTIVE</option>
                      <option value="ON HOLD">ON HOLD</option>
                      <option value="COMPLETED">COMPLETED</option>
                    </select>
                  </div>
                )}
                <div className={editingCustomer ? '' : 'sm:col-span-2'}>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Site / Factory Address</label>
                  <input
                    type="text"
                    value={customerForm.siteAddress}
                    onChange={e => setCustomerForm({ ...customerForm, siteAddress: e.target.value })}
                    className="w-full text-xs border border-slate-200 rounded-xl p-2.5"
                    placeholder="Plot No. 42, GIDC Phase II"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">State / Union Territory</label>
                  <StateAutocomplete
                    id="customer-form-state"
                    value={customerForm.state}
                    onChange={handleCustomerStateChange}
                    placeholder="Search State / UT..."
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">City / Region</label>
                  <CityAutocomplete
                    id="customer-form-city"
                    stateName={customerForm.state}
                    value={customerForm.city}
                    onChange={city => setCustomerForm(prev => ({ ...prev, city }))}
                    placeholder="Search City / Town..."
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Pincode</label>
                  <input
                    type="text"
                    maxLength={10}
                    value={customerForm.pincode}
                    onChange={e => setCustomerForm({ ...customerForm, pincode: e.target.value })}
                    className="w-full text-xs border border-slate-200 rounded-xl p-2.5 tabular-nums"
                    placeholder="380001"
                  />
                </div>
              </div>

              {editingCustomer && (
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-xs font-bold text-slate-800">GST, Billing &amp; DISCOM Details</span>
                    <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={customerForm.gstApplicable}
                        onChange={e => {
                          const checked = e.target.checked;
                          setCustomerForm(prev => ({
                            ...prev,
                            gstApplicable: checked,
                            defaultGstRate: checked ? prev.defaultGstRate : '0'
                          }));
                        }}
                        className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                      />
                      GST Applicable
                    </label>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">GST Type</label>
                      <select
                        value={customerForm.gstType}
                        onChange={e => {
                          const nextType = e.target.value as any;
                          setCustomerForm(prev => ({
                            ...prev,
                            gstType: nextType,
                            gstApplicable: nextType === 'EXEMPT' ? false : (nextType === 'REGULAR' ? true : prev.gstApplicable),
                            defaultGstRate: nextType === 'EXEMPT' ? '0' : prev.defaultGstRate
                          }));
                        }}
                        className="w-full text-xs border border-slate-200 rounded-xl p-2 bg-white"
                      >
                        <option value="REGULAR">Regular (Taxable)</option>
                        <option value="UNREGISTERED">Unregistered / B2C</option>
                        <option value="COMPOSITION">Composition</option>
                        <option value="EXEMPT">GST Exempt (0%)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">GSTIN (15-Char)</label>
                      <input
                        type="text"
                        maxLength={15}
                        value={customerForm.gstNumber}
                        onChange={e => {
                          const clean = e.target.value.toUpperCase().replace(/\s+/g, '');
                          const code = extractStateCodeFromGstin(clean);
                          const detectedState =
                            resolveIndiaStateFromGstin(clean) ||
                            (code && INDIAN_GST_STATE_CODES[code]
                              ? normalizeIndiaStateName(INDIAN_GST_STATE_CODES[code])
                              : '');
                          setCustomerForm(prev => ({
                            ...prev,
                            gstNumber: clean,
                            state: detectedState || prev.state,
                            city: detectedState
                              ? isCityInIndiaState(prev.city, detectedState)
                                ? prev.city
                                : ''
                              : prev.city
                          }));
                          if (customerErrors.gstNumber) setCustomerErrors({ ...customerErrors, gstNumber: '' });
                        }}
                        className={`w-full text-xs font-mono border rounded-xl p-2 uppercase bg-white ${
                          customerErrors.gstNumber ? 'border-red-400' : 'border-slate-200'
                        }`}
                        placeholder="24AABCU9603R1ZM"
                      />
                      {customerErrors.gstNumber && (
                        <p className="text-[11px] text-red-600 mt-0.5">{customerErrors.gstNumber}</p>
                      )}
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">Default GST % (0–100)</label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step="0.01"
                        value={customerForm.defaultGstRate}
                        onChange={e => {
                          setCustomerForm({ ...customerForm, defaultGstRate: e.target.value });
                          if (customerErrors.defaultGstRate) setCustomerErrors({ ...customerErrors, defaultGstRate: '' });
                        }}
                        className={`w-full text-xs border rounded-xl p-2 tabular-nums bg-white ${
                          customerErrors.defaultGstRate ? 'border-red-400' : 'border-slate-200'
                        }`}
                        placeholder="Optional (e.g. 13.8, 18)"
                      />
                      {customerErrors.defaultGstRate && (
                        <p className="text-[11px] text-red-600 mt-0.5">{customerErrors.defaultGstRate}</p>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">Electricity Consumer No.</label>
                      <input
                        type="text"
                        value={customerForm.electricityConsumerNo}
                        onChange={e => setCustomerForm({ ...customerForm, electricityConsumerNo: e.target.value })}
                        className="w-full text-xs border border-slate-200 rounded-xl p-2 bg-white"
                        placeholder="e.g. 10045829103"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">Sanctioned Load (kW)</label>
                      <input
                        type="number"
                        min={0}
                        step="0.1"
                        value={customerForm.sanctionedLoadKw}
                        onChange={e => setCustomerForm({ ...customerForm, sanctionedLoadKw: e.target.value })}
                        className="w-full text-xs border border-slate-200 rounded-xl p-2 tabular-nums bg-white"
                        placeholder="e.g. 25"
                      />
                    </div>
                  </div>
                </div>
              )}

              {!editingCustomer && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Solar Plant Capacity (kW)</label>
                    <input
                      type="number"
                      value={customerForm.capacityKw}
                      onChange={e => {
                        const kw = Number(e.target.value);
                        setCustomerForm({ ...customerForm, capacityKw: kw, estimatedValue: kw * 50000 });
                      }}
                      className="w-full text-xs border border-slate-200 rounded-xl p-2.5 font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Contract Value (₹)</label>
                    <input
                      type="number"
                      value={customerForm.estimatedValue}
                      onChange={e => setCustomerForm({ ...customerForm, estimatedValue: Number(e.target.value) })}
                      className="w-full text-xs border border-slate-200 rounded-xl p-2.5"
                    />
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  disabled={isSavingCustomer}
                  onClick={() => {
                    setIsNewCustomerOpen(false);
                    setEditingCustomer(null);
                  }}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingCustomer}
                  className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-bold text-white bg-amber-500 hover:bg-amber-600 disabled:opacity-60 rounded-xl shadow-2xs cursor-pointer"
                >
                  {isSavingCustomer && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {editingCustomer ? 'Save Customer Changes' : 'Create Customer & Project'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* DELETE / DEACTIVATE CUSTOMER CONFIRMATION MODAL */}
      {deleteModalCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in">
          <div className="w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 bg-rose-50/70">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-rose-100 border border-rose-200 flex items-center justify-center text-rose-700">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-base text-slate-900">Delete Customer</h3>
                  <p className="text-[11px] text-slate-600">Data Integrity &amp; Linked Records Verification</p>
                </div>
              </div>
              <button
                type="button"
                disabled={isProcessingDelete}
                onClick={() => setDeleteModalCustomer(null)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-sm text-slate-900">{deleteModalCustomer.name}</span>
                  {deleteModalCustomer.customerCode && (
                    <span className="font-mono text-[11px] bg-white px-2 py-0.5 border border-slate-200 rounded text-slate-600">
                      {deleteModalCustomer.customerCode}
                    </span>
                  )}
                </div>
                {deleteModalCustomer.companyName && (
                  <p className="text-slate-600">{deleteModalCustomer.companyName}</p>
                )}
                <p className="text-slate-500 tabular-nums">
                  {deleteModalCustomer.phone}{deleteModalCustomer.email ? ` · ${deleteModalCustomer.email}` : ''}
                </p>
              </div>

              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-900 leading-relaxed">
                <strong>Warning:</strong> Deleting a customer can affect linked projects, quotations, invoices, receipts, and accounting ledgers.
              </div>

              {isCheckingCustomerDeps ? (
                <div className="py-5 flex items-center justify-center gap-2 text-slate-600">
                  <Loader2 className="w-4 h-4 animate-spin text-amber-500" />
                  <span>Checking linked projects, quotations, invoices, and ledger entries in MySQL...</span>
                </div>
              ) : customerDeps ? (
                customerDeps.hasLinks ? (
                  <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl space-y-2.5">
                    <p className="font-bold text-rose-800">
                      Permanent deletion blocked — {customerDeps.totalLinked} linked record(s) found:
                    </p>
                    <div className="grid grid-cols-2 gap-1.5 text-[11px] text-rose-900">
                      {customerDeps.links.projects > 0 && <span>• Projects: <strong>{customerDeps.links.projects}</strong></span>}
                      {customerDeps.links.quotations > 0 && <span>• Quotations: <strong>{customerDeps.links.quotations}</strong></span>}
                      {customerDeps.links.invoices > 0 && <span>• Sales Invoices: <strong>{customerDeps.links.invoices}</strong></span>}
                      {customerDeps.links.receipts > 0 && <span>• Payment Receipts: <strong>{customerDeps.links.receipts}</strong></span>}
                      {customerDeps.links.boms > 0 && <span>• BOMs: <strong>{customerDeps.links.boms}</strong></span>}
                      {customerDeps.links.salesReturns > 0 && <span>• Sales Returns: <strong>{customerDeps.links.salesReturns}</strong></span>}
                      {customerDeps.links.serviceTickets > 0 && <span>• Service Tickets: <strong>{customerDeps.links.serviceTickets}</strong></span>}
                      {customerDeps.links.amcContracts > 0 && <span>• AMC Contracts: <strong>{customerDeps.links.amcContracts}</strong></span>}
                      {customerDeps.links.siteSurveys > 0 && <span>• Site Surveys: <strong>{customerDeps.links.siteSurveys}</strong></span>}
                      {customerDeps.links.journalEntries > 0 && <span>• Ledger Journals: <strong>{customerDeps.links.journalEntries}</strong></span>}
                    </div>
                    <p className="text-[11px] text-slate-700 pt-1">
                      To preserve historical invoices, payments, projects, and accounting integrity, deactivate this customer instead of deleting permanently.
                    </p>
                  </div>
                ) : (
                  <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800">
                    No linked projects, quotations, invoices, payments, or ledger entries were found. This customer record can be safely deleted permanently.
                  </div>
                )
              ) : null}

              {deleteDepsError && (
                <div className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-xl">
                  {deleteDepsError}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  disabled={isProcessingDelete}
                  onClick={() => setDeleteModalCustomer(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-800 cursor-pointer"
                >
                  Cancel
                </button>

                {!isCheckingCustomerDeps &&
                  !['INACTIVE', 'DISABLED', 'CANCELLED'].includes(String(deleteModalCustomer.status || '').toUpperCase()) && (
                    <button
                      type="button"
                      disabled={isProcessingDelete}
                      onClick={handleDeactivateCustomerFromModal}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-amber-900 bg-amber-100 hover:bg-amber-200 border border-amber-300 rounded-xl disabled:opacity-50 cursor-pointer"
                    >
                      {isProcessingDelete ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Ban className="w-3.5 h-3.5" />}
                      Deactivate Customer
                    </button>
                  )}

                {!isCheckingCustomerDeps && customerDeps && !customerDeps.hasLinks && (
                  <button
                    type="button"
                    disabled={isProcessingDelete}
                    onClick={handleConfirmPermanentDelete}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-xl shadow-2xs disabled:opacity-50 cursor-pointer"
                  >
                    {isProcessingDelete ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                    Confirm Permanent Delete
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* UPDATE CUSTOMER PASSWORD MODAL */}
      {isUpdatePasswordOpen && passwordModalCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs animate-in fade-in">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 bg-slate-50">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-amber-100 border border-amber-200 flex items-center justify-center text-amber-700">
                  <KeyRound className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-base text-slate-900">Update Portal Password</h3>
                  <p className="text-[11px] text-slate-500">Customer Portal Login Credentials</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsUpdatePasswordOpen(false)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setPasswordError('');
                const clean = newCustomerPassword.trim();
                if (!clean) {
                  setPasswordError('Password cannot be empty');
                  return;
                }
                if (clean.length < 4) {
                  setPasswordError('Password should be at least 4 characters long');
                  return;
                }
                if (clean !== confirmCustomerPassword.trim()) {
                  setPasswordError('Passwords do not match');
                  return;
                }

                try {
                  await storageService.updateCustomerPassword(passwordModalCustomer.id, clean);
                  showToast(`Portal password updated successfully for ${passwordModalCustomer.name}`, 'success');
                  setIsUpdatePasswordOpen(false);
                  triggerRefresh();
                } catch (err: any) {
                  setPasswordError(err?.message || 'Failed to update customer password in MySQL');
                }
              }}
              className="p-5 space-y-4"
            >
              {/* Customer Account Info */}
              <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200/80 space-y-1 text-xs">
                <div className="flex items-center justify-between font-bold text-slate-900">
                  <span>{passwordModalCustomer.name}</span>
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200 uppercase">
                    {passwordModalCustomer.customerType}
                  </span>
                </div>
                {passwordModalCustomer.companyName && (
                  <p className="text-slate-500 text-[11px]">{passwordModalCustomer.companyName}</p>
                )}
                <div className="pt-2 mt-2 border-t border-slate-200 flex items-center justify-between text-slate-600 text-[11px]">
                  <span>Login Email: <strong>{passwordModalCustomer.email || 'None'}</strong></span>
                  <span>Phone: <strong>{passwordModalCustomer.phone}</strong></span>
                </div>
              </div>

              {passwordError && (
                <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl flex items-center gap-2">
                  <span className="font-bold">Error:</span> {passwordError}
                </div>
              )}

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-bold text-slate-700">New Portal Password *</label>
                  <button
                    type="button"
                    onClick={() => {
                      const gen = 'SolarUrja@' + Math.floor(1000 + Math.random() * 9000);
                      setNewCustomerPassword(gen);
                      setConfirmCustomerPassword(gen);
                      setShowUpdatePassword(true);
                      setPasswordError('');
                    }}
                    className="text-[11px] font-semibold text-amber-700 hover:text-amber-800 hover:underline cursor-pointer"
                  >
                    Generate Random
                  </button>
                </div>
                <div className="relative">
                  <input
                    type={showUpdatePassword ? 'text' : 'password'}
                    required
                    value={newCustomerPassword}
                    onChange={(e) => {
                      setNewCustomerPassword(e.target.value);
                      if (passwordError) setPasswordError('');
                    }}
                    className="w-full text-xs border border-slate-200 rounded-xl p-2.5 pr-8 focus:ring-2 focus:ring-amber-500"
                    placeholder="Enter new password (min 6 chars)"
                  />
                  <button
                    type="button"
                    onClick={() => setShowUpdatePassword(!showUpdatePassword)}
                    className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                    title={showUpdatePassword ? 'Hide password' : 'Show password'}
                  >
                    {showUpdatePassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Confirm New Password *</label>
                <input
                  type={showUpdatePassword ? 'text' : 'password'}
                  required
                  value={confirmCustomerPassword}
                  onChange={(e) => {
                    setConfirmCustomerPassword(e.target.value);
                    if (passwordError) setPasswordError('');
                  }}
                  className="w-full text-xs border border-slate-200 rounded-xl p-2.5 focus:ring-2 focus:ring-amber-500"
                  placeholder="Confirm new password"
                />
              </div>

              <div className="p-3 bg-amber-50/70 rounded-xl border border-amber-200/70 text-[11px] text-amber-900 leading-relaxed">
                The customer will immediately use their email (<strong>{passwordModalCustomer.email || 'customer email'}</strong>) and this updated password to sign in to the Client Portal.
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsUpdatePasswordOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 text-xs font-bold text-white bg-amber-500 hover:bg-amber-600 rounded-xl shadow-2xs cursor-pointer"
                >
                  Update Password
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
