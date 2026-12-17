import React, { useState, useEffect } from 'react';
import { Customer, CustomerType, SolarProject } from '../../types/solar';
import { storageService } from '../../services/storage';
import { useAuth } from '../../context/AuthContext';
import { extractStateCodeFromGstin, INDIAN_GST_STATE_CODES } from '../../utils/gstTaxUtils';
import { StateAutocomplete, CityAutocomplete } from './IndiaLocationAutocomplete';
import {
  isCityInIndiaState,
  normalizeIndiaStateName,
  resolveIndiaStateFromGstin
} from '../../utils/indiaLocations';
import { X, UserPlus, Loader2, AlertCircle, ShieldCheck } from 'lucide-react';

interface QuickCustomerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreated: (customer: Customer, createdProject?: SolarProject) => void;
  initialQuery?: string;
  defaultCreateProject?: boolean;
  showCreateProjectOption?: boolean;
}

export const QuickCustomerModal: React.FC<QuickCustomerModalProps> = ({
  isOpen,
  onClose,
  onCreated,
  initialQuery = '',
  defaultCreateProject = false,
  showCreateProjectOption = false
}) => {
  const { currentUser } = useAuth();

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [customerType, setCustomerType] = useState<CustomerType>('Residential');
  const [email, setEmail] = useState('');
  const [gstType, setGstType] = useState<'REGULAR' | 'UNREGISTERED' | 'EXEMPT' | 'COMPOSITION'>('REGULAR');
  const [gstNumber, setGstNumber] = useState('');
  const [gstApplicable, setGstApplicable] = useState<boolean>(true);
  const [defaultGstRate, setDefaultGstRate] = useState<string>('');
  const [electricityConsumerNo, setElectricityConsumerNo] = useState('');
  const [sanctionedLoadKw, setSanctionedLoadKw] = useState<string>('');
  const [siteAddress, setSiteAddress] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('Gujarat');
  const [pincode, setPincode] = useState('');
  const [createDefaultProject, setCreateDefaultProject] = useState(defaultCreateProject);
  const [projectCapacityKw, setProjectCapacityKw] = useState<string>('5');

  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const trimmed = (initialQuery || '').trim();
    const digitsOnly = trimmed.replace(/[\s+\-()]/g, '');
    const looksLikePhone = /^\d{6,15}$/.test(digitsOnly);
    setName(looksLikePhone ? '' : trimmed);
    setPhone(looksLikePhone ? trimmed : '');
    setCompanyName('');
    setCustomerType('Residential');
    setEmail('');
    setGstType('REGULAR');
    setGstNumber('');
    setGstApplicable(true);
    setDefaultGstRate('');
    setElectricityConsumerNo('');
    setSanctionedLoadKw('');
    setSiteAddress('');
    setCity('');
    setState('Gujarat');
    setPincode('');
    setCreateDefaultProject(defaultCreateProject);
    setProjectCapacityKw('5');
    setErrorMsg(null);
  }, [isOpen, initialQuery, defaultCreateProject]);

  if (!isOpen) return null;

  const handleStateChange = (nextState: string) => {
    setState(nextState);
    if (!nextState || !isCityInIndiaState(city, nextState)) {
      setCity('');
    }
  };

  const handleGstNumberChange = (val: string) => {
    const clean = val.toUpperCase().replace(/\s+/g, '');
    setGstNumber(clean);
    const code = extractStateCodeFromGstin(clean);
    const detectedState =
      resolveIndiaStateFromGstin(clean) ||
      (code && INDIAN_GST_STATE_CODES[code]
        ? normalizeIndiaStateName(INDIAN_GST_STATE_CODES[code])
        : '');
    if (detectedState) {
      handleStateChange(detectedState);
    }
  };

  const handleGstTypeChange = (nextType: 'REGULAR' | 'UNREGISTERED' | 'EXEMPT' | 'COMPOSITION') => {
    setGstType(nextType);
    if (nextType === 'EXEMPT') {
      setGstApplicable(false);
      setDefaultGstRate('0');
    } else if (!gstApplicable && nextType === 'REGULAR') {
      setGstApplicable(true);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    setErrorMsg(null);

    const trimmedName = name.trim();
    const trimmedPhone = phone.trim();
    const trimmedEmail = email.trim();

    if (!trimmedName) {
      setErrorMsg('Customer name is required.');
      return;
    }
    if (trimmedPhone && trimmedPhone.replace(/\D/g, '').length < 7) {
      setErrorMsg('Please enter a valid phone number (at least 7 digits), or leave it blank.');
      return;
    }
    if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setErrorMsg('Please enter a valid email address.');
      return;
    }

    let parsedGst: number | null = null;
    if (defaultGstRate.trim() !== '') {
      const n = Number(defaultGstRate);
      if (!Number.isFinite(n) || n < 0 || n > 100) {
        setErrorMsg('Default GST % must be a valid number between 0 and 100.');
        return;
      }
      parsedGst = n;
    } else if (!gstApplicable || gstType === 'EXEMPT') {
      parsedGst = 0;
    }

    setIsSaving(true);
    try {
      const result = await storageService.saveCustomerAsync(
        {
          name: trimmedName,
          phone: trimmedPhone,
          companyName: companyName.trim() || trimmedName,
          customerType,
          email: email.trim(),
          gstType,
          gstNumber: gstNumber.trim().toUpperCase(),
          gstApplicable,
          defaultGstRate: parsedGst,
          electricityConsumerNo: electricityConsumerNo.trim(),
          sanctionedLoadKw: Number(sanctionedLoadKw) || 0,
          siteAddress: siteAddress.trim(),
          city: city.trim(),
          state: normalizeIndiaStateName(state.trim()),
          pincode: pincode.trim(),
          status: 'ACTIVE'
        },
        {
          createDefaultProject: showCreateProjectOption && createDefaultProject,
          capacityKw: Number(projectCapacityKw) || Number(sanctionedLoadKw) || 5,
          createdByName: currentUser?.name || 'ERP User',
          role: currentUser?.role || 'Staff'
        }
      );
      onCreated(result.customer, result.project);
      onClose();
    } catch (err: any) {
      const msg = err?.message || 'Failed to save customer to MySQL database.';
      setErrorMsg(msg);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 overflow-y-auto"
      onMouseDown={e => {
        if (e.target === e.currentTarget && !isSaving) onClose();
      }}
    >
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl overflow-hidden my-auto">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center">
              <UserPlus className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">Quick Add Customer</h3>
              <p className="text-xs text-slate-500">
                Saves directly to MySQL and selects immediately without leaving your form
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            aria-label="Close customer modal"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4 max-h-[82vh] overflow-y-auto">
          {errorMsg && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg flex items-start gap-2 text-xs text-red-700">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Core Identity */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Customer Name <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="e.g., Rajesh Patel"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Phone Number <span className="text-[11px] font-normal text-slate-400">(Optional)</span>
              </label>
              <input
                type="tel"
                value={phone}
                onChange={e => setPhone(e.target.value)}
                placeholder="Optional (e.g., 9876543210)"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 tabular-nums focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Company / Organization
              </label>
              <input
                type="text"
                value={companyName}
                onChange={e => setCompanyName(e.target.value)}
                placeholder="Optional company or trading name"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Customer Type
                </label>
                <select
                  value={customerType}
                  onChange={e => setCustomerType(e.target.value as CustomerType)}
                  className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                >
                  <option value="Residential">Residential</option>
                  <option value="Commercial">Commercial</option>
                  <option value="Industrial">Industrial</option>
                  <option value="Agricultural">Agricultural</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Email
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder="Optional"
                  className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                />
              </div>
            </div>
          </div>

          {/* Customer GST & Tax Configuration */}
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                <span>Customer GST &amp; Connectivity Details</span>
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={gstApplicable}
                  onChange={e => {
                    const checked = e.target.checked;
                    setGstApplicable(checked);
                    if (!checked) setDefaultGstRate('0');
                  }}
                  className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                />
                GST Applicable on Invoices
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  GST Registration Type
                </label>
                <select
                  value={gstType}
                  onChange={e => handleGstTypeChange(e.target.value as any)}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                >
                  <option value="REGULAR">Regular (Taxable)</option>
                  <option value="UNREGISTERED">Unregistered / B2C</option>
                  <option value="COMPOSITION">Composition</option>
                  <option value="EXEMPT">GST Exempt (0%)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  GSTIN (15-Char)
                </label>
                <input
                  type="text"
                  maxLength={15}
                  value={gstNumber}
                  onChange={e => handleGstNumberChange(e.target.value)}
                  placeholder="e.g., 24AABCU9603R1ZM"
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-sm font-mono text-slate-900 placeholder:text-slate-400 uppercase focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Default GST % (0–100)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="0.01"
                  value={defaultGstRate}
                  onChange={e => setDefaultGstRate(e.target.value)}
                  placeholder="Optional (e.g., 0, 13.8, 18)"
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 tabular-nums focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Electricity Consumer No. (DISCOM)
                </label>
                <input
                  type="text"
                  value={electricityConsumerNo}
                  onChange={e => setElectricityConsumerNo(e.target.value)}
                  placeholder="e.g., 10045829103"
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Sanctioned Load (kW)
                </label>
                <input
                  type="number"
                  min={0}
                  step="0.1"
                  value={sanctionedLoadKw}
                  onChange={e => setSanctionedLoadKw(e.target.value)}
                  placeholder="e.g., 10"
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 tabular-nums focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                />
              </div>
            </div>
          </div>

          {/* Site Address */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">State / Union Territory</label>
              <StateAutocomplete
                id="quick-customer-state"
                size="md"
                value={state}
                onChange={handleStateChange}
                placeholder="Search State / UT..."
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">City</label>
              <CityAutocomplete
                id="quick-customer-city"
                size="md"
                stateName={state}
                value={city}
                onChange={setCity}
                placeholder="Search City / Town..."
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Pincode</label>
              <input
                type="text"
                maxLength={10}
                value={pincode}
                onChange={e => setPincode(e.target.value)}
                placeholder="e.g., 380001"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 tabular-nums focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Site / Billing Address
            </label>
            <input
              type="text"
              value={siteAddress}
              onChange={e => setSiteAddress(e.target.value)}
              placeholder="Plot / Street / Landmark"
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
            />
          </div>

          {showCreateProjectOption && (
            <div className="p-3 bg-amber-50/70 border border-amber-200 rounded-lg flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={createDefaultProject}
                  onChange={e => setCreateDefaultProject(e.target.checked)}
                  className="rounded border-amber-400 text-amber-600 focus:ring-amber-500"
                />
                Also initialize a Solar Project for this customer so BOM can link immediately
              </label>
              {createDefaultProject && (
                <div className="flex items-center gap-1.5">
                  <span className="text-xs text-slate-600">Capacity (kW):</span>
                  <input
                    type="number"
                    min={0.5}
                    step="0.5"
                    value={projectCapacityKw}
                    onChange={e => setProjectCapacityKw(e.target.value)}
                    className="w-20 px-2 py-1 bg-white border border-amber-300 rounded text-xs font-semibold text-slate-900 tabular-nums"
                  />
                </div>
              )}
            </div>
          )}

          <div className="pt-2 border-t border-slate-200 flex items-center justify-end gap-2.5">
            <button
              type="button"
              disabled={isSaving}
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-amber-500 hover:bg-amber-600 rounded-lg shadow-sm disabled:opacity-60 transition-colors"
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Saving to MySQL...
                </>
              ) : (
                <>
                  <UserPlus className="w-4 h-4" />
                  Save &amp; Select Customer
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
