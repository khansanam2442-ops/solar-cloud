import React, { useState, useEffect } from 'react';
import { Vendor, VendorCategory } from '../../types/solar';
import { storageService } from '../../services/storage';
import { extractStateCodeFromGstin, INDIAN_GST_STATE_CODES } from '../../utils/gstTaxUtils';
import { X, Building2, Loader2, AlertCircle, CreditCard, ShieldCheck } from 'lucide-react';

interface QuickVendorModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreated: (vendor: Vendor) => void;
  initialQuery?: string;
}

const VENDOR_TYPES = [
  'OEM / Manufacturer',
  'Authorized Distributor',
  'Dealer / Wholesaler',
  'EPC Contractor / Services',
  'Logistics & Transporter',
  'Other'
];

const VENDOR_CATEGORIES: VendorCategory[] = [
  'Solar Modules',
  'Inverters',
  'Structures',
  'Cables & Switchgear',
  'Civil & Mechanical',
  'Logistics & Services',
  'Other'
];

const PAYMENT_TERMS_OPTIONS = [
  'Immediate',
  'Immediate Cheque',
  '7 Days Net',
  '15 Days Net',
  '30 Days Credit',
  '45 Days Credit',
  'Advance 20%, Balance on Delivery'
];

export const QuickVendorModal: React.FC<QuickVendorModalProps> = ({
  isOpen,
  onClose,
  onCreated,
  initialQuery = ''
}) => {
  const [name, setName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [contactPerson, setContactPerson] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [gstNumber, setGstNumber] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('Gujarat');
  const [stateCode, setStateCode] = useState('24');
  const [vendorType, setVendorType] = useState('Authorized Distributor');
  const [category, setCategory] = useState<VendorCategory>('Solar Modules');
  const [paymentTerms, setPaymentTerms] = useState('30 Days Credit');
  const [showBankDetails, setShowBankDetails] = useState(false);
  const [bankName, setBankName] = useState('');
  const [accountNo, setAccountNo] = useState('');
  const [ifsc, setIfsc] = useState('');

  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const trimmed = (initialQuery || '').trim();
    const digitsOnly = trimmed.replace(/[\s+\-()]/g, '');
    const looksLikeEmail = trimmed.includes('@');
    const looksLikePhone = !looksLikeEmail && /^\d{6,15}$/.test(digitsOnly);

    setName(looksLikePhone || looksLikeEmail ? '' : trimmed);
    setCompanyName(looksLikePhone || looksLikeEmail ? '' : trimmed);
    setContactPerson('');
    setPhone(looksLikePhone ? trimmed : '');
    setEmail(looksLikeEmail ? trimmed : '');
    setGstNumber('');
    setAddress('');
    setCity('');
    setState('Gujarat');
    setStateCode('24');
    setVendorType('Authorized Distributor');
    setCategory('Solar Modules');
    setPaymentTerms('30 Days Credit');
    setShowBankDetails(false);
    setBankName('');
    setAccountNo('');
    setIfsc('');
    setErrorMsg(null);
  }, [isOpen, initialQuery]);

  if (!isOpen) return null;

  const handleGstChange = (val: string) => {
    const clean = val.toUpperCase().replace(/\s+/g, '');
    setGstNumber(clean);
    const code = extractStateCodeFromGstin(clean) || (/^\d{2}/.test(clean) ? clean.slice(0, 2) : '');
    if (code && INDIAN_GST_STATE_CODES[code]) {
      setStateCode(code);
      setState(INDIAN_GST_STATE_CODES[code]);
    }
  };

  const handleStateChange = (nextState: string) => {
    setState(nextState);
    const lower = nextState.trim().toLowerCase();
    for (const [code, canonical] of Object.entries(INDIAN_GST_STATE_CODES)) {
      if (canonical.toLowerCase() === lower) {
        setStateCode(code);
        return;
      }
    }
  };

  const handleStateCodeChange = (val: string) => {
    const clean = val.replace(/\D/g, '').slice(0, 2);
    setStateCode(clean);
    if (clean.length === 2 && INDIAN_GST_STATE_CODES[clean]) {
      setState(INDIAN_GST_STATE_CODES[clean]);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    setErrorMsg(null);

    const trimmedName = name.trim();
    const trimmedPhone = phone.trim();
    const trimmedEmail = email.trim();
    const trimmedGst = gstNumber.trim().toUpperCase();

    if (!trimmedName) {
      setErrorMsg('Vendor / Company Name is required.');
      return;
    }
    if (!trimmedPhone || trimmedPhone.replace(/\D/g, '').length < 7) {
      setErrorMsg('Please enter a valid mobile number (at least 7 digits).');
      return;
    }
    if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setErrorMsg('Please enter a valid email address.');
      return;
    }
    if (trimmedGst && trimmedGst.length !== 15) {
      setErrorMsg('GSTIN must be 15 characters (leave blank if unregistered).');
      return;
    }

    const existingVendors = storageService.getVendors();
    const newVendor: Vendor = {
      id: `vnd-${Date.now()}`,
      vendorCode: `VND-${String(existingVendors.length + 1).padStart(3, '0')}-${Math.floor(10 + Math.random() * 89)}`,
      name: trimmedName,
      companyName: companyName.trim() || trimmedName,
      contactPerson: contactPerson.trim() || trimmedName,
      email: trimmedEmail,
      phone: trimmedPhone,
      category,
      vendorType,
      gstNumber: trimmedGst,
      address: address.trim(),
      city: city.trim(),
      state: state.trim(),
      stateCode: stateCode.trim(),
      bankDetails:
        bankName.trim() || accountNo.trim() || ifsc.trim()
          ? {
              bankName: bankName.trim(),
              accountNo: accountNo.trim(),
              ifsc: ifsc.trim().toUpperCase()
            }
          : undefined,
      paymentTerms,
      rating: 5,
      status: 'ACTIVE',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    setIsSaving(true);
    try {
      const saved = await storageService.saveVendorAsync(newVendor);
      onCreated(saved);
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to save vendor to MySQL database.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-3 sm:p-4 overflow-y-auto"
      onMouseDown={e => {
        if (e.target === e.currentTarget && !isSaving) onClose();
      }}
    >
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl overflow-hidden my-auto">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
              <Building2 className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold text-slate-900 truncate">
                Add New Vendor
              </h3>
              <p className="text-[11px] text-slate-500 truncate">
                Saves to MySQL &amp; selects automatically in your Purchase Order
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            aria-label="Close vendor modal"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 max-h-[82vh] overflow-y-auto text-xs">
          {errorMsg && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg flex items-start gap-2 text-xs text-red-700">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Core Identity */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block font-bold text-slate-700 mb-1">
                Vendor / Company Name <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={e => {
                  const val = e.target.value;
                  setName(val);
                  if (!companyName || companyName === name) {
                    setCompanyName(val);
                  }
                }}
                placeholder="e.g. Waaree Energies Ltd"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
              />
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">
                Contact Person
              </label>
              <input
                type="text"
                value={contactPerson}
                onChange={e => setContactPerson(e.target.value)}
                placeholder="e.g. Ramesh Joshi"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
              />
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">
                Mobile Number <span className="text-red-500">*</span>
              </label>
              <input
                type="tel"
                required
                value={phone}
                onChange={e => setPhone(e.target.value)}
                placeholder="e.g. 9825012345"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 placeholder:text-slate-400 tabular-nums focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
              />
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">
                Email Address
              </label>
              <input
                type="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="sales@vendor.com"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
              />
            </div>
          </div>

          {/* Tax & Classification */}
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              <span>GST, Classification &amp; Terms</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  GSTIN (15-Char)
                </label>
                <input
                  type="text"
                  maxLength={15}
                  value={gstNumber}
                  onChange={e => handleGstChange(e.target.value)}
                  placeholder="24AABCU9603R1ZM"
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono uppercase text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Vendor Type
                </label>
                <select
                  value={vendorType}
                  onChange={e => setVendorType(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                >
                  {VENDOR_TYPES.map(vt => (
                    <option key={vt} value={vt}>
                      {vt}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Supply Category
                </label>
                <select
                  value={category}
                  onChange={e => setCategory(e.target.value as VendorCategory)}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                >
                  {VENDOR_CATEGORIES.map(cat => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Payment Terms
                </label>
                <select
                  value={paymentTerms}
                  onChange={e => setPaymentTerms(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                >
                  {PAYMENT_TERMS_OPTIONS.map(pt => (
                    <option key={pt} value={pt}>
                      {pt}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Legal / Company Name (if different)
                </label>
                <input
                  type="text"
                  value={companyName}
                  onChange={e => setCompanyName(e.target.value)}
                  placeholder="Optional legal trading name"
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                />
              </div>
            </div>
          </div>

          {/* Address & State */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-5">
              <label className="block font-bold text-slate-700 mb-1">State</label>
              <select
                value={
                  Object.values(INDIAN_GST_STATE_CODES).includes(state)
                    ? state
                    : '__CUSTOM__'
                }
                onChange={e => {
                  if (e.target.value === '__CUSTOM__') {
                    setState('');
                    setStateCode('');
                  } else {
                    handleStateChange(e.target.value);
                  }
                }}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
              >
                {Object.entries(INDIAN_GST_STATE_CODES).map(([code, stName]) => (
                  <option key={code} value={stName}>
                    {stName} ({code})
                  </option>
                ))}
                <option value="__CUSTOM__">Other / Outside India</option>
              </select>
              {!Object.values(INDIAN_GST_STATE_CODES).includes(state) && (
                <input
                  type="text"
                  value={state}
                  onChange={e => setState(e.target.value)}
                  placeholder="Enter state name"
                  className="mt-1.5 w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
                />
              )}
            </div>

            <div className="sm:col-span-3">
              <label className="block font-bold text-slate-700 mb-1">State Code</label>
              <input
                type="text"
                maxLength={2}
                value={stateCode}
                onChange={e => handleStateCodeChange(e.target.value)}
                placeholder="24"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
              />
            </div>

            <div className="sm:col-span-4">
              <label className="block font-bold text-slate-700 mb-1">City</label>
              <input
                type="text"
                value={city}
                onChange={e => setCity(e.target.value)}
                placeholder="e.g. Ahmedabad"
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
              />
            </div>
          </div>

          <div>
            <label className="block font-bold text-slate-700 mb-1">
              Billing Address
            </label>
            <input
              type="text"
              value={address}
              onChange={e => setAddress(e.target.value)}
              placeholder="Plot / Industrial Estate / Street / Pincode"
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
            />
          </div>

          {/* Optional Bank Details */}
          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <button
              type="button"
              onClick={() => setShowBankDetails(prev => !prev)}
              className="w-full px-3.5 py-2.5 bg-slate-50 hover:bg-slate-100 flex items-center justify-between text-xs font-bold text-slate-700 cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5">
                <CreditCard className="w-3.5 h-3.5 text-slate-500" />
                Bank Settlement Details (Optional)
              </span>
              <span className="text-[11px] font-semibold text-amber-700">
                {showBankDetails ? 'Hide' : '+ Add Bank Details'}
              </span>
            </button>
            {showBankDetails && (
              <div className="p-3 bg-white border-t border-slate-200 grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Bank Name
                  </label>
                  <input
                    type="text"
                    value={bankName}
                    onChange={e => setBankName(e.target.value)}
                    placeholder="e.g. HDFC Bank"
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Account Number
                  </label>
                  <input
                    type="text"
                    value={accountNo}
                    onChange={e => setAccountNo(e.target.value)}
                    placeholder="502000..."
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    IFSC Code
                  </label>
                  <input
                    type="text"
                    value={ifsc}
                    onChange={e => setIfsc(e.target.value.toUpperCase())}
                    placeholder="HDFC0000123"
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono uppercase"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="pt-2 border-t border-slate-200 flex items-center justify-end gap-2.5">
            <button
              type="button"
              disabled={isSaving}
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-amber-500 hover:bg-amber-600 rounded-lg shadow-sm disabled:opacity-60 transition-colors cursor-pointer"
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Saving to MySQL...
                </>
              ) : (
                <>
                  <Building2 className="w-3.5 h-3.5" />
                  Save &amp; Select Vendor
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
