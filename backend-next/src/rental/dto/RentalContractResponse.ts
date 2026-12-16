import { RentalContract, Customer, Vehicle, User } from '@prisma/client';

export type RentalContractWithRelations = RentalContract & {
  customer?: Customer;
  vehicle?: Vehicle;
  createdByStaff?: User;
};

/**
 * DTO trả về thông tin Hợp đồng thuê xe.
 * Tương ứng 1:1 với com.drivelinker.rental.dto.RentalContractResponse trong Java.
 */
export class RentalContractResponse {
  id: number;
  customerId: number;
  vehicleId: number;
  createdByStaffId: number;
  startTime: Date;
  endTime: Date;
  actualReturnTime: Date | null;
  status: string;
  price: number;
  depositAmount: number;
  hasPendingPriceRequest: boolean;
  recallStatus: string;
  recallNote: string | null;
  recalledAt: Date | null;
  receivedAt: Date | null;
  notes: string | null;
  createdAt: Date;

  // Dữ liệu mở rộng cho giao diện Frontend
  customerName?: string;
  customerPhone?: string;
  licensePlate?: string;
  vehicleModel?: string;
  vehicleStatus?: string;
  driverName?: string | null;
  driverPhone?: string | null;
  staffName?: string;
  signatureUrl?: string | null;
  reSignedAt?: string | null;

  constructor(contract: RentalContractWithRelations & { signatureUrl?: string | null; reSignedAt?: string | null }) {
    this.id = contract.id;
    this.customerId = contract.customerId;
    this.vehicleId = contract.vehicleId;
    this.createdByStaffId = contract.createdByStaffId;
    this.startTime = contract.startTime;
    this.endTime = contract.endTime;
    this.actualReturnTime = contract.actualReturnTime;
    this.status = contract.status;
    this.price = contract.price ?? 0;
    this.depositAmount = contract.depositAmount ?? 0;
    this.hasPendingPriceRequest = contract.hasPendingPriceRequest ?? false;
    this.recallStatus = contract.recallStatus ?? 'NONE';
    this.recallNote = contract.recallNote ?? null;
    this.recalledAt = contract.recalledAt ?? null;
    this.receivedAt = contract.receivedAt ?? null;
    this.notes = contract.notes;
    this.createdAt = contract.createdAt;

    if (contract.customer) {
      this.customerName = contract.customer.fullName;
      this.customerPhone = contract.customer.phone;
    }
    if (contract.vehicle) {
      this.licensePlate = contract.vehicle.licensePlate;
      this.vehicleModel = `${contract.vehicle.brand || ''} ${contract.vehicle.model || ''}`.trim();
      this.vehicleStatus = contract.vehicle.status;
      this.driverName = contract.vehicle.driverName?.trim() || null;
      this.driverPhone = contract.vehicle.driverPhone?.trim() || null;
    }
    if (contract.createdByStaff) {
      this.staffName = contract.createdByStaff.fullName;
    }
    if (contract.signatureUrl !== undefined) {
      this.signatureUrl = contract.signatureUrl;
    }
    if (contract.reSignedAt !== undefined) {
      this.reSignedAt = contract.reSignedAt;
    }
  }
}

export default RentalContractResponse;
