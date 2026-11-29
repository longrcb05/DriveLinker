import { NextRequest } from 'next/server';
import CorePlatformController from '@/core/controller/CorePlatformController';

export async function GET(request: NextRequest) {
  return CorePlatformController.getBillingInvoices(request);
}

export async function POST(request: NextRequest) {
  return CorePlatformController.createBillingInvoice(request);
}

