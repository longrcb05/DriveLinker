import { NextRequest } from 'next/server';
import CoreAdminController from '@/core/controller/CoreAdminController';
import CorePlatformController from '@/core/controller/CorePlatformController';

export async function GET(request: NextRequest) {
  return CoreAdminController.getBillingInvoices(request);
}

export async function POST(request: NextRequest) {
  return CorePlatformController.createBillingInvoice(request);
}
