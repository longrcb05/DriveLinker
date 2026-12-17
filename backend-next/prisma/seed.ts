import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

/**
 * Helpers tính toán thời gian động tương đối với thời điểm chạy seed (3 tháng trở lại đây)
 */
const NOW = new Date();

function daysAgo(days: number, hour = 9, minute = 0): Date {
  const d = new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);
  d.setHours(hour, minute, 0, 0);
  return d > NOW ? new Date(NOW.getTime() - 5 * 60 * 1000) : d;
}

function daysFromNow(days: number, hour = 9, minute = 0): Date {
  const d = new Date(NOW.getTime() + days * 24 * 60 * 60 * 1000);
  d.setHours(hour, minute, 0, 0);
  return d;
}

function hoursAgo(hours: number): Date {
  return new Date(NOW.getTime() - hours * 60 * 60 * 1000);
}

function minutesAgo(minutes: number): Date {
  return new Date(NOW.getTime() - minutes * 60 * 1000);
}

function monthCode(monthsBack: number): string {
  const d = new Date(NOW.getFullYear(), NOW.getMonth() - monthsBack, 1);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

async function resetDatabase() {
  console.log('🧹 Đang dọn sạch dữ liệu cũ theo đúng thứ tự khóa ngoại...');
  await prisma.aiEvidenceImage.deleteMany();
  await prisma.aiLiveState.deleteMany();
  await prisma.alertAction.deleteMany();
  await prisma.alert.deleteMany();
  await prisma.aiResult.deleteMany();
  await prisma.gpsLog.deleteMany();
  await prisma.monitoringSession.deleteMany();
  await prisma.priceChangeRequest.deleteMany();
  await prisma.rentalContract.deleteMany();
  await prisma.deviceLinkHistory.deleteMany();
  await prisma.device.deleteMany();
  await prisma.billingInvoice.deleteMany();
  await prisma.systemPatch.deleteMany();
  await prisma.auditLog.deleteMany();
  await prisma.userAccessDevice.deleteMany();
  await prisma.vehicle.deleteMany();
  await prisma.customer.deleteMany();
  await prisma.user.deleteMany();
  await prisma.coreAdmin.deleteMany();
  await prisma.organization.deleteMany();
  await prisma.role.deleteMany();

  const sequences: Array<[string, string]> = [
    ['roles', 'roleid'],
    ['organizations', 'organizationid'],
    ['users', 'userid'],
    ['customers', 'customerid'],
    ['vehicles', 'vehicleid'],
    ['rentalcontracts', 'contractid'],
    ['pricechangerequests', 'requestid'],
    ['monitoringsessions', 'sessionid'],
    ['devices', 'deviceid'],
    ['devicelinkhistories', 'historyid'],
    ['gpslogs', 'logid'],
    ['airesults', 'resultid'],
    ['alerts', 'alertid'],
    ['alertactions', 'actionid'],
    ['auditlogs', 'id'],
    ['useraccessdevices', 'accessdeviceid'],
    ['coreadmins', 'adminid'],
    ['billinginvoices', 'invoiceid'],
    ['systempatches', 'patchid'],
    ['ailivestates', 'stateid'],
    ['aievidenceimages', 'evidenceid'],
  ];

  for (const [table, col] of sequences) {
    try {
      await prisma.$executeRawUnsafe(
        `SELECT setval(pg_get_serial_sequence('${table}', '${col}'), 1, false);`
      );
    } catch {
      // Bỏ qua nếu môi trường DB không hỗ trợ pg_get_serial_sequence
    }
  }
}

async function main() {
  console.log('🌱 Bắt đầu khởi tạo dữ liệu DriveLinker 3 tháng gần nhất...');
  await resetDatabase();

  const passDefaultHash = bcrypt.hashSync('123456', 10);
  const superPassHash = bcrypt.hashSync('Password@123', 10);
  const deviceSecretHash = bcrypt.hashSync('DeviceSecret@2026', 10);

  // =========================================================================
  // 1. ROLES (Vai trò trong phạm vi doanh nghiệp)
  // =========================================================================
  const roleAdmin = await prisma.role.create({
    data: { name: 'ADMIN' },
  });

  await prisma.role.create({
    data: { name: 'MANAGER' },
  });

  const roleStaff = await prisma.role.create({
    data: { name: 'STAFF' },
  });

  // =========================================================================
  // 2. CORE ADMINS (Tài khoản Quản trị hệ thống lõi - khởi tạo & Impersonate)
  // =========================================================================
  const coreAdmins = await Promise.all([
    prisma.coreAdmin.create({
      data: {
        username: 'superadmin',
        passwordHash: superPassHash,
        fullName: 'Quản trị viên Tối cao',
        email: 'root@drivelinker.vn',
        role: 'SUPER_ADMIN',
        status: 'ACTIVE',
        createdAt: daysAgo(120),
      },
    }),
    prisma.coreAdmin.create({
      data: {
        username: 'adminan',
        passwordHash: passDefaultHash,
        fullName: 'Thiên Ân',
        email: 'an.system@drivelinker.vn',
        role: 'SUPER_ADMIN',
        status: 'ACTIVE',
        createdAt: daysAgo(115),
      },
    }),
    prisma.coreAdmin.create({
      data: {
        username: 'adminlong',
        passwordHash: passDefaultHash,
        fullName: 'Hoàng Long',
        email: 'long.system@drivelinker.vn',
        role: 'SUPER_ADMIN',
        status: 'ACTIVE',
        createdAt: daysAgo(115),
      },
    }),
    prisma.coreAdmin.create({
      data: {
        username: 'support.bang',
        passwordHash: passDefaultHash,
        fullName: 'Hải Bằng',
        email: 'bang.support@drivelinker.vn',
        role: 'SUPPORT_ADMIN',
        status: 'ACTIVE',
        createdAt: daysAgo(105),
      },
    }),
    prisma.coreAdmin.create({
      data: {
        username: 'billing.minh',
        passwordHash: passDefaultHash,
        fullName: 'Nhật Minh',
        email: 'minh.billing@drivelinker.vn',
        role: 'BILLING_ADMIN',
        status: 'ACTIVE',
        createdAt: daysAgo(105),
      },
    }),
  ]);

  const adminAn = coreAdmins[1];
  const billingMinh = coreAdmins[4];

  // =========================================================================
  // 3. ORGANIZATIONS (Đồng bộ 3 công ty Demo FE + Sandbox Core)
  // =========================================================================
  const orgCore = await prisma.organization.create({
    data: {
      name: 'DriveLinker Core Platform',
      companyCode: 'ORG_1',
      email: 'core@drivelinker.vn',
      phone: '1900 6868',
      address: 'Tòa nhà Innovation, Công viên Phần mềm Quang Trung, Q.12, TP.HCM',
      status: 'ACTIVE',
      plan: 'ENTERPRISE',
      planExpiresAt: daysFromNow(300),
      coreServicesJson: JSON.stringify({ aiMonitoring: true, gpsTracking: true, billingAuto: true }),
      createdAt: daysAgo(120),
    },
  });

  const orgA = await prisma.organization.create({
    data: {
      name: 'Công ty Vận tải An Khang (Demo CTY A)',
      companyCode: 'CTA2026',
      email: 'contact@ankhang-transport.vn',
      phone: '028 3899 6868',
      address: '128 Nguyễn Huệ, Phường Bến Nghé, Quận 1, TP.HCM',
      status: 'ACTIVE',
      plan: 'PRO',
      planExpiresAt: daysFromNow(275),
      coreServicesJson: JSON.stringify({ aiMonitoring: true, gpsTracking: true, otaUpdate: true }),
      createdAt: daysAgo(95),
    },
  });

  const orgB = await prisma.organization.create({
    data: {
      name: 'Công ty Vận tải Bình Minh (Demo CTY B)',
      companyCode: 'CTB2026',
      email: 'vanhanh@binhminh-fleet.vn',
      phone: '024 3789 4567',
      address: '68 Trần Duy Hưng, Quận Cầu Giấy, Hà Nội',
      status: 'ACTIVE',
      plan: 'STARTER',
      planExpiresAt: daysFromNow(140),
      coreServicesJson: JSON.stringify({ aiMonitoring: true, gpsTracking: true }),
      createdAt: daysAgo(92),
    },
  });

  const orgC = await prisma.organization.create({
    data: {
      name: 'Công ty Du lịch Cát Tường (Demo CTY C)',
      companyCode: 'CTC2026',
      email: 'ops@cattuong-travel.vn',
      phone: '0236 365 8989',
      address: '45 Bạch Đằng, Quận Hải Châu, Đà Nẵng',
      status: 'ACTIVE',
      plan: 'PRO',
      planExpiresAt: daysFromNow(320),
      coreServicesJson: JSON.stringify({ aiMonitoring: true, gpsTracking: true, otaUpdate: true }),
      createdAt: daysAgo(88),
    },
  });

  // =========================================================================
  // 4. TENANT USERS & ACCESS DEVICES
  // =========================================================================
  const userCoreAdmin = await prisma.user.create({
    data: {
      organizationId: orgCore.id,
      roleId: roleAdmin.id,
      username: 'admin',
      passwordHash: passDefaultHash,
      fullName: 'Quản trị Hệ thống Sandbox',
      phone: '0901000001',
      email: 'admin@drivelinker.vn',
      status: 'ACTIVE',
      createdAt: daysAgo(119),
    },
  });

  const ownerAn = await prisma.user.create({
    data: {
      organizationId: orgA.id,
      roleId: roleAdmin.id,
      username: 'owner.an',
      passwordHash: passDefaultHash,
      fullName: 'Nguyễn Thiên Ân (Manager CTY A)',
      phone: '0909123456',
      email: 'an.nguyen@ankhang-transport.vn',
      status: 'ACTIVE',
      createdAt: daysAgo(95),
    },
  });

  const staffA = await prisma.user.create({
    data: {
      organizationId: orgA.id,
      roleId: roleStaff.id,
      username: 'staff.a',
      passwordHash: passDefaultHash,
      fullName: 'Lê Hoàng Nam (Staff CTY A)',
      phone: '0908222333',
      email: 'nam.le@ankhang-transport.vn',
      status: 'ACTIVE',
      createdAt: daysAgo(94),
    },
  });

  const ownerBinh = await prisma.user.create({
    data: {
      organizationId: orgB.id,
      roleId: roleAdmin.id,
      username: 'owner.binh',
      passwordHash: passDefaultHash,
      fullName: 'Trần Quang Bình (Manager CTY B)',
      phone: '0912345678',
      email: 'binh.tran@binhminh-fleet.vn',
      status: 'ACTIVE',
      createdAt: daysAgo(92),
    },
  });

  const staffB = await prisma.user.create({
    data: {
      organizationId: orgB.id,
      roleId: roleStaff.id,
      username: 'staff.b',
      passwordHash: passDefaultHash,
      fullName: 'Phạm Thu Hà (Staff CTY B)',
      phone: '0915666777',
      email: 'ha.pham@binhminh-fleet.vn',
      status: 'ACTIVE',
      createdAt: daysAgo(91),
    },
  });

  const ownerC = await prisma.user.create({
    data: {
      organizationId: orgC.id,
      roleId: roleAdmin.id,
      username: 'owner.c',
      passwordHash: passDefaultHash,
      fullName: 'Võ Minh Cường (Manager CTY C)',
      phone: '0935111222',
      email: 'cuong.vo@cattuong-travel.vn',
      status: 'ACTIVE',
      createdAt: daysAgo(88),
    },
  });

  const staffC = await prisma.user.create({
    data: {
      organizationId: orgC.id,
      roleId: roleStaff.id,
      username: 'staff.c',
      passwordHash: passDefaultHash,
      fullName: 'Đặng Bảo Ngọc (Staff CTY C)',
      phone: '0935888999',
      email: 'ngoc.dang@cattuong-travel.vn',
      status: 'ACTIVE',
      createdAt: daysAgo(87),
    },
  });

  await prisma.userAccessDevice.createMany({
    data: [
      {
        userId: ownerAn.id,
        organizationId: orgA.id,
        deviceName: 'Windows 11 Desktop (Quận 1)',
        deviceType: 'DESKTOP',
        os: 'Windows 11',
        browser: 'Chrome 131',
        ipAddress: '115.79.42.18',
        deviceFingerprint: 'fp-owner-an-win11-chrome',
        status: 'APPROVED',
        lastLoginAt: hoursAgo(1),
      },
      {
        userId: staffA.id,
        organizationId: orgA.id,
        deviceName: 'Trạm Điều hành Trung tâm TP.HCM',
        deviceType: 'DESKTOP',
        os: 'Windows 11',
        browser: 'Edge 131',
        ipAddress: '115.79.42.19',
        deviceFingerprint: 'fp-staff-a-win11-edge',
        status: 'APPROVED',
        lastLoginAt: minutesAgo(20),
      },
      {
        userId: ownerBinh.id,
        organizationId: orgB.id,
        deviceName: 'MacBook Pro (Cầu Giấy, HN)',
        deviceType: 'LAPTOP',
        os: 'macOS Sequoia',
        browser: 'Safari 18',
        ipAddress: '14.177.88.54',
        deviceFingerprint: 'fp-owner-binh-mac-safari',
        status: 'APPROVED',
        lastLoginAt: hoursAgo(4),
      },
      {
        userId: ownerC.id,
        organizationId: orgC.id,
        deviceName: 'Văn phòng Điều hành Đà Nẵng',
        deviceType: 'DESKTOP',
        os: 'Windows 11',
        browser: 'Chrome 131',
        ipAddress: '113.160.224.11',
        deviceFingerprint: 'fp-owner-c-win11-chrome',
        status: 'APPROVED',
        lastLoginAt: hoursAgo(3),
      },
    ],
  });

  // =========================================================================
  // 5. VEHICLES (Đồng bộ xe chuẩn hóa trên từng công ty)
  // =========================================================================
  // CTA2026 - 6 xe
  const vA1 = await prisma.vehicle.create({
    data: {
      organizationId: orgA.id,
      licensePlate: '51F-888.88',
      brand: 'VinFast',
      model: 'VF 8 Plus',
      year: 2025,
      seats: 5,
      vehicleType: 'SUV Điện',
      driverPhone: '0909333444',
      status: 'RENTED',
      movementStatus: 'MOVING',
      lastLatitude: 10.80541,
      lastLongitude: 106.78912,
      lastSpeed: 74,
      lastSeenAt: minutesAgo(2),
      createdAt: daysAgo(94),
    },
  });

  const vA2 = await prisma.vehicle.create({
    data: {
      organizationId: orgA.id,
      licensePlate: '51G-678.90',
      brand: 'Toyota',
      model: 'Camry 2.5Q',
      year: 2024,
      seats: 5,
      vehicleType: 'Sedan',
      driverPhone: '0987654321',
      status: 'RENTED',
      movementStatus: 'MOVING',
      lastLatitude: 10.84921,
      lastLongitude: 106.77145,
      lastSpeed: 46,
      lastSeenAt: minutesAgo(3),
      createdAt: daysAgo(94),
    },
  });

  const vA3 = await prisma.vehicle.create({
    data: {
      organizationId: orgA.id,
      licensePlate: '51H-246.80',
      brand: 'Mazda',
      model: 'CX-5 Premium',
      year: 2024,
      seats: 5,
      vehicleType: 'SUV 5 chỗ',
      status: 'RESERVED',
      movementStatus: 'STOPPED',
      lastLatitude: 10.776889,
      lastLongitude: 106.700806,
      lastSpeed: 0,
      lastSeenAt: hoursAgo(2),
      createdAt: daysAgo(93),
    },
  });

  const vA4 = await prisma.vehicle.create({
    data: {
      organizationId: orgA.id,
      licensePlate: '51K-369.12',
      brand: 'Hyundai',
      model: 'SantaFe Calligraphy',
      year: 2024,
      seats: 7,
      vehicleType: 'SUV 7 chỗ',
      status: 'AVAILABLE',
      movementStatus: 'STOPPED',
      lastLatitude: 10.7751,
      lastLongitude: 106.7019,
      lastSpeed: 0,
      lastSeenAt: hoursAgo(5),
      createdAt: daysAgo(93),
    },
  });

  const vA5 = await prisma.vehicle.create({
    data: {
      organizationId: orgA.id,
      licensePlate: '51L-555.29',
      brand: 'Kia',
      model: 'Carnival Signature',
      year: 2025,
      seats: 7,
      vehicleType: 'MPV',
      status: 'AVAILABLE',
      movementStatus: 'STOPPED',
      lastLatitude: 10.7745,
      lastLongitude: 106.7024,
      lastSpeed: 0,
      lastSeenAt: hoursAgo(4),
      createdAt: daysAgo(92),
    },
  });

  const vA6 = await prisma.vehicle.create({
    data: {
      organizationId: orgA.id,
      licensePlate: '51A-112.34',
      brand: 'Honda',
      model: 'CR-V L AWD',
      year: 2023,
      seats: 7,
      vehicleType: 'SUV 7 chỗ',
      status: 'MAINTENANCE',
      movementStatus: 'STOPPED',
      lastLatitude: 10.7618,
      lastLongitude: 106.6822,
      lastSpeed: 0,
      lastSeenAt: daysAgo(1),
      createdAt: daysAgo(92),
    },
  });

  // CTB2026 - 4 xe
  const vB1 = await prisma.vehicle.create({
    data: {
      organizationId: orgB.id,
      licensePlate: '29A-777.99',
      brand: 'Toyota',
      model: 'Fortuner Legender',
      year: 2024,
      seats: 7,
      vehicleType: 'SUV 7 chỗ',
      driverPhone: '0912888999',
      status: 'RENTED',
      movementStatus: 'MOVING',
      lastLatitude: 21.00678,
      lastLongitude: 105.84312,
      lastSpeed: 52,
      lastSeenAt: minutesAgo(4),
      createdAt: daysAgo(90),
    },
  });

  const vB2 = await prisma.vehicle.create({
    data: {
      organizationId: orgB.id,
      licensePlate: '30H-456.78',
      brand: 'Hyundai',
      model: 'Tucson Turbo',
      year: 2024,
      seats: 5,
      vehicleType: 'SUV 5 chỗ',
      status: 'AVAILABLE',
      movementStatus: 'STOPPED',
      lastLatitude: 21.0095,
      lastLongitude: 105.7991,
      lastSpeed: 0,
      lastSeenAt: hoursAgo(6),
      createdAt: daysAgo(90),
    },
  });

  const vB3 = await prisma.vehicle.create({
    data: {
      organizationId: orgB.id,
      licensePlate: '30K-901.23',
      brand: 'Mitsubishi',
      model: 'Xpander Cross',
      year: 2024,
      seats: 7,
      vehicleType: 'MPV',
      status: 'RESERVED',
      movementStatus: 'STOPPED',
      lastLatitude: 21.0102,
      lastLongitude: 105.7988,
      lastSpeed: 0,
      lastSeenAt: hoursAgo(3),
      createdAt: daysAgo(89),
    },
  });

  const vB4 = await prisma.vehicle.create({
    data: {
      organizationId: orgB.id,
      licensePlate: '29C-334.56',
      brand: 'Ford',
      model: 'Everest Titanium+',
      year: 2025,
      seats: 7,
      vehicleType: 'SUV 7 chỗ',
      status: 'AVAILABLE',
      movementStatus: 'STOPPED',
      lastLatitude: 21.0114,
      lastLongitude: 105.7975,
      lastSpeed: 0,
      lastSeenAt: hoursAgo(8),
      createdAt: daysAgo(88),
    },
  });

  // CTC2026 - 4 xe
  const vC1 = await prisma.vehicle.create({
    data: {
      organizationId: orgC.id,
      licensePlate: '43A-666.88',
      brand: 'VinFast',
      model: 'VF 9 Eco',
      year: 2025,
      seats: 7,
      vehicleType: 'SUV Điện',
      driverPhone: '0932555777',
      status: 'RENTED',
      movementStatus: 'MOVING',
      lastLatitude: 16.01245,
      lastLongitude: 108.26341,
      lastSpeed: 58,
      lastSeenAt: minutesAgo(3),
      createdAt: daysAgo(86),
    },
  });

  const vC2 = await prisma.vehicle.create({
    data: {
      organizationId: orgC.id,
      licensePlate: '43A-223.45',
      brand: 'Mazda',
      model: 'Mazda 3 Luxury',
      year: 2024,
      seats: 5,
      vehicleType: 'Sedan',
      status: 'AVAILABLE',
      movementStatus: 'STOPPED',
      lastLatitude: 16.06778,
      lastLongitude: 108.22083,
      lastSpeed: 0,
      lastSeenAt: hoursAgo(4),
      createdAt: daysAgo(86),
    },
  });

  const vC3 = await prisma.vehicle.create({
    data: {
      organizationId: orgC.id,
      licensePlate: '92A-118.90',
      brand: 'Kia',
      model: 'Seltos GT-Line',
      year: 2024,
      seats: 5,
      vehicleType: 'SUV 5 chỗ',
      status: 'AVAILABLE',
      movementStatus: 'STOPPED',
      lastLatitude: 16.0685,
      lastLongitude: 108.2212,
      lastSpeed: 0,
      lastSeenAt: hoursAgo(6),
      createdAt: daysAgo(85),
    },
  });

  const vC4 = await prisma.vehicle.create({
    data: {
      organizationId: orgC.id,
      licensePlate: '43A-990.11',
      brand: 'Toyota',
      model: 'Innova Cross Hybrid',
      year: 2024,
      seats: 7,
      vehicleType: 'MPV',
      status: 'PENDING_INSPECTION',
      movementStatus: 'STOPPED',
      lastLatitude: 16.0662,
      lastLongitude: 108.2231,
      lastSpeed: 0,
      lastSeenAt: daysAgo(1),
      createdAt: daysAgo(85),
    },
  });

  // =========================================================================
  // 6. HARDWARE DEVICES & DEVICE LINK HISTORY (Kho CoreAdmin <-> Xe Tenant)
  // =========================================================================
  const deviceConfigs = [
    { code: 'PI-001', imei: '864201050001001', sn: 'RPI5-DL-2026-001', orgId: orgA.id, vId: vA1.id, linkedDays: 93 },
    { code: 'PI-002', imei: '864201050001002', sn: 'RPI5-DL-2026-002', orgId: orgA.id, vId: vA2.id, linkedDays: 93 },
    { code: 'PI-003', imei: '864201050001003', sn: 'RPI5-DL-2026-003', orgId: orgA.id, vId: vA3.id, linkedDays: 92 },
    { code: 'PI-004', imei: '864201050001004', sn: 'RPI5-DL-2026-004', orgId: orgA.id, vId: vA4.id, linkedDays: 92 },
    { code: 'PI-005', imei: '864201050001005', sn: 'RPI5-DL-2026-005', orgId: orgA.id, vId: vA5.id, linkedDays: 91 },
    { code: 'PI-006', imei: '864201050001006', sn: 'RPI5-DL-2026-006', orgId: orgA.id, vId: vA6.id, linkedDays: 91 },
    { code: 'PI-007', imei: '864201050001007', sn: 'RPI5-DL-2026-007', orgId: orgB.id, vId: vB1.id, linkedDays: 89 },
    { code: 'PI-008', imei: '864201050001008', sn: 'RPI5-DL-2026-008', orgId: orgB.id, vId: vB2.id, linkedDays: 89 },
    { code: 'PI-009', imei: '864201050001009', sn: 'RPI5-DL-2026-009', orgId: orgB.id, vId: vB3.id, linkedDays: 88 },
    { code: 'PI-010', imei: '864201050001010', sn: 'RPI5-DL-2026-010', orgId: orgB.id, vId: vB4.id, linkedDays: 87 },
    { code: 'PI-011', imei: '864201050001011', sn: 'RPI5-DL-2026-011', orgId: orgC.id, vId: vC1.id, linkedDays: 85 },
    { code: 'PI-012', imei: '864201050001012', sn: 'RPI5-DL-2026-012', orgId: orgC.id, vId: vC2.id, linkedDays: 85 },
    { code: 'PI-013', imei: '864201050001013', sn: 'RPI5-DL-2026-013', orgId: orgC.id, vId: vC3.id, linkedDays: 84 },
    { code: 'PI-014', imei: '864201050001014', sn: 'RPI5-DL-2026-014', orgId: orgC.id, vId: vC4.id, linkedDays: 84 },
  ];

  for (const cfg of deviceConfigs) {
    const dev = await prisma.device.create({
      data: {
        deviceCode: cfg.code,
        deviceType: 'RASPBERRY_PI_5',
        imei: cfg.imei,
        serialNumber: cfg.sn,
        inventoryStatus: 'IN_USE',
        secretHash: deviceSecretHash,
        status: 'ACTIVE',
        organizationId: cfg.orgId,
        vehicleId: cfg.vId,
        lastSeenAt: minutesAgo(cfg.vId === vA1.id ? 1 : 12),
        createdAt: daysAgo(100),
      },
    });

    await prisma.deviceLinkHistory.create({
      data: {
        deviceId: dev.id,
        organizationId: cfg.orgId,
        vehicleId: cfg.vId,
        action: 'LINKED',
        performedByAdminId: adminAn.id,
        note: `Gắn thiết bị ${cfg.code} vào xe thuộc tổ chức ID #${cfg.orgId}`,
        createdAt: daysAgo(cfg.linkedDays, 10),
      },
    });
  }

  // Thiết bị dự phòng / bảo hành trong kho tổng Core Admin
  await prisma.device.createMany({
    data: [
      {
        deviceCode: 'PI-WH-015',
        deviceType: 'RASPBERRY_PI_5',
        imei: '864201050001015',
        serialNumber: 'RPI5-DL-2026-015',
        inventoryStatus: 'IN_STOCK',
        secretHash: deviceSecretHash,
        status: 'ACTIVE',
        createdAt: daysAgo(60),
      },
      {
        deviceCode: 'PI-WH-016',
        deviceType: 'RASPBERRY_PI_5',
        imei: '864201050001016',
        serialNumber: 'RPI5-DL-2026-016',
        inventoryStatus: 'IN_STOCK',
        secretHash: deviceSecretHash,
        status: 'ACTIVE',
        createdAt: daysAgo(45),
      },
      {
        deviceCode: 'PI-WH-017',
        deviceType: 'RASPBERRY_PI_5',
        imei: '864201050001017',
        serialNumber: 'RPI5-DL-2026-017',
        inventoryStatus: 'WARRANTY',
        secretHash: deviceSecretHash,
        status: 'MAINTENANCE',
        createdAt: daysAgo(80),
      },
    ],
  });

  // =========================================================================
  // 7. CUSTOMERS (Khách hàng theo từng chi nhánh)
  // =========================================================================
  const cA1 = await prisma.customer.create({
    data: {
      organizationId: orgA.id,
      fullName: 'Phạm Minh Tuấn',
      phone: '0909333444',
      idCardNumber: '079092001234',
      drivingLicense: '790201888111',
      address: '42 Thảo Điền, TP. Thủ Đức, TP.HCM',
      createdAt: daysAgo(85),
    },
  });

  const cA2 = await prisma.customer.create({
    data: {
      organizationId: orgA.id,
      fullName: 'Nguyễn Ngọc Linh',
      phone: '0918444555',
      idCardNumber: '079194005678',
      drivingLicense: '790201999222',
      address: '15 Phan Xích Long, Q. Phú Nhuận, TP.HCM',
      createdAt: daysAgo(72),
    },
  });

  const cA3 = await prisma.customer.create({
    data: {
      organizationId: orgA.id,
      fullName: 'Trần Quốc Bảo',
      phone: '0987654321',
      idCardNumber: '079089003344',
      drivingLicense: '790198777333',
      address: '210 Nguyễn Văn Linh, Q.7, TP.HCM',
      createdAt: daysAgo(55),
    },
  });

  const cA4 = await prisma.customer.create({
    data: {
      organizationId: orgA.id,
      fullName: 'Lê Thanh Hằng',
      phone: '0903777888',
      idCardNumber: '079196007788',
      drivingLicense: '790202111444',
      address: '88 Lê Lợi, Q.1, TP.HCM',
      createdAt: daysAgo(25),
    },
  });

  const cB1 = await prisma.customer.create({
    data: {
      organizationId: orgB.id,
      fullName: 'Hoàng Văn Hùng',
      phone: '0912888999',
      idCardNumber: '001090004455',
      drivingLicense: '010201555666',
      address: '19 Hoàng Đạo Thúy, Cầu Giấy, Hà Nội',
      createdAt: daysAgo(80),
    },
  });

  const cB2 = await prisma.customer.create({
    data: {
      organizationId: orgB.id,
      fullName: 'Đỗ Thị Mai Phương',
      phone: '0988111333',
      idCardNumber: '001195006677',
      drivingLicense: '010202222777',
      address: '72 Bà Triệu, Hoàn Kiếm, Hà Nội',
      createdAt: daysAgo(45),
    },
  });

  const cC1 = await prisma.customer.create({
    data: {
      organizationId: orgC.id,
      fullName: 'Huỳnh Tấn Tài',
      phone: '0905222444',
      idCardNumber: '048091008899',
      drivingLicense: '480201444888',
      address: '102 Võ Nguyên Giáp, Sơn Trà, Đà Nẵng',
      createdAt: daysAgo(78),
    },
  });

  const cC2 = await prisma.customer.create({
    data: {
      organizationId: orgC.id,
      fullName: 'Phan Khánh Vy',
      phone: '0932555777',
      idCardNumber: '048197009900',
      drivingLicense: '480202333999',
      address: '25 Trần Phú, Hội An, Quảng Nam',
      createdAt: daysAgo(35),
    },
  });

  // =========================================================================
  // 8. RENTAL CONTRACTS (Lịch sử 3 tháng gần đây: Month -2, Month -1, Hiện tại)
  // =========================================================================
  // --- THÁNG -2 (60 - 80 ngày trước) ---
  const ctA_m2_1 = await prisma.rentalContract.create({
    data: {
      organizationId: orgA.id,
      vehicleId: vA4.id,
      customerId: cA1.id,
      createdByStaffId: ownerAn.id,
      startTime: daysAgo(78, 8),
      endTime: daysAgo(73, 18),
      actualReturnTime: daysAgo(73, 17),
      price: 7500000,
      depositAmount: 3000000,
      status: 'COMPLETED',
      notes: 'HD-CTA-M201 | Khách thuê công tác Bình Dương - Đồng Nai 5 ngày, trả xe đúng hẹn.',
      createdAt: daysAgo(79),
    },
  });

  const ctA_m2_2 = await prisma.rentalContract.create({
    data: {
      organizationId: orgA.id,
      vehicleId: vA1.id,
      customerId: cA2.id,
      createdByStaffId: staffA.id,
      startTime: daysAgo(68, 9),
      endTime: daysAgo(62, 18),
      actualReturnTime: daysAgo(62, 16),
      price: 11100000,
      depositAmount: 5000000,
      status: 'COMPLETED',
      notes: 'HD-CTA-M202 | Chuyến đi Vũng Tàu - Hồ Tràm, hoàn tất nghiệm thu.',
      createdAt: daysAgo(69),
    },
  });

  const ctA_m2_3 = await prisma.rentalContract.create({
    data: {
      organizationId: orgA.id,
      vehicleId: vA6.id,
      customerId: cA3.id,
      createdByStaffId: staffA.id,
      startTime: daysAgo(64, 8),
      endTime: daysAgo(61, 18),
      price: 3900000,
      depositAmount: 0,
      status: 'CANCELLED',
      notes: 'HD-CTA-M203 | Khách dời lịch công tác nên hủy trước giờ giao xe.',
      createdAt: daysAgo(66),
    },
  });

  const ctB_m2_1 = await prisma.rentalContract.create({
    data: {
      organizationId: orgB.id,
      vehicleId: vB1.id,
      customerId: cB1.id,
      createdByStaffId: ownerBinh.id,
      startTime: daysAgo(74, 8),
      endTime: daysAgo(68, 19),
      actualReturnTime: daysAgo(68, 18),
      price: 9300000,
      depositAmount: 3500000,
      status: 'COMPLETED',
      notes: 'HD-CTB-M201 | Công tác Hải Phòng - Quảng Ninh 6 ngày.',
      createdAt: daysAgo(75),
    },
  });

  const ctC_m2_1 = await prisma.rentalContract.create({
    data: {
      organizationId: orgC.id,
      vehicleId: vC1.id,
      customerId: cC1.id,
      createdByStaffId: ownerC.id,
      startTime: daysAgo(70, 9),
      endTime: daysAgo(65, 18),
      actualReturnTime: daysAgo(65, 17),
      price: 11000000,
      depositAmount: 5000000,
      status: 'COMPLETED',
      notes: 'HD-CTC-M201 | Tour VIP Đà Nẵng - Huế 5 ngày.',
      createdAt: daysAgo(71),
    },
  });

  // --- THÁNG -1 (20 - 50 ngày trước) ---
  const ctA_m1_1 = await prisma.rentalContract.create({
    data: {
      organizationId: orgA.id,
      vehicleId: vA5.id,
      customerId: cA3.id,
      createdByStaffId: ownerAn.id,
      startTime: daysAgo(48, 8),
      endTime: daysAgo(41, 18),
      actualReturnTime: daysAgo(41, 18),
      price: 14700000,
      depositAmount: 5000000,
      status: 'COMPLETED',
      notes: 'HD-CTA-M101 | Đoàn chuyên gia thuê Carnival đi Tây Ninh & Cần Thơ.',
      createdAt: daysAgo(49),
    },
  });

  const ctA_m1_2 = await prisma.rentalContract.create({
    data: {
      organizationId: orgA.id,
      vehicleId: vA2.id,
      customerId: cA1.id,
      createdByStaffId: staffA.id,
      startTime: daysAgo(37, 9),
      endTime: daysAgo(31, 18),
      actualReturnTime: daysAgo(31, 17),
      price: 9600000,
      depositAmount: 4000000,
      status: 'COMPLETED',
      notes: 'HD-CTA-M102 | Khách quen thuê đi Phan Thiết - Mũi Né.',
      createdAt: daysAgo(38),
    },
  });

  const ctA_m1_3 = await prisma.rentalContract.create({
    data: {
      organizationId: orgA.id,
      vehicleId: vA4.id,
      customerId: cA4.id,
      createdByStaffId: staffA.id,
      startTime: daysAgo(26, 8),
      endTime: daysAgo(20, 18),
      actualReturnTime: daysAgo(20, 18),
      price: 9000000,
      depositAmount: 3000000,
      status: 'COMPLETED',
      notes: 'HD-CTA-M103 | Thuê xe gia đình đi Đà Lạt 6 ngày.',
      createdAt: daysAgo(27),
    },
  });

  const ctB_m1_1 = await prisma.rentalContract.create({
    data: {
      organizationId: orgB.id,
      vehicleId: vB4.id,
      customerId: cB2.id,
      createdByStaffId: staffB.id,
      startTime: daysAgo(42, 8),
      endTime: daysAgo(35, 19),
      actualReturnTime: daysAgo(35, 18),
      price: 12250000,
      depositAmount: 4000000,
      status: 'COMPLETED',
      notes: 'HD-CTB-M101 | Tuyến Hà Nội - Ninh Bình - Sa Pa.',
      createdAt: daysAgo(43),
    },
  });

  const ctC_m1_1 = await prisma.rentalContract.create({
    data: {
      organizationId: orgC.id,
      vehicleId: vC2.id,
      customerId: cC2.id,
      createdByStaffId: staffC.id,
      startTime: daysAgo(34, 9),
      endTime: daysAgo(28, 18),
      actualReturnTime: daysAgo(28, 16),
      price: 5400000,
      depositAmount: 2000000,
      status: 'COMPLETED',
      notes: 'HD-CTC-M101 | Khách thuê ngắn ngày Hội An - Bà Nà.',
      createdAt: daysAgo(35),
    },
  });

  // --- THÁNG HIỆN TẠI (14 ngày trở lại đây + ACTIVE + CONFIRMED + DRAFT) ---
  const ctA_m0_done = await prisma.rentalContract.create({
    data: {
      organizationId: orgA.id,
      vehicleId: vA5.id,
      customerId: cA2.id,
      createdByStaffId: ownerAn.id,
      startTime: daysAgo(12, 8),
      endTime: daysAgo(7, 18),
      actualReturnTime: daysAgo(7, 17),
      price: 10500000,
      depositAmount: 5000000,
      status: 'COMPLETED',
      notes: 'HD-CTA-M001 | Hợp đồng tháng hiện tại đã tất toán.',
      createdAt: daysAgo(13),
    },
  });

  const ctC_m0_done = await prisma.rentalContract.create({
    data: {
      organizationId: orgC.id,
      vehicleId: vC4.id,
      customerId: cC1.id,
      createdByStaffId: staffC.id,
      startTime: daysAgo(6, 8),
      endTime: daysAgo(1, 18),
      actualReturnTime: daysAgo(1, 18),
      price: 5750000,
      depositAmount: 3000000,
      status: 'COMPLETED',
      notes: 'HD-CTC-M001 | Xe mới trả hôm qua, đang chờ kiểm tra kỹ thuật sau chuyến.',
      createdAt: daysAgo(7),
    },
  });

  // ACTIVE (Đang chạy ngoài đường, khớp trạng thái RENTED của xe)
  const ctA_active_1 = await prisma.rentalContract.create({
    data: {
      organizationId: orgA.id,
      vehicleId: vA1.id,
      customerId: cA1.id,
      createdByStaffId: ownerAn.id,
      startTime: daysAgo(2, 8),
      endTime: daysFromNow(4, 18),
      price: 11100000,
      depositAmount: 5000000,
      status: 'ACTIVE',
      hasPendingPriceRequest: true,
      notes: 'HD-CTA-2601 | Đang lưu thông tuyến TP.HCM - Long Thành - Phan Thiết.',
      createdAt: daysAgo(3),
    },
  });

  const ctA_active_2 = await prisma.rentalContract.create({
    data: {
      organizationId: orgA.id,
      vehicleId: vA2.id,
      customerId: cA3.id,
      createdByStaffId: staffA.id,
      startTime: daysAgo(1, 9),
      endTime: daysFromNow(5, 18),
      price: 9600000,
      depositAmount: 4000000,
      status: 'ACTIVE',
      notes: 'HD-CTA-2602 | Đưa đón đối tác khu vực Q.1 - Khu Công Nghệ Cao Thủ Đức.',
      createdAt: daysAgo(2),
    },
  });

  const ctB_active_1 = await prisma.rentalContract.create({
    data: {
      organizationId: orgB.id,
      vehicleId: vB1.id,
      customerId: cB1.id,
      createdByStaffId: ownerBinh.id,
      startTime: daysAgo(2, 7),
      endTime: daysFromNow(3, 19),
      price: 7750000,
      depositAmount: 3500000,
      status: 'ACTIVE',
      notes: 'HD-CTB-2601 | Chuyến công tác Nội Bài - Cầu Giấy - Hưng Yên.',
      createdAt: daysAgo(3),
    },
  });

  const ctC_active_1 = await prisma.rentalContract.create({
    data: {
      organizationId: orgC.id,
      vehicleId: vC1.id,
      customerId: cC2.id,
      createdByStaffId: ownerC.id,
      startTime: daysAgo(1, 8),
      endTime: daysFromNow(6, 18),
      price: 15400000,
      depositAmount: 5000000,
      status: 'ACTIVE',
      hasPendingPriceRequest: true,
      notes: 'HD-CTC-2601 | Đang chạy tuyến ven biển Sơn Trà - Hội An.',
      createdAt: daysAgo(2),
    },
  });

  // CONFIRMED (Đã xác nhận đặt cọc, khớp trạng thái RESERVED)
  await prisma.rentalContract.create({
    data: {
      organizationId: orgA.id,
      vehicleId: vA3.id,
      customerId: cA4.id,
      createdByStaffId: staffA.id,
      startTime: daysFromNow(1, 8),
      endTime: daysFromNow(5, 18),
      price: 5400000,
      depositAmount: 2000000,
      status: 'CONFIRMED',
      notes: 'HD-CTA-2603 | Đã thu cọc 2 triệu, chờ giao xe sáng mai.',
      createdAt: hoursAgo(18),
    },
  });

  await prisma.rentalContract.create({
    data: {
      organizationId: orgB.id,
      vehicleId: vB3.id,
      customerId: cB2.id,
      createdByStaffId: staffB.id,
      startTime: daysFromNow(2, 8),
      endTime: daysFromNow(6, 18),
      price: 3800000,
      depositAmount: 1500000,
      status: 'CONFIRMED',
      notes: 'HD-CTB-2602 | Khách đã cọc giữ Xpander Cross cuối tuần.',
      createdAt: hoursAgo(10),
    },
  });

  // DRAFT (Bản nháp mới lập)
  await prisma.rentalContract.create({
    data: {
      organizationId: orgA.id,
      vehicleId: vA4.id,
      customerId: cA2.id,
      createdByStaffId: staffA.id,
      startTime: daysFromNow(4, 9),
      endTime: daysFromNow(8, 18),
      price: 6000000,
      depositAmount: 0,
      status: 'DRAFT',
      notes: 'HD-CTA-2604 | Khách đang hoàn tất hồ sơ CCCD & GPLX.',
      createdAt: hoursAgo(5),
    },
  });

  // =========================================================================
  // 9. MONITORING SESSIONS, GPS LOGS, AI RESULTS, ALERTS & ACTIONS
  // =========================================================================
  const closedSessionPairs = [
    { key: 'a-m2-1', contract: ctA_m2_1, orgId: orgA.id, vehicleId: vA4.id, lat: 10.7769, lng: 106.7009, start: daysAgo(78, 8), end: daysAgo(73, 17), actor: staffA },
    { key: 'a-m2-2', contract: ctA_m2_2, orgId: orgA.id, vehicleId: vA1.id, lat: 10.7626, lng: 106.6602, start: daysAgo(68, 9), end: daysAgo(62, 16), actor: ownerAn },
    { key: 'a-m1-1', contract: ctA_m1_1, orgId: orgA.id, vehicleId: vA5.id, lat: 10.8231, lng: 106.6297, start: daysAgo(48, 8), end: daysAgo(41, 18), actor: ownerAn },
    { key: 'a-m1-2', contract: ctA_m1_2, orgId: orgA.id, vehicleId: vA2.id, lat: 10.7905, lng: 106.7218, start: daysAgo(37, 9), end: daysAgo(31, 17), actor: staffA },
    { key: 'a-m1-3', contract: ctA_m1_3, orgId: orgA.id, vehicleId: vA4.id, lat: 10.8411, lng: 106.8099, start: daysAgo(26, 8), end: daysAgo(20, 18), actor: staffA },
    { key: 'a-m0-1', contract: ctA_m0_done, orgId: orgA.id, vehicleId: vA5.id, lat: 10.7712, lng: 106.7045, start: daysAgo(12, 8), end: daysAgo(7, 17), actor: ownerAn },
    { key: 'b-m2-1', contract: ctB_m2_1, orgId: orgB.id, vehicleId: vB1.id, lat: 21.0285, lng: 105.8542, start: daysAgo(74, 8), end: daysAgo(68, 18), actor: ownerBinh },
    { key: 'b-m1-1', contract: ctB_m1_1, orgId: orgB.id, vehicleId: vB4.id, lat: 21.0076, lng: 105.7985, start: daysAgo(42, 8), end: daysAgo(35, 18), actor: staffB },
    { key: 'c-m2-1', contract: ctC_m2_1, orgId: orgC.id, vehicleId: vC1.id, lat: 16.0544, lng: 108.2022, start: daysAgo(70, 9), end: daysAgo(65, 17), actor: ownerC },
    { key: 'c-m1-1', contract: ctC_m1_1, orgId: orgC.id, vehicleId: vC2.id, lat: 16.0715, lng: 108.2248, start: daysAgo(34, 9), end: daysAgo(28, 16), actor: staffC },
    { key: 'c-m0-1', contract: ctC_m0_done, orgId: orgC.id, vehicleId: vC4.id, lat: 16.0472, lng: 108.2483, start: daysAgo(6, 8), end: daysAgo(1, 18), actor: staffC },
  ];

  for (const item of closedSessionPairs) {
    const sess = await prisma.monitoringSession.create({
      data: {
        contractId: item.contract.id,
        vehicleId: item.vehicleId,
        status: 'CLOSED',
        startedAt: item.start,
        endedAt: item.end,
      },
    });

    await prisma.gpsLog.createMany({
      data: [
        {
          eventId: `gps-${item.key}-1`,
          monitoringSessionId: sess.id,
          vehicleId: item.vehicleId,
          latitude: item.lat,
          longitude: item.lng,
          speed: 48,
          recordedAt: item.start,
        },
        {
          eventId: `gps-${item.key}-2`,
          monitoringSessionId: sess.id,
          vehicleId: item.vehicleId,
          latitude: item.lat + 0.014,
          longitude: item.lng + 0.019,
          speed: 62,
          recordedAt: new Date(item.start.getTime() + 3 * 60 * 60 * 1000),
        },
        {
          eventId: `gps-${item.key}-3`,
          monitoringSessionId: sess.id,
          vehicleId: item.vehicleId,
          latitude: item.lat + 0.004,
          longitude: item.lng + 0.006,
          speed: 0,
          recordedAt: item.end,
        },
      ],
    });

    const aiTime = new Date(item.start.getTime() + 4 * 60 * 60 * 1000);
    await prisma.aiResult.create({
      data: {
        eventId: `ai-${item.key}-1`,
        monitoringSessionId: sess.id,
        vehicleId: item.vehicleId,
        drowsinessScore: 68,
        eyeStatus: 'DROWSY',
        headPoseStatus: 'YAWN_DETECTED',
        occurredAt: aiTime,
      },
    });

    const alert = await prisma.alert.create({
      data: {
        eventId: `alert-${item.key}-1`,
        organizationId: item.orgId,
        monitoringSessionId: sess.id,
        vehicleId: item.vehicleId,
        alertType: 'YAWN',
        severityLevel: 'MEDIUM',
        drowsinessScore: 68,
        latitude: item.lat + 0.012,
        longitude: item.lng + 0.015,
        resolutionStatus: 'RESOLVED',
        resolvedBy: item.actor.id,
        resolutionNote: 'Nhân sự đã gọi nhắc tài xế dừng trạm nghỉ 15 phút, tiếp tục hành trình an toàn.',
        occurredAt: aiTime,
        resolvedAt: new Date(aiTime.getTime() + 6 * 60 * 1000),
      },
    });

    await prisma.alertAction.create({
      data: {
        alertId: alert.id,
        performedBy: item.actor.id,
        action: 'CALL_DRIVER',
        note: 'Đã liên hệ trực tiếp tài xế qua điện thoại.',
        createdAt: new Date(aiTime.getTime() + 6 * 60 * 1000),
      },
    });
  }

  // --- ACTIVE MONITORING SESSIONS (Đang chạy thực tế hiện tại) ---
  // 1. CTA2026 - 51F-888.88 (VinFast VF 8)
  const sessActiveA1 = await prisma.monitoringSession.create({
    data: {
      contractId: ctA_active_1.id,
      vehicleId: vA1.id,
      status: 'ACTIVE',
      startedAt: ctA_active_1.startTime,
    },
  });

  await prisma.gpsLog.createMany({
    data: [
      { eventId: 'gps-act-a1-1', monitoringSessionId: sessActiveA1.id, vehicleId: vA1.id, latitude: 10.776889, longitude: 106.700806, speed: 42, recordedAt: hoursAgo(4) },
      { eventId: 'gps-act-a1-2', monitoringSessionId: sessActiveA1.id, vehicleId: vA1.id, latitude: 10.79312, longitude: 106.75244, speed: 68, recordedAt: hoursAgo(2) },
      { eventId: 'gps-act-a1-3', monitoringSessionId: sessActiveA1.id, vehicleId: vA1.id, latitude: 10.80541, longitude: 106.78912, speed: 74, recordedAt: minutesAgo(2) },
    ],
  });

  await prisma.aiResult.create({
    data: {
      eventId: 'ai-act-a1-high',
      monitoringSessionId: sessActiveA1.id,
      vehicleId: vA1.id,
      drowsinessScore: 92,
      eyeStatus: 'CLOSED',
      headPoseStatus: 'NODDING',
      occurredAt: minutesAgo(14),
    },
  });

  await prisma.alert.create({
    data: {
      eventId: 'alert-act-a1-high',
      organizationId: orgA.id,
      monitoringSessionId: sessActiveA1.id,
      vehicleId: vA1.id,
      alertType: 'DROWSINESS',
      severityLevel: 'HIGH',
      drowsinessScore: 92,
      latitude: 10.8021,
      longitude: 106.7798,
      resolutionStatus: 'NEW',
      occurredAt: minutesAgo(14),
    },
  });

  await prisma.aiResult.create({
    data: {
      eventId: 'ai-act-a1-med',
      monitoringSessionId: sessActiveA1.id,
      vehicleId: vA1.id,
      drowsinessScore: 76,
      eyeStatus: 'OPEN',
      headPoseStatus: 'LOOKING_AWAY',
      occurredAt: hoursAgo(3),
    },
  });

  const alertA1Med = await prisma.alert.create({
    data: {
      eventId: 'alert-act-a1-med',
      organizationId: orgA.id,
      monitoringSessionId: sessActiveA1.id,
      vehicleId: vA1.id,
      alertType: 'DISTRACTION',
      severityLevel: 'MEDIUM',
      drowsinessScore: 76,
      latitude: 10.7915,
      longitude: 106.7482,
      resolutionStatus: 'ACKNOWLEDGED',
      occurredAt: hoursAgo(3),
    },
  });

  await prisma.alertAction.create({
    data: {
      alertId: alertA1Med.id,
      performedBy: staffA.id,
      action: 'ACKNOWLEDGE',
      note: 'Đang theo dõi camera cabin trực tuyến.',
      createdAt: hoursAgo(2),
    },
  });

  // 2. CTA2026 - 51G-678.90 (Toyota Camry)
  const sessActiveA2 = await prisma.monitoringSession.create({
    data: {
      contractId: ctA_active_2.id,
      vehicleId: vA2.id,
      status: 'ACTIVE',
      startedAt: ctA_active_2.startTime,
    },
  });

  await prisma.gpsLog.createMany({
    data: [
      { eventId: 'gps-act-a2-1', monitoringSessionId: sessActiveA2.id, vehicleId: vA2.id, latitude: 10.779785, longitude: 106.699018, speed: 35, recordedAt: hoursAgo(2) },
      { eventId: 'gps-act-a2-2', monitoringSessionId: sessActiveA2.id, vehicleId: vA2.id, latitude: 10.84921, longitude: 106.77145, speed: 46, recordedAt: minutesAgo(3) },
    ],
  });

  // 3. CTB2026 - 29A-777.99 (Fortuner)
  const sessActiveB1 = await prisma.monitoringSession.create({
    data: {
      contractId: ctB_active_1.id,
      vehicleId: vB1.id,
      status: 'ACTIVE',
      startedAt: ctB_active_1.startTime,
    },
  });

  await prisma.gpsLog.createMany({
    data: [
      { eventId: 'gps-act-b1-1', monitoringSessionId: sessActiveB1.id, vehicleId: vB1.id, latitude: 21.028511, longitude: 105.804817, speed: 44, recordedAt: hoursAgo(3) },
      { eventId: 'gps-act-b1-2', monitoringSessionId: sessActiveB1.id, vehicleId: vB1.id, latitude: 21.00678, longitude: 105.84312, speed: 52, recordedAt: minutesAgo(4) },
    ],
  });

  await prisma.aiResult.create({
    data: {
      eventId: 'ai-act-b1-1',
      monitoringSessionId: sessActiveB1.id,
      vehicleId: vB1.id,
      drowsinessScore: 71,
      eyeStatus: 'DROWSY',
      headPoseStatus: 'YAWN_DETECTED',
      occurredAt: minutesAgo(28),
    },
  });

  await prisma.alert.create({
    data: {
      eventId: 'alert-act-b1-1',
      organizationId: orgB.id,
      monitoringSessionId: sessActiveB1.id,
      vehicleId: vB1.id,
      alertType: 'YAWN',
      severityLevel: 'MEDIUM',
      drowsinessScore: 71,
      latitude: 21.00678,
      longitude: 105.84312,
      resolutionStatus: 'NEW',
      occurredAt: minutesAgo(28),
    },
  });

  // 4. CTC2026 - 43A-666.88 (VinFast VF 9)
  const sessActiveC1 = await prisma.monitoringSession.create({
    data: {
      contractId: ctC_active_1.id,
      vehicleId: vC1.id,
      status: 'ACTIVE',
      startedAt: ctC_active_1.startTime,
    },
  });

  await prisma.gpsLog.createMany({
    data: [
      { eventId: 'gps-act-c1-1', monitoringSessionId: sessActiveC1.id, vehicleId: vC1.id, latitude: 16.06778, longitude: 108.22083, speed: 50, recordedAt: hoursAgo(2) },
      { eventId: 'gps-act-c1-2', monitoringSessionId: sessActiveC1.id, vehicleId: vC1.id, latitude: 16.01245, longitude: 108.26341, speed: 58, recordedAt: minutesAgo(3) },
    ],
  });

  // =========================================================================
  // 10. PRICE CHANGE REQUESTS (Lịch sử đã duyệt + Chờ duyệt hiện tại)
  // =========================================================================
  await prisma.priceChangeRequest.createMany({
    data: [
      {
        contractId: ctA_m1_1.id,
        requestedByStaffId: staffA.id,
        reviewedByManagerId: ownerAn.id,
        currentPrice: 13650000,
        proposedPrice: 14700000,
        reason: 'Nâng cấp gói bảo hiểm toàn diện và bảo dưỡng định kỳ Kia Carnival 2025.',
        managerNote: 'Đã duyệt áp dụng theo hợp đồng HD-CTA-M101.',
        status: 'APPROVED',
        reviewedAt: daysAgo(45, 15),
        createdAt: daysAgo(46, 10),
      },
      {
        contractId: ctA_m2_3.id,
        requestedByStaffId: staffA.id,
        reviewedByManagerId: ownerAn.id,
        currentPrice: 3900000,
        proposedPrice: 4650000,
        reason: 'Đề xuất tăng phụ thu cuối tuần.',
        managerNote: 'Giữ nguyên đơn giá cạnh tranh cho phân khúc SUV 7 chỗ.',
        status: 'REJECTED',
        reviewedAt: daysAgo(65, 11),
        createdAt: daysAgo(65, 9),
      },
      {
        contractId: ctA_active_1.id,
        requestedByStaffId: staffA.id,
        currentPrice: 11100000,
        proposedPrice: 12300000,
        reason: 'Khách đề nghị gia hạn thêm tuyến đường đèo Phan Thiết - Mũi Né (VinFast VF 8 Plus).',
        status: 'PENDING',
        createdAt: hoursAgo(6),
      },
      {
        contractId: ctC_active_1.id,
        requestedByStaffId: staffC.id,
        currentPrice: 15400000,
        proposedPrice: 16800000,
        reason: 'Điều chỉnh gói thuê cao điểm cuối tuần cho VinFast VF 9 Eco.',
        status: 'PENDING',
        createdAt: hoursAgo(4),
      },
    ],
  });

  // =========================================================================
  // 11. BILLING INVOICES (9 phiếu phân bổ 2 hạng Cơ bản [Chỉ có định vị] & Cao cấp [Định vị + Camera AI] · Gói 6T & 12T)
  // =========================================================================
  const m2 = monthCode(2);
  const m1 = monthCode(1);
  const m0 = monthCode(0);

  const seedInvoicesSpec: Array<{
    orgId: number;
    code: string;
    plan: 'STARTER' | 'ENTERPRISE';
    tier: 'BASIC' | 'ENTERPRISE';
    duration: 6 | 12;
    vehicleCount: number;
    amount: number;
    status: 'PAID' | 'PENDING';
    period: string;
    dueDate: Date;
    paidAt: Date | null;
    createdAt: Date;
  }> = [
    // CTA2026 - 3 phiếu (Cao cấp 12T, Cơ bản 12T, Cao cấp 6T)
    {
      orgId: orgA.id,
      code: `INV-CTA-${m0}`,
      plan: 'ENTERPRISE',
      tier: 'ENTERPRISE',
      duration: 12,
      vehicleCount: 6,
      amount: 43200000,
      status: 'PAID',
      period: `${m0}-12M`,
      dueDate: daysFromNow(5),
      paidAt: daysAgo(2),
      createdAt: daysAgo(4),
    },
    {
      orgId: orgA.id,
      code: `INV-CTA-${m1}`,
      plan: 'STARTER',
      tier: 'BASIC',
      duration: 12,
      vehicleCount: 6,
      amount: 16200000,
      status: 'PAID',
      period: `${m1}-12M`,
      dueDate: daysAgo(32),
      paidAt: daysAgo(34),
      createdAt: daysAgo(38),
    },
    {
      orgId: orgA.id,
      code: `INV-CTA-${m2}`,
      plan: 'ENTERPRISE',
      tier: 'ENTERPRISE',
      duration: 6,
      vehicleCount: 6,
      amount: 24000000,
      status: 'PAID',
      period: `${m2}-6M`,
      dueDate: daysAgo(62),
      paidAt: daysAgo(65),
      createdAt: daysAgo(68),
    },
    // CTB2026 - 3 phiếu (Cơ bản 6T PENDING, Cao cấp 6T, Cơ bản 6T)
    {
      orgId: orgB.id,
      code: `INV-CTB-${m0}`,
      plan: 'STARTER',
      tier: 'BASIC',
      duration: 6,
      vehicleCount: 4,
      amount: 9000000,
      status: 'PENDING',
      period: `${m0}-6M`,
      dueDate: daysFromNow(7),
      paidAt: null,
      createdAt: daysAgo(3),
    },
    {
      orgId: orgB.id,
      code: `INV-CTB-${m1}`,
      plan: 'ENTERPRISE',
      tier: 'ENTERPRISE',
      duration: 6,
      vehicleCount: 4,
      amount: 24000000,
      status: 'PAID',
      period: `${m1}-6M`,
      dueDate: daysAgo(32),
      paidAt: daysAgo(31),
      createdAt: daysAgo(37),
    },
    {
      orgId: orgB.id,
      code: `INV-CTB-${m2}`,
      plan: 'STARTER',
      tier: 'BASIC',
      duration: 6,
      vehicleCount: 4,
      amount: 9000000,
      status: 'PAID',
      period: `${m2}-6M`,
      dueDate: daysAgo(62),
      paidAt: daysAgo(63),
      createdAt: daysAgo(67),
    },
    // CTC2026 - 3 phiếu (Cao cấp 12T, Cao cấp 6T, Cơ bản 6T)
    {
      orgId: orgC.id,
      code: `INV-CTC-${m0}`,
      plan: 'ENTERPRISE',
      tier: 'ENTERPRISE',
      duration: 12,
      vehicleCount: 4,
      amount: 43200000,
      status: 'PAID',
      period: `${m0}-12M`,
      dueDate: daysFromNow(8),
      paidAt: daysAgo(1),
      createdAt: daysAgo(3),
    },
    {
      orgId: orgC.id,
      code: `INV-CTC-${m1}`,
      plan: 'ENTERPRISE',
      tier: 'ENTERPRISE',
      duration: 6,
      vehicleCount: 4,
      amount: 24000000,
      status: 'PAID',
      period: `${m1}-6M`,
      dueDate: daysAgo(32),
      paidAt: daysAgo(33),
      createdAt: daysAgo(37),
    },
    {
      orgId: orgC.id,
      code: `INV-CTC-${m2}`,
      plan: 'STARTER',
      tier: 'BASIC',
      duration: 6,
      vehicleCount: 4,
      amount: 9000000,
      status: 'PAID',
      period: `${m2}-6M`,
      dueDate: daysAgo(62),
      paidAt: daysAgo(64),
      createdAt: daysAgo(67),
    },
  ];

  await prisma.billingInvoice.createMany({
    data: seedInvoicesSpec.map((s) => ({
      organizationId: s.orgId,
      invoiceCode: s.code,
      plan: s.plan,
      vehicleCount: s.vehicleCount,
      amount: s.amount,
      status: s.status,
      billingPeriod: s.period,
      dueDate: s.dueDate,
      paidAt: s.paidAt,
      createdAt: s.createdAt,
    })),
  });

  const addSeedMonths = (iso: string, m: number) => {
    const d = new Date(`${iso}T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() + m);
    return d.toISOString().slice(0, 10);
  };

  await prisma.auditLog.createMany({
    data: seedInvoicesSpec.map((s) => {
      const startIso = s.createdAt.toISOString().slice(0, 10);
      const paidAmt = s.status === 'PAID' ? s.amount : 0;
      return {
        organizationId: s.orgId,
        action: 'BILLING_INVOICE_META',
        entityType: 'BILLING_INVOICE',
        entityId: s.code,
        metadata: JSON.stringify({
          paidAmount: paidAmt,
          remainingAmount: s.amount - paidAmt,
          tier: s.tier,
          duration: s.duration,
          startDate: startIso,
          endDate: addSeedMonths(startIso, s.duration),
          paymentMethod: 'BANK_TRANSFER',
          note: `Gói ${s.duration} tháng (${s.tier === 'BASIC' ? 'Cơ bản · Chỉ có định vị' : 'Cao cấp · Định vị + Camera AI'})`,
        }),
        createdAt: s.createdAt,
      };
    }),
  });

  // =========================================================================
  // 12. SYSTEM PATCHES (Bản vá & Firmware OTA 3 tháng)
  // =========================================================================
  await prisma.systemPatch.createMany({
    data: [
      {
        patchCode: 'PATCH-2026-M2',
        module: 'EDGE_FIRMWARE',
        description: 'Tối ưu Engine cảnh báo ngáp ban đêm & hồng ngoại IR v2.2.0',
        configData: JSON.stringify({ version: 'v2.2.0', marThreshold: 0.65, irGain: 'AUTO' }),
        status: 'APPLIED',
        authorAdminId: adminAn.id,
        appliedAt: daysAgo(76, 2),
        createdAt: daysAgo(77),
      },
      {
        patchCode: 'PATCH-2026-M1',
        module: 'CORE_API',
        description: 'Đồng bộ Webhook GPS & chống rớt gói tin 4G trên cao tốc v2.3.1',
        configData: JSON.stringify({ version: 'v2.3.1', offlineBufferSize: 500 }),
        status: 'APPLIED',
        authorAdminId: adminAn.id,
        appliedAt: daysAgo(39, 3),
        createdAt: daysAgo(40),
      },
      {
        patchCode: 'PATCH-2026-NOW',
        module: 'ALL_SYSTEMS',
        description: 'Cập nhật thuật toán EAR v4 + Đồng bộ quy trình thu hồi xe 2 bước v2.4.0',
        configData: JSON.stringify({ version: 'v2.4.0-AI-Edge', earThreshold: 0.18, recallTwoStep: true }),
        status: 'APPLIED',
        authorAdminId: adminAn.id,
        appliedAt: daysAgo(4, 1),
        createdAt: daysAgo(5),
      },
    ],
  });

  // =========================================================================
  // 13. AUDIT LOGS (Nhật ký hệ thống Admin & Tenant trong 3 tháng)
  // =========================================================================
  await prisma.auditLog.createMany({
    data: [
      {
        organizationId: orgA.id,
        userId: adminAn.id,
        action: 'CREATE_TENANT',
        entityType: 'Organization',
        entityId: String(orgA.id),
        metadata: JSON.stringify({ companyCode: 'CTA2026', actor: 'adminan' }),
        createdAt: daysAgo(95),
      },
      {
        organizationId: orgB.id,
        userId: adminAn.id,
        action: 'CREATE_TENANT',
        entityType: 'Organization',
        entityId: String(orgB.id),
        metadata: JSON.stringify({ companyCode: 'CTB2026', actor: 'adminan' }),
        createdAt: daysAgo(92),
      },
      {
        organizationId: orgC.id,
        userId: adminAn.id,
        action: 'CREATE_TENANT',
        entityType: 'Organization',
        entityId: String(orgC.id),
        metadata: JSON.stringify({ companyCode: 'CTC2026', actor: 'adminan' }),
        createdAt: daysAgo(88),
      },
      {
        organizationId: orgA.id,
        userId: ownerAn.id,
        action: 'APPROVE_PRICE_CHANGE',
        entityType: 'PriceChangeRequest',
        entityId: String(ctA_m1_1.id),
        metadata: JSON.stringify({ licensePlate: '51L-555.29', proposedPrice: 14700000 }),
        createdAt: daysAgo(45, 15),
      },
      {
        organizationId: orgA.id,
        userId: staffA.id,
        action: 'ACKNOWLEDGE_ALERT',
        entityType: 'Alert',
        entityId: String(alertA1Med.id),
        metadata: JSON.stringify({ licensePlate: '51F-888.88', alertType: 'DISTRACTION' }),
        createdAt: hoursAgo(2),
      },
      {
        organizationId: orgC.id,
        userId: billingMinh.id,
        action: 'SETTLE_INVOICE',
        entityType: 'BillingInvoice',
        entityId: `INV-CTC-${m0}`,
        metadata: JSON.stringify({ amount: 43200000, status: 'PAID' }),
        createdAt: daysAgo(1),
      },
      {
        organizationId: orgCore.id,
        userId: userCoreAdmin.id,
        action: 'PUBLISH_SYSTEM_PATCH',
        entityType: 'SystemPatch',
        entityId: 'PATCH-2026-NOW',
        metadata: JSON.stringify({ version: 'v2.4.0-AI-Edge' }),
        createdAt: daysAgo(4, 1),
      },
    ],
  });

  // =========================================================================
  // 14. AI LIVE STATE (Trạng thái khởi tạo cho thiết bị mặc định PI-001)
  // =========================================================================
  await prisma.aiLiveState.create({
    data: {
      deviceCode: 'PI-001',
      vehiclePlate: vA1.licensePlate,
      liveAlertLevel: 'SAFE',
      telemetryJson: JSON.stringify({
        drowsinessScore: 12,
        eyeStatus: 'OPEN',
        headPoseStatus: 'NORMAL',
        alertLevel: 'SAFE',
        ear: 0.31,
        mar: 0.05,
        fps: 24,
        occurredAt: minutesAgo(2).toISOString(),
        updatedAt: minutesAgo(2).getTime(),
      }),
    },
  });

  console.log('✅ Khởi tạo dữ liệu seed 3 tháng hoàn tất!');
  console.log('   - CoreAdmin: superadmin (Password@123), adminan / adminlong / support.bang / billing.minh (123456)');
  console.log('   - CTA2026: owner.an / staff.a (123456) | 6 xe, 6 thiết bị, lịch sử 3 tháng');
  console.log('   - CTB2026: owner.binh / staff.b (123456) | 4 xe, 4 thiết bị, lịch sử 3 tháng (còn 1 hóa đơn PENDING)');
  console.log('   - CTC2026: owner.c / staff.c (123456) | 4 xe, 4 thiết bị, lịch sử 3 tháng');
  console.log('   - ORG_1: admin (123456)');
}

main()
  .catch((e) => {
    console.error('❌ Lỗi khi chạy seed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
