import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { DEFAULT_SYSTEM_ACL_CONFIG } from '../src/services/aclDefaults';
import {
  EmailSettingsRecord,
  SanitizedEmailSettings,
  SmtpSecurity,
  sanitizeEmailConfig
} from './services/emailService';
import {
  computeVendorSalesInvoiceTotals,
  determineVendorSupplyType,
  roundCurrency
} from '../src/utils/gstTaxUtils';

const DEMO_PASS_HASH = bcrypt.hashSync('123456', 10);

const todayStr = (): string => new Date().toISOString().slice(0, 10);
const daysFromToday = (days: number): string => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

const toSqlDate = (d: any): string | null => {
  if (!d) return null;
  if (d instanceof Date) {
    if (isNaN(d.getTime())) return null;
    return d.toISOString().split('T')[0];
  }
  const s = String(d).trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const dmy = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  const parsed = new Date(s);
  if (!isNaN(parsed.getTime())) {
    return parsed.toISOString().split('T')[0];
  }
  return s.slice(0, 10);
};

const toNum = (v: any, fallback = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

export const generateDefaultProjectStages = (projId: string, status: string): any[] => {
  const stageDefs = [
    { key: 'site_survey', title: 'Site Survey', order: 1, dept: 'Engineering', role: 'Site Survey Engineer' },
    { key: 'cad_design', title: 'CAD & 3D Engineering Design', order: 2, dept: 'Engineering', role: 'Design Engineer' },
    { key: 'statutory_approvals', title: 'Statutory Approvals & CEIG', order: 3, dept: 'Liaisoning', role: 'Liaisoning Officer' },
    { key: 'procurement', title: 'BOM Procurement & Dispatch', order: 4, dept: 'Procurement', role: 'Procurement Manager' },
    { key: 'civil_foundations', title: 'Civil Foundations & Pier Casting', order: 5, dept: 'Civil', role: 'Civil Supervisor' },
    { key: 'structure_assembly', title: 'Module Mounting Structure (MMS)', order: 6, dept: 'Mechanical', role: 'Mechanical Team' },
    { key: 'earthing_pits', title: 'Chemical Earthing Pits', order: 7, dept: 'Electrical', role: 'Electrical Team' },
    { key: 'solar_installation', title: 'Solar Module Installation', order: 8, dept: 'Installation', role: 'Installation Team' },
    { key: 'dc_cabling', title: 'DC Cabling & Array Combiner Box', order: 9, dept: 'Electrical', role: 'Electrical Team' },
    { key: 'inverter_installation', title: 'Grid-Tie Inverter & PCU Mounting', order: 10, dept: 'Electrical', role: 'Electrical Team' },
    { key: 'ac_distribution', title: 'AC Distribution Board (ACDB) & LT Panel', order: 11, dept: 'Electrical', role: 'Electrical Team' },
    { key: 'testing_commissioning', title: 'Pre-Commissioning Testing & Insulation Resistance', order: 12, dept: 'Quality & Testing', role: 'Quality Inspector' },
    { key: 'discom_inspection', title: 'DISCOM Joint Inspection & Net Metering', order: 13, dept: 'Liaisoning', role: 'Liaisoning Officer' },
    { key: 'grid_synchronization', title: 'Grid Synchronization & Power Flow Test', order: 14, dept: 'Electrical', role: 'Commissioning Lead' },
    { key: 'scada_rms', title: 'SCADA & IoT Remote Monitoring Setup', order: 15, dept: 'Instrumentation', role: 'IoT Specialist' },
    { key: 'handover_documentation', title: 'Client Handover, Warranty & O&M Manuals', order: 16, dept: 'Project Management', role: 'Project Manager' }
  ];

  const isCompleted = status === 'COMPLETED';
  const isInstallation = status === 'INSTALLATION';

  return stageDefs.map(def => {
    let stStatus = 'NOT STARTED';
    if (isCompleted) {
      stStatus = 'COMPLETED';
    } else if (isInstallation) {
      if (def.order < 8) stStatus = 'COMPLETED';
      else if (def.order === 8) stStatus = 'IN PROGRESS';
    } else if (def.order === 1) {
      stStatus = 'IN PROGRESS';
    }

    return {
      id: `${projId}-stage-${def.order}`,
      stageKey: def.key,
      title: def.title,
      order: def.order,
      department: def.dept,
      assignedRole: def.role,
      assignedEmployeeId: null,
      assignedEmployeeName: 'Unassigned',
      assignedToName: 'Unassigned',
      status: stStatus,
      priority: 'MEDIUM',
      startDate: stStatus !== 'NOT STARTED' ? todayStr() : null,
      dueDate: daysFromToday(def.order * 3),
      completedDate: stStatus === 'COMPLETED' ? todayStr() : null,
      approvedBy: null,
      checklist: [
        { title: `${def.title} engineering verification completed`, completed: stStatus === 'COMPLETED' },
        { title: `${def.title} quality checklist signed off`, completed: stStatus === 'COMPLETED' }
      ],
      photos: [],
      documents: [],
      activities: []
    };
  });
};

const EMAIL_ALIASES: Record<string, string> = {
  'sitesurveyengineer@rejoysolar.com': 'survey@rejoysolar.com',
  'salesexecutive@rejoysolar.com': 'sales@rejoysolar.com',
  'structureteam@rejoysolar.com': 'structure@rejoysolar.com',
  'civilteam@rejoysolar.com': 'civil@rejoysolar.com',
  'installationteam@rejoysolar.com': 'installation@rejoysolar.com',
  'electricalteam@rejoysolar.com': 'electrical@rejoysolar.com',
  'siteinspector@rejoysolar.com': 'inspector@rejoysolar.com',
  'hrmanager@rejoysolar.com': 'hr@rejoysolar.com',
  'servicemanager@rejoysolar.com': 'service@rejoysolar.com'
};

const FIELD_WORKER_ROLES = [
  'SITE SURVEY ENGINEER',
  'SITE INSPECTOR',
  'CIVIL TEAM',
  'STRUCTURE TEAM',
  'INSTALLATION TEAM',
  'ELECTRICAL TEAM',
  'TECHNICIAN',
  'FIELD WORKER',
  'FIELD ENGINEER',
  'SOLAR TECHNICIAN'
];

const isFieldRoleEligible = (role: string, isFieldWorker?: boolean, department?: string): boolean => {
  if (isFieldWorker) return true;
  const r = String(role || '').trim().toUpperCase();
  const d = String(department || '').trim().toUpperCase();
  if (FIELD_WORKER_ROLES.includes(r)) return true;
  return r.includes('TECHNICIAN') || r.includes('SURVEY') || r.includes('INSPECTOR') || d === 'SERVICE';
};

class MockErpStore {
  public users: any[] = [];
  public employees: any[] = [];
  public employeeDocuments: any[] = [];
  public customers: any[] = [];
  public leads: any[] = [];
  public projects: any[] = [];
  public quotations: any[] = [];
  public surveys: any[] = [];
  public warehouses: any[] = [];
  public products: any[] = [];
  public vendors: any[] = [];
  public purchaseOrders: any[] = [];
  public boms: any[] = [];
  public salesInvoices: any[] = [];
  public vendorSalesInvoices: any[] = [];
  public payments: any[] = [];
  public expenses: any[] = [];
  public attendance: any[] = [];
  public payslips: any[] = [];
  public holidays: any[] = [];
  public leaveRequests: any[] = [];
  public leaveBalances: any[] = [];
  public serviceTickets: any[] = [];
  public serviceTicketHistory: any[] = [];
  public amcContracts: any[] = [];
  public notifications: any[] = [];
  public settings: Record<string, any> = {};
  public emailSettings: EmailSettingsRecord | null = null;
  public aclConfig: Record<string, any> = {};
  public aclAuditLogs: any[] = [];
  public workforceLocations: any[] = [];
  public stockMovements: any[] = [];
  public stockAudits: any[] = [];

  constructor() {
    this.seedInitialData();
  }

  public seedInitialData(): void {
    const now = new Date().toISOString();
    const today = todayStr();

    this.users = [
      { id: 'demo-admin-1', name: 'Vikram Patel', email: 'admin@rejoysolar.com', password: DEMO_PASS_HASH, role: 'Admin', phone: '+91 98250 10001', department: 'Administration', designation: 'Lead Admin', employeeId: 'EMP-001', isFieldWorker: false, status: 'ACTIVE', createdAt: now },
      { id: 'demo-admin-2', name: 'Kunal Das', email: 'kunaldas2442@gmail.com', password: DEMO_PASS_HASH, role: 'Admin', phone: '+91 98250 10002', department: 'Administration', designation: 'Owner / Admin', employeeId: 'EMP-002', isFieldWorker: false, status: 'ACTIVE', createdAt: now },
      { id: 'demo-admin-3', name: 'Admin System Fallback', email: 'dasest404@gmail.com', password: DEMO_PASS_HASH, role: 'Admin', phone: '+91 98250 10003', department: 'Administration', designation: 'System Administrator', employeeId: 'EMP-003', isFieldWorker: false, status: 'ACTIVE', createdAt: now },
      { id: 'demo-pm-1', name: 'Amit Sharma', email: 'projectmanager@rejoysolar.com', password: DEMO_PASS_HASH, role: 'Project Manager', phone: '+91 98250 10004', department: 'Operations', designation: 'Senior Project Manager', employeeId: 'EMP-004', isFieldWorker: false, status: 'ACTIVE', createdAt: now },
      { id: 'demo-survey-1', name: 'Rajesh Kumar', email: 'survey@rejoysolar.com', password: DEMO_PASS_HASH, role: 'Site Survey Engineer', phone: '+91 98250 10005', department: 'Engineering', designation: 'Lead Site Survey Engineer', employeeId: 'EMP-005', isFieldWorker: true, status: 'ACTIVE', createdAt: now },
      { id: 'demo-sm-1', name: 'Priya Verma', email: 'salesmanager@rejoysolar.com', password: DEMO_PASS_HASH, role: 'Sales Manager', phone: '+91 98250 10006', department: 'Sales', designation: 'Sales Manager - C&I', employeeId: 'EMP-006', isFieldWorker: false, status: 'ACTIVE', createdAt: now },
      { id: 'demo-se-1', name: 'Rahul Mehta', email: 'sales@rejoysolar.com', password: DEMO_PASS_HASH, role: 'Sales Executive', phone: '+91 98250 10007', department: 'Sales', designation: 'Solar Sales Executive', employeeId: 'EMP-007', isFieldWorker: false, status: 'ACTIVE', createdAt: now },
      { id: 'demo-struct-1', name: 'Dinesh Yadav', email: 'structure@rejoysolar.com', password: DEMO_PASS_HASH, role: 'Structure Team', phone: '+91 98250 10008', department: 'Structure', designation: 'Structure Fabrication Lead', employeeId: 'EMP-008', isFieldWorker: true, status: 'ACTIVE', createdAt: now },
      { id: 'demo-civil-1', name: 'Suresh Patel', email: 'civil@rejoysolar.com', password: DEMO_PASS_HASH, role: 'Civil Team', phone: '+91 98250 10009', department: 'Civil', designation: 'Civil Foundations Lead', employeeId: 'EMP-009', isFieldWorker: true, status: 'ACTIVE', createdAt: now },
      { id: 'demo-inst-1', name: 'Manoj Tiwari', email: 'installation@rejoysolar.com', password: DEMO_PASS_HASH, role: 'Installation Team', phone: '+91 98250 10010', department: 'Installation', designation: 'Module Installation Lead', employeeId: 'EMP-010', isFieldWorker: true, status: 'ACTIVE', createdAt: now },
      { id: 'demo-elec-1', name: 'Ankit Joshi', email: 'electrical@rejoysolar.com', password: DEMO_PASS_HASH, role: 'Electrical Team', phone: '+91 98250 10011', department: 'Electrical', designation: 'Senior Electrical Engineer', employeeId: 'EMP-011', isFieldWorker: true, status: 'ACTIVE', createdAt: now },
      { id: 'demo-insp-1', name: 'Hardik Shah', email: 'inspector@rejoysolar.com', password: DEMO_PASS_HASH, role: 'Site Inspector', phone: '+91 98250 10012', department: 'Engineering', designation: 'Senior Site Inspector & Auditor', employeeId: 'EMP-012', isFieldWorker: true, status: 'ACTIVE', createdAt: now },
      { id: 'demo-acc-1', name: 'Sneha Kulkarni', email: 'accountant@rejoysolar.com', password: DEMO_PASS_HASH, role: 'Accountant', phone: '+91 98250 10013', department: 'Finance', designation: 'Chief Accountant & Tally Specialist', employeeId: 'EMP-013', isFieldWorker: false, status: 'ACTIVE', createdAt: now },
      { id: 'demo-hr-1', name: 'Neha Gupta', email: 'hr@rejoysolar.com', password: DEMO_PASS_HASH, role: 'HR Manager', phone: '+91 98250 10014', department: 'HR', designation: 'HR & Admin Manager', employeeId: 'EMP-014', isFieldWorker: false, status: 'ACTIVE', createdAt: now },
      { id: 'demo-srv-1', name: 'Rohit Verma', email: 'service@rejoysolar.com', password: DEMO_PASS_HASH, role: 'Service Manager', phone: '+91 98250 10015', department: 'Service', designation: 'Service Manager', employeeId: 'EMP-015', isFieldWorker: false, status: 'ACTIVE', createdAt: now },
      { id: 'demo-tech-1', name: 'Ketan Solanki', email: 'technician@rejoysolar.com', password: DEMO_PASS_HASH, role: 'Technician', phone: '+91 98250 10016', department: 'Service', designation: 'Field Service Technician', employeeId: 'EMP-016', isFieldWorker: true, status: 'ACTIVE', createdAt: now },
      { id: 'usr-cust-1', customerId: 'cust-1', name: 'ABC Industries Ltd.', email: 'customer@rejoysolar.com', password: DEMO_PASS_HASH, role: 'Customer', phone: '+91 98250 20001', department: 'Customer Portal', designation: 'Client Representative', employeeId: 'CUST-cust-1', isFieldWorker: false, status: 'ACTIVE', createdAt: now }
    ];

    const salariesByRole: Record<string, number> = {
      'Admin': 95000,
      'Project Manager': 72000,
      'Site Survey Engineer': 38000,
      'Sales Manager': 65000,
      'Sales Executive': 34000,
      'Structure Team': 32000,
      'Civil Team': 31000,
      'Installation Team': 33000,
      'Electrical Team': 42000,
      'Site Inspector': 44000,
      'Accountant': 52000,
      'HR Manager': 54000,
      'Service Manager': 50000,
      'Technician': 28000
    };

    this.employees = this.users
      .filter(u => u.role !== 'Customer')
      .map((u, idx) => ({
        id: u.id,
        employeeCode: u.employeeId,
        name: u.name,
        photoUrl: '',
        documents: [],
        department: u.department,
        designation: u.designation,
        assignedRole: u.role,
        phone: u.phone,
        email: u.email,
        joiningDate: `2025-0${(idx % 9) + 1}-10`,
        salaryMonthly: salariesByRole[u.role] || 35000,
        status: 'ACTIVE',
        currentSiteLocation: u.isFieldWorker ? 'Bhilai Industrial Estate' : 'Rejoy HQ, Risali Bhilai',
        esicNumber: '',
        bankAccountNumber: `50100${10000 + idx}`,
        bankName: 'HDFC Bank',
        ifscCode: 'HDFC0001234',
        emergencyContactPerson: 'Family Contact',
        emergencyContactNumber: '+91 98250 99000',
        loginEnabled: true,
        authUid: u.id,
        systemRole: u.role,
        isFieldWorker: Boolean(u.isFieldWorker),
        accountStatus: 'ACTIVE',
        createdAt: now,
        updatedAt: now
      }));

    this.customers = [
      {
        id: 'cust-1',
        customerCode: 'CUST-2026-001',
        name: 'ABC Industries Ltd.',
        companyName: 'ABC Industries Ltd.',
        customerType: 'Industrial',
        phone: '+91 98250 20001',
        email: 'customer@rejoysolar.com',
        password: DEMO_PASS_HASH,
        siteAddress: 'Plot 42, Light Industrial Area, Bhilai',
        city: 'Bhilai',
        state: 'Chhattisgarh',
        pincode: '490026',
        gstNumber: '22AABCA1234D1Z5',
        electricityConsumerNo: '1004567890',
        sanctionedLoadKw: 120,
        status: 'ACTIVE',
        activeProjectId: 'proj-1',
        createdAt: now,
        updatedAt: now
      },
      {
        id: 'cust-2',
        customerCode: 'CUST-2026-002',
        name: 'Shri Rameshwar Patel',
        companyName: '',
        customerType: 'Residential',
        phone: '+91 94252 33445',
        email: 'rameshwar.patel@example.com',
        password: DEMO_PASS_HASH,
        siteAddress: 'Sector 7, Civic Centre, Bhilai',
        city: 'Bhilai',
        state: 'Chhattisgarh',
        pincode: '490006',
        gstNumber: '',
        electricityConsumerNo: '1009988776',
        sanctionedLoadKw: 8,
        status: 'ACTIVE',
        activeProjectId: 'proj-2',
        createdAt: now,
        updatedAt: now
      }
    ];

    this.leads = [
      {
        id: 'lead-1',
        leadCode: 'LEAD-2026-101',
        customerName: 'Greenfield Cold Storage Pvt Ltd',
        companyName: 'Greenfield Cold Storage',
        phone: '+91 98261 44550',
        email: 'ops@greenfieldcold.in',
        city: 'Raipur',
        state: 'Chhattisgarh',
        siteAddress: 'Urla Industrial Area, Raipur',
        estimatedCapacityKw: 100,
        estimatedValue: 4450000,
        customerType: 'Industrial',
        source: 'Referral',
        status: 'QUOTED',
        assignedToId: 'demo-se-1',
        assignedToName: 'Rahul Mehta',
        followUpDate: daysFromToday(2),
        notes: 'High daytime cooling load; net-metering inquiry submitted.',
        createdAt: now
      },
      {
        id: 'lead-2',
        leadCode: 'LEAD-2026-102',
        customerName: 'Dr. Anjali Deshmukh',
        companyName: 'Deshmukh PolyClinic',
        phone: '+91 98930 77881',
        email: 'anjali.clinic@example.com',
        city: 'Durg',
        state: 'Chhattisgarh',
        siteAddress: 'Station Road, Durg',
        estimatedCapacityKw: 15,
        estimatedValue: 780000,
        customerType: 'Commercial',
        source: 'Website',
        status: 'SURVEY SCHEDULED',
        assignedToId: 'demo-survey-1',
        assignedToName: 'Rajesh Kumar',
        followUpDate: daysFromToday(1),
        notes: 'Site survey scheduled for rooftop shadow assessment.',
        createdAt: now
      }
    ];

    this.projects = [
      {
        id: 'proj-1',
        projectCode: 'RSP-2026-001',
        customerId: 'cust-1',
        customerName: 'ABC Industries Ltd.',
        title: 'ABC Industries 50 kW On-Grid Industrial Rooftop',
        capacityKw: 50,
        totalValue: 2350000,
        receivedInflow: null,
        status: 'INSTALLATION',
        currentStageKey: 'solar_installation',
        completionPercentage: 44,
        progressPercentage: 44,
        projectManagerId: 'demo-pm-1',
        projectManagerName: 'Amit Sharma',
        siteAddress: 'Plot 42, Light Industrial Area, Bhilai',
        city: 'Bhilai',
        location: 'Bhilai',
        inverterModel: 'Sungrow SG50CX-P2 (50kW)',
        panelModel: 'Waaree Bi-550Wp Mono PERC Bifacial',
        structureType: 'Elevated GI Hot-Dip',
        startDate: daysFromToday(-21),
        expectedCompletionDate: daysFromToday(14),
        notes: 'Civil pedestals cured; MMS structure complete. Module clamping ongoing.',
        assignedUsers: [
          { userId: 'demo-pm-1', name: 'Amit Sharma', role: 'Project Manager' },
          { userId: 'demo-inst-1', name: 'Manoj Tiwari', role: 'Installation Team' },
          { userId: 'demo-elec-1', name: 'Ankit Joshi', role: 'Electrical Team' }
        ],
        stages: generateDefaultProjectStages('proj-1', 'INSTALLATION'),
        createdAt: now,
        updatedAt: now
      },
      {
        id: 'proj-2',
        projectCode: 'RSP-2026-002',
        customerId: 'cust-2',
        customerName: 'Shri Rameshwar Patel',
        title: 'Rameshwar Patel 5 kW PM Surya Ghar On-Grid',
        capacityKw: 5,
        totalValue: 295000,
        receivedInflow: null,
        status: 'SURVEY',
        currentStageKey: 'site_survey',
        completionPercentage: 6,
        progressPercentage: 6,
        projectManagerId: 'demo-pm-1',
        projectManagerName: 'Amit Sharma',
        siteAddress: 'Sector 7, Civic Centre, Bhilai',
        city: 'Bhilai',
        location: 'Bhilai',
        inverterModel: 'Growatt MIN 5000TL-X',
        panelModel: 'Adani 540Wp Mono PERC',
        structureType: 'Standard RCC Roof',
        startDate: daysFromToday(-3),
        expectedCompletionDate: daysFromToday(25),
        notes: 'Site survey in progress.',
        assignedUsers: [
          { userId: 'demo-survey-1', name: 'Rajesh Kumar', role: 'Site Survey Engineer' }
        ],
        stages: generateDefaultProjectStages('proj-2', 'SURVEY'),
        createdAt: now,
        updatedAt: now
      }
    ];

    this.quotations = [
      {
        id: 'qtn-1',
        quotationNumber: 'RSP/QTN/2026-27/0010',
        leadId: 'lead-1',
        customerName: 'Greenfield Cold Storage Pvt Ltd',
        customerPhone: '+91 98261 44550',
        customerEmail: 'ops@greenfieldcold.in',
        siteAddress: 'Urla Industrial Area, Raipur',
        systemType: 'ON-GRID COMMERCIAL',
        capacityKw: 100,
        baseAmount: 4000000,
        gstPercent: 11.25,
        gstAmount: 450000,
        totalAmount: 4450000,
        subsidyAmount: 0,
        netPayable: 4450000,
        status: 'SENT',
        validUntil: daysFromToday(20),
        createdBy: 'Priya Verma',
        createdAt: now
      }
    ];

    this.surveys = [
      {
        id: 'srv-1',
        surveyCode: 'SRV-2026-001',
        projectId: 'proj-1',
        leadId: '',
        customerName: 'ABC Industries Ltd.',
        siteAddress: 'Plot 42, Light Industrial Area, Bhilai',
        engineerId: 'demo-survey-1',
        engineerName: 'Rajesh Kumar',
        surveyDate: daysFromToday(-18),
        roofType: 'Metal Tin Shed',
        roofAreaSqFt: 4800,
        shadowFreeAreaSqFt: 4500,
        azimuthDeg: 180,
        tiltDeg: 15,
        sanctionedLoadKw: 120,
        feasibilityStatus: 'APPROVED',
        notes: 'Purline spacing verified for L-foot GI clamps.',
        createdAt: now
      }
    ];

    this.warehouses = [
      {
        id: 'wh-1',
        code: 'WH-BHL-01',
        name: 'Bhilai Main Solar Depot',
        city: 'Bhilai',
        state: 'Chhattisgarh',
        address: 'Pragati Nagar, Risali, Bhilai',
        managerName: 'Amit Sharma',
        capacityUnits: 5000,
        status: 'ACTIVE',
        createdAt: now
      }
    ];

    this.products = [
      {
        id: 'prod-1',
        sku: 'MOD-WAAREE-550',
        name: 'Waaree Bi-550Wp Mono PERC Bifacial Module',
        category: 'Solar Panels',
        brand: 'Waaree',
        hsnCode: '85414300',
        unit: 'NOS',
        unitPrice: 12500,
        sellingPrice: 14200,
        gstRate: 12,
        stockQty: 140,
        reorderLevel: 30,
        warehouseId: 'wh-1',
        warehouseName: 'Bhilai Main Solar Depot',
        location: 'Bay A-01',
        preferredVendorId: 'vend-1',
        preferredVendorName: 'Surya Renewable Distributors',
        status: 'IN STOCK',
        createdAt: now
      },
      {
        id: 'prod-2',
        sku: 'INV-SG-50CX',
        name: 'Sungrow SG50CX-P2 50kW Grid-Tie Inverter',
        category: 'Inverters',
        brand: 'Sungrow',
        hsnCode: '85044090',
        unit: 'NOS',
        unitPrice: 185000,
        sellingPrice: 215000,
        gstRate: 12,
        stockQty: 6,
        reorderLevel: 2,
        warehouseId: 'wh-1',
        warehouseName: 'Bhilai Main Solar Depot',
        location: 'Bay B-02',
        preferredVendorId: 'vend-1',
        preferredVendorName: 'Surya Renewable Distributors',
        status: 'IN STOCK',
        createdAt: now
      },
      {
        id: 'prod-3',
        sku: 'BOS-CABLE-4MM',
        name: 'Polycab 4 sq.mm Solar DC Cable (Red/Black)',
        category: 'DC Cables & BOS',
        brand: 'Polycab',
        hsnCode: '85444999',
        unit: 'MTR',
        unitPrice: 48,
        sellingPrice: 62,
        gstRate: 18,
        stockQty: 2200,
        reorderLevel: 500,
        warehouseId: 'wh-1',
        warehouseName: 'Bhilai Main Solar Depot',
        location: 'Bay C-04',
        preferredVendorId: 'vend-1',
        preferredVendorName: 'Surya Renewable Distributors',
        status: 'IN STOCK',
        createdAt: now
      }
    ];

    this.vendors = [
      {
        id: 'vend-1',
        vendorCode: 'VEND-001',
        name: 'Surya Renewable Distributors',
        contactPerson: 'Mahesh Agrawal',
        phone: '+91 98271 55440',
        email: 'orders@suryadistributors.in',
        gstNumber: '22AAICS9876B1Z2',
        panNumber: 'AAICS9876B',
        address: 'Ring Road No. 2, Tatibandh',
        city: 'Raipur',
        state: 'Chhattisgarh',
        paymentTerms: '30 Days',
        category: 'Modules & Inverters',
        status: 'ACTIVE',
        createdAt: now
      }
    ];

    this.purchaseOrders = [
      {
        id: 'po-1',
        poNumber: 'PO-2026-001',
        vendorId: 'vend-1',
        vendorName: 'Surya Renewable Distributors',
        projectId: 'proj-1',
        projectTitle: 'ABC Industries 50 kW On-Grid Industrial Rooftop',
        orderDate: daysFromToday(-15),
        expectedDeliveryDate: daysFromToday(-8),
        subtotal: 1320000,
        gstAmount: 158400,
        totalAmount: 1478400,
        paidAmount: 700000,
        returnedAmount: 0,
        refundedAmount: 0,
        balanceAmount: 778400,
        status: 'RECEIVED',
        paymentStatus: 'PARTIAL',
        items: [
          { id: 'poi-1', productId: 'prod-1', description: 'Waaree Bi-550Wp Mono PERC Bifacial Module', hsnCode: '85414300', quantity: 90, unit: 'NOS', rate: 12500, gstRate: 12, totalAmount: 1260000 },
          { id: 'poi-2', productId: 'prod-2', description: 'Sungrow SG50CX-P2 50kW Grid-Tie Inverter', hsnCode: '85044090', quantity: 1, unit: 'NOS', rate: 195000, gstRate: 12, totalAmount: 218400 }
        ],
        vendorBills: [],
        createdAt: now
      }
    ];

    this.boms = [
      {
        id: 'bom-1',
        bomCode: 'BOM-PROJ-001',
        projectId: 'proj-1',
        projectTitle: 'ABC Industries 50 kW On-Grid Industrial Rooftop',
        status: 'DISPATCHED',
        items: [
          { productId: 'prod-1', name: 'Waaree Bi-550Wp Mono PERC Bifacial Module', unit: 'NOS', requiredQty: 92, issuedQty: 92, rate: 12500 },
          { productId: 'prod-2', name: 'Sungrow SG50CX-P2 50kW Grid-Tie Inverter', unit: 'NOS', requiredQty: 1, issuedQty: 1, rate: 185000 },
          { productId: 'prod-3', name: 'Polycab 4 sq.mm Solar DC Cable (Red/Black)', unit: 'MTR', requiredQty: 600, issuedQty: 600, rate: 48 }
        ],
        createdAt: now
      }
    ];

    this.salesInvoices = [
      {
        id: 'inv-1',
        invoiceNumber: 'RSP/2026-27/001',
        projectId: 'proj-1',
        projectTitle: 'ABC Industries 50 kW On-Grid Industrial Rooftop',
        customerId: 'cust-1',
        customerName: 'ABC Industries Ltd.',
        customerGst: '22AABCA1234D1Z5',
        invoiceDate: daysFromToday(-12),
        dueDate: daysFromToday(18),
        subtotal: 1250000,
        cgstAmount: 75000,
        sgstAmount: 75000,
        igstAmount: 0,
        gstAmount: 150000,
        totalAmount: 1400000,
        paidAmount: 950000,
        returnedAmount: 0,
        refundedAmount: 0,
        balanceAmount: 450000,
        status: 'PARTIAL',
        items: [
          { id: 'sii-1', productId: 'prod-1', description: '50 kW Solar EPC Milestone 1 & 2 Supply', hsnCode: '85414300', quantity: 1, unit: 'LOT', rate: 1250000, gstRate: 12, totalAmount: 1400000 }
        ],
        createdAt: now
      }
    ];

    this.payments = [
      {
        id: 'pay-1',
        receiptNumber: 'REC-2026-001',
        projectId: 'proj-1',
        projectTitle: 'ABC Industries 50 kW On-Grid Industrial Rooftop',
        customerId: 'cust-1',
        customerName: 'ABC Industries Ltd.',
        milestone: 'Booking & Structure Dispatch (40%)',
        amount: 950000,
        status: 'PAID',
        dueDate: daysFromToday(-12),
        paidDate: daysFromToday(-10),
        paymentMode: 'Bank NEFT/RTGS',
        referenceNo: 'UTR2609114589',
        notes: 'Received in Primary Bank Account',
        createdAt: now
      }
    ];

    this.expenses = [
      {
        id: 'exp-1',
        voucherNumber: 'EXP-2026-001',
        projectId: 'proj-1',
        projectTitle: 'ABC Industries 50 kW On-Grid Industrial Rooftop',
        category: 'Site Operations',
        vendorName: 'Bhilai Crane & Logistics',
        description: 'Material hoisting crane hire for tin-shed module lift',
        amount: 14500,
        date: daysFromToday(-5),
        paymentMode: 'Bank Transfer',
        approvalStatus: 'PAID',
        approvedBy: 'Vikram Patel',
        paidDate: daysFromToday(-4),
        createdAt: now
      }
    ];

    this.attendance = [
      {
        id: `att-demo-inst-1-${today}`,
        employeeId: 'demo-inst-1',
        employeeName: 'Manoj Tiwari',
        date: today,
        checkInTime: '09:15',
        checkOutTime: '',
        status: 'PRESENT',
        location: 'Plot 42, Light Industrial Area, Bhilai',
        latitude: 21.2094,
        longitude: 81.3792,
        notes: 'On-site module clamping shift',
        createdAt: now
      }
    ];

    this.holidays = [
      { id: 'hol-1', name: 'Republic Day', date: '2026-01-26', type: 'NATIONAL', description: 'National Holiday', createdAt: now },
      { id: 'hol-2', name: 'Independence Day', date: '2026-08-15', type: 'NATIONAL', description: 'National Holiday', createdAt: now },
      { id: 'hol-3', name: 'Gandhi Jayanti', date: '2026-10-02', type: 'NATIONAL', description: 'National Holiday', createdAt: now },
      { id: 'hol-4', name: 'Diwali', date: '2026-11-08', type: 'FESTIVAL', description: 'Festival Holiday', createdAt: now }
    ];

    const year = new Date().getFullYear();
    this.leaveBalances = this.employees.map(emp => ({
      id: `lbal-${emp.id}-${year}`,
      employeeId: emp.id,
      leaveYear: year,
      casualTotal: 12,
      casualUsed: 1,
      sickTotal: 8,
      sickUsed: 0,
      earnedTotal: 15,
      earnedUsed: 0,
      unpaidUsed: 0,
      updatedAt: now
    }));

    this.leaveRequests = [
      {
        id: 'lv-seed-1',
        employeeId: 'demo-tech-1',
        employeeCode: 'EMP-016',
        employeeName: 'Ketan Solanki',
        department: 'Service',
        designation: 'Field Service Technician',
        leaveType: 'CASUAL',
        startDate: daysFromToday(4),
        endDate: daysFromToday(4),
        totalDays: 1,
        isHalfDay: false,
        halfDaySession: '',
        reason: 'Personal family errand in Durg',
        status: 'PENDING',
        leaveYear: year,
        appliedAt: now,
        reviewedBy: '',
        reviewerId: '',
        reviewedAt: null,
        adminRemarks: '',
        createdAt: now,
        updatedAt: now
      }
    ];

    this.serviceTickets = [
      {
        id: 'tkt-1',
        ticketId: 'TKT-2026-001',
        customerId: 'cust-1',
        customerName: 'ABC Industries Ltd.',
        projectId: 'proj-1',
        projectTitle: 'ABC Industries 50 kW On-Grid Industrial Rooftop',
        issue: 'ACDB SPD indicator check requested before grid sync',
        category: 'Electrical Check',
        priority: 'MEDIUM',
        assignedTechnicianId: 'demo-tech-1',
        assignedTechnicianName: 'Ketan Solanki',
        status: 'ASSIGNED',
        scheduledDate: daysFromToday(1),
        resolvedDate: null,
        notes: 'Verify surge protection cartridge & earth pit voltage (< 1.5V).',
        technicianRemarks: 'Scheduled morning inspection.',
        resolutionDetails: '',
        photos: [],
        history: [
          {
            id: 'th-1',
            ticketRecordId: 'tkt-1',
            ticketCode: 'TKT-2026-001',
            actionType: 'CREATED',
            previousValue: null,
            newValue: 'Status: ASSIGNED | Priority: MEDIUM',
            remarks: 'Initial inspection ticket created',
            actorName: 'Rohit Verma',
            actorRole: 'Service Manager',
            createdAt: now
          }
        ],
        createdAt: now
      }
    ];

    this.amcContracts = [
      {
        id: 'amc-1',
        amcCode: 'AMC-2026-001',
        customerId: 'cust-1',
        customerName: 'ABC Industries Ltd.',
        projectId: 'proj-1',
        projectTitle: 'ABC Industries 50 kW On-Grid Industrial Rooftop',
        planName: 'Comprehensive Commercial 50kW O&M Plan',
        startDate: today,
        endDate: daysFromToday(365),
        renewalDate: daysFromToday(350),
        annualAmount: 45000,
        visitsCompleted: 1,
        totalVisits: 4,
        status: 'ACTIVE',
        createdAt: now
      }
    ];

    this.notifications = [
      {
        id: 'notif-1',
        title: 'ABC Industries 50kW Module Installation In Progress',
        message: 'Stage 8 Solar Module Installation is currently active at Plot 42, Bhilai.',
        type: 'INFO',
        isRead: false,
        createdAt: now
      }
    ];

    this.settings = {
      companyName: 'REJOY SOLAR POWER PVT. LTD',
      companyAddress: 'PLOT NO- 14, STREET NO- 14B, PRAGATI NAGAR, RISALI BHILAI, Chhattisgarh 490006',
      companyPhone: '+91 98250 12345',
      companyEmail: 'rejoysolarpower@gmail.com',
      companyGst: '22AAOCR0748K1Z5',
      companyState: 'Chhattisgarh',
      logoUrl: '/logo-dark.png',
      currencySymbol: '₹',
      taxRatePercent: 18,
      tallyServerUrl: '',
      tallyCompany: 'Rejoy Solar 2026-27',
      tallyStatus: 'NOT CONFIGURED',
      whatsAppStatus: 'SANDBOX_READY'
    };

    this.emailSettings = null;
    this.aclConfig = JSON.parse(JSON.stringify(DEFAULT_SYSTEM_ACL_CONFIG));
    this.aclAuditLogs = [];
    this.workforceLocations = [
      {
        userId: 'demo-inst-1',
        employeeCode: 'EMP-010',
        name: 'Manoj Tiwari',
        email: 'installation@rejoysolar.com',
        role: 'Installation Team',
        department: 'Installation',
        phone: '+91 98250 10010',
        latitude: 21.2094,
        longitude: 81.3792,
        accuracy: 12,
        heading: 0,
        speed: 0,
        batteryLevel: 88,
        activity: 'On Site / Active',
        isOnline: true,
        isSharingLocation: true,
        hasLocation: true,
        status: 'idle',
        lastSeenAt: now,
        updatedAt: now,
        verified: true
      },
      {
        userId: 'demo-tech-1',
        employeeCode: 'EMP-016',
        name: 'Ketan Solanki',
        email: 'technician@rejoysolar.com',
        role: 'Technician',
        department: 'Service',
        phone: '+91 98250 10016',
        latitude: 21.1938,
        longitude: 81.3509,
        accuracy: 18,
        heading: 45,
        speed: 18,
        batteryLevel: 76,
        activity: 'In Transit / Moving',
        isOnline: true,
        isSharingLocation: true,
        hasLocation: true,
        status: 'moving',
        lastSeenAt: now,
        updatedAt: now,
        verified: true
      }
    ];
  }

  private createErr(message: string, statusCode = 400): Error {
    return Object.assign(new Error(message), { statusCode });
  }

  private upsertArray(arr: any[], item: any): any {
    const id = String(item?.id || '').trim() || `item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const normalized = { ...item, id, updatedAt: new Date().toISOString() };
    const idx = arr.findIndex(x => x.id === id);
    if (idx >= 0) {
      arr[idx] = { ...arr[idx], ...normalized };
      return arr[idx];
    }
    const created = { ...normalized, createdAt: normalized.createdAt || new Date().toISOString() };
    arr.unshift(created);
    return created;
  }

  private removeById(arr: any[], id: string): boolean {
    const idx = arr.findIndex(x => x.id === id);
    if (idx >= 0) {
      arr.splice(idx, 1);
      return true;
    }
    return false;
  }

  // ---------------- CUSTOMERS ----------------
  public async getCustomers() { return [...this.customers]; }
  public async saveCustomer(cust: any) {
    const payload = { ...cust };
    if (payload.password && !String(payload.password).startsWith('$2')) {
      payload.password = await bcrypt.hash(String(payload.password), 10);
    }
    return this.upsertArray(this.customers, payload);
  }
  public async deleteCustomer(id: string) { return this.removeById(this.customers, id); }
  public async updateCustomerPassword(customerId: string, newPass: string) {
    const c = this.customers.find(x => x.id === customerId);
    if (!c) return false;
    c.password = await bcrypt.hash(String(newPass).trim(), 10);
    return true;
  }
  public async importCustomers(list: any[]) {
    let imported = 0;
    for (const c of list || []) {
      await this.saveCustomer({ ...c, id: c.id || `cust-imp-${Date.now()}-${imported}` });
      imported++;
    }
    return { success: true, total: list?.length || 0, imported, skipped: 0, failed: 0, errors: [] };
  }

  // ---------------- LEADS ----------------
  public async getLeads() { return [...this.leads]; }
  public async getLeadById(id: string) { return this.leads.find(l => l.id === id) || null; }
  public async saveLead(lead: any) { return this.upsertArray(this.leads, lead); }
  public async deleteLead(id: string) { return this.removeById(this.leads, id); }
  public async importLeads(list: any[]) {
    let imported = 0;
    for (const l of list || []) {
      await this.saveLead({ ...l, id: l.id || `lead-imp-${Date.now()}-${imported}` });
      imported++;
    }
    return { success: true, total: list?.length || 0, imported, skipped: 0, failed: 0, errors: [] };
  }

  // ---------------- PROJECTS ----------------
  public async getProjects() { return [...this.projects]; }
  public async saveProject(proj: any) {
    const id = proj.id || `proj-${Date.now()}`;
    const existing = this.projects.find(p => p.id === id);
    const status = proj.status || existing?.status || 'SURVEY';
    const stages = Array.isArray(proj.stages) && proj.stages.length > 0
      ? proj.stages
      : existing?.stages?.length
        ? existing.stages
        : generateDefaultProjectStages(id, status);
    return this.upsertArray(this.projects, { ...proj, id, status, stages });
  }
  public async deleteProject(id: string) { return this.removeById(this.projects, id); }
  public async importProjects(list: any[]) {
    let imported = 0;
    for (const p of list || []) {
      await this.saveProject({ ...p, id: p.id || `proj-imp-${Date.now()}-${imported}` });
      imported++;
    }
    return { success: true, total: list?.length || 0, imported, skipped: 0, failed: 0, errors: [] };
  }
  public async updateStageInProject(projectId: string, stageKey: string, updates: any, actorName = 'Staff') {
    const project = this.projects.find(p => p.id === projectId);
    if (!project) return null;
    const stages: any[] = project.stages || [];
    const idx = stages.findIndex(s => s.stageKey === stageKey || s.id === stageKey);
    if (idx === -1) return null;

    const updatedStage = { ...stages[idx], ...updates };
    if (updates.status === 'COMPLETED' || updates.status === 'APPROVED') {
      const today = todayStr();
      updatedStage.completedDate = updatedStage.completedDate || today;
      updatedStage.actualEndDate = updatedStage.actualEndDate || today;
      if (updates.status === 'APPROVED') {
        updatedStage.approvedBy = actorName;
        updatedStage.approvedAt = today;
      }
      if (idx + 1 < stages.length && stages[idx + 1].status === 'NOT STARTED') {
        stages[idx + 1].status = 'IN PROGRESS';
        stages[idx + 1].startDate = today;
        project.currentStageKey = stages[idx + 1].stageKey;
      }
    } else if (updates.status === 'IN PROGRESS') {
      project.currentStageKey = updatedStage.stageKey;
    }
    stages[idx] = updatedStage;
    const completedStages = stages.filter(s => s.status === 'COMPLETED' || s.status === 'APPROVED').length;
    project.completionPercentage = stages.length > 0 ? Math.round((completedStages / stages.length) * 100) : 0;
    project.progressPercentage = project.completionPercentage;
    if (completedStages === stages.length && stages.length > 0) project.status = 'COMPLETED';
    return await this.saveProject(project);
  }

  public async addStagePhotoToProject(projectId: string, stageKey: string, photo: any) {
    const project = this.projects.find(p => p.id === projectId);
    if (!project) return null;
    const stage = (project.stages || []).find((s: any) => s.stageKey === stageKey || s.id === stageKey);
    if (!stage) return null;
    stage.photos = Array.isArray(stage.photos) ? [...stage.photos, photo] : [photo];
    return { photo, photos: stage.photos };
  }

  public async removeStagePhotoFromProject(projectId: string, stageKey: string, photoId: string) {
    const project = this.projects.find(p => p.id === projectId);
    if (!project) return null;
    const stage = (project.stages || []).find((s: any) => s.stageKey === stageKey || s.id === stageKey);
    if (!stage) return null;
    let removedPhoto: any = null;
    stage.photos = (stage.photos || []).filter((p: any) => {
      if (p?.id === photoId) {
        removedPhoto = p;
        return false;
      }
      return true;
    });
    return { removedPhoto, photos: stage.photos };
  }

  public async updateProjectProgress(projectId: string, progressPercentage: number, status?: string) {
    const project = this.projects.find(p => p.id === projectId);
    if (!project) return null;
    project.completionPercentage = Math.max(0, Math.min(100, Number(progressPercentage) || 0));
    project.progressPercentage = project.completionPercentage;
    if (status) project.status = status;
    return await this.saveProject(project);
  }

  public async updateProjectControlCenter(projectId: string, payload: any, actor?: any) {
    const project = this.projects.find(p => p.id === projectId);
    if (!project) throw this.createErr(`Project "${projectId}" not found.`, 404);
    const parseClean = (v: any) => (typeof v === 'number' ? v : Number(String(v).replace(/,/g, '').trim()));
    if (payload.capacityKw !== undefined) {
      const cap = parseClean(payload.capacityKw);
      if (!Number.isFinite(cap) || cap <= 0) throw this.createErr('Project capacity must be greater than 0 kW.', 400);
      project.capacityKw = cap;
    }
    if (payload.totalValue !== undefined) {
      const tv = roundCurrency(parseClean(payload.totalValue));
      if (!Number.isFinite(tv) || tv < 0) throw this.createErr('Total project/contract value cannot be negative.', 400);
      project.totalValue = tv;
    }
    if (payload.city !== undefined || payload.location !== undefined) {
      const nextCity = String(payload.city ?? payload.location ?? '').trim();
      if (payload.city !== undefined && !nextCity) throw this.createErr('Site location cannot be empty.', 400);
      if (nextCity) {
        project.city = nextCity;
        project.location = nextCity;
      }
    }
    if (payload.siteAddress !== undefined) project.siteAddress = String(payload.siteAddress).trim();
    if (payload.receivedInflow !== undefined && payload.receivedInflow !== null && String(payload.receivedInflow).trim() !== '') {
      const targetInflow = roundCurrency(parseClean(payload.receivedInflow));
      if (!Number.isFinite(targetInflow) || targetInflow < 0) throw this.createErr('Received inflow must be >= 0.', 400);
      const adjId = 'pay-cc-' + String(projectId).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 56);
      const otherPaid = this.payments
        .filter(p => p.projectId === projectId && p.status === 'PAID' && p.id !== adjId)
        .reduce((s, p) => s + toNum(p.amount), 0);
      if (targetInflow >= otherPaid - 0.009) {
        const delta = roundCurrency(Math.max(0, targetInflow - otherPaid));
        if (delta > 0.009) {
          await this.savePayment({
            id: adjId,
            receiptNumber: 'CC-INF-' + String(projectId).slice(0, 54),
            projectId,
            customerId: project.customerId || '',
            customerName: project.customerName || 'Customer',
            milestone: 'Direct Inflow (Control Center)',
            amount: delta,
            status: 'PAID',
            dueDate: todayStr(),
            paidDate: todayStr(),
            paymentMode: 'Bank NEFT/RTGS',
            notes: `Updated by ${actor?.name || 'Admin'} in Control Center`
          });
        } else {
          this.removeById(this.payments, adjId);
        }
        project.receivedInflow = null;
      } else {
        this.removeById(this.payments, adjId);
        project.receivedInflow = targetInflow;
      }
    }
    const cust = this.customers.find(c => c.id === project.customerId) || null;
    if (cust && (payload.city !== undefined || payload.siteAddress !== undefined || payload.location !== undefined)) {
      cust.city = project.city;
      cust.siteAddress = project.siteAddress;
    }
    return { project, customer: cust, payments: [...this.payments] };
  }

  // ---------------- EMPLOYEES & DOCUMENTS ----------------
  public async getEmployees() { return [...this.employees]; }
  public async saveEmployee(emp: any) { return this.upsertArray(this.employees, emp); }
  public async deleteEmployee(id: string) { return this.removeById(this.employees, id); }
  public async importEmployees(list: any[]) {
    let imported = 0;
    for (const e of list || []) {
      await this.saveEmployee({ ...e, id: e.id || `emp-imp-${Date.now()}-${imported}` });
      imported++;
    }
    return { success: true, total: list?.length || 0, imported, skipped: 0, failed: 0, errors: [] };
  }
  public async getEmployeeDocuments(employeeId: string) {
    return this.employeeDocuments.filter(d => d.employeeId === employeeId);
  }
  public async saveEmployeeDocument(doc: any) {
    const saved = this.upsertArray(this.employeeDocuments, { ...doc, uploadedAt: doc.uploadedAt || new Date().toISOString() });
    const emp = this.employees.find(e => e.id === doc.employeeId);
    if (emp) emp.documents = this.employeeDocuments.filter(d => d.employeeId === doc.employeeId);
    return saved;
  }
  public async deleteEmployeeDocument(employeeId: string, docId: string) {
    const ok = this.removeById(this.employeeDocuments, docId);
    const emp = this.employees.find(e => e.id === employeeId);
    if (emp) emp.documents = this.employeeDocuments.filter(d => d.employeeId === employeeId);
    return ok;
  }
  public async updateEmployeePhoto(id: string, photoUrl: string) {
    const emp = this.employees.find(e => e.id === id);
    if (emp) {
      emp.photoUrl = photoUrl;
      return true;
    }
    return false;
  }

  // ---------------- PAYMENTS & EXPENSES ----------------
  public async getPayments() { return [...this.payments]; }
  public async savePayment(item: any) { return this.upsertArray(this.payments, item); }
  public async deletePayment(id: string) { return this.removeById(this.payments, id); }
  public async importPayments(list: any[]) {
    let imported = 0;
    for (const p of list || []) {
      await this.savePayment({ ...p, id: p.id || `pay-imp-${Date.now()}-${imported}` });
      imported++;
    }
    return { success: true, total: list?.length || 0, imported, skipped: 0, failed: 0, errors: [] };
  }

  public async getExpenses() { return [...this.expenses]; }
  public async saveExpense(item: any) { return this.upsertArray(this.expenses, item); }
  public async deleteExpense(id: string) { return this.removeById(this.expenses, id); }
  public async importExpenses(list: any[]) {
    let imported = 0;
    for (const e of list || []) {
      await this.saveExpense({ ...e, id: e.id || `exp-imp-${Date.now()}-${imported}` });
      imported++;
    }
    return { success: true, total: list?.length || 0, imported, skipped: 0, failed: 0, errors: [] };
  }

  // ---------------- PRODUCTS, VENDORS, PO, BOM ----------------
  public async getProducts() { return [...this.products]; }
  public async saveProduct(item: any) { return this.upsertArray(this.products, item); }
  public async deleteProduct(id: string) { return this.removeById(this.products, id); }
  public async importProducts(list: any[]) {
    let imported = 0;
    for (const p of list || []) {
      await this.saveProduct({ ...p, id: p.id || `prod-imp-${Date.now()}-${imported}` });
      imported++;
    }
    return { success: true, total: list?.length || 0, imported, skipped: 0, failed: 0, errors: [] };
  }

  public async getVendors() { return [...this.vendors]; }
  public async saveVendor(item: any) { return this.upsertArray(this.vendors, item); }
  public async deleteVendor(id: string) { return this.removeById(this.vendors, id); }
  public async importVendors(list: any[]) {
    let imported = 0;
    for (const v of list || []) {
      await this.saveVendor({ ...v, id: v.id || `vend-imp-${Date.now()}-${imported}` });
      imported++;
    }
    return { success: true, total: list?.length || 0, imported, skipped: 0, failed: 0, errors: [] };
  }

  public async getPurchaseOrders() { return [...this.purchaseOrders]; }
  public async savePurchaseOrder(item: any, _actor?: any) { return this.upsertArray(this.purchaseOrders, item); }
  public async attachBillToPurchaseOrder(poId: string, bill: any) {
    const po = this.purchaseOrders.find(p => p.id === poId);
    if (!po) throw this.createErr('Purchase order not found.', 404);
    const bills = Array.isArray(po.vendorBills) ? po.vendorBills : [];
    bills.push(bill);
    po.vendorBills = bills;
    return bills;
  }
  public async removeBillFromPurchaseOrder(poId: string, billId: string) {
    const po = this.purchaseOrders.find(p => p.id === poId);
    if (!po) return { removedBill: null, vendorBills: [] };
    let removedBill: any = null;
    const bills = (po.vendorBills || []).filter((b: any) => {
      if (b?.id === billId) {
        removedBill = b;
        return false;
      }
      return true;
    });
    po.vendorBills = bills;
    return { removedBill, vendorBills: bills };
  }
  public async deletePurchaseOrder(id: string) { return this.removeById(this.purchaseOrders, id); }

  public async getBOMs() { return [...this.boms]; }
  public async saveBOM(item: any) { return this.upsertArray(this.boms, item); }
  public async deleteBOM(id: string) { return this.removeById(this.boms, id); }

  // ---------------- SALES INVOICES ----------------
  public async getSalesInvoices() { return [...this.salesInvoices]; }
  public async saveSalesInvoice(item: any, _actor?: any) { return this.upsertArray(this.salesInvoices, item); }
  public async deleteSalesInvoice(id: string) { return this.removeById(this.salesInvoices, id); }

  // ---------------- VENDOR SALES INVOICES ----------------
  public async getNextVendorSalesInvoiceNumber(): Promise<string> {
    const year = new Date().getFullYear();
    const prefix = `VSI-${year}-`;
    let maxSeq = 0;
    for (const inv of this.vendorSalesInvoices) {
      if (String(inv.invoiceNumber || '').startsWith(prefix)) {
        const parsed = parseInt(String(inv.invoiceNumber).slice(prefix.length), 10);
        if (Number.isFinite(parsed) && parsed > maxSeq) maxSeq = parsed;
      }
    }
    return `${prefix}${String(maxSeq + 1).padStart(3, '0')}`;
  }
  public async getVendorSalesInvoices() { return [...this.vendorSalesInvoices]; }
  public async getVendorSalesInvoiceById(id: string) { return this.vendorSalesInvoices.find(i => i.id === id) || null; }
  public async saveVendorSalesInvoice(item: any, actor?: any) {
    const id = String(item?.id || '').trim() || `vsi-${Date.now()}`;
    const existing = this.vendorSalesInvoices.find(v => v.id === id) || null;
    const vendorId = String(item?.vendorId ?? existing?.vendorId ?? '').trim();
    if (!vendorId) throw this.createErr('Please select an existing vendor.', 400);
    const vendor = this.vendors.find(v => v.id === vendorId);
    if (!vendor) throw this.createErr(`Selected vendor (${vendorId}) not found.`, 400);
    const rawItems = Array.isArray(item?.items) ? item.items : [];
    if (rawItems.length === 0) throw this.createErr('Invoice must include at least one line item.', 400);

    const jurisdiction = determineVendorSupplyType({
      companyState: item.companyState || this.settings?.companyState,
      companyGst: this.settings?.companyGst,
      companyAddress: this.settings?.companyAddress,
      vendorState: item.vendorState ?? vendor.state,
      vendorGst: item.vendorGst ?? vendor.gstNumber,
      vendorAddress: item.vendorAddress ?? vendor.address
    });

    const computed = computeVendorSalesInvoiceTotals(
      rawItems.map((li: any) => ({
        id: li.id,
        productId: li.productId || undefined,
        description: li.description,
        hsnCode: li.hsnCode || '',
        quantity: Number(li.quantity) || 0,
        unit: li.unit || 'NOS',
        rate: Number(li.rate) || 0,
        discountType: li.discountType === 'FLAT' ? 'FLAT' : 'PERCENT',
        discountValue: Number(li.discountValue ?? 0) || 0,
        gstRate: Number(li.gstRate ?? li.taxRatePercent ?? 18) || 0
      })),
      jurisdiction.supplyType
    );

    const invoiceNumber = String(item?.invoiceNumber ?? existing?.invoiceNumber ?? '').trim() || (await this.getNextVendorSalesInvoiceNumber());
    const dup = this.vendorSalesInvoices.find(v => v.invoiceNumber === invoiceNumber && v.id !== id);
    if (dup) throw this.createErr(`Invoice number "${invoiceNumber}" already exists.`, 409);

    const paidAmount = existing ? toNum(existing.paidAmount) : Math.min(computed.totalAmount, roundCurrency(toNum(item.paidAmount)));
    const returnedAmount = toNum(existing?.returnedAmount);
    const refundedAmount = toNum(existing?.refundedAmount);
    const netPaid = roundCurrency(Math.max(0, paidAmount - refundedAmount));
    const balanceAmount = roundCurrency(Math.max(0, computed.totalAmount - returnedAmount - netPaid));
    const actorName = String(actor?.name || actor?.email || 'Admin');

    const record = {
      id,
      invoiceNumber,
      vendorId,
      vendorCode: vendor.vendorCode || '',
      vendorName: vendor.name,
      vendorGst: vendor.gstNumber || '',
      vendorAddress: item.vendorAddress || vendor.address || '',
      vendorCity: item.vendorCity || vendor.city || '',
      vendorState: jurisdiction.vendorStateName || vendor.state || '',
      vendorContactPerson: vendor.contactPerson || '',
      vendorPhone: vendor.phone || '',
      vendorEmail: vendor.email || '',
      companyState: jurisdiction.companyStateName,
      supplyType: jurisdiction.supplyType,
      invoiceDate: toSqlDate(item.invoiceDate ?? existing?.invoiceDate) || todayStr(),
      dueDate: toSqlDate(item.dueDate ?? existing?.dueDate) || todayStr(),
      paymentTerms: item.paymentTerms || vendor.paymentTerms || '30 Days',
      notes: item.notes || '',
      grossAmount: computed.grossAmount,
      discountAmount: computed.discountAmount,
      subtotal: computed.subtotal,
      cgstAmount: computed.cgstAmount,
      sgstAmount: computed.sgstAmount,
      igstAmount: computed.igstAmount,
      taxAmount: computed.taxAmount,
      totalAmount: computed.totalAmount,
      paidAmount,
      returnedAmount,
      refundedAmount,
      balanceAmount,
      bankAccountId: item.bankAccountId || existing?.bankAccountId || '',
      status: balanceAmount <= 0 ? 'PAID' : (netPaid > 0 ? 'PARTIAL' : (item.status || 'ISSUED')),
      items: computed.items,
      payments: existing?.payments || [],
      createdBy: existing?.createdBy || actorName,
      updatedBy: actorName
    };
    return this.upsertArray(this.vendorSalesInvoices, record);
  }
  public async deleteVendorSalesInvoice(id: string) { return this.removeById(this.vendorSalesInvoices, id); }

  // ---------------- WAREHOUSES & STOCK ----------------
  public async getWarehouses() { return [...this.warehouses]; }
  public async saveWarehouse(item: any) { return this.upsertArray(this.warehouses, item); }
  public async deleteWarehouse(id: string) { return this.removeById(this.warehouses, id); }

  public async getStockMovements() { return [...this.stockMovements]; }
  public async saveStockMovement(item: any) { return this.upsertArray(this.stockMovements, item); }
  public async deleteStockMovement(id: string) { return this.removeById(this.stockMovements, id); }

  public async getStockAudits() { return [...this.stockAudits]; }
  public async saveStockAudit(item: any) { return this.upsertArray(this.stockAudits, item); }
  public async deleteStockAudit(id: string) { return this.removeById(this.stockAudits, id); }

  // ---------------- ATTENDANCE, PAYSLIPS, HOLIDAYS ----------------
  public async getAttendance() { return [...this.attendance]; }
  public async saveAttendance(item: any) { return this.upsertArray(this.attendance, item); }
  public async deleteAttendance(id: string) { return this.removeById(this.attendance, id); }
  public async importAttendance(list: any[]) {
    let imported = 0;
    for (const a of list || []) {
      await this.saveAttendance({ ...a, id: a.id || `att-imp-${Date.now()}-${imported}` });
      imported++;
    }
    return { success: true, total: list?.length || 0, imported, skipped: 0, failed: 0, errors: [] };
  }

  public async getPayslips() { return [...this.payslips]; }
  public async savePayslip(item: any) { return this.upsertArray(this.payslips, item); }
  public async deletePayslip(id: string) { return this.removeById(this.payslips, id); }

  public async getHolidays() { return [...this.holidays]; }
  public async saveHoliday(item: any) { return this.upsertArray(this.holidays, item); }
  public async deleteHoliday(id: string) { return this.removeById(this.holidays, id); }

  // ---------------- LEAVES ----------------
  private resolveEmployeeProfileForLeave(actor: any, requestedEmployeeId?: string) {
    const cleanId = String(requestedEmployeeId || actor?.id || '').trim();
    const cleanEmail = String(actor?.email || '').trim().toLowerCase();
    const match = this.employees.find(e =>
      e.id === cleanId ||
      e.authUid === cleanId ||
      e.employeeCode === cleanId ||
      (cleanEmail && String(e.email || '').toLowerCase() === cleanEmail)
    );
    return {
      employeeId: match?.id || cleanId || `emp-${Date.now()}`,
      employeeCode: match?.employeeCode || actor?.employeeId || '',
      employeeName: match?.name || actor?.name || 'Employee',
      department: match?.department || actor?.department || 'Operations',
      designation: match?.designation || actor?.designation || actor?.role || 'Staff'
    };
  }

  public async getLeaveData(actor: any, year?: number) {
    const leaveYear = Number.isFinite(Number(year)) && Number(year) >= 2000 ? Number(year) : new Date().getFullYear();
    const roleUpper = String(actor?.role || '').trim().toUpperCase();
    const isAdminOrHr = roleUpper === 'ADMIN' || roleUpper === 'SUPER ADMIN' || roleUpper === 'HR MANAGER';
    const myProfile = this.resolveEmployeeProfileForLeave(actor);
    const activeEmps = this.employees.filter(e => String(e.status || '').toUpperCase() !== 'TERMINATED');
    const targetEmps = isAdminOrHr
      ? activeEmps
      : activeEmps.filter(e => e.id === myProfile.employeeId || (actor?.email && e.email?.toLowerCase() === actor.email.toLowerCase()));
    const empList = targetEmps.length > 0 ? targetEmps : [{ id: myProfile.employeeId, employeeCode: myProfile.employeeCode, name: myProfile.employeeName, department: myProfile.department, designation: myProfile.designation }];

    const empIds = new Set(empList.map(e => e.id));
    const leaves = this.leaveRequests.filter(l => l.leaveYear === leaveYear && (isAdminOrHr || empIds.has(l.employeeId)));

    const balances = empList.map((emp: any) => {
      let b = this.leaveBalances.find(x => x.employeeId === emp.id && x.leaveYear === leaveYear);
      if (!b) {
        b = { id: `lbal-${emp.id}-${leaveYear}`, employeeId: emp.id, leaveYear, casualTotal: 12, casualUsed: 0, sickTotal: 8, sickUsed: 0, earnedTotal: 15, earnedUsed: 0, unpaidUsed: 0 };
        this.leaveBalances.push(b);
      }
      const pend = { CASUAL: 0, SICK: 0, EARNED: 0 };
      for (const lv of leaves) {
        if (lv.employeeId === emp.id && lv.status === 'PENDING') {
          if (lv.leaveType === 'CASUAL') pend.CASUAL += lv.totalDays;
          else if (lv.leaveType === 'SICK') pend.SICK += lv.totalDays;
          else if (lv.leaveType === 'EARNED') pend.EARNED += lv.totalDays;
        }
      }
      const totalAllocated = b.casualTotal + b.sickTotal + b.earnedTotal;
      const totalUsed = b.casualUsed + b.sickUsed + b.earnedUsed;
      return {
        ...b,
        employeeCode: emp.employeeCode || '',
        employeeName: emp.name || '',
        department: emp.department || '',
        designation: emp.designation || '',
        casualPending: pend.CASUAL,
        casualRemaining: Math.max(0, b.casualTotal - b.casualUsed),
        sickPending: pend.SICK,
        sickRemaining: Math.max(0, b.sickTotal - b.sickUsed),
        earnedPending: pend.EARNED,
        earnedRemaining: Math.max(0, b.earnedTotal - b.earnedUsed),
        totalAllocated,
        totalUsed,
        totalRemaining: Math.max(0, totalAllocated - totalUsed)
      };
    });

    return { leaveYear, canReview: isAdminOrHr, myEmployee: myProfile, leaves, balances };
  }

  public async applyLeave(actor: any, payload: any) {
    const targetEmp = this.resolveEmployeeProfileForLeave(actor, payload?.employeeId);
    const leaveType = String(payload?.leaveType || 'CASUAL').trim().toUpperCase();
    if (!['CASUAL', 'SICK', 'EARNED', 'UNPAID'].includes(leaveType)) throw this.createErr('Invalid leave type.', 400);
    const startDate = String(payload?.startDate || '').trim().slice(0, 10);
    const endDate = String(payload?.endDate || startDate).trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) throw this.createErr('Valid startDate and endDate (YYYY-MM-DD) required.', 400);
    if (endDate < startDate) throw this.createErr('End date cannot be earlier than start date.', 400);
    const isHalfDay = Boolean(payload?.isHalfDay);
    if (isHalfDay && startDate !== endDate) throw this.createErr('Half-day leave must have startDate = endDate.', 400);
    const totalDays = isHalfDay ? 0.5 : Math.round((Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / 86400000) + 1;
    const reason = String(payload?.reason || '').trim();
    if (reason.length < 3) throw this.createErr('Please enter a valid reason for leave.', 400);

    const overlap = this.leaveRequests.find(l => l.employeeId === targetEmp.employeeId && ['PENDING', 'APPROVED'].includes(l.status) && l.startDate <= endDate && l.endDate >= startDate);
    if (overlap) throw this.createErr(`Leave dates overlap with an existing ${overlap.status} application.`, 409);

    const leaveYear = Number(startDate.slice(0, 4));
    const lv = {
      id: `lv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      ...targetEmp,
      leaveType,
      startDate,
      endDate,
      totalDays,
      isHalfDay,
      halfDaySession: isHalfDay ? String(payload?.halfDaySession || 'FIRST_HALF') : '',
      reason,
      status: 'PENDING',
      leaveYear,
      appliedAt: new Date().toISOString(),
      reviewedBy: '',
      reviewerId: '',
      reviewedAt: null,
      adminRemarks: '',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    this.leaveRequests.unshift(lv);
    return lv;
  }

  public async reviewLeave(actor: any, leaveId: string, action: string, remarks?: string) {
    const act = String(action || '').trim().toUpperCase();
    const targetStatus = act === 'APPROVE' || act === 'APPROVED' ? 'APPROVED' : act === 'REJECT' || act === 'REJECTED' ? 'REJECTED' : '';
    if (!targetStatus) throw this.createErr('Invalid review action.', 400);
    const lv = this.leaveRequests.find(l => l.id === leaveId);
    if (!lv) throw this.createErr('Leave application not found.', 404);
    if (lv.status === 'CANCELLED') throw this.createErr('Cannot review a cancelled leave.', 400);

    let bal = this.leaveBalances.find(b => b.employeeId === lv.employeeId && b.leaveYear === lv.leaveYear);
    if (!bal) {
      bal = { id: `lbal-${lv.employeeId}-${lv.leaveYear}`, employeeId: lv.employeeId, leaveYear: lv.leaveYear, casualTotal: 12, casualUsed: 0, sickTotal: 8, sickUsed: 0, earnedTotal: 15, earnedUsed: 0, unpaidUsed: 0 };
      this.leaveBalances.push(bal);
    }
    const usedKey = lv.leaveType === 'CASUAL' ? 'casualUsed' : lv.leaveType === 'SICK' ? 'sickUsed' : lv.leaveType === 'EARNED' ? 'earnedUsed' : 'unpaidUsed';
    if (targetStatus === 'APPROVED' && lv.status !== 'APPROVED') bal[usedKey] += lv.totalDays;
    else if (targetStatus === 'REJECTED' && lv.status === 'APPROVED') bal[usedKey] = Math.max(0, bal[usedKey] - lv.totalDays);

    lv.status = targetStatus;
    lv.reviewedBy = actor?.name || 'Administrator';
    lv.reviewerId = actor?.id || '';
    lv.reviewedAt = new Date().toISOString();
    lv.adminRemarks = String(remarks || '').trim();
    lv.updatedAt = new Date().toISOString();
    return lv;
  }

  public async cancelLeave(actor: any, leaveId: string, remarks?: string) {
    const lv = this.leaveRequests.find(l => l.id === leaveId);
    if (!lv) throw this.createErr('Leave application not found.', 404);
    const roleUpper = String(actor?.role || '').trim().toUpperCase();
    const isAdminOrHr = roleUpper === 'ADMIN' || roleUpper === 'SUPER ADMIN' || roleUpper === 'HR MANAGER';
    if (!isAdminOrHr && lv.employeeId !== actor?.id && lv.employeeId !== actor?.employeeId) {
      throw this.createErr('Access denied: You can only cancel your own leave requests.', 403);
    }
    if (lv.status === 'APPROVED') {
      const bal = this.leaveBalances.find(b => b.employeeId === lv.employeeId && b.leaveYear === lv.leaveYear);
      if (bal) {
        const usedKey = lv.leaveType === 'CASUAL' ? 'casualUsed' : lv.leaveType === 'SICK' ? 'sickUsed' : lv.leaveType === 'EARNED' ? 'earnedUsed' : 'unpaidUsed';
        bal[usedKey] = Math.max(0, bal[usedKey] - lv.totalDays);
      }
    }
    lv.status = 'CANCELLED';
    if (remarks) lv.adminRemarks = String(remarks).trim();
    lv.updatedAt = new Date().toISOString();
    return lv;
  }

  // ---------------- QUOTATIONS & SURVEYS ----------------
  public async getQuotations() { return [...this.quotations]; }
  public async saveQuotation(item: any) { return this.upsertArray(this.quotations, item); }
  public async deleteQuotation(id: string) { return this.removeById(this.quotations, id); }

  public async getSurveys() { return [...this.surveys]; }
  public async saveSurvey(item: any) { return this.upsertArray(this.surveys, item); }
  public async deleteSurvey(id: string) { return this.removeById(this.surveys, id); }

  // ---------------- SERVICE TICKETS & AMC ----------------
  public async getEligibleServiceTechnicians() {
    return this.employees
      .filter(e => String(e.status || 'ACTIVE').toUpperCase() === 'ACTIVE' && isFieldRoleEligible(e.systemRole || e.assignedRole || '', e.isFieldWorker, e.department))
      .map(e => ({
        id: e.id,
        employeeCode: e.employeeCode || e.id,
        name: e.name,
        email: e.email || '',
        phone: e.phone || '',
        role: e.systemRole || e.assignedRole || 'Technician',
        department: e.department || 'Service',
        designation: e.designation || 'Technician',
        isFieldWorker: true,
        status: 'ACTIVE'
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  public async getServiceTickets() { return [...this.serviceTickets]; }
  public async getServiceTicketRowByIdOrCode(idOrCode: string) {
    return this.serviceTickets.find(t => t.id === idOrCode || t.ticketId === idOrCode) || null;
  }
  public async getServiceTicketDetails(idOrCode: string) {
    const t = await this.getServiceTicketRowByIdOrCode(idOrCode);
    if (!t) return null;
    const customer = this.customers.find(c => c.id === t.customerId || c.name?.toLowerCase() === t.customerName?.toLowerCase()) || null;
    const project = this.projects.find(p => p.id === t.projectId || p.projectCode === t.projectId) || null;
    const amc = this.amcContracts.find(a => a.projectId === t.projectId || a.customerId === t.customerId) || null;
    const tech = this.employees.find(e => e.id === t.assignedTechnicianId || e.employeeCode === t.assignedTechnicianId) || null;
    return {
      ...t,
      customerDetails: customer ? { id: customer.id, customerCode: customer.customerCode, name: customer.name, companyName: customer.companyName || '', phone: customer.phone || '', email: customer.email || '', siteAddress: customer.siteAddress || '', city: customer.city || '', state: customer.state || '', pincode: customer.pincode || '', electricityConsumerNo: customer.electricityConsumerNo || '', sanctionedLoadKw: customer.sanctionedLoadKw || 0 } : null,
      projectDetails: project ? { id: project.id, projectCode: project.projectCode, title: project.title, capacityKw: project.capacityKw, status: project.status, currentStageKey: project.currentStageKey, completionPercentage: project.completionPercentage, startDate: project.startDate, targetCompletionDate: project.expectedCompletionDate, siteAddress: customer?.siteAddress || project.siteAddress || '' } : null,
      amcDetails: amc || null,
      assignedTechnicianDetails: tech ? { id: tech.id, employeeCode: tech.employeeCode, name: tech.name, email: tech.email, phone: tech.phone, department: tech.department, designation: tech.designation, role: tech.systemRole, status: tech.status } : null
    };
  }
  public async saveServiceTicket(item: any, actor?: any) {
    const id = item.id || `tkt-${Date.now()}`;
    const existing = this.serviceTickets.find(t => t.id === id);
    const saved = this.upsertArray(this.serviceTickets, {
      ...item,
      id,
      ticketId: item.ticketId || existing?.ticketId || id,
      status: item.status || existing?.status || 'OPEN',
      priority: item.priority || existing?.priority || 'MEDIUM',
      history: existing?.history || item.history || [
        {
          id: `th-${Date.now()}`,
          ticketRecordId: id,
          ticketCode: item.ticketId || id,
          actionType: 'CREATED',
          previousValue: null,
          newValue: `Status: ${item.status || 'OPEN'}`,
          remarks: item.issue || '',
          actorName: actor?.name || 'System',
          actorRole: actor?.role || 'Staff',
          createdAt: new Date().toISOString()
        }
      ]
    });
    return saved;
  }
  public async assignServiceTicketTechnician(ticketIdOrRecordId: string, payload: any, actor: any) {
    const t = await this.getServiceTicketRowByIdOrCode(ticketIdOrRecordId);
    if (!t) throw this.createErr('Service ticket not found.', 404);
    const reqTechId = String(payload?.technicianId || '').trim();
    if (reqTechId) {
      const eligible = await this.getEligibleServiceTechnicians();
      const matched = eligible.find(e => e.id.toLowerCase() === reqTechId.toLowerCase() || e.employeeCode.toLowerCase() === reqTechId.toLowerCase());
      if (!matched) throw this.createErr('Selected technician is not an active eligible technician.', 400);
      t.assignedTechnicianId = matched.id;
      t.assignedTechnicianName = matched.name;
      if (t.status === 'OPEN') t.status = 'ASSIGNED';
    } else {
      t.assignedTechnicianId = '';
      t.assignedTechnicianName = '';
      if (t.status === 'ASSIGNED') t.status = 'OPEN';
    }
    if (payload.scheduledDate !== undefined) t.scheduledDate = toSqlDate(payload.scheduledDate);
    if (payload.remarks) t.technicianRemarks = String(payload.remarks).trim();
    t.history = Array.isArray(t.history) ? t.history : [];
    t.history.unshift({
      id: `th-${Date.now()}`,
      ticketRecordId: t.id,
      ticketCode: t.ticketId,
      actionType: reqTechId ? 'TECHNICIAN_ASSIGNED' : 'TECHNICIAN_UNASSIGNED',
      previousValue: null,
      newValue: t.assignedTechnicianName || 'Unassigned',
      remarks: payload.remarks || null,
      actorName: actor?.name || 'Admin',
      actorRole: actor?.role || 'Admin',
      createdAt: new Date().toISOString()
    });
    return await this.getServiceTicketDetails(t.id);
  }
  public async adminUpdateServiceTicket(ticketIdOrRecordId: string, payload: any, actor: any) {
    const t = await this.getServiceTicketRowByIdOrCode(ticketIdOrRecordId);
    if (!t) throw this.createErr('Service ticket not found.', 404);
    if (payload.assignedTechnicianId !== undefined || payload.technicianId !== undefined) {
      await this.assignServiceTicketTechnician(t.id, { technicianId: payload.assignedTechnicianId ?? payload.technicianId }, actor);
    }
    if (payload.status) t.status = String(payload.status).trim().toUpperCase();
    if (payload.priority) t.priority = String(payload.priority).trim().toUpperCase();
    if (payload.scheduledDate !== undefined) t.scheduledDate = toSqlDate(payload.scheduledDate);
    if (payload.resolvedDate !== undefined) t.resolvedDate = toSqlDate(payload.resolvedDate);
    if ((t.status === 'RESOLVED' || t.status === 'CLOSED') && !t.resolvedDate) t.resolvedDate = todayStr();
    if (payload.technicianRemarks !== undefined) t.technicianRemarks = String(payload.technicianRemarks || '');
    if (payload.resolutionDetails !== undefined) t.resolutionDetails = String(payload.resolutionDetails || '');
    if (payload.notes !== undefined) t.notes = String(payload.notes || '');
    return await this.getServiceTicketDetails(t.id);
  }
  public async deleteServiceTicket(id: string) { return this.removeById(this.serviceTickets, id); }
  public async importServiceTickets(list: any[]) {
    let imported = 0;
    for (const t of list || []) {
      await this.saveServiceTicket({ ...t, id: t.id || `tkt-imp-${Date.now()}-${imported}` });
      imported++;
    }
    return { success: true, total: list?.length || 0, imported, skipped: 0, failed: 0, errors: [] };
  }

  public async getAMCContracts() { return [...this.amcContracts]; }
  public async saveAMCContract(item: any) { return this.upsertArray(this.amcContracts, item); }
  public async deleteAMCContract(id: string) { return this.removeById(this.amcContracts, id); }

  // ---------------- NOTIFICATIONS & SETTINGS ----------------
  public async getNotifications() { return [...this.notifications]; }
  public async saveNotification(item: any) { return this.upsertArray(this.notifications, item); }
  public async deleteNotification(id: string) { return this.removeById(this.notifications, id); }

  public async getSettings() { return { ...this.settings }; }
  public async saveSettings(next: any) {
    this.settings = { ...this.settings, ...(next || {}) };
    return this.getSettings();
  }

  public async getEmailSettingsInternal() { return this.emailSettings; }
  public async getSanitizedEmailSettings(): Promise<SanitizedEmailSettings> {
    return sanitizeEmailConfig(this.emailSettings);
  }
  public async saveEmailSettings(input: {
    gmailAddress: string;
    smtpHost: string;
    smtpPort: number;
    smtpSecurity: SmtpSecurity;
    senderName: string;
    encryptedAppPassword: string;
    iv: string;
    authTag: string;
    enabled: boolean;
    updatedBy: string;
  }): Promise<SanitizedEmailSettings> {
    const existing = this.emailSettings;
    const now = new Date().toISOString();
    this.emailSettings = {
      id: 'default_gmail_smtp',
      gmail_address: input.gmailAddress.trim().toLowerCase(),
      smtp_host: input.smtpHost.trim() || 'smtp.gmail.com',
      smtp_port: Number(input.smtpPort) || 465,
      smtp_security: input.smtpSecurity === 'TLS' ? 'TLS' : 'SSL',
      sender_name: input.senderName.trim(),
      encrypted_app_password: input.encryptedAppPassword,
      iv: input.iv,
      auth_tag: input.authTag,
      enabled: input.enabled ? 1 : 0,
      last_tested_at: existing?.last_tested_at || null,
      last_test_status: existing?.last_test_status || null,
      last_test_message: existing?.last_test_message || null,
      updated_by: input.updatedBy || 'Admin',
      updated_at: now
    };
    return sanitizeEmailConfig(this.emailSettings);
  }
  public async updateEmailTestStatus(status: 'SUCCESS' | 'FAILED', message: string, testedAt?: string): Promise<SanitizedEmailSettings> {
    if (this.emailSettings) {
      this.emailSettings.last_tested_at = testedAt || new Date().toISOString();
      this.emailSettings.last_test_status = status;
      this.emailSettings.last_test_message = message.slice(0, 1000);
    }
    return sanitizeEmailConfig(this.emailSettings);
  }
  public async deleteEmailSettings() { this.emailSettings = null; }

  // ---------------- ACL & AUDIT ----------------
  public async getAclConfig() { return JSON.parse(JSON.stringify(this.aclConfig)); }
  public async saveAclConfig(cfg: any) {
    this.aclConfig = JSON.parse(JSON.stringify(cfg || {}));
    return this.getAclConfig();
  }
  public async getAclAuditLogs() { return [...this.aclAuditLogs]; }
  public async addAclAuditLog(log: any) {
    const saved = { id: log.id || `acl-${Date.now()}`, ...log, timestamp: log.timestamp || new Date().toISOString() };
    this.aclAuditLogs.unshift(saved);
    return saved;
  }

  // ---------------- USERS & AUTH ----------------
  public async getUsers() {
    return this.users.map(({ password: _p, ...u }) => u);
  }

  public async saveUser(item: any, options?: { updateOnly?: boolean }) {
    const id = String(item?.id || '').trim() || `usr-${Date.now()}`;
    const idx = this.users.findIndex(u => u.id === id);
    if (options?.updateOnly && idx === -1) {
      throw this.createErr('User account not found.', 404);
    }
    const existing = idx >= 0 ? this.users[idx] : null;
    let password = existing?.password || DEMO_PASS_HASH;
    if (item.password && String(item.password).trim()) {
      const p = String(item.password).trim();
      password = p.startsWith('$2') ? p : await bcrypt.hash(p, 10);
    }
    const record = {
      ...(existing || {}),
      ...item,
      id,
      email: item.email ? String(item.email).trim().toLowerCase() : existing?.email,
      password,
      status: item.status || existing?.status || 'ACTIVE',
      updatedAt: new Date().toISOString()
    };
    if (idx >= 0) this.users[idx] = record;
    else this.users.unshift({ ...record, createdAt: new Date().toISOString() });
    const { password: _p, ...sanitized } = record;
    return sanitized;
  }

  public async deleteUser(id: string) { return this.removeById(this.users, id); }

  public async updateUserPassword(id: string, newPass: string) {
    const u = this.users.find(x => x.id === id);
    if (!u) return false;
    u.password = await bcrypt.hash(String(newPass).trim(), 10);
    return true;
  }

  public async changeUserPassword(userId: string, oldPass: string, newPass: string) {
    const u = this.users.find(x => x.id === userId) || this.customers.find(c => `usr-${c.id}` === userId || c.id === userId);
    if (!u) throw this.createErr('User account not found.', 404);
    const match = await bcrypt.compare(String(oldPass).trim(), String(u.password || ''));
    if (!match) throw this.createErr('Current password is incorrect.', 400);
    u.password = await bcrypt.hash(String(newPass).trim(), 10);
    return { success: true, message: 'Password changed successfully.' };
  }

  public async resetUserPassword(email: string, newPass: string) {
    const clean = String(email || '').trim().toLowerCase();
    const u = this.users.find(x => x.email?.toLowerCase() === clean) || this.customers.find(c => c.email?.toLowerCase() === clean);
    if (!u) throw this.createErr('No account found with this email address.', 404);
    u.password = await bcrypt.hash(String(newPass).trim(), 10);
    return { success: true, message: 'Password reset successfully.' };
  }

  public async getAdminRegistrationStatus() {
    const admins = this.users.filter(u => (u.role === 'Admin' || u.role === 'Super Admin') && u.status === 'ACTIVE');
    const nonDemoAdmins = admins.filter(a => !a.email?.toLowerCase().includes('admin@rejoysolar.com') && !a.id?.startsWith('demo-'));
    return {
      allowPublicRegistration: nonDemoAdmins.length === 0,
      adminCount: admins.length
    };
  }

  public async registerAdmin(data: any, isAuthorizedByAdmin = false) {
    const cleanEmail = String(data.email || '').trim().toLowerCase();
    const cleanName = String(data.name || '').trim();
    const cleanPass = String(data.password || '').trim();
    if (!cleanName) throw new Error('Full name is required for administrator registration.');
    if (!cleanEmail || !cleanEmail.includes('@')) throw new Error('A valid email address is required.');
    if (!cleanPass || cleanPass.length < 6) throw new Error('Password must be at least 6 characters in length.');

    const status = await this.getAdminRegistrationStatus();
    if (!status.allowPublicRegistration && !isAuthorizedByAdmin) {
      throw new Error('Public administrator registration is closed. Additional administrators must be created by an existing authorized Administrator.');
    }
    if (this.users.some(u => u.email?.toLowerCase() === cleanEmail)) {
      throw new Error('An account with this email address already exists.');
    }
    if (this.customers.some(c => c.email?.toLowerCase() === cleanEmail)) {
      throw new Error('This email is already registered as an ERP customer.');
    }
    const id = `usr-admin-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const empCode = `EMP-ADM-${Math.floor(100 + Math.random() * 900)}`;
    const saved = await this.saveUser({
      id,
      name: cleanName,
      email: cleanEmail,
      password: cleanPass,
      role: 'Admin',
      phone: data.phone || '+91 98250 11223',
      department: data.department || 'Administration',
      designation: data.designation || 'Lead Administrator',
      employeeId: empCode,
      isFieldWorker: false,
      status: 'ACTIVE'
    });
    await this.saveEmployee({
      id,
      employeeCode: empCode,
      name: cleanName,
      email: cleanEmail,
      phone: saved.phone,
      department: saved.department,
      designation: saved.designation,
      systemRole: 'Admin',
      assignedRole: 'Admin',
      authUid: id,
      status: 'ACTIVE'
    });
    return saved;
  }

  public async authenticateUser(email: string, pass: string) {
    const rawEmail = String(email || '').trim().toLowerCase();
    const cleanEmail = EMAIL_ALIASES[rawEmail] || rawEmail;
    const cleanPass = String(pass || '').trim();

    const u = this.users.find(x => x.email?.toLowerCase() === cleanEmail);
    if (u) {
      const ok = u.password?.startsWith('$2') ? await bcrypt.compare(cleanPass, u.password) : u.password === cleanPass;
      if (ok) {
        const uStatus = String(u.status || 'ACTIVE').toUpperCase();
        if (['DISABLED', 'INACTIVE', 'TERMINATED', 'SUSPENDED'].includes(uStatus)) {
          throw new Error('This account has been disabled. Please contact system administrator.');
        }
        const uUpper = String(u.role || 'Admin').trim().toUpperCase();
        const acctType = uUpper === 'CUSTOMER' ? 'CUSTOMER' : (uUpper === 'ADMIN' || uUpper === 'SUPER ADMIN' ? 'ADMIN' : 'EMPLOYEE');
        return {
          id: u.id,
          userId: u.id,
          ...(u.customerId ? { customerId: u.customerId } : {}),
          name: u.name,
          email: u.email,
          role: u.role,
          phone: u.phone,
          department: u.department,
          designation: u.designation,
          employeeId: u.employeeId || u.id,
          isFieldWorker: Boolean(u.isFieldWorker),
          accountType: acctType,
          status: u.status || 'ACTIVE'
        };
      }
    }

    const c = this.customers.find(x => x.email?.toLowerCase() === cleanEmail);
    if (c) {
      const ok = c.password?.startsWith('$2') ? await bcrypt.compare(cleanPass, c.password) : c.password === cleanPass;
      if (ok) {
        return {
          id: `usr-${c.id}`,
          userId: `usr-${c.id}`,
          customerId: c.id,
          employeeId: `CUST-${c.id}`,
          name: c.name,
          email: c.email,
          role: 'Customer',
          phone: c.phone,
          department: 'Customer Portal',
          designation: 'Customer',
          isFieldWorker: false,
          accountType: 'CUSTOMER',
          status: c.status || 'ACTIVE'
        };
      }
    }
    return null;
  }

  public async findUserByIdOrEmail(idOrEmail: string) {
    if (!idOrEmail) return null;
    const raw = String(idOrEmail).trim();
    const lower = EMAIL_ALIASES[raw.toLowerCase()] || raw.toLowerCase();
    const u = this.users.find(x => x.id === raw || x.email?.toLowerCase() === lower);
    if (u) {
      const { password: _p, ...sanitized } = u;
      return sanitized;
    }
    const cleanCust = raw.startsWith('usr-') ? raw.slice(4) : raw;
    const c = this.customers.find(x => x.id === cleanCust || x.email?.toLowerCase() === lower);
    if (c) {
      return {
        id: `usr-${c.id}`,
        customerId: c.id,
        name: c.name,
        email: c.email,
        role: 'Customer',
        phone: c.phone,
        department: 'Customer',
        designation: 'Customer',
        isFieldWorker: false,
        status: c.status || 'ACTIVE'
      };
    }
    return null;
  }

  // ---------------- WORKFORCE TRACKING ----------------
  public async resolveVerifiedFieldStaff(userId?: string, email?: string, employeeCode?: string) {
    const id = String(userId || '').trim().toLowerCase();
    const em = String(email || '').trim().toLowerCase();
    const code = String(employeeCode || '').trim().toLowerCase();
    const emp = this.employees.find(e =>
      isFieldRoleEligible(e.systemRole || e.assignedRole || '', e.isFieldWorker, e.department) &&
      ((id && (e.id.toLowerCase() === id || String(e.authUid || '').toLowerCase() === id)) ||
       (em && String(e.email || '').toLowerCase() === em) ||
       (code && String(e.employeeCode || '').toLowerCase() === code))
    );
    if (!emp) return null;
    return {
      id: emp.id,
      employeeCode: emp.employeeCode || emp.id,
      name: emp.name,
      email: emp.email || '',
      role: emp.systemRole || emp.assignedRole || 'Technician',
      department: emp.department || 'Operations',
      phone: emp.phone || '',
      isFieldWorker: true
    };
  }

  public async getWorkforceLocations() {
    const nowMs = Date.now();
    return this.workforceLocations.map(w => {
      const seenMs = Date.parse(w.lastSeenAt || w.updatedAt || '');
      const isOnline = Boolean(w.isOnline) && Number.isFinite(seenMs) && nowMs - seenMs <= 180000;
      return { ...w, isOnline, status: isOnline ? (w.speed > 3 ? 'moving' : (w.hasLocation ? 'idle' : 'online')) : 'offline' };
    });
  }

  public async saveWorkforceLocation(data: any) {
    const verified = await this.resolveVerifiedFieldStaff(data.userId, data.email, data.employeeCode);
    if (!verified) return false;
    const now = new Date().toISOString();
    const speed = data.speed !== undefined ? Number(data.speed) : 0;
    const status = speed > 3 ? 'moving' : 'idle';
    const idx = this.workforceLocations.findIndex(w => w.userId === verified.id);
    const rec = {
      userId: verified.id,
      employeeCode: verified.employeeCode,
      name: verified.name,
      email: verified.email,
      role: verified.role,
      department: verified.department,
      phone: verified.phone,
      latitude: Number(data.latitude),
      longitude: Number(data.longitude),
      accuracy: data.accuracy !== undefined ? Number(data.accuracy) : 10,
      heading: data.heading !== undefined ? Number(data.heading) : 0,
      speed,
      batteryLevel: data.batteryLevel !== undefined ? Number(data.batteryLevel) : undefined,
      activity: data.activity || (speed > 3 ? 'In Transit / Moving' : 'On Site / Active'),
      isOnline: true,
      isSharingLocation: true,
      hasLocation: true,
      status,
      lastSeenAt: now,
      updatedAt: now,
      verified: true
    };
    if (idx >= 0) this.workforceLocations[idx] = { ...this.workforceLocations[idx], ...rec };
    else this.workforceLocations.unshift(rec);
    return true;
  }

  public async saveWorkforceHeartbeat(data: any) {
    const verified = await this.resolveVerifiedFieldStaff(data.userId, data.email, data.employeeCode);
    if (!verified) return false;
    const now = new Date().toISOString();
    const idx = this.workforceLocations.findIndex(w => w.userId === verified.id);
    if (idx >= 0) {
      this.workforceLocations[idx] = {
        ...this.workforceLocations[idx],
        isOnline: true,
        isSharingLocation: Boolean(data.isSharingLocation),
        lastSeenAt: now,
        updatedAt: now
      };
    } else {
      this.workforceLocations.unshift({
        userId: verified.id,
        employeeCode: verified.employeeCode,
        name: verified.name,
        email: verified.email,
        role: verified.role,
        department: verified.department,
        phone: verified.phone,
        isOnline: true,
        isSharingLocation: Boolean(data.isSharingLocation),
        hasLocation: false,
        status: 'online',
        activity: 'Online • Standby',
        lastSeenAt: now,
        updatedAt: now,
        verified: true
      });
    }
    return true;
  }

  public async setWorkforceOffline(userId: string, email?: string) {
    const em = String(email || '').trim().toLowerCase();
    for (const w of this.workforceLocations) {
      if (w.userId === userId || (em && String(w.email || '').toLowerCase() === em)) {
        w.isOnline = false;
        w.isSharingLocation = false;
        w.status = 'offline';
      }
    }
    return true;
  }

  // ---------------- GENERIC SAVE / DELETE / WIPE ----------------
  public async saveItem(collection: string, item: any) {
    const col = String(collection).toLowerCase().replace(/^solar_/, '');
    if (!item || typeof item !== 'object') throw this.createErr('Item payload required', 400);
    if (!item.id) item.id = `${col}-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    switch (col) {
      case 'customers': return this.saveCustomer(item);
      case 'leads': return this.saveLead(item);
      case 'projects': return this.saveProject(item);
      case 'employees': case 'employee': return this.saveEmployee(item);
      case 'payments': return this.savePayment(item);
      case 'expenses': return this.saveExpense(item);
      case 'products': return this.saveProduct(item);
      case 'vendors': return this.saveVendor(item);
      case 'purchase_orders': return this.savePurchaseOrder(item);
      case 'boms': return this.saveBOM(item);
      case 'sales_invoices': return this.saveSalesInvoice(item);
      case 'vendor_sales_invoices': return this.saveVendorSalesInvoice(item);
      case 'warehouses': return this.saveWarehouse(item);
      case 'stock_movements': return this.saveStockMovement(item);
      case 'stock_audits': return this.saveStockAudit(item);
      case 'attendance': return this.saveAttendance(item);
      case 'payslips': return this.savePayslip(item);
      case 'holidays': return this.saveHoliday(item);
      case 'quotations': return this.saveQuotation(item);
      case 'surveys': case 'site_surveys': return this.saveSurvey(item);
      case 'service_tickets': return this.saveServiceTicket(item);
      case 'amc_contracts': return this.saveAMCContract(item);
      case 'notifications': return this.saveNotification(item);
      case 'users': return this.saveUser(item);
      case 'acl_config': return this.saveAclConfig(item);
      case 'acl_audit_logs': return this.addAclAuditLog(item);
      case 'settings': case 'system_settings': return this.saveSettings(item);
      default: return item;
    }
  }

  public async deleteItem(collection: string, id: string) {
    const col = String(collection).toLowerCase().replace(/^solar_/, '');
    switch (col) {
      case 'customers': return this.deleteCustomer(id);
      case 'leads': return this.deleteLead(id);
      case 'projects': return this.deleteProject(id);
      case 'employees': case 'employee': return this.deleteEmployee(id);
      case 'payments': return this.deletePayment(id);
      case 'expenses': return this.deleteExpense(id);
      case 'products': return this.deleteProduct(id);
      case 'vendors': return this.deleteVendor(id);
      case 'purchase_orders': return this.deletePurchaseOrder(id);
      case 'boms': return this.deleteBOM(id);
      case 'sales_invoices': return this.deleteSalesInvoice(id);
      case 'vendor_sales_invoices': return this.deleteVendorSalesInvoice(id);
      case 'warehouses': return this.deleteWarehouse(id);
      case 'stock_movements': return this.deleteStockMovement(id);
      case 'stock_audits': return this.deleteStockAudit(id);
      case 'attendance': return this.deleteAttendance(id);
      case 'payslips': return this.deletePayslip(id);
      case 'holidays': return this.deleteHoliday(id);
      case 'quotations': return this.deleteQuotation(id);
      case 'surveys': case 'site_surveys': return this.deleteSurvey(id);
      case 'service_tickets': return this.deleteServiceTicket(id);
      case 'amc_contracts': return this.deleteAMCContract(id);
      case 'notifications': return this.deleteNotification(id);
      case 'users': return this.deleteUser(id);
      default: return true;
    }
  }

  public backupAndWipe(wipeAccountingFn: () => number) {
    const arrays: any[][] = [
      this.quotations, this.surveys, this.payments, this.expenses,
      this.serviceTickets, this.serviceTicketHistory, this.amcContracts,
      this.projects, this.leads, this.customers, this.purchaseOrders,
      this.boms, this.vendorSalesInvoices, this.salesInvoices,
      this.stockMovements, this.stockAudits, this.products, this.vendors,
      this.warehouses, this.attendance, this.payslips, this.holidays,
      this.workforceLocations, this.aclAuditLogs, this.notifications
    ];
    let count = arrays.reduce((s, a) => s + a.length, 0);
    for (const a of arrays) a.length = 0;
    count += wipeAccountingFn();
    return {
      success: true,
      backupFile: `in-memory-snapshot-${Date.now()}.json`,
      affectedTables: ['projects', 'leads', 'customers', 'payments', 'expenses', 'accounting'],
      affectedBrowserKeys: [],
      preservedTables: ['solar_users', 'solar_employees', 'solar_acl_config', 'solar_system_settings'],
      recordsWiped: count,
      message: `Cleared ${count} transactional records in sandbox store (users, employees, ACL, and company settings preserved).`
    };
  }
}

export const mockStore = new MockErpStore();
