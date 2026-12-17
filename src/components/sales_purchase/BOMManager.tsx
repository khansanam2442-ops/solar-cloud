import React, { useState, useMemo, useEffect } from 'react';
import { useApp } from '../../context/AppContext';
import { useAuth } from '../../context/AuthContext';
import { storageService } from '../../services/storage';
import { useModuleData } from '../../hooks/useModuleData';
import { BillOfMaterials, BOMItem, Customer } from '../../types/solar';
import {
  validateBOM,
  validateBOMLineItems,
  isInstallationChargeBOMItem
} from '../../services/validation';
import {
  Layers,
  Plus,
  Search,
  CheckCircle,
  Clock,
  Send,
  Trash2,
  Eye,
  X,
  FileSpreadsheet,
  Building2,
  ShieldCheck,
  Check,
  Truck,
  Loader2,
  Pencil,
  UserPlus
} from 'lucide-react';
import { EWayBillModal } from './EWayBillModal';
import { SearchableCustomerSelect } from '../common/SearchableCustomerSelect';
import { QuickCustomerModal } from '../common/QuickCustomerModal';

type DraftBOMItem = Omit<BOMItem, 'id'> & { id?: string };

export const BOMManager: React.FC = () => {
  const { refreshTrigger, triggerRefresh, showToast } = useApp();
  const { currentUser, hasPermission, isCustomer } = useAuth();
  const canManageBom = !isCustomer && hasPermission('inventory.bom_manage');
  const canEditBom = !isCustomer && (hasPermission('inventory.bom_edit') || canManageBom);

  const [localUpdateCounter, setLocalUpdateCounter] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [isFormModalOpen, setIsFormModalOpen] = useState(false);
  const [editingBOM, setEditingBOM] = useState<BillOfMaterials | null>(null);
  const [viewingBOMId, setViewingBOMId] = useState<string | null>(null);
  const [ewayBOMId, setEwayBOMId] = useState<string | null>(null);
  const [confirmDeleteBOM, setConfirmDeleteBOM] = useState<BillOfMaterials | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [allocatingId, setAllocatingId] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Form state for create/edit BOM
  const [formCustomerId, setFormCustomerId] = useState('');
  const [formCustomerName, setFormCustomerName] = useState('');
  const [formProjectId, setFormProjectId] = useState('');
  const [formWarehouseId, setFormWarehouseId] = useState('');
  const [formVersion, setFormVersion] = useState('v1.0');
  const [formStatus, setFormStatus] = useState<BillOfMaterials['status']>('DRAFT');
  const [formNotes, setFormNotes] = useState('');
  const [formItems, setFormItems] = useState<DraftBOMItem[]>([]);
  const [bomError, setBOMError] = useState<string>('');
  const [lineItemError, setLineItemError] = useState<string>('');
  const [isQuickCustomerOpen, setIsQuickCustomerOpen] = useState(false);
  const [quickCustomerPrefill, setQuickCustomerPrefill] = useState('');

  // Item currently being added in modal
  const [selectedProductId, setSelectedProductId] = useState('');
  const [itemRequiredQty, setItemRequiredQty] = useState<number>(1);
  const [customDescription, setCustomDescription] = useState('');

  const { revision } = useModuleData(['boms', 'customers', 'projects', 'products', 'warehouses']);

  useEffect(() => {
    const handleStorageUpdate = () => setLocalUpdateCounter(c => c + 1);
    window.addEventListener('solarpulse_storage_updated', handleStorageUpdate);
    return () => window.removeEventListener('solarpulse_storage_updated', handleStorageUpdate);
  }, []);

  // Fetch reactive data
  const boms = useMemo(() => storageService.getBOMs(), [refreshTrigger, localUpdateCounter, revision]);
  const customers = useMemo(() => storageService.getCustomers(), [refreshTrigger, localUpdateCounter, revision]);
  const projects = useMemo(() => storageService.getProjects(), [refreshTrigger, localUpdateCounter, revision]);
  const products = useMemo(() => storageService.getProducts(), [refreshTrigger, localUpdateCounter, revision]);
  const warehouses = useMemo(() => storageService.getWarehouses(), [refreshTrigger, localUpdateCounter, revision]);

  const customerProjects = useMemo(() => {
    if (!formCustomerId) return projects;
    return projects.filter(
      p =>
        p.customerId === formCustomerId ||
        (formCustomerName &&
          (p.customerName || '').trim().toLowerCase() === formCustomerName.trim().toLowerCase())
    );
  }, [projects, formCustomerId, formCustomerName]);

  const otherProjects = useMemo(() => {
    if (!formCustomerId) return [];
    const matchedIds = new Set(customerProjects.map(p => p.id));
    return projects.filter(p => !matchedIds.has(p.id));
  }, [projects, customerProjects, formCustomerId]);

  const selectedBOMForView = useMemo(
    () => (viewingBOMId ? boms.find(b => b.id === viewingBOMId) || null : null),
    [boms, viewingBOMId]
  );
  const selectedBOMForEWayBill = useMemo(
    () => (ewayBOMId ? boms.find(b => b.id === ewayBOMId) || null : null),
    [boms, ewayBOMId]
  );

  const filteredBOMs = useMemo(() => {
    const q = (searchQuery || '').toLowerCase().trim();

    return boms.filter(bom => {
      const matchesSearch =
        !q ||
        (bom.bomNumber || '').toLowerCase().includes(q) ||
        (bom.projectTitle || '').toLowerCase().includes(q) ||
        (bom.customerName || '').toLowerCase().includes(q);

      const matchesStatus = statusFilter === 'ALL' || bom.status === statusFilter;
      return matchesSearch && matchesStatus;
    });
  }, [boms, searchQuery, statusFilter]);

  const resetBOMForm = () => {
    setEditingBOM(null);
    setFormCustomerId('');
    setFormCustomerName('');
    setFormProjectId('');
    setFormWarehouseId('');
    setFormVersion('v1.0');
    setFormStatus('DRAFT');
    setFormNotes('');
    setFormItems([]);
    setSelectedProductId('');
    setItemRequiredQty(1);
    setCustomDescription('');
    setBOMError('');
    setLineItemError('');
    setIsQuickCustomerOpen(false);
    setQuickCustomerPrefill('');
  };

  const openCreateModal = () => {
    resetBOMForm();
    setIsFormModalOpen(true);
  };

  const openEditModal = (bom: BillOfMaterials) => {
    setViewingBOMId(null);
    setEditingBOM(bom);
    const linkedProj = projects.find(p => p.id === bom.projectId);
    const matchedCust =
      customers.find(c => c.id === bom.customerId) ||
      customers.find(c => c.id === linkedProj?.customerId) ||
      customers.find(
        c =>
          bom.customerName &&
          (c.name || '').trim().toLowerCase() === bom.customerName.trim().toLowerCase()
      );
    setFormCustomerId(matchedCust?.id || bom.customerId || linkedProj?.customerId || '');
    setFormCustomerName(matchedCust?.name || bom.customerName || linkedProj?.customerName || '');
    setFormProjectId(bom.projectId || '');
    setFormWarehouseId(bom.warehouseId || '');
    setFormVersion(bom.version || 'v1.0');
    setFormStatus(bom.status || 'DRAFT');
    setFormNotes(bom.notes || '');
    setFormItems((bom.items || []).map(it => ({ ...it })));
    setSelectedProductId('');
    setItemRequiredQty(1);
    setCustomDescription('');
    setBOMError('');
    setLineItemError('');
    setIsQuickCustomerOpen(false);
    setQuickCustomerPrefill('');
    setIsFormModalOpen(true);
  };

  const handleSelectCustomerForBOM = (cust: Customer | null) => {
    setBOMError('');
    if (!cust) {
      setFormCustomerId('');
      setFormCustomerName('');
      return;
    }
    setFormCustomerId(cust.id);
    setFormCustomerName(cust.name);
    const matchingProjects = projects.filter(
      p =>
        p.customerId === cust.id ||
        (p.customerName || '').trim().toLowerCase() === cust.name.trim().toLowerCase()
    );
    const currentProjMatches = matchingProjects.some(p => p.id === formProjectId);
    if (!currentProjMatches) {
      setFormProjectId(matchingProjects[0]?.id || cust.activeProjectId || '');
    }
  };

  const closeFormModal = () => {
    if (isSaving) return;
    setIsFormModalOpen(false);
    resetBOMForm();
  };

  // Handle adding line item to the draft form
  const handleAddLineItem = () => {
    setLineItemError('');

    if (!selectedProductId && !customDescription.trim()) {
      setLineItemError('Please select a product from catalog or enter a description.');
      showToast('Please select a product from catalog or enter a description', 'warning');
      return;
    }

    if (!Number.isFinite(itemRequiredQty) || itemRequiredQty <= 0) {
      setLineItemError('Quantity must be greater than zero.');
      showToast('Quantity must be greater than zero', 'warning');
      return;
    }

    const prod = products.find(p => p.id === selectedProductId);
    const unitCost = prod ? Number(prod.unitPrice || 0) : 0;

    const newItem: DraftBOMItem = {
      productId: prod?.id || '',
      productName: prod ? prod.name : customDescription.trim(),
      sku: prod ? prod.sku : `CUSTOM-${Date.now()}`,
      category: prod ? prod.category : 'General',
      requiredQty: itemRequiredQty,
      allocatedQty: 0,
      unit: prod ? prod.unit : 'NOS',
      estimatedUnitCost: unitCost,
      totalCost: Number((unitCost * itemRequiredQty).toFixed(2)),
      status: 'PENDING'
    };

    // Pre-validate for duplicate line item
    const dummyCandidate: BOMItem = { ...newItem, id: 'temp-new-item' };
    const dummyExisting: BOMItem[] = formItems.map((it, idx) => ({ ...it, id: it.id || `item-${idx}` }));
    const lineValidation = validateBOMLineItems([...dummyExisting, dummyCandidate]);
    if (!lineValidation.valid) {
      setLineItemError(lineValidation.message || 'Duplicate line item detected.');
      showToast(lineValidation.message || 'Duplicate line item detected.', 'warning');
      return;
    }

    setFormItems(prev => [...prev, newItem]);
    setSelectedProductId('');
    setItemRequiredQty(1);
    setCustomDescription('');
    setLineItemError('');
  };

  const handleUpdateLineItem = (index: number, patch: Partial<DraftBOMItem>) => {
    setLineItemError('');
    setFormItems(prev =>
      prev.map((it, i) => {
        if (i !== index) return it;
        const nextQty = patch.requiredQty !== undefined ? patch.requiredQty : it.requiredQty;
        const nextUnitCost =
          patch.estimatedUnitCost !== undefined ? patch.estimatedUnitCost : it.estimatedUnitCost;
        const safeQty = Number.isFinite(Number(nextQty)) ? Number(nextQty) : 0;
        const safeCost = Number.isFinite(Number(nextUnitCost)) ? Number(nextUnitCost) : 0;
        return {
          ...it,
          ...patch,
          requiredQty: safeQty,
          estimatedUnitCost: safeCost,
          totalCost: Number((safeQty * safeCost).toFixed(2))
        };
      })
    );
  };

  const handleRemoveLineItem = (index: number) => {
    setFormItems(prev => prev.filter((_, i) => i !== index));
    setLineItemError('');
  };

  const handleSaveBOM = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    setBOMError('');

    if (!formProjectId && !formCustomerId && !editingBOM) {
      const msg = 'Please select a customer or target project for this BOM.';
      setBOMError(msg);
      showToast(msg, 'warning');
      return;
    }

    if (formItems.length === 0) {
      const msg = 'Please add at least one line item to the BOM.';
      setBOMError(msg);
      showToast(msg, 'warning');
      return;
    }

    for (let i = 0; i < formItems.length; i++) {
      const it = formItems[i];
      if (!String(it.productName || '').trim()) {
        const msg = `Line item #${i + 1} must have an item description.`;
        setBOMError(msg);
        showToast(msg, 'warning');
        return;
      }
      if (!Number.isFinite(it.requiredQty) || it.requiredQty <= 0) {
        const msg = `Quantity for "${it.productName}" must be greater than zero.`;
        setBOMError(msg);
        showToast(msg, 'warning');
        return;
      }
      if (!Number.isFinite(it.estimatedUnitCost) || it.estimatedUnitCost < 0) {
        const msg = `Unit cost for "${it.productName}" cannot be negative.`;
        setBOMError(msg);
        showToast(msg, 'warning');
        return;
      }
    }

    const project = projects.find(p => p.id === formProjectId);
    const selectedCust = customers.find(c => c.id === formCustomerId);
    if (!project && !selectedCust && !editingBOM) {
      const msg = 'Selected project or customer could not be found.';
      setBOMError(msg);
      showToast(msg, 'error');
      return;
    }

    const totalCost = Number(
      formItems.reduce((acc, it) => acc + (Number(it.totalCost) || 0), 0).toFixed(2)
    );

    const selectedWh =
      warehouses.find(w => w.id === formWarehouseId) ||
      (!formWarehouseId ? storageService.getDefaultWarehouse() : undefined);

    const now = new Date().toISOString();
    const isEditing = Boolean(editingBOM);

    const resolvedApprovedBy =
      formStatus === 'APPROVED' && !editingBOM?.approvedAt
        ? currentUser?.name || 'Project Engineer'
        : editingBOM?.approvedBy;
    const resolvedApprovedAt =
      formStatus === 'APPROVED' && !editingBOM?.approvedAt ? now : editingBOM?.approvedAt;

    const resolvedCustomerId =
      selectedCust?.id || project?.customerId || formCustomerId || editingBOM?.customerId || '';
    const resolvedCustomerName =
      selectedCust?.name || project?.customerName || formCustomerName || editingBOM?.customerName || '';

    const payloadBOM: BillOfMaterials = {
      id: editingBOM ? editingBOM.id : `bom-${Date.now()}`,
      bomNumber: editingBOM
        ? editingBOM.bomNumber
        : `BOM-${new Date().getFullYear()}-${String(boms.length + 1).padStart(3, '0')}`,
      projectId: project ? project.id : formProjectId || '',
      projectCode: project ? project.projectCode : editingBOM?.projectCode || '',
      projectTitle: project
        ? project.title
        : editingBOM?.projectTitle ||
          (resolvedCustomerName ? `${resolvedCustomerName} — Solar Project BOM` : 'Solar Project Installation'),
      customerId: resolvedCustomerId,
      customerName: resolvedCustomerName,
      linkedInvoiceId: editingBOM?.linkedInvoiceId,
      capacityKw: project
        ? project.capacityKw || 10
        : selectedCust?.sanctionedLoadKw || editingBOM?.capacityKw || 10,
      version: formVersion.trim() || 'v1.0',
      warehouseId: selectedWh?.id ?? (formWarehouseId || editingBOM?.warehouseId || ''),
      warehouseName: selectedWh?.name ?? (editingBOM?.warehouseName || ''),
      status: formStatus || 'DRAFT',
      stockAllocated: editingBOM ? Boolean(editingBOM.stockAllocated) : false,
      ewayBillNumber: editingBOM?.ewayBillNumber,
      ewayBillDate: editingBOM?.ewayBillDate,
      items: formItems.map((it, idx) => ({
        ...it,
        id: it.id || `bomi-${Date.now()}-${idx}`,
        productId: it.productId || '',
        allocatedQty: it.allocatedQty ?? 0,
        status: it.status || 'PENDING'
      })),
      totalCost,
      notes: formNotes,
      createdBy: editingBOM?.createdBy || currentUser?.name || 'Project Engineer',
      approvedBy: resolvedApprovedBy,
      approvedAt: resolvedApprovedAt,
      createdAt: editingBOM?.createdAt || now,
      updatedAt: now
    };

    const bomCheck = validateBOM(payloadBOM, boms, editingBOM?.id);
    if (!bomCheck.valid) {
      setBOMError(bomCheck.message || 'Validation failed.');
      showToast(bomCheck.message || 'Validation failed.', 'error');
      return;
    }

    setIsSaving(true);
    try {
      const saved = await storageService.saveBOMAsync(payloadBOM);
      triggerRefresh();
      showToast(
        isEditing
          ? `Bill of Materials ${saved.bomNumber} updated successfully`
          : `Bill of Materials ${saved.bomNumber} created successfully`,
        'success'
      );
      setIsFormModalOpen(false);
      resetBOMForm();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to save Bill of Materials';
      setBOMError(msg);
      showToast(msg, 'error');
    } finally {
      setIsSaving(false);
    }
  };

  // Stock allocation handler
  const handleAllocateStock = async (bom: BillOfMaterials) => {
    if (allocatingId) return;
    setAllocatingId(bom.id);
    try {
      await storageService.allocateBOMStockAsync(bom.id, currentUser?.name || 'Project Manager');
      triggerRefresh();
      showToast(`Stock successfully reserved & allocated for BOM ${bom.bomNumber}`, 'success');
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Could not allocate stock. Please verify product inventory.';
      showToast(msg, 'error');
    } finally {
      setAllocatingId(null);
    }
  };

  // Status progression
  const handleUpdateStatus = async (bom: BillOfMaterials, newStatus: BillOfMaterials['status']) => {
    if (updatingId) return;
    const updated: BillOfMaterials = {
      ...bom,
      status: newStatus,
      updatedAt: new Date().toISOString()
    };
    if (newStatus === 'APPROVED') {
      updated.approvedBy = currentUser?.name || 'Chief Technical Officer';
      updated.approvedAt = new Date().toISOString();
    }
    setUpdatingId(bom.id);
    try {
      await storageService.saveBOMAsync(updated);
      triggerRefresh();
      showToast(`BOM ${bom.bomNumber} status updated to ${newStatus}`, 'info');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to update BOM status';
      showToast(msg, 'error');
    } finally {
      setUpdatingId(null);
    }
  };

  const handleConfirmDeleteBOM = async () => {
    if (!confirmDeleteBOM || deletingId) return;
    const target = confirmDeleteBOM;
    setDeletingId(target.id);
    try {
      await storageService.deleteBOMAsync(target.id);
      if (viewingBOMId === target.id) setViewingBOMId(null);
      if (ewayBOMId === target.id) setEwayBOMId(null);
      if (editingBOM?.id === target.id) {
        setIsFormModalOpen(false);
        resetBOMForm();
      }
      setConfirmDeleteBOM(null);
      triggerRefresh();
      showToast(`BOM ${target.bomNumber} deleted`, 'info');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to delete BOM';
      showToast(msg, 'error');
    } finally {
      setDeletingId(null);
    }
  };

  const formTotalCost = useMemo(
    () => formItems.reduce((acc, it) => acc + (Number(it.totalCost) || 0), 0),
    [formItems]
  );

  const hasLegacyProjectOption =
    Boolean(editingBOM && formProjectId) && !projects.some(p => p.id === formProjectId);

  return (
    <div className="space-y-6">
      {/* Header Controls */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs">
        <div>
          <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2">
            <Layers className="w-5 h-5 text-amber-500" />
            Bill of Materials (BOM) Management
          </h3>
          <p className="text-xs text-slate-500 mt-1">
            Design project equipment requirements, monitor estimated costs, and synchronize stock reservations.
          </p>
        </div>

        {canManageBom && (
          <button
            id="btn-create-bom"
            type="button"
            onClick={openCreateModal}
            className="flex items-center gap-2 px-4 py-2.5 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-sm font-semibold shadow-xs transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Create New BOM
          </button>
        )}
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search BOM by code, project, client..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-4 py-2 text-sm bg-white border border-slate-200 rounded-xl focus:outline-hidden focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
          />
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto overflow-x-auto pb-1">
          {['ALL', 'DRAFT', 'APPROVED', 'RELEASED_TO_SITE', 'COMPLETED'].map(st => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                statusFilter === st
                  ? 'bg-slate-800 text-white'
                  : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
              }`}
            >
              {st.replace(/_/g, ' ')}
            </button>
          ))}
        </div>
      </div>

      {/* BOM Cards List */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {filteredBOMs.map(bom => {
          const isAllocated = bom.stockAllocated;
          return (
            <div
              key={bom.id}
              id={`bom-card-${bom.id}`}
              className="bg-white rounded-2xl border border-slate-200/90 shadow-xs hover:shadow-md transition-all p-5 flex flex-col justify-between"
            >
              <div>
                {/* Card Top Badges */}
                <div className="flex items-center justify-between gap-2 mb-3">
                  <span className="text-xs font-bold text-amber-600 bg-amber-50 px-2.5 py-1 rounded-md border border-amber-200/60 font-mono">
                    {bom.bomNumber}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`text-[11px] font-bold px-2 py-0.5 rounded-full border ${
                        bom.status === 'APPROVED' || bom.status === 'RELEASED_TO_SITE'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : bom.status === 'COMPLETED'
                          ? 'bg-blue-50 text-blue-700 border-blue-200'
                          : 'bg-slate-100 text-slate-700 border-slate-200'
                      }`}
                    >
                      {bom.status.replace(/_/g, ' ')}
                    </span>
                    <span className="text-[10px] text-slate-400 font-semibold bg-slate-50 px-1.5 py-0.5 rounded border border-slate-200">
                      {bom.version}
                    </span>
                    {bom.ewayBillNumber && (
                      <span
                        className="text-[10px] text-indigo-700 font-bold bg-indigo-50 px-1.5 py-0.5 rounded border border-indigo-200 font-mono flex items-center gap-0.5"
                        title={`E-Way Bill: ${bom.ewayBillNumber}`}
                      >
                        <Truck className="w-2.5 h-2.5 text-indigo-600" />
                        EWB
                      </span>
                    )}
                  </div>
                </div>

                <h4 className="font-bold text-slate-900 text-base leading-snug line-clamp-1 mb-1">
                  {bom.projectTitle}
                </h4>

                <div className="flex items-center gap-1.5 text-xs text-slate-500 mb-3">
                  <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span className="truncate">{bom.customerName}</span>
                  <span className="text-slate-300">•</span>
                  <span className="font-semibold text-slate-700">{bom.capacityKw} kW</span>
                </div>

                {/* Materials Count & Total Cost */}
                <div className="bg-slate-50 rounded-xl p-3 border border-slate-100 mb-4 space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-500">Billable Line Items:</span>
                    <span className="font-bold text-slate-800">{bom.items.length} items</span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-500">Estimated Total Cost:</span>
                    <span className="font-bold text-amber-700 font-mono">
                      ₹{bom.totalCost.toLocaleString('en-IN')}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs pt-1 border-t border-slate-200/60">
                    <span className="text-slate-500">Warehouse Stock:</span>
                    <span
                      className={`font-semibold flex items-center gap-1 text-[11px] ${
                        isAllocated ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      {isAllocated ? (
                        <>
                          <CheckCircle className="w-3.5 h-3.5 text-emerald-600" />
                          Allocated & Reserved
                        </>
                      ) : (
                        <>
                          <Clock className="w-3.5 h-3.5 text-amber-600" />
                          Pending Allocation
                        </>
                      )}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs pt-1 border-t border-slate-200/60">
                    <span className="text-slate-500">Source Facility:</span>
                    <span
                      className="font-semibold text-slate-700 truncate max-w-[150px]"
                      title={bom.warehouseName || 'Central Solar Logistics Hub'}
                    >
                      {bom.warehouseName || 'Central Solar Logistics Hub'}
                    </span>
                  </div>
                </div>

                {bom.notes && (
                  <p className="text-xs text-slate-500 italic line-clamp-2 mb-3 bg-white px-2 py-1 rounded border border-slate-100">
                    "{bom.notes}"
                  </p>
                )}
              </div>

              {/* Action Buttons */}
              <div className="space-y-2 pt-3 border-t border-slate-100">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setViewingBOMId(bom.id)}
                    className="flex-1 flex items-center justify-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-semibold transition-colors cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    Inspect Details
                  </button>

                  {canEditBom && (
                    <button
                      type="button"
                      onClick={() => openEditModal(bom)}
                      className="flex items-center justify-center gap-1 px-2.5 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-200/80 rounded-lg text-xs font-semibold transition-colors cursor-pointer"
                      title="Edit BOM"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      Edit
                    </button>
                  )}

                  {canManageBom && (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteBOM(bom)}
                      disabled={deletingId === bom.id}
                      className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors disabled:opacity-40 cursor-pointer"
                      title="Delete BOM"
                    >
                      {deletingId === bom.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-rose-500" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                    </button>
                  )}
                </div>

                {/* Stock Allocation Button */}
                {canEditBom && !isAllocated && (
                  <button
                    type="button"
                    onClick={() => handleAllocateStock(bom)}
                    disabled={allocatingId === bom.id}
                    className="w-full flex items-center justify-center gap-1.5 px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold shadow-xs transition-colors disabled:opacity-60 cursor-pointer"
                  >
                    {allocatingId === bom.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <ShieldCheck className="w-3.5 h-3.5" />
                    )}
                    {allocatingId === bom.id ? 'Allocating...' : 'Allocate & Reserve Stock'}
                  </button>
                )}

                {/* Workflow Release */}
                {canEditBom && bom.status === 'APPROVED' && (
                  <button
                    type="button"
                    onClick={() => handleUpdateStatus(bom, 'RELEASED_TO_SITE')}
                    disabled={updatingId === bom.id}
                    className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold shadow-xs transition-colors disabled:opacity-60 cursor-pointer"
                  >
                    {updatingId === bom.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                    Release BOM to Site Team
                  </button>
                )}

                {/* Generate E-Way Bill Button */}
                {canManageBom && (
                  <button
                    type="button"
                    onClick={() => setEwayBOMId(bom.id)}
                    className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200/80 rounded-lg text-xs font-semibold transition-colors cursor-pointer"
                    title="Generate GST Form EWB-01 for this Bill of Materials"
                  >
                    <Truck className="w-3.5 h-3.5 text-indigo-600" />
                    Generate E-Way Bill
                  </button>
                )}

                {canEditBom && bom.status === 'DRAFT' && (
                  <button
                    type="button"
                    onClick={() => handleUpdateStatus(bom, 'APPROVED')}
                    disabled={updatingId === bom.id}
                    className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-white rounded-lg text-xs font-semibold transition-colors disabled:opacity-60 cursor-pointer"
                  >
                    {updatingId === bom.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Check className="w-3.5 h-3.5" />
                    )}
                    Approve BOM
                  </button>
                )}
              </div>
            </div>
          );
        })}

        {filteredBOMs.length === 0 && (
          <div className="col-span-full bg-white rounded-2xl border border-dashed border-slate-300 p-12 text-center">
            <FileSpreadsheet className="w-12 h-12 text-slate-300 mx-auto mb-3" />
            <h4 className="font-bold text-slate-700 text-base mb-1">No Bill of Materials Found</h4>
            <p className="text-xs text-slate-500 max-w-md mx-auto mb-4">
              Get started by creating a new BOM for one of your ongoing solar installation projects.
            </p>
            {canManageBom && (
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center gap-2 px-4 py-2 bg-amber-500 text-white rounded-xl text-xs font-semibold hover:bg-amber-600 transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Create First BOM
              </button>
            )}
          </div>
        )}
      </div>

      {/* Modal: Create / Edit BOM */}
      {isFormModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-4xl w-full max-h-[90vh] flex flex-col shadow-2xl overflow-hidden animate-in fade-in zoom-in-95">
            {/* Modal Header */}
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-amber-500 text-white">
                  {editingBOM ? <Pencil className="w-5 h-5" /> : <Layers className="w-5 h-5" />}
                </div>
                <div>
                  <h3 className="font-bold text-slate-800 text-base">
                    {editingBOM
                      ? `Edit Bill of Materials (${editingBOM.bomNumber})`
                      : 'Create Bill of Materials'}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {editingBOM
                      ? 'Modify project details, status, sourcing warehouse, and equipment line items.'
                      : 'Define technical billable items and allocate inventory.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeFormModal}
                className="p-2 text-slate-400 hover:text-slate-600 rounded-lg transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <form onSubmit={handleSaveBOM} className="flex-1 overflow-y-auto p-6 space-y-6">
              {bomError && (
                <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl font-medium">
                  {bomError}
                </div>
              )}

              {/* Customer Selection with Inline Quick Add */}
              <div className="bg-slate-50/80 border border-slate-200 rounded-xl p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label className="block text-xs font-bold text-slate-700">
                    Customer (Searchable)
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setQuickCustomerPrefill('');
                      setIsQuickCustomerOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-amber-500 hover:bg-amber-600 text-white rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    + Add New Customer
                  </button>
                </div>
                <SearchableCustomerSelect
                  id="bom-customer-select"
                  value={formCustomerId}
                  customers={customers}
                  onChange={handleSelectCustomerForBOM}
                  onOpenAddModal={prefill => {
                    setQuickCustomerPrefill(prefill || '');
                    setIsQuickCustomerOpen(true);
                  }}
                  placeholder="Search customer by name, company, phone, code, or GSTIN..."
                />
              </div>

              {/* Project, Version & Status Selection */}
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div className="md:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Select Target Project {formCustomerId ? '' : '*'}
                  </label>
                  <select
                    required={!formCustomerId}
                    value={formProjectId}
                    onChange={e => {
                      const nextPid = e.target.value;
                      setFormProjectId(nextPid);
                      const proj = projects.find(p => p.id === nextPid);
                      if (proj && !formCustomerId) {
                        const matched =
                          customers.find(c => c.id === proj.customerId) ||
                          customers.find(
                            c =>
                              proj.customerName &&
                              c.name.toLowerCase() === proj.customerName.toLowerCase()
                          );
                        if (matched) {
                          setFormCustomerId(matched.id);
                          setFormCustomerName(matched.name);
                        }
                      }
                    }}
                    className="w-full px-3 py-2 text-sm bg-white text-slate-900 border border-slate-300 rounded-xl focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                  >
                    <option value="">
                      {formCustomerId
                        ? '-- Customer Direct BOM / Optional Project --'
                        : '-- Choose Project --'}
                    </option>
                    {hasLegacyProjectOption && editingBOM && (
                      <option value={formProjectId}>
                        {editingBOM.projectTitle} ({editingBOM.customerName} - {editingBOM.capacityKw}kW)
                      </option>
                    )}
                    {formCustomerId ? (
                      <>
                        {customerProjects.length > 0 && (
                          <optgroup label={`${formCustomerName || 'Customer'} Projects`}>
                            {customerProjects.map(p => (
                              <option key={p.id} value={p.id}>
                                {p.title} ({p.projectCode} - {p.capacityKw || 10}kW)
                              </option>
                            ))}
                          </optgroup>
                        )}
                        {otherProjects.length > 0 && (
                          <optgroup label="Other Projects">
                            {otherProjects.map(p => (
                              <option key={p.id} value={p.id}>
                                {p.title} ({p.customerName} - {p.capacityKw || 10}kW)
                              </option>
                            ))}
                          </optgroup>
                        )}
                      </>
                    ) : (
                      projects.map(p => (
                        <option key={p.id} value={p.id}>
                          {p.title} ({p.customerName} - {p.capacityKw || 10}kW)
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Drawing / Spec Version
                  </label>
                  <input
                    type="text"
                    value={formVersion}
                    onChange={e => setFormVersion(e.target.value)}
                    placeholder="e.g. v1.0"
                    className="w-full px-3 py-2 text-sm bg-white text-slate-900 border border-slate-300 rounded-xl focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    BOM Status
                  </label>
                  <select
                    value={formStatus}
                    onChange={e => setFormStatus(e.target.value as BillOfMaterials['status'])}
                    className="w-full px-3 py-2 text-sm bg-white text-slate-900 border border-slate-300 rounded-xl focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                  >
                    <option value="DRAFT">DRAFT</option>
                    <option value="APPROVED">APPROVED</option>
                    <option value="RELEASED_TO_SITE">RELEASED TO SITE</option>
                    <option value="COMPLETED">COMPLETED</option>
                  </select>
                </div>
              </div>

              {/* Sourcing Warehouse Selection */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Sourcing / Allocation Warehouse *
                </label>
                <select
                  value={formWarehouseId}
                  onChange={e => setFormWarehouseId(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-xl focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                >
                  <option value="">-- Choose Warehouse (Defaults to Primary Hub) --</option>
                  {warehouses.map(w => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({w.code}) {w.isDefault ? '— Default Primary Hub' : ''}
                    </option>
                  ))}
                </select>
                <span className="text-[11px] text-slate-400 mt-1 block">
                  Material stock reservations and logistics dispatches will be allocated from this facility.
                </span>
              </div>

              {editingBOM?.stockAllocated && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800 flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>
                    Warehouse stock has already been allocated for this BOM. Saving edits preserves allocation history without deducting warehouse inventory a second time.
                  </span>
                </div>
              )}

              {/* Line Items Builder Section */}
              <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/70 space-y-4">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                    BOM Line Items ({formItems.length})
                  </h4>
                  <span className="text-[11px] text-slate-500">
                    Add items below or edit quantities &amp; costs directly in the table
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                  <div className="sm:col-span-6">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Product Catalog Item
                    </label>
                    <select
                      value={selectedProductId}
                      onChange={e => {
                        setSelectedProductId(e.target.value);
                        setCustomDescription('');
                      }}
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                    >
                      <option value="">-- Pick from Inventory Catalog --</option>
                      {products.map(p => {
                        const whStock = formWarehouseId
                          ? (p.warehouseStocks?.[formWarehouseId] ??
                            (warehouses.find(w => w.id === formWarehouseId)?.isDefault
                              ? p.currentStock
                              : 0))
                          : p.currentStock;
                        return (
                          <option key={p.id} value={p.id}>
                            {p.sku} - {p.name} (
                            {formWarehouseId
                              ? `Facility Stock: ${whStock} ${p.unit} | Total: ${p.currentStock}`
                              : `Stock: ${p.currentStock} ${p.unit}`}
                            )
                          </option>
                        );
                      })}
                    </select>
                  </div>

                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Required Qty
                    </label>
                    <input
                      type="number"
                      step="any"
                      min="0.01"
                      value={itemRequiredQty}
                      onChange={e => setItemRequiredQty(Number(e.target.value))}
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                    />
                  </div>

                  <div className="sm:col-span-3">
                    <button
                      type="button"
                      onClick={handleAddLineItem}
                      className="w-full py-2 bg-slate-800 hover:bg-slate-900 text-white rounded-lg text-xs font-bold transition-colors flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add to List
                    </button>
                  </div>
                </div>

                {selectedProductId && (() => {
                  const selProd = products.find(p => p.id === selectedProductId);
                  const selWh = warehouses.find(w => w.id === formWarehouseId);
                  const whStock =
                    formWarehouseId && selProd
                      ? (selProd.warehouseStocks?.[formWarehouseId] ??
                        (selWh?.isDefault ? selProd.currentStock : 0))
                      : selProd?.currentStock;
                  return selProd ? (
                    <div className="flex items-center gap-2 text-[11px] bg-amber-50/70 border border-amber-200/60 p-2 rounded-lg text-amber-900">
                      <span className="font-semibold">Warehouse Availability:</span>
                      <span>
                        {selWh ? selWh.name : 'Primary Logistics Hub'}:{' '}
                        <strong>
                          {whStock ?? 0} {selProd.unit}
                        </strong>{' '}
                        on-hand
                        {formWarehouseId && (
                          <span className="text-slate-500 ml-1.5">
                            (Total across all warehouses: {selProd.currentStock} {selProd.unit})
                          </span>
                        )}
                      </span>
                    </div>
                  ) : null;
                })()}

                {lineItemError && (
                  <p className="text-[11px] text-red-600 font-medium bg-red-50 p-2 rounded-lg border border-red-200">
                    {lineItemError}
                  </p>
                )}

                {/* Alternatively allow manual description */}
                {!selectedProductId && (
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Or Custom Non-Inventory Item Description
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. Civil Foundation Screws, Earthing Pit Drilling..."
                      value={customDescription}
                      onChange={e => setCustomDescription(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                )}

                {/* Inline-Editable Items Table */}
                <div className="border border-slate-200 rounded-lg overflow-x-auto bg-white">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-100 text-slate-600 font-semibold border-b border-slate-200">
                      <tr>
                        <th className="p-2.5 min-w-[200px]">Item Description</th>
                        <th className="p-2.5">Category</th>
                        <th className="p-2.5 text-center w-28">Qty</th>
                        <th className="p-2.5 text-right w-32">Est. Unit Cost (₹)</th>
                        <th className="p-2.5 text-right w-28">Line Total</th>
                        <th className="p-2.5 text-center w-14">Remove</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {formItems.map((it, idx) => {
                        const isInstallRow = isInstallationChargeBOMItem(it);
                        return (
                        <tr
                          key={it.id || idx}
                          className={isInstallRow ? 'bg-amber-50/40 hover:bg-amber-50/70' : 'hover:bg-slate-50/80'}
                        >
                          <td className="p-2">
                            {it.productId ? (
                              <div>
                                <div className="font-medium text-slate-800">{it.productName}</div>
                                <span className="text-[10px] text-slate-400 font-mono">{it.sku}</span>
                              </div>
                            ) : (
                              <div>
                                <div className="flex items-center gap-1.5">
                                  <input
                                    type="text"
                                    value={it.productName}
                                    readOnly={isInstallRow}
                                    onChange={e =>
                                      handleUpdateLineItem(idx, { productName: e.target.value })
                                    }
                                    className={`w-full px-2 py-1 text-xs border border-slate-200 rounded font-medium text-slate-800 ${
                                      isInstallRow ? 'bg-amber-50/60' : 'bg-white'
                                    }`}
                                  />
                                  {isInstallRow && (
                                    <span className="text-[10px] font-semibold text-amber-800 bg-amber-100 border border-amber-200 px-1.5 py-0.5 rounded whitespace-nowrap">
                                      Service Charge
                                    </span>
                                  )}
                                </div>
                                <span className="text-[10px] text-slate-400 font-mono block mt-0.5">
                                  {it.sku}
                                </span>
                              </div>
                            )}
                          </td>
                          <td className="p-2 text-slate-500">{it.category}</td>
                          <td className="p-2">
                            <div className="flex items-center justify-center gap-1">
                              <input
                                type="number"
                                step="any"
                                min="0.01"
                                value={it.requiredQty}
                                onChange={e =>
                                  handleUpdateLineItem(idx, {
                                    requiredQty: Number(e.target.value)
                                  })
                                }
                                className="w-16 px-2 py-1 text-center font-bold text-slate-700 border border-slate-200 rounded bg-white"
                              />
                              <span className="text-[11px] text-slate-500">{it.unit}</span>
                            </div>
                          </td>
                          <td className="p-2 text-right">
                            <input
                              type="number"
                              step="any"
                              min="0"
                              value={it.estimatedUnitCost}
                              onChange={e =>
                                handleUpdateLineItem(idx, {
                                  estimatedUnitCost: Number(e.target.value)
                                })
                              }
                              className="w-24 px-2 py-1 text-right font-mono text-slate-700 border border-slate-200 rounded bg-white"
                            />
                          </td>
                          <td className="p-2 text-right font-bold text-amber-700 font-mono">
                            ₹{(Number(it.totalCost) || 0).toLocaleString('en-IN')}
                          </td>
                          <td className="p-2 text-center">
                            <button
                              type="button"
                              onClick={() => handleRemoveLineItem(idx)}
                              className="text-slate-400 hover:text-rose-600 cursor-pointer"
                              title="Remove line item"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                        );
                      })}
                      {formItems.length === 0 && (
                        <tr>
                          <td colSpan={6} className="p-4 text-center text-slate-400 italic">
                            No items added yet. Select items from above.
                          </td>
                        </tr>
                      )}
                    </tbody>
                    {formItems.length > 0 && (
                      <tfoot className="bg-amber-50/50 font-bold border-t border-slate-200">
                        <tr>
                          <td colSpan={4} className="p-2.5 text-right text-slate-700">
                            Estimated Total BOM Cost:
                          </td>
                          <td className="p-2.5 text-right text-amber-800 font-mono text-sm">
                            ₹{formTotalCost.toLocaleString('en-IN')}
                          </td>
                          <td></td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              </div>

              {/* Notes */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Design &amp; Site Notes
                </label>
                <textarea
                  rows={2}
                  value={formNotes}
                  onChange={e => setFormNotes(e.target.value)}
                  placeholder="Notes on structure tilt angle, cable lengths, special safety clamps..."
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                />
              </div>

              {/* Submit Buttons */}
              <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={closeFormModal}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="inline-flex items-center gap-2 px-5 py-2.5 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-xs font-bold shadow-xs transition-colors disabled:opacity-60 cursor-pointer"
                >
                  {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {isSaving
                    ? 'Saving to MySQL...'
                    : editingBOM
                    ? 'Update Bill of Materials'
                    : 'Save Bill of Materials'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: View BOM Details */}
      {selectedBOMForView && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-6 space-y-5 shadow-2xl animate-in fade-in">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <span className="text-xs font-mono font-bold text-amber-600 bg-amber-50 px-2 py-0.5 rounded">
                  {selectedBOMForView.bomNumber}
                </span>
                <h3 className="text-lg font-bold text-slate-800 mt-1">
                  {selectedBOMForView.projectTitle}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setViewingBOMId(null)}
                className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-6 gap-3 bg-slate-50 p-3 rounded-xl text-xs">
              <div>
                <span className="text-slate-400 block text-[10px]">Client</span>
                <span className="font-semibold text-slate-800">{selectedBOMForView.customerName}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px]">Capacity</span>
                <span className="font-semibold text-slate-800">{selectedBOMForView.capacityKw} kW</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px]">Sourcing Hub</span>
                <span
                  className="font-semibold text-slate-800 truncate block"
                  title={selectedBOMForView.warehouseName || 'Central Hub'}
                >
                  {selectedBOMForView.warehouseName || 'Central Hub'}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px]">Status</span>
                <span className="font-semibold text-slate-800">{selectedBOMForView.status}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px]">Stock Allocated</span>
                <span className="font-semibold text-slate-800">
                  {selectedBOMForView.stockAllocated ? 'Yes' : 'No'}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px]">E-Way Bill</span>
                <span className="font-semibold text-indigo-700 font-mono text-[11px] truncate block">
                  {selectedBOMForView.ewayBillNumber || 'Not Generated'}
                </span>
              </div>
            </div>

            <div className="max-h-60 overflow-y-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-100 text-slate-700 sticky top-0 font-semibold">
                  <tr>
                    <th className="p-2.5">Item</th>
                    <th className="p-2.5 text-center">Required</th>
                    <th className="p-2.5 text-center">Allocated</th>
                    <th className="p-2.5 text-right">Est. Unit Cost</th>
                    <th className="p-2.5 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {selectedBOMForView.items.map(item => (
                    <tr key={item.id} className="hover:bg-slate-50">
                      <td className="p-2.5">
                        <div className="font-medium text-slate-800">{item.productName}</div>
                        <span className="text-[10px] text-slate-400">{item.sku}</span>
                      </td>
                      <td className="p-2.5 text-center font-bold text-slate-700">
                        {item.requiredQty} {item.unit}
                      </td>
                      <td className="p-2.5 text-center font-semibold text-emerald-600">
                        {item.allocatedQty} {item.unit}
                      </td>
                      <td className="p-2.5 text-right text-slate-600 font-mono">
                        ₹{item.estimatedUnitCost.toLocaleString('en-IN')}
                      </td>
                      <td className="p-2.5 text-right font-bold text-slate-800 font-mono">
                        ₹{item.totalCost.toLocaleString('en-IN')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-between text-sm font-bold bg-amber-50 p-3 rounded-xl">
              <span className="text-amber-900">Total BOM Cost:</span>
              <span className="text-amber-900 font-mono">
                ₹{selectedBOMForView.totalCost.toLocaleString('en-IN')}
              </span>
            </div>

            <div className="flex items-center justify-between gap-3 pt-2">
              <div className="flex items-center gap-2">
                {canEditBom && (
                  <button
                    type="button"
                    onClick={() => openEditModal(selectedBOMForView)}
                    className="flex items-center gap-1.5 px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-xs font-bold transition-colors shadow-xs cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>Edit BOM</span>
                  </button>
                )}

                {canManageBom && (
                  <button
                    type="button"
                    onClick={() => {
                      const targetId = selectedBOMForView.id;
                      setViewingBOMId(null);
                      setEwayBOMId(targetId);
                    }}
                    className="flex items-center gap-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition-colors shadow-xs cursor-pointer"
                  >
                    <Truck className="w-3.5 h-3.5" />
                    <span>Generate E-Way Bill</span>
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => setViewingBOMId(null)}
                className="px-4 py-2 bg-slate-800 text-white rounded-xl text-xs font-bold hover:bg-slate-900 transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Confirm Delete BOM */}
      {confirmDeleteBOM && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h4 className="font-bold text-slate-900 text-base">Delete Bill of Materials</h4>
              <button
                type="button"
                disabled={Boolean(deletingId)}
                onClick={() => setConfirmDeleteBOM(null)}
                className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Are you sure you want to permanently delete{' '}
              <strong className="font-mono text-slate-900">{confirmDeleteBOM.bomNumber}</strong>{' '}
              ({confirmDeleteBOM.projectTitle}) from MySQL?
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={Boolean(deletingId)}
                onClick={() => setConfirmDeleteBOM(null)}
                className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(deletingId)}
                onClick={handleConfirmDeleteBOM}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white rounded-xl text-xs font-bold cursor-pointer"
              >
                {deletingId === confirmDeleteBOM.id && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                )}
                Delete BOM
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Generate & View E-Way Bill */}
      <EWayBillModal
        isOpen={Boolean(selectedBOMForEWayBill)}
        onClose={() => setEwayBOMId(null)}
        bom={selectedBOMForEWayBill}
      />

      {/* Quick Inline Customer Creation Modal */}
      <QuickCustomerModal
        isOpen={isQuickCustomerOpen}
        onClose={() => setIsQuickCustomerOpen(false)}
        initialQuery={quickCustomerPrefill}
        showCreateProjectOption={true}
        defaultCreateProject={true}
        onCreated={(createdCustomer, createdProject) => {
          triggerRefresh();
          setFormCustomerId(createdCustomer.id);
          setFormCustomerName(createdCustomer.name);
          if (createdProject?.id) {
            setFormProjectId(createdProject.id);
          }
          showToast(`Customer "${createdCustomer.name}" saved & selected`, 'success');
        }}
      />
    </div>
  );
};
